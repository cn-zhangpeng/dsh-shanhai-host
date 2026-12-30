/**
 * 主机 / 项目 / 部署记录存储（%DSH_HOME%/shanhai-host/data.json）。
 *
 * hosts 里密码单独加密成 passwordEnc。部署记录滚动保留最近 DEPLOY_HISTORY_CAP 条。
 * 每次变更立即原子落盘（临时文件 + rename）；文件损坏时备份原件后从空开始。
 */

import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import path from 'node:path'

export const STORE_VERSION = 1

export const FIELD_LIMITS = {
  name: 80,
  host: 255,
  user: 100,
  password: 400,
  keyPath: 500,
  localRoot: 500,
  remoteRoot: 500,
  notes: 500,
  summary: 800,
}

export const DEPLOY_HISTORY_CAP = 60

export const DEPLOY_STATUSES = ['running', 'succeeded', 'failed', 'interrupted']

export class StoreError extends Error {
  constructor(message) {
    super(message)
    this.name = 'StoreError'
  }
}

function clampText(value, max) {
  const text = typeof value === 'string' ? value : value === null || value === undefined ? '' : String(value)
  return text.length <= max ? text : `${text.slice(0, max)}…`
}

function clampInt(value, fallback, floor, cap) {
  const n = Math.floor(Number(value))
  if (!Number.isFinite(n)) return fallback
  return Math.min(Math.max(n, floor), cap)
}

function safePath(value) {
  const text = clampText(value, FIELD_LIMITS.remoteRoot).trim()
  if (!text) return ''
  if (/[\u0000-\u001f]/.test(text)) throw new StoreError('路径含有非法控制字符')
  return text
}

/** 校验并整理来自界面/API 的主机表单。password 为 undefined 表示沿用原密码。 */
export function validateHostInput(input, { partial = false, existing = null } = {}) {
  const data = input && typeof input === 'object' ? input : {}
  const base = partial ? existing || {} : {}
  const name = clampText(data.name ?? base.name ?? '', FIELD_LIMITS.name).trim()
  if (!name) throw new StoreError('主机名称不能为空')
  const host = clampText(data.host ?? base.host ?? '', FIELD_LIMITS.host).trim()
  if (!host) throw new StoreError('主机地址不能为空')
  const user = clampText(data.user ?? base.user ?? '', FIELD_LIMITS.user).trim()
  if (!user) throw new StoreError('用户名不能为空')
  let password
  if (!partial || data.password !== undefined) {
    password = data.password === null || data.password === undefined ? '' : clampText(data.password, FIELD_LIMITS.password)
  }
  const keyPath = safePath(data.keyPath !== undefined ? data.keyPath : base.keyPath)
  return {
    name,
    host,
    port: clampInt(data.port ?? base.port, 22, 1, 65535),
    user,
    ...(password !== undefined ? { password } : {}),
    keyPath,
  }
}

/** 读盘用的宽松整理：坏条目返回 null。 */
export function normalizeStoredHost(raw) {
  if (!raw || typeof raw !== 'object' || typeof raw.id !== 'string' || !raw.id) return null
  const host = {
    id: raw.id,
    name: clampText(raw.name || '未命名主机', FIELD_LIMITS.name),
    host: clampText(raw.host || '', FIELD_LIMITS.host),
    port: clampInt(raw.port, 22, 1, 65535),
    user: clampText(raw.user || '', FIELD_LIMITS.user),
    passwordEnc: clampText(raw.passwordEnc || '', 2000),
    keyPath: clampText(raw.keyPath || '', FIELD_LIMITS.keyPath),
    createdAt: Number.isFinite(raw.createdAt) ? raw.createdAt : Date.now(),
    updatedAt: Number.isFinite(raw.updatedAt) ? raw.updatedAt : Date.now(),
  }
  return host.host ? host : null
}

export function normalizeStoredProject(raw) {
  if (!raw || typeof raw !== 'object' || typeof raw.id !== 'string' || !raw.id) return null
  const project = {
    id: raw.id,
    hostId: typeof raw.hostId === 'string' ? raw.hostId : '',
    name: clampText(raw.name || '未命名项目', FIELD_LIMITS.name),
    localRoot: clampText(raw.localRoot || '', FIELD_LIMITS.localRoot),
    remoteRoot: clampText(raw.remoteRoot || '', FIELD_LIMITS.remoteRoot),
    notes: clampText(raw.notes || '', FIELD_LIMITS.notes),
    createdAt: Number.isFinite(raw.createdAt) ? raw.createdAt : Date.now(),
    updatedAt: Number.isFinite(raw.updatedAt) ? raw.updatedAt : Date.now(),
  }
  return project.hostId && project.localRoot && project.remoteRoot ? project : null
}

export function normalizeStoredDeployment(raw) {
  if (!raw || typeof raw !== 'object' || typeof raw.id !== 'string' || !raw.id) return null
  return {
    id: raw.id,
    projectId: typeof raw.projectId === 'string' ? raw.projectId : '',
    hostId: typeof raw.hostId === 'string' ? raw.hostId : '',
    sessionId: typeof raw.sessionId === 'string' ? raw.sessionId : null,
    status: DEPLOY_STATUSES.includes(raw.status) ? raw.status : 'interrupted',
    startedAt: Number.isFinite(raw.startedAt) ? raw.startedAt : Date.now(),
    endedAt: Number.isFinite(raw.endedAt) ? raw.endedAt : null,
    summary: clampText(raw.summary || '', FIELD_LIMITS.summary),
    evidence: Array.isArray(raw.evidence)
      ? raw.evidence.map((item) => clampText(typeof item === 'string' ? item : '', 500)).filter(Boolean).slice(0, 10)
      : [],
    inferred: Boolean(raw.inferred),
  }
}

/** 创建存储实例：hosts / projects / deployments 三个集合 + 默认主机。 */
export function createStore(file, { encryptSecret, decryptSecret, log = console } = {}) {
  const hosts = new Map()
  const projects = new Map()
  const deployments = new Map()
  let defaultHostId = null
  let closed = false
  let saveChain = Promise.resolve()

  /** 原子落盘；Windows 上目标文件被杀毒/索引器短暂锁定时 rename 会 EPERM，重试几次。 */
  async function atomicWrite(tmp, target, body) {
    for (let attempt = 0; attempt < 4; attempt += 1) {
      try {
        await writeFile(tmp, body, 'utf8')
        await rename(tmp, target)
        return
      } catch (err) {
        if (attempt === 3) throw err
        await new Promise((resolve) => setTimeout(resolve, 60 * (attempt + 1)))
      }
    }
  }

  function persist() {
    if (closed) return saveChain
    const body = JSON.stringify(
      {
        version: STORE_VERSION,
        savedAt: new Date().toISOString(),
        defaultHostId,
        hosts: Array.from(hosts.values()),
        projects: Array.from(projects.values()),
        deployments: Array.from(deployments.values()),
      },
      null,
      2,
    )
    saveChain = saveChain
      .then(async () => {
        await mkdir(path.dirname(file), { recursive: true })
        await atomicWrite(`${file}.tmp`, file, body)
      })
      .catch((err) => {
        log.warn?.('[shanhai-host] 保存数据失败：', err && err.message)
      })
    return saveChain
  }

  async function backupBroken(text) {
    try {
      const dir = path.dirname(file)
      await mkdir(dir, { recursive: true })
      const stamp = new Date().toISOString().replace(/[:.]/g, '-')
      const target = path.join(dir, `${path.basename(file, '.json')}.broken-${stamp}.json`)
      await writeFile(target, text, 'utf8')
      log.warn?.(`[shanhai-host] 数据文件无法解析，已备份到 ${target}`)
    } catch (err) {
      log.warn?.('[shanhai-host] 备份损坏数据失败：', err && err.message)
    }
  }

  return {
    async load() {
      let text = ''
      try {
        text = await readFile(file, 'utf8')
      } catch (err) {
        if (err && err.code !== 'ENOENT') log.warn?.('[shanhai-host] 读取数据失败：', err && err.message)
        return
      }
      let parsed
      try {
        parsed = JSON.parse(text)
      } catch {
        await backupBroken(text)
        await persist()
        return
      }
      for (const raw of Array.isArray(parsed?.hosts) ? parsed.hosts : []) {
        const host = normalizeStoredHost(raw)
        if (host) hosts.set(host.id, host)
        else log.warn?.('[shanhai-host] 丢弃一条无法识别的主机记录')
      }
      for (const raw of Array.isArray(parsed?.projects) ? parsed.projects : []) {
        const project = normalizeStoredProject(raw)
        if (project && hosts.has(project.hostId)) projects.set(project.id, project)
        else log.warn?.('[shanhai-host] 丢弃一条无法识别的项目记录（主机缺失或字段不完整）')
      }
      for (const raw of Array.isArray(parsed?.deployments) ? parsed.deployments : []) {
        const record = normalizeStoredDeployment(raw)
        if (record && projects.has(record.projectId)) deployments.set(record.id, record)
      }
      // 启动时把上次进程中断留下的 running 记录标记为中断
      for (const record of deployments.values()) {
        if (record.status === 'running') {
          record.status = 'interrupted'
          record.endedAt = Date.now()
          record.summary = record.summary || 'DSH 重启，部署被中断'
        }
      }
      const wanted = typeof parsed?.defaultHostId === 'string' ? parsed.defaultHostId : null
      defaultHostId = wanted && hosts.has(wanted) ? wanted : hosts.keys().next().value || null
    },
    allHosts() {
      return Array.from(hosts.values())
    },
    getHost(id) {
      return id ? hosts.get(String(id)) : undefined
    },
    hostByName(name) {
      const text = String(name || '').trim().toLowerCase()
      if (!text) return undefined
      return hosts.get(text) || Array.from(hosts.values()).find((item) => item.name.toLowerCase() === text)
    },
    defaultHostId() {
      return defaultHostId
    },
    upsertHost(fields) {
      const now = Date.now()
      const existing = fields.id ? hosts.get(fields.id) : undefined
      const id = existing ? existing.id : randomUUID()
      const passwordEnc =
        fields.password !== undefined ? encryptSecret(fields.password) : existing ? existing.passwordEnc : ''
      const host = {
        id,
        name: fields.name,
        host: fields.host,
        port: fields.port,
        user: fields.user,
        passwordEnc,
        keyPath: fields.keyPath || '',
        createdAt: existing ? existing.createdAt : now,
        updatedAt: now,
      }
      hosts.set(id, host)
      if (!defaultHostId) defaultHostId = id
      persist()
      return host
    },
    removeHost(id) {
      const key = String(id || '')
      if (!hosts.delete(key)) return false
      for (const [projectId, project] of Array.from(projects.entries())) {
        if (project.hostId === key) projects.delete(projectId)
      }
      if (defaultHostId === key) defaultHostId = hosts.keys().next().value || null
      persist()
      return true
    },
    setDefaultHost(id) {
      const key = String(id || '')
      if (!hosts.has(key)) throw new StoreError('主机不存在')
      defaultHostId = key
      persist()
      return key
    },
    secretOf(hostId) {
      const host = hosts.get(String(hostId || ''))
      if (!host) throw new StoreError('主机不存在')
      return decryptSecret(host.passwordEnc)
    },
    publicHost(host) {
      return {
        id: host.id,
        name: host.name,
        host: host.host,
        port: host.port,
        user: host.user,
        keyPath: host.keyPath,
        hasPassword: Boolean(host.passwordEnc),
        createdAt: host.createdAt,
        updatedAt: host.updatedAt,
      }
    },
    listPublicHosts() {
      return Array.from(hosts.values()).map((host) => this.publicHost(host))
    },
    allProjects() {
      return Array.from(projects.values())
    },
    getProject(id) {
      return id ? projects.get(String(id)) : undefined
    },
    upsertProject(fields) {
      const now = Date.now()
      const existing = fields.id ? projects.get(fields.id) : undefined
      const id = existing ? existing.id : randomUUID()
      const project = {
        id,
        hostId: fields.hostId,
        name: fields.name,
        localRoot: fields.localRoot,
        remoteRoot: fields.remoteRoot,
        notes: fields.notes || '',
        createdAt: existing ? existing.createdAt : now,
        updatedAt: now,
      }
      projects.set(id, project)
      persist()
      return project
    },
    removeProject(id) {
      const key = String(id || '')
      if (!projects.delete(key)) return false
      for (const [deployId, record] of Array.from(deployments.entries())) {
        if (record.projectId === key) deployments.delete(deployId)
      }
      persist()
      return true
    },
    projectsOfHost(hostId) {
      return Array.from(projects.values()).filter((project) => project.hostId === String(hostId || ''))
    },
    /** 新增一条部署记录，超出容量时丢最旧的。 */
    appendDeployment(record) {
      deployments.set(record.id, record)
      if (deployments.size > DEPLOY_HISTORY_CAP) {
        const oldest = Array.from(deployments.values())
          .sort((a, b) => (a.startedAt || 0) - (b.startedAt || 0))
          .slice(0, deployments.size - DEPLOY_HISTORY_CAP)
        for (const item of oldest) deployments.delete(item.id)
      }
      persist()
      return record
    },
    getDeployment(id) {
      return id ? deployments.get(String(id)) : undefined
    },
    updateDeployment(id, patch) {
      const record = deployments.get(String(id || ''))
      if (!record) return undefined
      Object.assign(record, patch)
      persist()
      return record
    },
    allDeployments() {
      return Array.from(deployments.values()).sort((a, b) => (b.startedAt || 0) - (a.startedAt || 0))
    },
    deploymentsOfProject(projectId) {
      return this.allDeployments().filter((record) => record.projectId === String(projectId || ''))
    },
    runningDeployments() {
      return Array.from(deployments.values()).filter((record) => record.status === 'running')
    },
    async flush() {
      await persist()
    },
    async dispose() {
      await persist()
      closed = true
    },
  }
}
