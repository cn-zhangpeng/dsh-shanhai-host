/**
 * SSH 连接管理（基于 ssh2，按需动态 import）。
 *
 * 每台主机缓存一条长连接：指纹（地址/端口/账号/密文密码/密钥路径）变化时重建；
 * 空闲超时由 reap() 回收。exec 输出有上限，上传走 SFTP 递归目录。
 */

import { readFile, stat, readdir } from 'node:fs/promises'
import path from 'node:path'

const IDLE_MS = 5 * 60 * 1000
const REAP_INTERVAL_MS = 60 * 1000
const STREAM_CAP = 16000

export class SshError extends Error {
  constructor(message) {
    super(message)
    this.name = 'SshError'
  }
}

function friendlySshError(err) {
  const raw = String((err && err.message) || err || '')
  if (/ERR_MODULE_NOT_FOUND|Cannot find module/i.test(raw)) {
    return 'SSH 驱动未安装，请在插件目录重新安装依赖（pnpm install）后重启'
  }
  if (/All configured authentication methods failed/i.test(raw)) {
    return 'SSH 认证失败：用户名或密码/密钥不正确'
  }
  if (/ECONNREFUSED|ETIMEDOUT|ENOTFOUND|EHOSTUNREACH|ECONNRESET/i.test(raw)) {
    return `无法连接主机：${raw}`
  }
  if (/Timed out while waiting for handshake/i.test(raw)) {
    return '连接主机超时（握手未完成），检查地址、端口与网络'
  }
  return raw || 'SSH 操作失败'
}

function fingerprintOf(host, password) {
  return JSON.stringify({
    host: host.host,
    port: host.port,
    user: host.user,
    keyPath: host.keyPath || '',
    secret: host.passwordEnc || '',
    plain: password === undefined ? null : String(password).length,
  })
}

/** 远端 mkdir -p（SFTP 没有 recursive mkdir，逐级建）。 */
function sftpStat(sftp, p) {
  return new Promise((resolve, reject) => sftp.stat(p, (err, info) => (err ? reject(err) : resolve(info))))
}

function sftpMkdir(sftp, p) {
  return new Promise((resolve, reject) => sftp.mkdir(p, (err) => (err ? reject(err) : resolve())))
}

async function remoteMkdirp(sftp, dir) {
  const parts = String(dir).split('/').filter(Boolean)
  let cur = String(dir).startsWith('/') ? '' : '.'
  for (const part of parts) {
    cur = cur === '.' ? part : `${cur}/${part}`
    try {
      await sftpStat(sftp, cur)
    } catch {
      try {
        await sftpMkdir(sftp, cur)
      } catch (err) {
        // 并发或已存在时忽略，其他错误上抛
        try {
          const again = await sftp.stat(cur)
          if (!again) throw err
        } catch {
          throw err
        }
      }
    }
  }
}

/** 单文件上传（fastPut 包装成 Promise）。 */
function fastPut(sftp, localPath, remotePath) {
  return new Promise((resolve, reject) => {
    sftp.fastPut(localPath, remotePath, (err) => (err ? reject(err) : resolve()))
  })
}

function fastGet(sftp, remotePath, localPath) {
  return new Promise((resolve, reject) => {
    sftp.fastGet(remotePath, localPath, (err) => (err ? reject(err) : resolve()))
  })
}

async function uploadEntry(sftp, localPath, remotePath, counter) {
  const info = await stat(localPath)
  if (info.isDirectory()) {
    await remoteMkdirp(sftp, remotePath)
    const children = await readdir(localPath)
    for (const child of children) {
      await uploadEntry(sftp, path.join(localPath, child), `${String(remotePath).replace(/\/$/, '')}/${child}`, counter)
    }
    return
  }
  const normalized = String(remotePath).replace(/\\/g, '/')
  const remoteDir = path.posix.dirname(normalized)
  await remoteMkdirp(sftp, remoteDir === '.' ? '/' : remoteDir)
  await fastPut(sftp, localPath, normalized)
  counter.files += 1
  counter.bytes += info.size
}

/** 创建 SSH 管理实例。所有方法都不抛原始错误，统一包装成友好消息。 */
export function createSshManager({ log = console, idleMs = IDLE_MS } = {}) {
  const entries = new Map()

  async function closeQuietly(id, reason) {
    const entry = entries.get(id)
    if (!entry) return false
    entries.delete(id)
    try {
      entry.client.end()
    } catch (err) {
      log.warn?.(`[shanhai-host] 关闭 SSH 连接失败（${reason || '常规'}）：`, err && err.message)
    }
    return true
  }

  async function ensure(host, password) {
    const id = host.id
    const fingerprint = fingerprintOf(host, password)
    const existing = entries.get(id)
    if (existing && existing.fingerprint === fingerprint && existing.state === 'ready') {
      existing.lastUsedAt = Date.now()
      return existing
    }
    if (existing) await closeQuietly(id, '配置变更')

    let ssh2
    try {
      ssh2 = await import('ssh2')
    } catch (err) {
      throw new SshError(friendlySshError(err))
    }
    const Client = (ssh2.default || ssh2).Client
    let privateKey
    if (host.keyPath) {
      try {
        privateKey = await readFile(host.keyPath, 'utf8')
      } catch (err) {
        throw new SshError(`读取私钥失败（${host.keyPath}）：${err && err.message}`)
      }
    }
    const config = {
      host: host.host,
      port: host.port,
      username: host.user,
      readyTimeout: 15000,
      ...(privateKey ? { privateKey } : {}),
      ...(!privateKey && password ? { password } : {}),
    }
    const client = new Client()
    const entry = {
      id,
      fingerprint,
      state: 'connecting',
      client,
      lastUsedAt: Date.now(),
      lastError: '',
    }
    try {
      await new Promise((resolve, reject) => {
        client.once('ready', resolve)
        client.once('error', reject)
        client.connect(config)
      })
      entry.state = 'ready'
      client.on('error', (err) => {
        entry.state = 'error'
        entry.lastError = err && err.message ? err.message : String(err)
        log.warn?.(`[shanhai-host] SSH 连接异常（${host.name}）：`, entry.lastError)
      })
      entries.set(id, entry)
      return entry
    } catch (err) {
      entry.state = 'error'
      entry.lastError = friendlySshError(err)
      try {
        client.end()
      } catch {
        /* 忽略 */
      }
      const failure = new SshError(entry.lastError)
      failure.entry = entry
      throw failure
    }
  }

  function exec(entry, command, timeoutMs) {
    entry.lastUsedAt = Date.now()
    return new Promise((resolve, reject) => {
      let settled = false
      let stdout = ''
      let stderr = ''
      let streamRef = null
      const timer = setTimeout(() => {
        if (streamRef) {
          try {
            streamRef.close()
          } catch {
            /* 忽略 */
          }
        }
        finish(reject, new SshError(`命令超时（${timeoutMs}ms）：${command.slice(0, 80)}`))
      }, timeoutMs)
      function finish(rej, err, value) {
        if (settled) return
        settled = true
        clearTimeout(timer)
        if (err) rej(err)
        else resolve(value)
      }
      entry.client.exec(command, (err, stream) => {
        if (err) return finish(reject, new SshError(friendlySshError(err)))
        streamRef = stream
        stream.on('data', (chunk) => {
          if (stdout.length < STREAM_CAP) stdout += chunk.toString('utf8')
        })
        stream.stderr.on('data', (chunk) => {
          if (stderr.length < STREAM_CAP) stderr += chunk.toString('utf8')
        })
        stream.on('close', (code) => {
          finish(resolve, null, {
            code: Number.isFinite(code) ? code : -1,
            stdout: stdout.length >= STREAM_CAP ? `${stdout}…（输出超长已截断）` : stdout,
            stderr: stderr.length >= STREAM_CAP ? `${stderr}…（输出超长已截断）` : stderr,
            durationMs: 0,
          })
        })
      })
    })
  }

  return {
    IDLE_MS,
    REAP_INTERVAL_MS,
    async exec(host, password, command, timeoutMs) {
      const entry = await ensure(host, password)
      const started = Date.now()
      const result = await exec(entry, command, timeoutMs)
      return { ...result, durationMs: Date.now() - started }
    },
    async upload(host, password, localPath, remotePath) {
      const entry = await ensure(host, password)
      const sftp = await new Promise((resolve, reject) => {
        entry.client.sftp((err, sftpApi) => (err ? reject(new SshError(friendlySshError(err))) : resolve(sftpApi)))
      })
      const counter = { files: 0, bytes: 0 }
      try {
        await uploadEntry(sftp, localPath, remotePath, counter)
      } finally {
        try {
          sftp.end()
        } catch {
          /* 忽略 */
        }
      }
      return counter
    },
    async download(host, password, remotePath, localPath) {
      const entry = await ensure(host, password)
      const sftp = await new Promise((resolve, reject) => {
        entry.client.sftp((err, sftpApi) => (err ? reject(new SshError(friendlySshError(err))) : resolve(sftpApi)))
      })
      try {
        await fastGet(sftp, remotePath, localPath)
        return { ok: true }
      } finally {
        try {
          sftp.end()
        } catch {
          /* 忽略 */
        }
      }
    },
    async test(host, password) {
      const started = Date.now()
      try {
        const entry = await ensure(host, password)
        const result = await exec(entry, 'uname -a || ver', 12000)
        return { ok: true, banner: (result.stdout || result.stderr).trim().slice(0, 200), latencyMs: Date.now() - started }
      } catch (err) {
        return { ok: false, error: err && err.message ? err.message : String(err), latencyMs: Date.now() - started }
      }
    },
    async close(id) {
      return closeQuietly(String(id || ''), '手动关闭')
    },
    async reap(now = Date.now()) {
      const closed = []
      for (const [id, entry] of entries.entries()) {
        if (entry.state === 'ready' && now - entry.lastUsedAt > idleMs) {
          if (await closeQuietly(id, '空闲回收')) closed.push(id)
        }
      }
      return closed
    },
    status() {
      return Array.from(entries.values()).map((entry) => ({
        id: entry.id,
        state: entry.state,
        lastUsedAt: entry.lastUsedAt,
        lastError: entry.lastError,
      }))
    },
    async closeAll() {
      for (const id of Array.from(entries.keys())) await closeQuietly(id, '插件卸载')
    },
  }
}

export { friendlySshError, IDLE_MS, REAP_INTERVAL_MS }
