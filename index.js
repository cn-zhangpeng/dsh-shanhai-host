/**
 * 山海主机管理 —— Host 半区。
 *
 * 职责：
 *   - 主机档案：SSH 地址/账号/密码（AES-256-GCM 加密）存 %DSH_HOME%/shanhai-host/data.json
 *   - SSH 长连接管理：按主机缓存、指纹变更重建、空闲回收（lib/ssh.js）
 *   - 会话工具：host_profiles（列出/切换工作主机）、host_exec（远端命令）、
 *     host_put（上传文件/目录）、host_get（下载文件）
 *   - 部署编排：项目绑定「本地根目录 ↔ 远端目录」，点开始部署后创建工作区会话、
 *     下发部署指令，Agent 扫描根目录、构建、上传、重启服务并验证；
 *     deploy_report 工具上报结果，回合结束时兜底收尾
 *   - HTTP 接口：/api/shanhai-host/state 与 /action，只对 owner 连接开放
 */

import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'
import { createStore, StoreError, validateHostInput, FIELD_LIMITS } from './lib/store.js'
import { createSshManager, friendlySshError } from './lib/ssh.js'
import { decryptSecret, encryptSecret, ensureSecretKey } from './lib/secret.js'

export const name = 'dsh-shanhai-host'

/** webServer/tools/sessionController/workspaceRegistry 为依赖；permissionPresets 可选。 */
export const inject = ['webServer', 'tools', 'sessionController', 'workspaceRegistry']

export const STATE_PATH = '/api/shanhai-host/state'
export const ACTION_PATH = '/api/shanhai-host/action'

const BODY_LIMIT_BYTES = 512 * 1024
const EXEC_DEFAULT_TIMEOUT_MS = 30000
const EXEC_MAX_TIMEOUT_MS = 120000
const EXEC_MAX_COMMAND_CHARS = 8000
const RESULT_TEXT_BUDGET = 20000

class ApiError extends Error {
  constructor(status, message) {
    super(message)
    this.name = 'ApiError'
    this.status = status
  }
}

function json(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  })
}

function sendJson(res, payload, status = 200) {
  const text = JSON.stringify(payload)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(text),
  })
  res.end(text)
}

function readBody(req, maxBytes = BODY_LIMIT_BYTES) {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks = []
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > maxBytes) {
        req.destroy()
        reject(new ApiError(413, '请求体过大'))
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

function resolveDshHome(env = process.env, homeDir = homedir()) {
  const raw = env.DSH_HOME
  if (!raw) return path.join(homeDir, '.dsh')
  if (raw === '~') return homeDir
  if (raw.startsWith('~/') || raw.startsWith('~\\')) return path.join(homeDir, raw.slice(2))
  return raw
}

export function hostDirectory(env = process.env, homeDir = homedir()) {
  return path.join(resolveDshHome(env, homeDir), 'shanhai-host')
}

export function dataFile(env, homeDir) {
  return path.join(hostDirectory(env, homeDir), 'data.json')
}

export function secretKeyFile(env, homeDir) {
  return path.join(hostDirectory(env, homeDir), 'secret.key')
}

function clampText(value, max) {
  const text = typeof value === 'string' ? value : value === null || value === undefined ? '' : String(value)
  return text.length <= max ? text : `${text.slice(0, max)}…`
}

const normalizePath = (value) => String(value || '').replace(/[\\/]+$/, '').replace(/\\/g, '/').toLowerCase()

function formatTime(ms) {
  if (!Number.isFinite(ms)) return '—'
  const date = new Date(ms)
  const pad = (v) => String(v).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/** 远端命令结果整理成给模型/用户看的文本。 */
function execToText(command, result) {
  const lines = [`$ ${command}`, `退出码 ${result.code} · ${result.durationMs}ms`]
  if (result.stdout && result.stdout.trim()) lines.push(result.stdout.trimEnd())
  if (result.stderr && result.stderr.trim()) lines.push(`[stderr]\n${result.stderr.trimEnd()}`)
  let text = lines.join('\n')
  if (text.length > RESULT_TEXT_BUDGET) text = `${text.slice(0, RESULT_TEXT_BUDGET)}…（结果过长已截断）`
  return text
}

export function apply(ctx) {
  const web = ctx.get('webServer')
  if (!web) {
    console.warn('[shanhai-host] webServer 服务不可用，主机管理未启动')
    return
  }

  const log = console
  const store = createStore(dataFile(), {
    encryptSecret: (text) => encryptSecret(secretKey, text),
    decryptSecret: (blob) => decryptSecret(secretKey, blob),
    log,
  })
  const ssh = createSshManager({ log })
  const getRegistry = () => ctx.get('workspaceRegistry')
  /** 会话 → 工作主机 id（host_profiles 切换或部署会话绑定）。 */
  const activeHostBySession = new Map()
  /** 部署会话 → 部署记录 id。 */
  const deployBySession = new Map()
  /** 工作区快照：{ id, title, path }。 */
  const workspaceList = []
  let workspaceSyncedAt = 0
  let secretKey = null
  let stampSeq = 0
  let stampValue = 'init'

  function touch() {
    stampSeq += 1
    stampValue = `${Date.now().toString(36)}-${stampSeq.toString(36)}`
  }

  const boot = (async () => {
    await mkdir(hostDirectory(), { recursive: true })
    secretKey = await ensureSecretKey(secretKeyFile())
    await store.load()
    await refreshWorkspaces(true)
    touch()
  })()

  // ---------- 工作区同步（部署项目按路径匹配工作区） ----------

  const WORKSPACE_SYNC_THROTTLE_MS = 5000

  /** 兼容新旧工作区结构：0.2 直接带 path，0.4 起路径在默认环境的资源里。 */
  function workspacePathOf(registry, item) {
    if (typeof item.path === 'string' && item.path) return item.path
    if (typeof item.cwd === 'string' && item.cwd) return item.cwd
    const environments = registry && registry.environments
    const envId = item.defaultEnvironmentId
    if (environments && envId !== undefined && envId !== null && typeof environments.mainDirectory === 'function') {
      try {
        const dir = environments.mainDirectory(envId)
        return typeof dir === 'string' ? dir : ''
      } catch {
        return ''
      }
    }
    return ''
  }

  async function refreshWorkspaces(force = false) {
    const registry = getRegistry()
    if (!registry || typeof registry.list !== 'function') return
    if (!force && Date.now() - workspaceSyncedAt < WORKSPACE_SYNC_THROTTLE_MS) return
    try {
      const raw = await registry.list()
      const list = Array.isArray(raw) ? raw : raw && Array.isArray(raw.workspaces) ? raw.workspaces : []
      workspaceList.length = 0
      for (const item of list) {
        if (!item || typeof item !== 'object') continue
        const wsPath = workspacePathOf(registry, item)
        const id = item.id !== undefined && item.id !== null && item.id !== '' ? String(item.id) : wsPath ? `path:${wsPath}` : ''
        if (!id) continue
        workspaceList.push({
          id,
          title: typeof item.title === 'string' && item.title ? item.title : wsPath || id,
          path: wsPath,
        })
      }
      workspaceSyncedAt = Date.now()
    } catch (err) {
      log.warn('[shanhai-host] 读取工作区失败：', err && err.message)
    }
  }

  function findWorkspaceByPath(target) {
    const want = normalizePath(target)
    if (!want) return null
    return workspaceList.find((ws) => ws.path && normalizePath(ws.path) === want) || null
  }

  // ---------- 主机解析与会话绑定 ----------

  function requireHost(idOrName, fallbackSessionId) {
    let stored = idOrName ? store.getHost(idOrName) || store.hostByName(idOrName) : null
    if (!stored && fallbackSessionId) stored = store.getHost(activeHostBySession.get(fallbackSessionId) || '')
    if (!stored && !idOrName) stored = store.getHost(store.defaultHostId() || '')
    if (!stored) {
      throw new ApiError(
        404,
        idOrName
          ? `没有找到主机「${idOrName}」，可以用 host_profiles 查看现有主机`
          : '还没有可用主机：先用 host_profiles 切换，或在主机管理里新建并设为默认',
      )
    }
    return stored
  }

  function describeHostsText() {
    const hosts = store.listPublicHosts()
    if (hosts.length === 0) {
      return '还没有保存的主机。在侧边栏「主机管理」新建主机后，再用 host_profiles 切换。'
    }
    const sshStatus = new Map(ssh.status().map((item) => [item.id, item]))
    const lines = hosts.map((host, index) => {
      const state = sshStatus.get(host.id)
      const stateText = state && state.state === 'ready' ? '已连接' : state && state.state === 'error' ? `连接异常：${state.lastError}` : '未连接'
      const marks = host.id === store.defaultHostId() ? ' · 默认' : ''
      const projectCount = store.projectsOfHost(host.id).length
      return `${index + 1}. ${host.name} [id=${host.id}] ${host.user}@${host.host}:${host.port} · 项目 ${projectCount} 个 · ${stateText}${marks}`
    })
    return `共 ${hosts.length} 台主机：\n${lines.join('\n')}`
  }

  // ---------- 会话工具 ----------

  async function toolSelectHost(sessionId, args) {
    const identifier = String((args && (args.id || args.name)) || '').trim()
    if (!identifier) {
      const active = store.getHost(activeHostBySession.get(sessionId) || '')
      const head = active
        ? `当前会话工作主机：${active.name}（${active.user}@${active.host}:${active.port}）`
        : '当前会话还没有选择主机（操作时会落到默认主机）。'
      return { text: `${head}\n${describeHostsText()}` }
    }
    const candidate = store.getHost(identifier) || store.hostByName(identifier)
    if (!candidate) {
      throw new ApiError(404, `没有找到主机「${identifier}」，可以用 host_profiles 查看现有主机`)
    }
    const probe = await ssh.test(candidate, store.secretOf(candidate.id))
    if (!probe.ok) throw new ApiError(502, `连接主机「${candidate.name}」失败：${probe.error}`)
    activeHostBySession.set(sessionId, candidate.id)
    return {
      text: [
        `工作主机已切换：${candidate.name}（${candidate.user}@${candidate.host}:${candidate.port}）`,
        probe.banner ? `系统信息：${probe.banner}` : '',
        `连接耗时 ${probe.latencyMs}ms；之后的 host_exec / host_put / host_get 都作用在这台主机上。`,
      ].filter(Boolean).join('\n'),
    }
  }

  async function toolHostExec(sessionId, args) {
    const command = String((args && args.command) || '').trim()
    if (!command) throw new ApiError(400, '命令不能为空')
    if (command.length > EXEC_MAX_COMMAND_CHARS) throw new ApiError(400, `命令超过 ${EXEC_MAX_COMMAND_CHARS} 字符上限`)
    const timeoutMs = Math.min(Math.max(Math.floor(Number(args && args.timeout_ms)) || EXEC_DEFAULT_TIMEOUT_MS, 1000), EXEC_MAX_TIMEOUT_MS)
    const stored = await requireHost('')
    const result = await ssh.exec(stored, store.secretOf(stored.id), command, timeoutMs)
    return { text: execToText(command, result) }
  }

  function validatePathArg(value, label) {
    const text = String(value || '').trim()
    if (!text) throw new ApiError(400, `${label}不能为空`)
    if (text.length > FIELD_LIMITS.localRoot) throw new ApiError(400, `${label}过长`)
    if (/[\u0000-\u001f]/.test(text)) throw new ApiError(400, `${label}含有非法控制字符`)
    return text
  }

  async function toolHostPut(sessionId, args) {
    const localPath = validatePathArg(args && args.local_path, '本地路径')
    const remotePath = validatePathArg(args && args.remote_path, '远端路径')
    const stored = await requireHost('')
    const counter = await ssh.upload(stored, store.secretOf(stored.id), localPath, remotePath)
    return {
      text: `已上传 ${counter.files} 个文件（共 ${counter.bytes} 字节）：${localPath} → ${stored.user}@${stored.host}:${remotePath}`,
    }
  }

  async function toolHostGet(sessionId, args) {
    const remotePath = validatePathArg(args && args.remote_path, '远端路径')
    const localPath = validatePathArg(args && args.local_path, '本地路径')
    const stored = await requireHost('')
    await ssh.download(stored, store.secretOf(stored.id), remotePath, localPath)
    return { text: `已下载：${stored.user}@${stored.host}:${remotePath} → ${localPath}` }
  }

  function sessionTool(execute) {
    return async (args, exec) => execute((exec && exec.agent && exec.agent.id) || '', args)
  }

  // ---------- 部署编排 ----------

  function buildDeployPrompt(project, host) {
    return [
      `你正在执行「主机管理」的部署任务：项目「${project.name}」 → 主机「${host.name}」（${host.user}@${host.host}:${host.port}）`,
      `项目根目录：${project.localRoot}（也是当前会话的工作区，可直接用文件工具扫描）`,
      `远端目标目录：${project.remoteRoot}`,
      '',
      '执行要求：',
      '1. 先扫描根目录内容，识别其中包含的服务（前端 / 后端 / 静态站点等）与各自的构建、运行方式（package.json 脚本、docker-compose、systemd/pm2/nginx 等），先给出简短部署计划再动手。',
      '2. 按服务逐个部署：需要构建的在本地完成构建；用 host_put 把产物或目录上传到远端目标目录；用 host_exec 在远端执行安装依赖、重启服务等命令（按项目实际方式选择 docker / systemctl / pm2 / nginx）。',
      '3. 全部服务部署完成后做验证（如 systemctl status、pm2 list、curl 对应端口），确认服务可用。',
      '4. 结束时调用 deploy_report 上报（status = success | failed | blocked，summary 一句话结论，evidence 列出关键步骤与验证结果）。',
      '',
      '注意事项：host_exec 在目标主机上执行真实命令；对 rm -rf、systemctl stop、docker down 等破坏性操作要谨慎，更新已有服务前先确认远端目录结构，避免误删数据或配置。',
      project.notes ? `项目备注：${project.notes}` : '',
    ].filter(Boolean).join('\n')
  }

  async function applyPreset(sessionId) {
    const presets = ctx.get('permissionPresets')
    const controller = ctx.get('sessionController')
    if (!presets || !controller) return
    const sessions = ctx.get('sessions')
    let session = null
    for (let attempt = 0; attempt < 15 && !session; attempt += 1) {
      session =
        sessions && typeof sessions.get === 'function'
          ? sessions.get(sessionId)
          : controller.get
            ? controller.get(sessionId)
            : null
      if (!session) await new Promise((resolve) => setTimeout(resolve, 100))
    }
    if (!session) return
    try {
      const catalog = await presets.catalog()
      const options = Array.isArray(catalog && catalog.options) ? catalog.options : []
      const keyOf = (option) => (typeof option === 'string' ? option : option && (option.value || option.name))
      const preferred = options.find((option) => keyOf(option) === 'danger-full-access')
      const presetName = preferred ? keyOf(preferred) : null
      if (presetName) await presets.set(session, presetName)
    } catch (err) {
      log.warn('[shanhai-host] 应用权限预设失败：', err && err.message)
    }
  }

  async function sendPrompt(sessionId, text) {
    const controller = ctx.get('sessionController')
    await controller.prompt(
      { requestId: randomUUID(), sessionId, mode: 'queue', content: [{ type: 'text', text }] },
      new AbortController().signal,
    )
  }

  async function startDeploy(projectId) {
    await refreshWorkspaces()
    const project = store.getProject(projectId)
    if (!project) throw new ApiError(404, '项目不存在')
    const host = store.getHost(project.hostId)
    if (!host) throw new ApiError(400, `项目「${project.name}」所属主机已被删除，请先重新绑定主机`)
    const running = store.deploymentsOfProject(project.id).find((record) => record.status === 'running')
    if (running) {
      throw new ApiError(409, `项目「${project.name}」已有部署在进行中（${formatTime(running.startedAt)} 开始），等它结束或先取消`)
    }
    const ws = findWorkspaceByPath(project.localRoot)
    if (!ws) {
      throw new ApiError(400, `本地根目录 ${project.localRoot} 还不是 DSH 工作区，无法启动部署会话（先在 DSH 里打开该目录为工作区）`)
    }
    const controller = ctx.get('sessionController')
    if (!controller || typeof controller.create !== 'function' || typeof controller.prompt !== 'function') {
      throw new ApiError(400, 'sessionController 服务不可用，无法启动部署')
    }
    const deploy = store.appendDeployment({
      id: randomUUID(),
      projectId: project.id,
      hostId: host.id,
      sessionId: null,
      status: 'running',
      startedAt: Date.now(),
      endedAt: null,
      summary: '',
      evidence: [],
      inferred: false,
    })
    let sessionId = null
    let createError = null
    try {
      const created = await controller.create({ workspaceId: ws.id })
      sessionId = created && created.sessionId
    } catch (err) {
      createError = err
    }
    if (!sessionId) {
      const message = createError && createError.message ? createError.message : '会话创建返回为空'
      store.updateDeployment(deploy.id, { status: 'failed', endedAt: Date.now(), summary: `创建部署会话失败：${message}` })
      throw new ApiError(502, `创建部署会话失败：${message}`)
    }
    deploy.sessionId = sessionId
    deployBySession.set(sessionId, deploy.id)
    activeHostBySession.set(sessionId, host.id)
    await applyPreset(sessionId)
    try {
      await sendPrompt(sessionId, buildDeployPrompt(project, host))
    } catch (err) {
      deployBySession.delete(sessionId)
      activeHostBySession.delete(sessionId)
      const message = err && err.message ? err.message : String(err)
      store.updateDeployment(deploy.id, { status: 'interrupted', endedAt: Date.now(), summary: `发送部署指令失败：${message}` })
      throw new ApiError(502, `发送部署指令失败：${message}`)
    }
    touch()
    return { ok: true, deployment: deploy }
  }

  function finalizeDeployOnTurnEnd(sessionId, reason) {
    const deployId = deployBySession.get(sessionId)
    if (!deployId) return
    deployBySession.delete(sessionId)
    activeHostBySession.delete(sessionId)
    const record = store.getDeployment(deployId)
    if (!record || record.status !== 'running') return
    const kind = reason && typeof reason === 'object' ? reason.kind : ''
    if (kind === 'completed') {
      store.updateDeployment(deployId, {
        status: 'succeeded',
        endedAt: Date.now(),
        summary: record.summary || '未上报，按回合完成推断为成功',
        inferred: true,
      })
    } else if (kind === 'blocked') {
      store.updateDeployment(deployId, { status: 'interrupted', endedAt: Date.now(), summary: '回合阻塞，等待处理' })
    } else if (kind === 'error') {
      const failure = reason && typeof reason === 'object' ? reason.error || reason.failure : null
      const info = failure && typeof failure === 'object' && failure.info && typeof failure.info === 'object' ? failure.info : {}
      const codeText = String(info.code || (failure && failure.code) || '')
      const messageText = String((failure && failure.message) || info.message || '')
      store.updateDeployment(deployId, { status: 'failed', endedAt: Date.now(), summary: `执行出错：${codeText} ${messageText}`.trim() })
    } else {
      const abortCause =
        reason && typeof reason === 'object'
          ? reason.reason !== undefined
            ? reason.reason
            : reason.aborted && reason.aborted.reason
          : undefined
      const text = kind === 'aborted' ? (abortCause === 'user' ? '被用户中止' : '回合被中止') : `回合结束（${String(kind || '未知')}），部署未完成`
      store.updateDeployment(deployId, { status: 'interrupted', endedAt: Date.now(), summary: text })
    }
    touch()
  }

  function onSessionEvent(session, event) {
    if (!session || !event || event.type !== 'turn/end' || !session.id) return
    if (!deployBySession.has(session.id)) return
    finalizeDeployOnTurnEnd(session.id, event.data && event.data.reason)
  }

  async function toolDeployReport(sessionId, args) {
    const deployId = deployBySession.get(sessionId)
    if (!deployId) throw new ApiError(400, '当前会话没有进行中的部署任务，无法上报')
    const record = store.getDeployment(deployId)
    if (!record || record.status !== 'running') throw new ApiError(400, '部署任务已结束，不能重复上报')
    const status = String((args && args.status) || '')
    if (!['success', 'failed', 'blocked'].includes(status)) {
      throw new ApiError(400, 'status 必须是 success / failed / blocked')
    }
    const summary = clampText(String((args && args.summary) || '').trim(), FIELD_LIMITS.summary)
    const evidence = Array.isArray(args && args.evidence)
      ? args.evidence.map((item) => clampText(typeof item === 'string' ? item : '', 500)).filter(Boolean).slice(0, 10)
      : []
    const mapped = status === 'success' ? 'succeeded' : status === 'failed' ? 'failed' : 'interrupted'
    store.updateDeployment(deployId, {
      status: mapped,
      endedAt: Date.now(),
      summary: summary || (mapped === 'succeeded' ? '部署完成' : mapped === 'failed' ? '部署失败' : '等待人工处理'),
      evidence,
    })
    deployBySession.delete(sessionId)
    return { ok: true, status: mapped }
  }

  // ---------- HTTP ----------

  // Cordis 会按读取服务的上下文解析 connection.admit 内部对
  // connection.authentication 的访问；本插件自身的 inject 不含这两个服务，
  // 直接 ctx.get('connection') 会让 DSH 0.3/0.4 抛
  // "cannot get property connection.authentication without inject"。
  // 因此在一个声明了这两个依赖的子作用域里读取 connection。
  let authCtx
  if (typeof ctx.inject === 'function') {
    ctx.inject(['connection', 'connection.authentication'], (loginCtx) => {
      authCtx = loginCtx
      return () => {
        if (authCtx === loginCtx) authCtx = undefined
      }
    })
  }
  let connectionWarned = false
  function requireOwner(headers) {
    const connection = (authCtx ?? ctx).get('connection')
    if (!connection || typeof connection.admit !== 'function') {
      // 鉴权服务缺失（或尚未就绪）时一律拒绝：本插件能操作主机，宁可 503 也不能裸奔
      if (!connectionWarned) {
        connectionWarned = true
        log.warn('[shanhai-host] connection 服务不可用，HTTP 接口按拒绝处理（fail-closed）')
      }
      return { ok: false, status: 503, message: '鉴权服务尚未就绪，请稍后重试' }
    }
    try {
      const admission = connection.admit({ headers })
      const principal = admission && admission.peer && admission.peer.principal
      if (principal && principal.kind === 'owner') return { ok: true }
      return { ok: false, status: 403, message: '需要授权访问' }
    } catch (err) {
      log.warn('[shanhai-host] 连接鉴权失败，已拒绝请求：', err && err.message)
      return { ok: false, status: 403, message: '需要授权访问' }
    }
  }

  async function statePayload() {
    await refreshWorkspaces()
    const presets = ctx.get('permissionPresets')
    let presetOptions = []
    let defaultPreset = ''
    if (presets && typeof presets.catalog === 'function') {
      try {
        const catalog = await presets.catalog()
        const options = Array.isArray(catalog && catalog.options) ? catalog.options : []
        presetOptions = options
          .map((option) => {
            if (typeof option === 'string') return { name: option, title: option }
            const key = option && (option.value || option.name) ? String(option.value || option.name) : ''
            const title = option && (option.name || option.title || option.value) ? String(option.name || option.title || option.value) : key
            return { name: key, title }
          })
          .filter((item) => item.name)
        const preferred = presetOptions.find((item) => item.name === 'danger-full-access')
        defaultPreset = preferred ? preferred.name : presetOptions[0] ? presetOptions[0].name : ''
      } catch {
        /* 权限预设读取失败不阻塞状态 */
      }
    }
    return {
      ok: true,
      stamp: stampValue,
      serverTime: Date.now(),
      hosts: store.listPublicHosts(),
      projects: store.allProjects(),
      deployments: store.allDeployments(),
      defaultHostId: store.defaultHostId(),
      sshStatus: ssh.status(),
      workspaces: workspaceList.map((ws) => ({ id: ws.id, title: ws.title, path: ws.path })),
      presets: presetOptions,
      defaultPreset,
    }
  }

  async function handleAction(body) {
    const action = body && typeof body.action === 'string' ? body.action : ''
    if (!action) throw new ApiError(400, '缺少 action')

    if (action === 'host.save') {
      const input = body.host && typeof body.host === 'object' ? body.host : {}
      const partial = Boolean(input.id)
      const existing = partial ? store.getHost(String(input.id)) : null
      if (partial && !existing) throw new ApiError(404, '主机不存在')
      const fields = validateHostInput(input, { partial, existing })
      const stored = store.upsertHost(existing ? { ...fields, id: existing.id } : fields)
      await ssh.close(stored.id) // 指纹已变，下次操作自动按新配置重连
      touch()
      await store.flush()
      return { ok: true, host: store.publicHost(stored) }
    }

    if (action === 'host.delete') {
      const stored = await requireHost(String(body.id || ''))
      store.removeHost(stored.id)
      await ssh.close(stored.id)
      for (const [sessionId, hostId] of Array.from(activeHostBySession.entries())) {
        if (hostId === stored.id) activeHostBySession.delete(sessionId)
      }
      touch()
      await store.flush()
      return { ok: true }
    }

    if (action === 'host.test') {
      const input = body.host && typeof body.host === 'object' ? body.host : {}
      const partial = Boolean(input.id)
      const existing = partial ? store.getHost(String(input.id)) : null
      if (partial && !existing) throw new ApiError(404, '主机不存在')
      let candidate
      if (partial && !input.name && !input.host && !input.user && input.password === undefined) {
        candidate = { ...store.publicHost(existing), passwordEnc: existing.passwordEnc }
      } else {
        const fields = validateHostInput(input, { partial, existing })
        const password = fields.password !== undefined ? fields.password : store.secretOf(existing.id)
        candidate = { id: existing ? existing.id : 'test', ...fields, passwordEnc: '', password }
      }
      const result = await ssh.test(candidate, candidate.password !== undefined ? candidate.password : store.secretOf(candidate.id))
      touch()
      return result.ok ? { ok: true, banner: result.banner, latencyMs: result.latencyMs } : { ok: false, error: result.error, latencyMs: result.latencyMs }
    }

    if (action === 'host.default') {
      store.setDefaultHost(String(body.id || ''))
      touch()
      await store.flush()
      return { ok: true, defaultHostId: store.defaultHostId() }
    }

    if (action === 'host.connect') {
      const stored = await requireHost(String(body.id || ''))
      const result = await ssh.test(stored, store.secretOf(stored.id))
      touch()
      return result.ok ? { ok: true, banner: result.banner, latencyMs: result.latencyMs } : { ok: false, error: result.error }
    }

    if (action === 'host.disconnect') {
      await ssh.close(String(body.id || ''))
      touch()
      return { ok: true }
    }

    if (action === 'project.save') {
      const input = body.project && typeof body.project === 'object' ? body.project : {}
      const partial = Boolean(input.id)
      const existing = partial ? store.getProject(String(input.id)) : null
      if (partial && !existing) throw new ApiError(404, '项目不存在')
      const name = clampText(input.name ?? existing?.name ?? '', FIELD_LIMITS.name).trim()
      if (!name) throw new ApiError(400, '项目名称不能为空')
      const hostId = String(input.hostId ?? existing?.hostId ?? '')
      if (!store.getHost(hostId)) throw new ApiError(400, '项目必须挂在已保存的主机上')
      const localRoot = clampText(input.localRoot ?? existing?.localRoot ?? '', FIELD_LIMITS.localRoot).trim()
      if (!localRoot) throw new ApiError(400, '本地根目录不能为空')
      const remoteRoot = clampText(input.remoteRoot ?? existing?.remoteRoot ?? '', FIELD_LIMITS.remoteRoot).trim()
      if (!remoteRoot) throw new ApiError(400, '远端目标目录不能为空')
      const notes = clampText(input.notes ?? existing?.notes ?? '', FIELD_LIMITS.notes)
      const stored = store.upsertProject({ id: existing ? existing.id : undefined, hostId, name, localRoot, remoteRoot, notes })
      touch()
      await store.flush()
      return { ok: true, project: stored }
    }

    if (action === 'project.delete') {
      const project = store.getProject(String(body.id || ''))
      if (!project) throw new ApiError(404, '项目不存在')
      const running = store.deploymentsOfProject(project.id).find((record) => record.status === 'running')
      if (running) throw new ApiError(409, '该项目有部署在进行中，请先取消或等它结束')
      store.removeProject(project.id)
      touch()
      await store.flush()
      return { ok: true }
    }

    if (action === 'project.deploy') {
      const result = await startDeploy(String(body.id || ''))
      return result
    }

    if (action === 'deploy.cancel') {
      const record = store.getDeployment(String(body.id || ''))
      if (!record) throw new ApiError(404, '部署记录不存在')
      if (record.status !== 'running') throw new ApiError(409, '部署已结束，不能取消')
      const controller = ctx.get('sessionController')
      if (controller && record.sessionId && typeof controller.cancel === 'function') {
        try {
          await controller.cancel({ sessionId: record.sessionId })
        } catch (err) {
          log.warn('[shanhai-host] 取消部署会话失败：', err && err.message)
        }
      }
      store.updateDeployment(record.id, { status: 'interrupted', endedAt: Date.now(), summary: record.summary || '已手动取消' })
      deployBySession.delete(record.sessionId)
      activeHostBySession.delete(record.sessionId)
      touch()
      return { ok: true }
    }

    throw new ApiError(400, `未知操作：${action}`)
  }

  // ---------- 注册 ----------

  ctx.effect(() =>
    web.register({
      kind: 'exact',
      path: STATE_PATH,
      resource: async (request) => {
        if (request.method !== 'GET' && request.method !== 'HEAD') {
          return json({ ok: false, error: '仅支持 GET' }, 405)
        }
        const auth = requireOwner(request.headers)
        if (!auth.ok) return json({ ok: false, error: auth.message }, auth.status)
        try {
          await boot
          return json(await statePayload())
        } catch (err) {
          log.warn('[shanhai-host] 读取状态失败：', err && err.message)
          return json({ ok: false, error: '读取主机管理状态失败' }, 500)
        }
      },
    }),
  )

  ctx.effect(() =>
    web.register({
      kind: 'exact',
      path: ACTION_PATH,
      handler: async (req, res) => {
        const method = (req.method || 'GET').toUpperCase()
        if (method !== 'POST') {
          res.writeHead(405, { allow: 'POST' })
          res.end('Method Not Allowed')
          return
        }
        const auth = requireOwner(req.headers)
        if (!auth.ok) {
          sendJson(res, { ok: false, error: auth.message }, auth.status)
          return
        }
        let body
        try {
          body = JSON.parse(await readBody(req))
        } catch (err) {
          if (err instanceof ApiError) {
            sendJson(res, { ok: false, error: err.message }, err.status)
            return
          }
          sendJson(res, { ok: false, error: '请求体不是合法 JSON' }, 400)
          return
        }
        try {
          await boot
          sendJson(res, await handleAction(body))
        } catch (err) {
          if (err instanceof ApiError || err instanceof StoreError) {
            sendJson(res, { ok: false, error: err.message }, err.status || 400)
            return
          }
          log.warn('[shanhai-host] 操作失败：', err)
          sendJson(res, { ok: false, error: err && err.message ? err.message : String(err) }, 500)
        }
      },
    }),
  )

  ctx.effect(() => {
    const tools = ctx.get('tools')
    if (!tools) {
      log.warn('[shanhai-host] tools 服务不可用，host_* 会话工具未注册')
      return () => {}
    }
    const disposables = []
    const add = tools.register.bind(tools)
    const toolOutput = {
      schema: {
        type: 'object',
        properties: { text: { type: 'string' } },
        required: ['text'],
        additionalProperties: false,
      },
      render: (_args, value) => [{ type: 'text', text: (value && value.text) || '' }],
    }

    disposables.push(
      add({
        name: 'host_profiles',
        description:
          '查看已保存的 SSH 主机并把某台设为当前会话的工作主机。不带参数列出全部主机与当前选择；带 id 或 name 则切换并立刻验证连通性。主机在侧边栏「主机管理」维护。',
        parameters: {
          type: 'object',
          properties: {
            id: { type: 'string', description: '要切换到的主机 id（列表里带出的）' },
            name: { type: 'string', description: '或按主机名称切换，与 id 二选一' },
          },
          additionalProperties: false,
        },
        output: toolOutput,
        execute: sessionTool(toolSelectHost),
      }),
    )

    disposables.push(
      add({
        name: 'host_exec',
        description:
          '在当前工作主机上执行一条 shell 命令，返回退出码、stdout 与 stderr。用于远端安装依赖、重启服务、查看状态等。命令真实生效，破坏性操作（rm -rf、systemctl stop 等）先与用户确认。',
        parameters: {
          type: 'object',
          properties: {
            command: { type: 'string', description: '要在主机上执行的 shell 命令' },
            timeout_ms: { type: 'number', description: '可选：超时毫秒数（1000-120000，默认 30000）' },
          },
          required: ['command'],
          additionalProperties: false,
        },
        output: toolOutput,
        execute: sessionTool(toolHostExec),
      }),
    )

    disposables.push(
      add({
        name: 'host_put',
        description:
          '把本地文件或整个目录递归上传到当前工作主机的远端路径（SFTP，自动创建远端目录）。用于上传构建产物、配置文件等。',
        parameters: {
          type: 'object',
          properties: {
            local_path: { type: 'string', description: '本地文件或目录路径' },
            remote_path: { type: 'string', description: '远端目标路径（文件或目录）' },
          },
          required: ['local_path', 'remote_path'],
          additionalProperties: false,
        },
        output: toolOutput,
        execute: sessionTool(toolHostPut),
      }),
    )

    disposables.push(
      add({
        name: 'host_get',
        description: '从当前工作主机下载一个文件到本地路径（SFTP）。用于取回日志、配置等。',
        parameters: {
          type: 'object',
          properties: {
            remote_path: { type: 'string', description: '远端文件路径' },
            local_path: { type: 'string', description: '本地保存路径' },
          },
          required: ['remote_path', 'local_path'],
          additionalProperties: false,
        },
        output: toolOutput,
        execute: sessionTool(toolHostGet),
      }),
    )

    disposables.push(
      add({
        name: 'deploy_report',
        description:
          '主机管理部署任务的收尾上报工具（可选）。部署会话结束时上报 status = success | failed | blocked、一句话 summary 与可选 evidence；不调用也可以，主机管理会按回合结束推断结果。仅部署任务创建的会话可用。',
        parameters: {
          type: 'object',
          properties: {
            status: {
              type: 'string',
              enum: ['success', 'failed', 'blocked'],
              description: 'success=部署完成且验证通过；failed=部署失败；blocked=需要用户补充信息或人工介入',
            },
            summary: { type: 'string', description: '一句话结论，建议填写' },
            evidence: {
              type: 'array',
              items: { type: 'string' },
              maxItems: 10,
              description: '可选：关键步骤与验证结果（上传的文件数、服务重启结果、curl 验证输出等）',
            },
          },
          required: ['status'],
          additionalProperties: false,
        },
        output: {
          schema: {
            type: 'object',
            properties: { ok: { type: 'boolean' }, status: { type: 'string' } },
            additionalProperties: false,
          },
          render: (_args, value) => [{ type: 'text', text: value && value.ok ? `已上报部署结果：${value.status}` : '上报失败' }],
        },
        execute: sessionTool(toolDeployReport),
      }, {
        when: (context) => Boolean(context && context.agent && context.agent.id && deployBySession.has(context.agent.id)),
      }),
    )

    return () => {
      for (const dispose of disposables) {
        try {
          dispose()
        } catch {
          /* 注销失败不影响关闭流程 */
        }
      }
    }
  })

  ctx.effect(() => {
    const off = ctx.on('session/event', onSessionEvent)
    return () => {
      try {
        off()
      } catch {
        /* 忽略 */
      }
    }
  })

  ctx.effect(() => {
    let timer = null
    let stopped = false
    boot.then(() => {
      if (!stopped) {
        timer = setInterval(() => {
          ssh.reap().catch((err) => log.warn('[shanhai-host] 回收空闲 SSH 连接失败：', err && err.message))
        }, ssh.REAP_INTERVAL_MS)
      }
    })
    return async () => {
      stopped = true
      if (timer) clearInterval(timer)
      await ssh.closeAll().catch(() => {})
      await store.dispose().catch(() => {})
    }
  })
}

export default { name, inject, apply }
