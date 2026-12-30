/**
 * lib 层纯逻辑冒烟测试：凭据加密、主机/项目/部署存储、SSH 错误文案。
 * 运行：node tests/smoke-lib.mjs
 */

import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, rmSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { decryptSecret, encryptSecret, ensureSecretKey } from '../lib/secret.js'
import {
  createStore,
  validateHostInput,
  StoreError,
  DEPLOY_HISTORY_CAP,
} from '../lib/store.js'
import { friendlySshError } from '../lib/ssh.js'

let passed = 0
async function check(label, fn) {
  await fn()
  passed += 1
  console.log(`  ok ${label}`)
}

const tmpDir = mkdtempSync(path.join(tmpdir(), 'shanhai-host-test-'))

console.log('[1] 凭据加密')

await check('密钥生成与复用', async () => {
  const keyFile = path.join(tmpDir, 'secret.key')
  const key1 = await ensureSecretKey(keyFile)
  const key2 = await ensureSecretKey(keyFile)
  assert.equal(key1.toString('hex'), key2.toString('hex'))
})

await check('加解密往返 + 换密钥报错', async () => {
  const keyA = await ensureSecretKey(path.join(tmpDir, 'kA.key'))
  const keyB = await ensureSecretKey(path.join(tmpDir, 'kB.key'))
  const blob = encryptSecret(keyA, 'ssh-pass-中文')
  assert.ok(blob.startsWith('enc1.'))
  assert.equal(decryptSecret(keyA, blob), 'ssh-pass-中文')
  assert.throws(() => decryptSecret(keyB, blob), /不匹配/)
  assert.equal(decryptSecret(keyB, 'plain-pass'), 'plain-pass')
})

console.log('[2] 主机表单与存储')

await check('主机表单校验', async () => {
  assert.throws(() => validateHostInput({ name: '', host: 'h', user: 'u' }), /主机名称不能为空/)
  assert.throws(() => validateHostInput({ name: 'x', host: '', user: 'u' }), /主机地址不能为空/)
  assert.throws(() => validateHostInput({ name: 'x', host: 'h', user: '' }), /用户名不能为空/)
  const fields = validateHostInput({ name: 'x', host: 'h', user: 'u' })
  assert.equal(fields.port, 22)
})

await check('主机存储：加密落盘、默认补位、级联删除项目', async () => {
  const file = path.join(tmpDir, 'data.json')
  const key = await ensureSecretKey(path.join(tmpDir, 'k-store.key'))
  const store = createStore(file, {
    encryptSecret: (text) => encryptSecret(key, text),
    decryptSecret: (blob) => decryptSecret(key, blob),
  })
  await store.load()
  const host1 = store.upsertHost(validateHostInput({ name: '生产服', host: '1.2.3.4', user: 'root', password: 'secret1' }))
  const host2 = store.upsertHost(validateHostInput({ name: '备用机', host: '5.6.7.8', user: 'deploy' }))
  assert.equal(store.defaultHostId(), host1.id)
  assert.equal(store.secretOf(host1.id), 'secret1')
  store.upsertProject({ hostId: host1.id, name: '官网前端', localRoot: 'E:/work/site', remoteRoot: '/opt/site', notes: '' })
  assert.equal(store.allProjects().length, 1)
  // 未提供 password 的更新沿用旧密码
  store.upsertHost(validateHostInput({ name: '生产服改名', host: '1.2.3.4', user: 'root' }, { partial: true, existing: store.getHost(host1.id) }))
  assert.equal(store.secretOf(host1.id), 'secret1')
  for (const item of store.listPublicHosts()) {
    assert.ok(!('passwordEnc' in item) && !('password' in item))
    assert.equal(typeof item.hasPassword, 'boolean')
  }
  await store.flush()
  const raw = readFileSync(file, 'utf8')
  assert.ok(!raw.includes('secret1'))
  assert.ok(raw.includes('passwordEnc'))
  store.removeHost(host2.id)
  assert.equal(store.defaultHostId(), host1.id)
  store.removeHost(host1.id)
  assert.equal(store.allProjects().length, 0, '删除主机级联删除项目')
  await store.dispose()
})

await check('损坏数据备份 + 重启中断收敛', async () => {
  const file = path.join(tmpDir, 'broken.json')
  const key = await ensureSecretKey(path.join(tmpDir, 'k-broken.key'))
  writeFileSync(file, '{ bad', 'utf8')
  const quiet = { warn: () => {} }
  const store1 = createStore(file, { encryptSecret: (t) => encryptSecret(key, t), decryptSecret: (b) => decryptSecret(key, b), log: quiet })
  await store1.load()
  assert.equal(store1.allHosts().length, 0)
  assert.equal(readdirSync(tmpDir).filter((name) => name.startsWith('broken.broken-')).length, 1)
  await store1.dispose()
  // 上次异常退出留下的 running 部署，启动时收敛为 interrupted
  const file2 = path.join(tmpDir, 'running.json')
  const store2 = createStore(file2, { encryptSecret: (t) => encryptSecret(key, t), decryptSecret: (b) => decryptSecret(key, b), log: quiet })
  await store2.load()
  const host = store2.upsertHost(validateHostInput({ name: 'h', host: '1.1.1.1', user: 'u' }))
  const project = store2.upsertProject({ hostId: host.id, name: 'p', localRoot: 'E:/x', remoteRoot: '/x', notes: '' })
  store2.appendDeployment({ id: 'd1', projectId: project.id, hostId: host.id, sessionId: null, status: 'running', startedAt: Date.now(), endedAt: null, summary: '', evidence: [] })
  await store2.dispose()
  const store3 = createStore(file2, { encryptSecret: (t) => encryptSecret(key, t), decryptSecret: (b) => decryptSecret(key, b), log: quiet })
  await store3.load()
  assert.equal(store3.allDeployments()[0].status, 'interrupted')
  await store3.dispose()
})

await check('部署记录滚动容量', async () => {
  const file = path.join(tmpDir, 'cap.json')
  const key = await ensureSecretKey(path.join(tmpDir, 'k-cap.key'))
  const store = createStore(file, { encryptSecret: (t) => encryptSecret(key, t), decryptSecret: (b) => decryptSecret(key, b), log: { warn: () => {} } })
  await store.load()
  const host = store.upsertHost(validateHostInput({ name: 'h', host: '1.1.1.1', user: 'u' }))
  const project = store.upsertProject({ hostId: host.id, name: 'p', localRoot: 'E:/x', remoteRoot: '/x', notes: '' })
  for (let i = 0; i < DEPLOY_HISTORY_CAP + 10; i += 1) {
    store.appendDeployment({ id: `d${i}`, projectId: project.id, hostId: host.id, sessionId: null, status: 'succeeded', startedAt: i, endedAt: i, summary: String(i), evidence: [] })
  }
  assert.equal(store.allDeployments().length, DEPLOY_HISTORY_CAP)
  assert.equal(store.allDeployments()[0].summary, String(69), '最新的还在')
  assert.equal(store.allDeployments().at(-1).summary, String(10), '最旧的被丢弃')
  await store.dispose()
})

console.log('[3] SSH 错误文案')

await check('友好错误映射', async () => {
  assert.match(friendlySshError(new Error('All configured authentication methods failed')), /认证失败/)
  assert.match(friendlySshError(new Error('connect ECONNREFUSED 1.2.3.4:22')), /无法连接主机/)
  assert.match(friendlySshError({ message: 'Cannot find module ssh2' }), /驱动未安装/)
  assert.equal(friendlySshError('某错误'), '某错误')
})

console.log(`\nsmoke-lib 全部通过（${passed} 项）`)
rmSync(tmpDir, { recursive: true, force: true })
