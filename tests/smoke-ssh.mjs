/**
 * SSH 真机 E2E：对一台真实 sshd 验证 test / exec / 上传目录 / 下载。
 *
 * 需要环境变量（缺省时跳过）：
 *   TEST_SSH_HOST  默认 127.0.0.1
 *   TEST_SSH_PORT  如 14522
 *   TEST_SSH_USER  如 deploy
 *   TEST_SSH_KEY   私钥文件路径（对应的公钥需已加到主机的 authorized_keys）
 *
 * 运行：node tests/smoke-ssh.mjs
 */

import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createSshManager } from '../lib/ssh.js'

const host = process.env.TEST_SSH_HOST
const port = Number(process.env.TEST_SSH_PORT)
const user = process.env.TEST_SSH_USER
const keyPath = process.env.TEST_SSH_KEY

if (!port || !user || !keyPath) {
  console.log('未提供 TEST_SSH_PORT / TEST_SSH_USER / TEST_SSH_KEY，跳过 SSH 真机 E2E')
  process.exit(0)
}

const manager = createSshManager({ log: console })
const profile = { id: 'e2e', name: 'e2e', host: host || '127.0.0.1', port, user, passwordEnc: '', keyPath }
const workDir = mkdtempSync(path.join(tmpdir(), 'shanhai-ssh-e2e-'))

let passed = 0
async function step(label, fn) {
  await fn()
  passed += 1
  console.log(`  ok ${label}`)
}

console.log(`[SSH] ${profile.user}@${profile.host}:${profile.port}`)

await step('test：握手 + uname', async () => {
  const result = await manager.test(profile, '')
  assert.equal(result.ok, true, result.error || '连接失败')
  assert.ok(result.banner, '拿到系统信息')
  console.log(`    ${result.banner}`)
})

await step('exec：echo / whoami / 退出码', async () => {
  const ok1 = await manager.exec(profile, '', "echo hello-from-e2e && whoami", 15000)
  assert.equal(ok1.code, 0)
  assert.ok(ok1.stdout.includes('hello-from-e2e'))
  assert.ok(ok1.stdout.includes(user))
  const bad = await manager.exec(profile, '', 'exit 7', 15000)
  assert.equal(bad.code, 7)
})

let remoteBase = ''
await step('远端基目录：取 $HOME', async () => {
  const home = await manager.exec(profile, '', 'echo $HOME', 15000)
  remoteBase = home.stdout.trim().replace(/\/$/, '')
  assert.ok(remoteBase, '拿到远端家目录')
})

await step('upload：嵌套目录递归上传', async () => {
  const localDir = path.join(workDir, 'dist')
  mkdirSync(path.join(localDir, 'assets'), { recursive: true })
  writeFileSync(path.join(localDir, 'index.html'), '<h1>e2e</h1>', 'utf8')
  writeFileSync(path.join(localDir, 'assets', 'app.js'), 'console.log(1)', 'utf8')
  const counter = await manager.upload(profile, '', localDir, `${remoteBase}/e2e-dist`)
  assert.equal(counter.files, 2)
  assert.ok(counter.bytes > 0)
  const check = await manager.exec(profile, '', `find ${remoteBase}/e2e-dist -type f | wc -l`, 15000)
  assert.equal(check.stdout.trim(), '2', '远端文件数量正确')
})

await step('download：取回文件内容一致', async () => {
  const localBack = path.join(workDir, 'index-back.html')
  await manager.download(profile, '', `${remoteBase}/e2e-dist/index.html`, localBack)
  assert.equal(readFileSync(localBack, 'utf8'), '<h1>e2e</h1>')
})

await step('closeAll', async () => {
  await manager.exec(profile, '', `rm -rf ${remoteBase}/e2e-dist`, 15000)
  await manager.closeAll()
})

console.log(`\nsmoke-ssh 全部通过（${passed} 项）`)
rmSync(workDir, { recursive: true, force: true })
