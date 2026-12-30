/**
 * Host 半区冒烟测试：假 ctx 装载插件，验证路由鉴权、主机/项目动作、
 * 部署编排（会话创建 → 指令 → deploy_report → 回合收尾）与 fail-closed。
 * 运行：node tests/smoke-host.mjs
 */

import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import plugin, { STATE_PATH, ACTION_PATH } from '../index.js'

const tempHome = mkdtempSync(path.join(tmpdir(), 'shanhai-host-host-'))
process.env.DSH_HOME = tempHome

const routes = new Map()
const toolSpecs = new Map()
const cleanups = []
const eventHandlers = new Map()

const controllerState = { seq: 0, created: [], prompts: [], canceled: [] }

const ctx = {
  get(name) {
    if (name === 'webServer') {
      return {
        register(route) {
          routes.set(route.path, route)
        },
      }
    }
    if (name === 'tools') {
      return {
        register(spec, options) {
          toolSpecs.set(spec.name, { spec, options })
          return () => toolSpecs.delete(spec.name)
        },
      }
    }
    if (name === 'connection') {
      return {
        admit({ headers }) {
          const kind = headers && headers['x-dsh-owner'] ? 'owner' : 'guest'
          return { peer: { principal: { kind } } }
        },
      }
    }
    if (name === 'sessionController') {
      return {
        create(input) {
          const id = `sess-${++controllerState.seq}`
          controllerState.created.push({ id, input })
          return Promise.resolve({ sessionId: id })
        },
        prompt(request) {
          controllerState.prompts.push(request)
          return Promise.resolve()
        },
        cancel(input) {
          controllerState.canceled.push(input)
          return Promise.resolve()
        },
        get(id) {
          return { id }
        },
      }
    }
    if (name === 'workspaceRegistry') {
      return {
        list() {
          return [{ id: 'ws-site', title: '官网项目', path: 'E:/work/site' }]
        },
      }
    }
    return undefined
  },
  effect(fn) {
    cleanups.push(fn())
  },
  on(name, handler) {
    eventHandlers.set(name, handler)
  },
}

plugin.apply(ctx)

function ok(value, label) {
  assert.ok(value, label)
  console.log(`  ok ${label}`)
}

function fakeReq(method, body, headers) {
  const payload = body === undefined ? Buffer.alloc(0) : Buffer.from(JSON.stringify(body))
  return {
    method,
    headers: headers || {},
    on(event, cb) {
      if (event === 'data') setImmediate(() => cb(payload))
      if (event === 'end') setImmediate(() => cb())
    },
  }
}

function fakeRes() {
  return {
    statusCode: null,
    headers: null,
    text: '',
    writeHead(code, headers) {
      this.statusCode = code
      this.headers = headers
    },
    end(text) {
      this.text = text || ''
    },
  }
}

async function getState(headers) {
  const route = routes.get(STATE_PATH)
  assert.ok(route, 'state 路由已注册')
  const response = await route.resource({ method: 'GET', headers: headers || {} })
  return { status: response.status, body: JSON.parse(await response.text()) }
}

async function postAction(body, headers) {
  const route = routes.get(ACTION_PATH)
  const res = fakeRes()
  await route.handler(fakeReq('POST', body, headers), res)
  return { status: res.statusCode, body: res.text ? JSON.parse(res.text) : null }
}

const OWNER = { 'x-dsh-owner': '1' }

console.log('[1] 路由与工具')

ok(routes.has(STATE_PATH) && routes.has(ACTION_PATH), '两条路由都注册了')
ok(
  ['host_profiles', 'host_exec', 'host_put', 'host_get', 'deploy_report'].every((name) => toolSpecs.has(name)),
  '五个 host_* / deploy_report 工具都注册了',
)

{
  const { status, body } = await getState(OWNER)
  assert.equal(status, 200)
  assert.equal(body.ok, true)
  assert.deepEqual(body.hosts, [])
  ok(true, 'owner 读取初始状态：0 台主机')
}

{
  const { status, body } = await getState({})
  assert.equal(status, 403)
  assert.equal(body.ok, false)
  ok(true, '非 owner 被拒（403）')
}

{
  const response = await routes.get(STATE_PATH).resource({ method: 'POST', headers: OWNER })
  assert.equal(response.status, 405)
  ok(true, 'state 路由拒绝 POST')
}

console.log('[2] 主机与项目动作')

{
  const { body } = await postAction(
    { action: 'host.save', host: { name: '生产服', host: '127.0.0.1', port: 1, user: 'root', password: 'secret1' } },
    OWNER,
  )
  assert.equal(body.ok, true)
  assert.ok(body.host.id)
  assert.equal(body.host.hasPassword, true)
  ok(true, '保存主机（端口用 1，连接必然快速失败）')
}

{
  const { body } = await postAction({ action: 'host.save', host: { name: '备用机', host: '127.0.0.1', port: 2, user: 'deploy' } }, OWNER)
  assert.equal(body.ok, true)
  const { body: state } = await getState(OWNER)
  assert.equal(state.hosts.length, 2)
  assert.ok(!JSON.stringify(state).includes('secret1'))
  assert.equal(state.defaultHostId, state.hosts[0].id)
  ok(true, '状态里只有脱敏档案，默认主机正确')
}

{
  const { body } = await postAction({ action: 'host.test', host: { id: (await getState(OWNER)).body.hosts[0].id } }, OWNER)
  assert.equal(body.ok, false)
  assert.match(body.error, /无法连接|认证失败|超时|驱动/)
  ok(true, 'host.test 对连不上的主机返回友好错误')
}

{
  const { body } = await postAction({ action: 'project.save', project: { name: '官网前端', hostId: 'no-such-host', localRoot: 'E:/work/site', remoteRoot: '/opt/site' } }, OWNER)
  assert.equal(body.ok, false)
  assert.match(body.error, /已保存的主机/)
  ok(true, '项目必须挂在已保存的主机上')
}

let deployProjectId = null
{
  const hostId = (await getState(OWNER)).body.hosts[0].id
  const { body } = await postAction(
    { action: 'project.save', project: { name: '官网前端', hostId, localRoot: 'E:/work/site', remoteRoot: '/opt/site', notes: 'nginx 静态站点' } },
    OWNER,
  )
  assert.equal(body.ok, true)
  deployProjectId = body.project.id
  ok(true, '保存项目（本地根目录 = 工作区路径）')
}

{
  const { body } = await postAction({ action: 'host.test', host: { name: '', host: '', user: '' } }, OWNER)
  assert.equal(body.ok, false)
  ok(true, 'host.test 表单校验失败返回原因')
}

console.log('[3] 部署编排')

{
  // 本地根目录不是工作区时拒绝
  const hostId = (await getState(OWNER)).body.hosts[0].id
  const { body: saved } = await postAction(
    { action: 'project.save', project: { name: '异目录项目', hostId, localRoot: 'E:/not-a-workspace', remoteRoot: '/opt/x' } },
    OWNER,
  )
  const { body } = await postAction({ action: 'project.deploy', id: saved.project.id }, OWNER)
  assert.equal(body.ok, false)
  assert.match(body.error, /工作区/)
  ok(true, '根目录不是 DSH 工作区时拒绝部署')
}

{
  const { body } = await postAction({ action: 'project.deploy', id: deployProjectId }, OWNER)
  assert.equal(body.ok, true)
  assert.equal(body.deployment.status, 'running')
  assert.equal(controllerState.created.length, 1)
  assert.equal(controllerState.created[0].input.workspaceId, 'ws-site')
  const prompt = controllerState.prompts[0]
  assert.ok(prompt.content[0].text.includes('官网前端'))
  assert.ok(prompt.content[0].text.includes('E:/work/site'))
  assert.ok(prompt.content[0].text.includes('host_put'))
  assert.ok(prompt.content[0].text.includes('deploy_report'))
  ok(true, '部署创建工作区会话并下发完整指令')
}

{
  const { status, body } = await postAction({ action: 'project.deploy', id: deployProjectId }, OWNER)
  assert.equal(body.ok, false)
  assert.equal(status, 409)
  assert.match(body.error, /进行中/)
  ok(true, '同一项目重复部署被拒（409）')
}

{
  const { body } = await getState(OWNER)
  const running = body.deployments.find((d) => d.status === 'running')
  assert.ok(running, '存在 running 部署记录')
  ok(true, '部署记录进入 running 状态')
}

{
  // deploy_report 工具：部署会话可用，成功上报后记录收敛
  const sessionId = controllerState.created[0].id
  const report = toolSpecs.get('deploy_report')
  assert.ok(report.options.when({ agent: { id: sessionId } }), '部署会话满足 when 条件')
  assert.equal(report.options.when({ agent: { id: 'other-session' } }), false, '普通会话不满足 when')
  const value = await report.spec.execute({ status: 'success', summary: '前后端都已重启，curl 200', evidence: ['上传 14 个文件', 'curl / 200'] }, { agent: { id: sessionId } })
  assert.equal(value.ok, true)
  const { body } = await getState(OWNER)
  const record = body.deployments.find((d) => d.id === (body.deployments.find((d) => d.status === 'succeeded') || {}).id)
  assert.ok(record && record.summary.includes('curl 200'))
  ok(true, 'deploy_report 上报成功并落记录')
}

{
  // 回合收尾兜底：新的部署，回合 completed 但未上报 → 推断成功
  const { body } = await postAction({ action: 'project.deploy', id: deployProjectId }, OWNER)
  assert.equal(body.ok, true)
  const sessionId = controllerState.created[controllerState.created.length - 1].id
  const handler = eventHandlers.get('session/event')
  assert.ok(handler, '注册了会话事件监听')
  handler({ id: sessionId }, { type: 'turn/end', data: { reason: { kind: 'completed' } } })
  const { body: after } = await getState(OWNER)
  const record = after.deployments.filter((d) => d.projectId === deployProjectId)[0]
  assert.equal(record.status, 'succeeded')
  assert.equal(record.inferred, true)
  ok(true, '回合 completed 且未上报时推断为成功')
}

{
  // 回合错误 → failed
  const { body } = await postAction({ action: 'project.deploy', id: deployProjectId }, OWNER)
  assert.equal(body.ok, true)
  const sessionId = controllerState.created[controllerState.created.length - 1].id
  eventHandlers.get('session/event')({ id: sessionId }, { type: 'turn/end', data: { reason: { kind: 'error', failure: { message: 'SSH 连不上' } } } })
  const { body: after } = await getState(OWNER)
  const record = after.deployments.filter((d) => d.projectId === deployProjectId)[0]
  assert.equal(record.status, 'failed')
  assert.match(record.summary, /SSH 连不上/)
  ok(true, '回合 error 时部署标记失败')
}

{
  // 取消部署
  const { body } = await postAction({ action: 'project.deploy', id: deployProjectId }, OWNER)
  assert.equal(body.ok, true)
  const running = (await getState(OWNER)).body.deployments.find((d) => d.status === 'running')
  const { body: cancelResult } = await postAction({ action: 'deploy.cancel', id: running.id }, OWNER)
  assert.equal(cancelResult.ok, true)
  assert.equal(controllerState.canceled.length, 1)
  const record = (await getState(OWNER)).body.deployments.find((d) => d.id === running.id)
  assert.equal(record.status, 'interrupted')
  ok(true, '手动取消部署并中断会话')
}

{
  // running 中不能删项目
  await postAction({ action: 'project.deploy', id: deployProjectId }, OWNER)
  const { status } = await postAction({ action: 'project.delete', id: deployProjectId }, OWNER)
  assert.equal(status, 409)
  const running = (await getState(OWNER)).body.deployments.find((d) => d.status === 'running')
  await postAction({ action: 'deploy.cancel', id: running.id }, OWNER)
  ok(true, '部署进行中的项目不能删除')
}

console.log('[4] 会话工具（连接失败路径）')

{
  await assert.rejects(
    () => toolSpecs.get('host_exec').spec.execute({ command: 'ls /' }, { agent: { id: 'sess-x' } }),
    /无法连接|认证失败|超时|驱动|主机/,
  )
  ok(true, 'host_exec 连不上主机时给出友好错误')
}

{
  await assert.rejects(
    () => toolSpecs.get('host_exec').spec.execute({ command: '' }, { agent: { id: 'sess-x' } }),
    /命令不能为空/,
  )
  ok(true, 'host_exec 空命令被拒')
}

{
  await assert.rejects(
    () => toolSpecs.get('host_put').spec.execute({ local_path: 'E:/x', remote_path: '/y' }, { agent: { id: 'sess-x' } }),
    /无法连接|认证失败|超时|驱动|主机/,
  )
  ok(true, 'host_put 连不上主机时给出友好错误')
}

{
  const value = await toolSpecs.get('host_profiles').spec.execute({}, { agent: { id: 'sess-x' } })
  assert.ok(value.text.includes('生产服'))
  assert.ok(value.text.includes('备用机'))
  ok(true, 'host_profiles 无参数列出全部主机')
}

console.log('[5] 鉴权 fail-closed')

{
  const routes2 = new Map()
  const cleanups2 = []
  const ctx2 = {
    get(name) {
      if (name === 'webServer') return { register: (route) => routes2.set(route.path, route) }
      return undefined
    },
    effect(fn) {
      cleanups2.push(fn())
    },
    on() {},
  }
  plugin.apply(ctx2)
  const response = await routes2.get(STATE_PATH).resource({ method: 'GET', headers: {} })
  assert.equal(response.status, 503)
  const body = JSON.parse(await response.text())
  assert.match(body.error, /鉴权服务尚未就绪/)
  ok(true, 'connection 服务缺失时接口按拒绝处理（fail-closed）')
  for (const cleanup of cleanups2.splice(0)) {
    try {
      await cleanup()
    } catch {
      /* 忽略 */
    }
  }
}

console.log('[6] 删除与收尾')

{
  const hosts = (await getState(OWNER)).body.hosts
  const { body } = await postAction({ action: 'host.delete', id: hosts[0].id }, OWNER)
  assert.equal(body.ok, true)
  const after = (await getState(OWNER)).body
  assert.equal(after.hosts.length, hosts.length - 1)
  assert.equal(after.projects.length, 0, '级联删除项目')
  ok(true, '删除主机级联删除项目')
}

for (const cleanup of cleanups.splice(0)) {
  try {
    await cleanup()
  } catch {
    /* 忽略 */
  }
}

rmSync(tempHome, { recursive: true, force: true })
console.log('\nsmoke-host 全部通过')
