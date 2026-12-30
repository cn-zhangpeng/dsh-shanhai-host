/**
 * 山海主机管理 —— Client 半区。
 *
 * - sidebar.panellist：侧边栏「主机管理」入口
 * - main：主机管理整页。左侧主机列表，右侧按所选主机分
 *   「概览 / 项目 / 部署历史 / 设置」四个标签页。
 *
 * 数据来自 Host 半区的 /api/shanhai-host/*：页面每 5 秒轮询一次状态，
 * 变更动作立即触发一次刷新；部署状态随轮询自动更新。
 */

window.__ModuleLoader__.load({
  id: 'dsh-shanhai-host',
  factory: (require) => {
    var module = { exports: {} }
    const React = require('react')
    const h = React.createElement

    const NS = 'dsh-shanhai-host'
    const SLOT_ID = 'shanhai-host'
    const STATE_URL = '/api/shanhai-host/state'
    const ACTION_URL = '/api/shanhai-host/action'
    const POLL_MS = 5000

    const zh = {
      'sidebar.label': '主机管理',
      'page.title': '主机管理',
      'page.subtitle': '保存 SSH 主机与项目（本地根目录 ↔ 远端目录），会话里的 host_* 工具走这里的主机；「开始部署」让 Agent 自动构建、上传、重启并验证。',
      'action.new_host': '新建主机',
      'action.new_project': '新建项目',
      'action.connect': '连接',
      'action.disconnect': '断开',
      'action.test': '测试',
      'action.make_default': '设为默认',
      'action.edit': '编辑',
      'action.delete': '删除',
      'action.save': '保存',
      'action.saving': '保存中…',
      'action.refresh': '刷新',
      'action.deploy': '开始部署',
      'action.deploying': '部署中…',
      'action.cancel_deploy': '取消部署',
      'action.close': '关闭',
      'action.cancel': '取消',
      'tab.overview': '概览',
      'tab.projects': '项目',
      'tab.deployments': '部署历史',
      'tab.settings': '设置',
      'dot.ready': '已连接',
      'dot.closed': '未连接',
      'dot.error': '连接异常',
      'dot.connecting': '连接中',
      'default.mark': '默认',
      'default.set': '已设为默认',
      'state.ready': '已连接',
      'state.error': '连接异常',
      'state.closed': '未连接',
      'state.connecting': '连接中',
      'empty.rail': '还没有主机',
      'empty.rail.hint': '点右上角「新建主机」保存第一台服务器。',
      'overview.host': '地址',
      'overview.user': '账户',
      'overview.keypath': '私钥路径',
      'overview.keypath.none': '（使用密码）',
      'overview.version': '系统信息',
      'overview.version.unknown': '（连接后可见）',
      'overview.projects': '项目数',
      'overview.pool_error': '最近错误',
      'project.host': '主机',
      'project.localroot': '本地根目录',
      'project.remoteroot': '远端目录',
      'project.notes': '备注',
      'project.none': '这台主机还没有项目，点「新建项目」添加。',
      'project.last_deploy': '最近部署',
      'deploy.status.running': '部署中',
      'deploy.status.succeeded': '成功',
      'deploy.status.failed': '失败',
      'deploy.status.interrupted': '中断',
      'deploy.history.none': '还没有部署记录。',
      'deploy.evidence': '证据',
      'deploy.duration': '耗时',
      'deploy.inferred': '未主动上报，按回合结束推断',
      'deploy.none': '（尚无部署）',
      'settings.info': '主机信息',
      'settings.info.hint': '主机地址、账户与凭据在「编辑」里修改；密码在本机加密存储，不进入会话与日志。',
      'settings.danger': '危险区',
      'settings.delete_hint': '删除主机会同时删除它名下的项目与部署记录，不影响主机本身。',
      'dialog.host.new_title': '新建主机',
      'dialog.host.edit_title': '编辑主机',
      'dialog.host.name': '主机名称',
      'dialog.host.name.placeholder': '例如：生产服务器',
      'dialog.host.host': '主机地址',
      'dialog.host.host.placeholder': '1.2.3.4 或 ssh.example.com',
      'dialog.host.port': '端口',
      'dialog.host.user': '用户名',
      'dialog.host.password': '密码',
      'dialog.host.password.edit_hint': '留空表示沿用已保存的密码；填了私钥路径则密码可不填',
      'dialog.host.keypath': '私钥路径（可选）',
      'dialog.host.keypath.placeholder': '例如：C:\\Users\\me\\.ssh\\id_ed25519',
      'dialog.host.test.ok': '连接成功：{banner}',
      'dialog.host.test.fail': '连接失败：{error}',
      'dialog.host.testing': '测试中…',
      'dialog.host.required': '请填写主机名称、地址和用户名',
      'dialog.project.new_title': '新建项目',
      'dialog.project.edit_title': '编辑项目',
      'dialog.project.name': '项目名称',
      'dialog.project.name.placeholder': '例如：官网前端',
      'dialog.project.localroot': '本地根目录（DSH 工作区）',
      'dialog.project.localroot.none': '还没有 DSH 工作区；先在 DSH 里打开项目目录。',
      'dialog.project.remoteroot': '远端目标目录',
      'dialog.project.remoteroot.placeholder': '例如：/opt/apps/website',
      'dialog.project.notes': '备注（可选）',
      'dialog.project.notes.placeholder': '服务构成、部署方式提示等',
      'dialog.project.required': '请填写项目名称、本地根目录和远端目录',
      'msg.load_error': '读取主机管理状态失败',
      'msg.action_error': '操作失败',
      'msg.host_saved': '主机已保存',
      'msg.host_deleted': '主机已删除',
      'msg.project_saved': '项目已保存',
      'msg.project_deleted': '项目已删除',
      'msg.connected': '连接已打开',
      'msg.disconnected': '连接已断开',
      'msg.tested': '测试通过',
      'msg.deploy_started': '部署已启动：Agent 正在执行，状态会自动更新',
      'msg.deploy_canceled': '部署已取消',
      'confirm.host.title': '删除主机',
      'confirm.host.message': '会同时删除它名下的项目与部署记录，无法恢复。',
      'confirm.project.title': '删除项目',
      'confirm.project.message': '项目的部署历史一并删除，无法恢复；不影响主机。'
    }

    const en = {
      'sidebar.label': 'Host manager',
      'page.title': 'Host manager',
      'page.subtitle': 'Save SSH hosts and projects (local root ↔ remote dir); the host_* session tools use these hosts. "Deploy" lets the agent build, upload, restart and verify automatically.',
      'action.new_host': 'New host',
      'action.new_project': 'New project',
      'action.connect': 'Connect',
      'action.disconnect': 'Disconnect',
      'action.test': 'Test',
      'action.make_default': 'Set as default',
      'action.edit': 'Edit',
      'action.delete': 'Delete',
      'action.save': 'Save',
      'action.saving': 'Saving…',
      'action.refresh': 'Refresh',
      'action.deploy': 'Deploy',
      'action.deploying': 'Deploying…',
      'action.cancel_deploy': 'Cancel deploy',
      'action.close': 'Close',
      'action.cancel': 'Cancel',
      'tab.overview': 'Overview',
      'tab.projects': 'Projects',
      'tab.deployments': 'Deploy history',
      'tab.settings': 'Settings',
      'dot.ready': 'Connected',
      'dot.closed': 'Disconnected',
      'dot.error': 'Connection error',
      'dot.connecting': 'Connecting',
      'default.mark': 'Default',
      'default.set': 'Default set',
      'state.ready': 'Connected',
      'state.error': 'Connection error',
      'state.closed': 'Disconnected',
      'state.connecting': 'Connecting',
      'empty.rail': 'No hosts yet',
      'empty.rail.hint': 'Click "New host" to save your first server.',
      'overview.host': 'Address',
      'overview.user': 'Account',
      'overview.keypath': 'Key path',
      'overview.keypath.none': '(password auth)',
      'overview.version': 'System',
      'overview.version.unknown': '(visible after connecting)',
      'overview.projects': 'Projects',
      'overview.pool_error': 'Recent error',
      'project.host': 'Host',
      'project.localroot': 'Local root',
      'project.remoteroot': 'Remote dir',
      'project.notes': 'Notes',
      'project.none': 'No projects on this host yet; click "New project" to add one.',
      'project.last_deploy': 'Last deploy',
      'deploy.status.running': 'Deploying',
      'deploy.status.succeeded': 'Succeeded',
      'deploy.status.failed': 'Failed',
      'deploy.status.interrupted': 'Interrupted',
      'deploy.history.none': 'No deployments yet.',
      'deploy.evidence': 'Evidence',
      'deploy.duration': 'Duration',
      'deploy.inferred': 'No explicit report; inferred from how the turn ended',
      'deploy.none': '(no deployments yet)',
      'settings.info': 'Host info',
      'settings.info.hint': 'Edit address and credentials via "Edit"; passwords are encrypted locally and never enter sessions or logs.',
      'settings.danger': 'Danger zone',
      'settings.delete_hint': 'Deleting a host also removes its projects and deploy history; the server itself is untouched.',
      'dialog.host.new_title': 'New host',
      'dialog.host.edit_title': 'Edit host',
      'dialog.host.name': 'Name',
      'dialog.host.name.placeholder': 'e.g. Production server',
      'dialog.host.host': 'Host',
      'dialog.host.host.placeholder': '1.2.3.4 or ssh.example.com',
      'dialog.host.port': 'Port',
      'dialog.host.user': 'User',
      'dialog.host.password': 'Password',
      'dialog.host.password.edit_hint': 'Leave blank to keep the saved password; optional when a key path is set',
      'dialog.host.keypath': 'Private key path (optional)',
      'dialog.host.keypath.placeholder': 'e.g. C:\\Users\\me\\.ssh\\id_ed25519',
      'dialog.host.test.ok': 'Connected: {banner}',
      'dialog.host.test.fail': 'Failed: {error}',
      'dialog.host.testing': 'Testing…',
      'dialog.host.required': 'Fill in the name, host and user first',
      'dialog.project.new_title': 'New project',
      'dialog.project.edit_title': 'Edit project',
      'dialog.project.name': 'Project name',
      'dialog.project.name.placeholder': 'e.g. Website frontend',
      'dialog.project.localroot': 'Local root (DSH workspace)',
      'dialog.project.localroot.none': 'No DSH workspaces yet; open the project folder in DSH first.',
      'dialog.project.remoteroot': 'Remote target dir',
      'dialog.project.remoteroot.placeholder': 'e.g. /opt/apps/website',
      'dialog.project.notes': 'Notes (optional)',
      'dialog.project.notes.placeholder': 'Services, deploy method hints, etc.',
      'dialog.project.required': 'Fill in the project name, local root and remote dir',
      'msg.load_error': 'Failed to load host manager state',
      'msg.action_error': 'Action failed',
      'msg.host_saved': 'Host saved',
      'msg.host_deleted': 'Host deleted',
      'msg.project_saved': 'Project saved',
      'msg.project_deleted': 'Project deleted',
      'msg.connected': 'Connected',
      'msg.disconnected': 'Disconnected',
      'msg.tested': 'Test passed',
      'msg.deploy_started': 'Deploy started: the agent is running, status updates automatically',
      'msg.deploy_canceled': 'Deploy canceled',
      'confirm.host.title': 'Delete host',
      'confirm.host.message': 'Its projects and deploy history will be removed too. This cannot be undone.',
      'confirm.project.title': 'Delete project',
      'confirm.project.message': 'Its deploy history is removed as well; the host is untouched.'
    }

    const CSS = `
.shh-page{box-sizing:border-box;width:100%;min-height:100%;max-width:1280px;margin:0 auto;padding:24px 26px 48px;color:var(--dsw-alias-label-primary,#1f2328);font-size:13px;line-height:1.55}
.shh-page *{box-sizing:border-box}
.shh-head{display:flex;align-items:center;gap:12px}
.shh-title{margin:0;font-size:20px;font-weight:650}
.shh-head-actions{margin-left:auto;display:flex;gap:8px}
.shh-sub{margin:8px 0 0;font-size:12px;color:var(--dsw-alias-label-secondary,#6b7280);max-width:680px}
.shh-msgbar{margin-top:14px;padding:7px 12px;border-radius:8px;font-size:12.5px;display:none}
.shh-msgbar--show{display:block}
.shh-msgbar--error{background:color-mix(in srgb,var(--dsw-alias-state-error-primary,#c83b3b) 9%,transparent);color:var(--dsw-alias-state-error-primary,#c83b3b)}
.shh-msgbar--ok{background:color-mix(in srgb,#2f9e6e 10%,transparent);color:#25855c}
.shh-body{display:grid;grid-template-columns:300px minmax(0,1fr);gap:16px;margin-top:18px;align-items:start}
.shh-rail{display:flex;flex-direction:column;gap:8px}
.shh-railcard{position:relative;text-align:left;width:100%;border:1px solid var(--dsw-alias-border-l1,#e3e6ec);background:var(--dsw-alias-bg-layer-1,#fff);border-radius:11px;padding:11px 12px;cursor:pointer;transition:border-color .15s,background .15s;font:inherit;color:inherit}
.shh-railcard:hover{background:var(--dsw-alias-bg-layer-2,#f3f5f8)}
.shh-railcard--active{border-color:color-mix(in srgb,var(--dsw-alias-brand-primary,#4f7cff) 55%,transparent);box-shadow:0 0 0 1px color-mix(in srgb,var(--dsw-alias-brand-primary,#4f7cff) 30%,transparent);background:color-mix(in srgb,var(--dsw-alias-brand-primary,#4f7cff) 5%,var(--dsw-alias-bg-layer-1,#fff))}
.shh-railcard-top{display:flex;align-items:center;gap:7px}
.shh-railcard-name{font-weight:600;font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0;flex:1}
.shh-railcard-sub{margin-top:5px;font-size:11.5px;color:var(--dsw-alias-label-secondary,#6b7280);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.shh-dot{flex:none;width:8px;height:8px;border-radius:50%;background:var(--dsw-alias-label-tertiary,#9aa3ad)}
.shh-dot--ready{background:#2f9e6e}
.shh-dot--error{background:var(--dsw-alias-state-error-primary,#c83b3b)}
.shh-dot--connecting{background:#d98324}
.shh-chip{flex:none;display:inline-flex;align-items:center;padding:0 7px;border-radius:6px;font-size:10.5px;line-height:1.7;border:1px solid var(--dsw-alias-border-l1,#e3e6ec);background:var(--dsw-alias-bg-layer-2,#f3f5f8);color:var(--dsw-alias-label-secondary,#6b7280);white-space:nowrap}
.shh-chip--accent{color:var(--dsw-alias-brand-primary,#4f7cff);border-color:color-mix(in srgb,var(--dsw-alias-brand-primary,#4f7cff) 35%,transparent);background:color-mix(in srgb,var(--dsw-alias-brand-primary,#4f7cff) 8%,transparent)}
.shh-star{flex:none;border:0;background:none;padding:2px;font-size:14px;line-height:1;cursor:pointer;color:var(--dsw-alias-label-tertiary,#9aa3ad)}
.shh-star--on{color:#e0a80f}
.shh-panel{border:1px solid var(--dsw-alias-border-l1,#e3e6ec);background:var(--dsw-alias-bg-layer-1,#fff);border-radius:13px;overflow:hidden}
.shh-panel-head{display:flex;align-items:center;gap:10px;padding:14px 16px;border-bottom:1px solid var(--dsw-alias-border-l1,#e3e6ec);flex-wrap:wrap}
.shh-panel-title{font-size:15px;font-weight:650;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.shh-panel-actions{display:flex;gap:7px;margin-left:auto;flex-wrap:wrap}
.shh-btn{appearance:none;border:1px solid var(--dsw-alias-border-l1,#e3e6ec);background:var(--dsw-alias-bg-layer-1,#fff);color:var(--dsw-alias-label-primary,#1f2328);border-radius:8px;padding:5px 12px;font-size:12px;line-height:1.45;cursor:pointer;font-family:inherit;white-space:nowrap;transition:background .15s}
.shh-btn:hover{background:var(--dsw-alias-bg-layer-2,#f3f5f8)}
.shh-btn:disabled{opacity:.5;cursor:not-allowed}
.shh-btn--primary{background:color-mix(in srgb,var(--dsw-alias-brand-primary,#4f7cff) 15%,transparent);border-color:color-mix(in srgb,var(--dsw-alias-brand-primary,#4f7cff) 50%,transparent);color:var(--dsw-alias-brand-primary,#4f7cff);font-weight:600}
.shh-btn--primary:hover{background:color-mix(in srgb,var(--dsw-alias-brand-primary,#4f7cff) 24%,transparent)}
.shh-btn--danger{color:var(--dsw-alias-state-error-primary,#c83b3b);border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary,#c83b3b) 40%,transparent)}
.shh-btn--ghost{background:transparent}
.shh-btn--ok{color:#25855c;border-color:color-mix(in srgb,#2f9e6e 45%,transparent)}
.shh-tabs{display:flex;gap:2px;padding:0 12px;border-bottom:1px solid var(--dsw-alias-border-l1,#e3e6ec)}
.shh-tab{appearance:none;border:0;background:none;font:inherit;font-size:12.5px;padding:9px 12px;cursor:pointer;color:var(--dsw-alias-label-secondary,#6b7280);border-bottom:2px solid transparent;white-space:nowrap}
.shh-tab:hover{color:var(--dsw-alias-label-primary,#1f2328)}
.shh-tab--active{color:var(--dsw-alias-brand-primary,#4f7cff);font-weight:600;border-bottom-color:var(--dsw-alias-brand-primary,#4f7cff)}
.shh-tabbody{padding:16px}
.shh-info{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:10px}
.shh-info-item{border:1px solid var(--dsw-alias-border-l1,#e3e6ec);border-radius:10px;padding:9px 12px;background:var(--dsw-alias-bg-layer-2,#f8fafc)}
.shh-info-item dt{margin:0;font-size:11px;color:var(--dsw-alias-label-secondary,#6b7280)}
.shh-info-item dd{margin:3px 0 0;font-size:12.5px;font-weight:550;word-break:break-all}
.shh-note{margin-top:10px;padding:7px 10px;border-radius:8px;font-size:12px;word-break:break-word}
.shh-note--error{background:color-mix(in srgb,var(--dsw-alias-state-error-primary,#c83b3b) 8%,transparent);color:var(--dsw-alias-state-error-primary,#c83b3b)}
.shh-note--warn{background:color-mix(in srgb,#d98324 9%,transparent);color:#b26b12}
.shh-note--ok{background:color-mix(in srgb,#2f9e6e 8%,transparent);color:#25855c}
.shh-note--plain{background:var(--dsw-alias-bg-layer-2,#f3f5f8);color:var(--dsw-alias-label-secondary,#6b7280)}
.shh-projects{display:flex;flex-direction:column;gap:10px}
.shh-project{border:1px solid var(--dsw-alias-border-l1,#e3e6ec);border-radius:11px;padding:11px 13px;background:var(--dsw-alias-bg-layer-2,#f8fafc)}
.shh-project-head{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.shh-project-name{font-weight:600;font-size:13px}
.shh-project-meta{margin-top:6px;display:flex;flex-direction:column;gap:2px;font-size:11.5px;color:var(--dsw-alias-label-secondary,#6b7280);word-break:break-all}
.shh-project-meta b{color:var(--dsw-alias-label-primary,#1f2328);font-weight:500}
.shh-project-actions{display:flex;gap:6px;margin-top:9px;flex-wrap:wrap}
.shh-depline{display:flex;gap:6px;align-items:baseline;font-size:11px;color:var(--dsw-alias-label-secondary,#6b7280);margin-top:7px;flex-wrap:wrap}
.shh-depline b{font-weight:500;color:var(--dsw-alias-label-primary,#1f2328)}
.shh-status{display:inline-flex;align-items:center;padding:0 7px;border-radius:999px;font-size:10.5px;line-height:1.7;border:1px solid transparent;white-space:nowrap}
.shh-status--running{color:#b26b12;border-color:color-mix(in srgb,#d98324 40%,transparent);background:color-mix(in srgb,#d98324 10%,transparent)}
.shh-status--succeeded{color:#25855c;border-color:color-mix(in srgb,#2f9e6e 40%,transparent);background:color-mix(in srgb,#2f9e6e 10%,transparent)}
.shh-status--failed{color:var(--dsw-alias-state-error-primary,#c83b3b);border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary,#c83b3b) 40%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-error-primary,#c83b3b) 8%,transparent)}
.shh-status--interrupted{color:var(--dsw-alias-label-secondary,#6b7280);border-color:var(--dsw-alias-border-l1,#e3e6ec);background:var(--dsw-alias-bg-layer-2,#f3f5f8)}
.shh-history{display:flex;flex-direction:column;gap:8px}
.shh-history-item{border:1px solid var(--dsw-alias-border-l1,#e3e6ec);border-radius:10px;padding:9px 12px}
.shh-history-head{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.shh-history-summary{margin-top:5px;font-size:12px;word-break:break-word;color:var(--dsw-alias-label-primary,#1f2328)}
.shh-history-evidence{margin-top:4px;font-size:11px;color:var(--dsw-alias-label-secondary,#6b7280);word-break:break-word}
.shh-empty{padding:26px 10px;text-align:center;color:var(--dsw-alias-label-secondary,#6b7280);font-size:12.5px}
.shh-empty b{display:block;font-size:13.5px;color:var(--dsw-alias-label-primary,#1f2328);margin-bottom:4px}
.shh-overlay{position:fixed;inset:0;z-index:1200;background:rgba(15,23,42,.44);display:flex;align-items:center;justify-content:center;padding:20px}
.shh-modal{width:min(560px,100%);max-height:92vh;overflow:auto;background:var(--dsw-alias-bg-layer-1,#fff);border:1px solid var(--dsw-alias-border-l1,#e3e6ec);border-radius:14px;padding:18px 20px;box-shadow:0 18px 48px rgba(15,23,42,.22)}
.shh-modal h2{margin:0 0 14px;font-size:16px;font-weight:650}
.shh-modal-actions{display:flex;justify-content:flex-end;gap:8px;margin-top:16px;flex-wrap:wrap}
.shh-modal-actions .shh-modal-test{margin-right:auto}
.shh-field{margin-bottom:12px}
.shh-field label{display:block;font-size:12px;font-weight:600;margin-bottom:5px}
.shh-field input,.shh-field select,.shh-field textarea{width:100%;border:1px solid var(--dsw-alias-border-l1,#e3e6ec);background:var(--dsw-alias-bg-layer-2,#f8fafc);color:var(--dsw-alias-label-primary,#1f2328);border-radius:8px;padding:7px 10px;font-size:12.5px;font-family:inherit;outline:none}
.shh-field input:focus,.shh-field select:focus,.shh-field textarea:focus{border-color:var(--dsw-alias-brand-primary,#4f7cff)}
.shh-fieldrow{display:grid;grid-template-columns:1fr 1fr;gap:12px}
.shh-console-hint{font-size:11.5px;color:var(--dsw-alias-label-secondary,#6b7280)}
.shh-count{font-size:11.5px;color:var(--dsw-alias-label-secondary,#6b7280)}
@media (max-width:900px){.shh-body{grid-template-columns:minmax(0,1fr)}.shh-fieldrow{grid-template-columns:1fr}}
`

    function formatTime(input) {
      if (!input) return '—'
      const date = new Date(input)
      if (Number.isNaN(date.getTime())) return String(input)
      const pad = (value) => String(value).padStart(2, '0')
      return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
    }

    /** 侧边栏图标：服务器机架 + 状态灯 + 星光。 */
    function HostIcon(props) {
      const size = props && props.size ? props.size : 18
      const active = Boolean(props && props.active)
      return h(
        'svg',
        {
          width: size,
          height: size,
          viewBox: '0 0 24 24',
          fill: 'none',
          'aria-hidden': 'true',
          style: { display: 'block', opacity: active ? 1 : 0.8 },
        },
        h('rect', { x: 3.5, y: 3.5, width: 17, height: 5, rx: 1.6, stroke: 'currentColor', strokeWidth: 1.5 }),
        h('rect', { x: 3.5, y: 11, width: 17, height: 5, rx: 1.6, stroke: 'currentColor', strokeWidth: 1.5 }),
        h('rect', { x: 3.5, y: 18.5, width: 17, height: 3.2, rx: 1.3, stroke: 'currentColor', strokeWidth: 1.3, opacity: 0.55 }),
        h('circle', { cx: 6.6, cy: 6, r: 1.05, fill: 'currentColor' }),
        h('circle', { cx: 6.6, cy: 13.5, r: 1.05, fill: 'currentColor' }),
        h('path', { d: 'M11.5 6h5.5M11.5 13.5h5.5', stroke: 'currentColor', strokeWidth: 1.3, strokeLinecap: 'round', opacity: 0.6 }),
      )
    }

    function MsgBar(props) {
      const { msg } = props
      const visible = Boolean(msg && msg.text)
      return h(
        'div',
        {
          className: `shh-msgbar shh-msgbar--${msg && msg.tone === 'error' ? 'error' : 'ok'}${visible ? ' shh-msgbar--show' : ''}`,
          role: 'status',
        },
        visible ? msg.text : '',
      )
    }

    function StatusDot(props) {
      const state = props.state || 'closed'
      const cls = { ready: 'shh-dot--ready', error: 'shh-dot--error', connecting: 'shh-dot--connecting' }[state] || ''
      return h('span', {
        className: `shh-dot ${cls}`,
        title: props.t(`dot.${state}`),
        'aria-label': props.t(`dot.${state}`),
      })
    }

    function DeployStatus(props) {
      const status = props.status
      return h('span', { className: `shh-status shh-status--${status}` }, props.t(`deploy.status.${status}`))
    }

    function RailCard(props) {
      const { host, sshState, active, isDefault, onSelect, onMakeDefault, t } = props
      return h(
        'div',
        {
          className: `shh-railcard${active ? ' shh-railcard--active' : ''}`,
          role: 'button',
          tabIndex: 0,
          onClick: onSelect,
          onKeyDown: (event) => {
            if (event.key === 'Enter' || event.key === ' ') onSelect()
          },
        },
        h(
          'div',
          { className: 'shh-railcard-top' },
          h(StatusDot, { state: sshState, t }),
          h('span', { className: 'shh-railcard-name', title: host.name }, host.name),
          h(
            'button',
            {
              type: 'button',
              className: `shh-star${isDefault ? ' shh-star--on' : ''}`,
              title: t('action.make_default'),
              'aria-pressed': isDefault,
              onClick: (event) => {
                event.stopPropagation()
                onMakeDefault()
              },
            },
            isDefault ? '★' : '☆',
          ),
        ),
        h('div', { className: 'shh-railcard-sub' }, `${host.user}@${host.host}:${host.port}`),
      )
    }

    function OverviewTab(props) {
      const { host, sshState, projectCount, t } = props
      const info = [
        [t('overview.host'), `${host.host}:${host.port}`],
        [t('overview.user'), host.user],
        [t('overview.keypath'), host.keyPath || t('overview.keypath.none')],
        [t('overview.projects'), String(projectCount)],
      ]
      return h(
        'div',
        null,
        h(
          'dl',
          { className: 'shh-info' },
          ...info.map(([label, value]) =>
            h('div', { className: 'shh-info-item', key: label }, h('dt', null, label), h('dd', null, value)),
          ),
        ),
        h('div', { className: 'shh-info-item', style: { marginTop: '10px' } },
          h('dt', null, t('overview.version')),
          h('dd', null, sshState && sshState.banner ? sshState.banner : t('overview.version.unknown')),
        ),
        sshState && sshState.state === 'error' && sshState.lastError
          ? h('div', { className: 'shh-note shh-note--error' }, `${t('overview.pool_error')}：${sshState.lastError}`)
          : null,
      )
    }

    function DeployLine(props) {
      const { record, projectName, t } = props
      if (!record) return h('div', { className: 'shh-depline' }, `${t('project.last_deploy')}：${t('deploy.none')}`)
      const duration = record.endedAt ? `${Math.max(1, Math.round((record.endedAt - record.startedAt) / 1000))}s` : '…'
      return h(
        'div',
        { className: 'shh-depline' },
        h('span', null, `${t('project.last_deploy')}：`),
        h(DeployStatus, { status: record.status, t }),
        h('span', null, formatTime(record.startedAt)),
        h('span', null, `${t('deploy.duration')} ${duration}`),
        record.summary ? h('b', { title: record.summary }, record.summary.slice(0, 60)) : null,
        record.inferred ? h('span', { title: t('deploy.inferred') }, '≈') : null,
        void projectName,
      )
    }

    function ProjectsTab(props) {
      const { host, projects, deployments, busy, t, postAction, onEdit, onDelete, onMsg, refreshNow } = props
      const mine = projects.filter((project) => project.hostId === host.id)

      async function startDeploy(project) {
        try {
          await postAction({ action: 'project.deploy', id: project.id })
          onMsg({ tone: 'ok', text: t('msg.deploy_started') })
          refreshNow()
        } catch (err) {
          onMsg({ tone: 'error', text: `${t('msg.action_error')}：${err && err.message ? err.message : String(err)}` })
        }
      }

      async function cancelDeploy(record) {
        try {
          await postAction({ action: 'deploy.cancel', id: record.id })
          onMsg({ tone: 'ok', text: t('msg.deploy_canceled') })
        } catch (err) {
          onMsg({ tone: 'error', text: `${t('msg.action_error')}：${err && err.message ? err.message : String(err)}` })
        }
      }

      if (mine.length === 0) {
        return h('div', { className: 'shh-empty' }, t('project.none'))
      }
      return h(
        'div',
        { className: 'shh-projects' },
        ...mine.map((project) => {
          const records = deployments.filter((record) => record.projectId === project.id)
          const last = records[0] || null
          const running = records.find((record) => record.status === 'running') || null
          return h(
            'div',
            { className: 'shh-project', key: project.id },
            h(
              'div',
              { className: 'shh-project-head' },
              h('span', { className: 'shh-project-name' }, project.name),
              running ? h(DeployStatus, { status: 'running', t }) : null,
            ),
            h(
              'div',
              { className: 'shh-project-meta' },
              h('div', null, h('b', null, `${t('project.localroot')}：`), project.localRoot),
              h('div', null, h('b', null, `${t('project.remoteroot')}：`), project.remoteRoot),
              project.notes ? h('div', null, h('b', null, `${t('project.notes')}：`), project.notes) : null,
            ),
            h(DeployLine, { record: last, t }),
            h(
              'div',
              { className: 'shh-project-actions' },
              h(
                'button',
                {
                  type: 'button',
                  className: 'shh-btn shh-btn--ok',
                  disabled: busy || Boolean(running),
                  onClick: () => startDeploy(project),
                },
                running ? t('action.deploying') : t('action.deploy'),
              ),
              running
                ? h('button', { type: 'button', className: 'shh-btn shh-btn--danger', disabled: busy, onClick: () => cancelDeploy(running) }, t('action.cancel_deploy'))
                : null,
              h('button', { type: 'button', className: 'shh-btn shh-btn--ghost', disabled: busy, onClick: () => onEdit(project) }, t('action.edit')),
              h('button', { type: 'button', className: 'shh-btn shh-btn--danger', disabled: busy, onClick: () => onDelete(project) }, t('action.delete')),
            ),
          )
        }),
      )
    }

    function DeploymentsTab(props) {
      const { deployments, projects, t } = props
      if (deployments.length === 0) return h('div', { className: 'shh-empty' }, t('deploy.history.none'))
      const projectNameOf = (projectId) => {
        const project = projects.find((item) => item.id === projectId)
        return project ? project.name : projectId.slice(0, 8)
      }
      return h(
        'div',
        { className: 'shh-history' },
        ...deployments.slice(0, 20).map((record) =>
          h(
            'div',
            { className: 'shh-history-item', key: record.id },
            h(
              'div',
              { className: 'shh-history-head' },
              h('b', null, projectNameOf(record.projectId)),
              h(DeployStatus, { status: record.status, t }),
              h('span', { className: 'shh-count' }, formatTime(record.startedAt)),
              record.endedAt
                ? h('span', { className: 'shh-count' }, `${t('deploy.duration')} ${Math.max(1, Math.round((record.endedAt - record.startedAt) / 1000))}s`)
                : null,
            ),
            record.summary ? h('div', { className: 'shh-history-summary' }, record.summary) : null,
            record.inferred ? h('div', { className: 'shh-history-evidence' }, t('deploy.inferred')) : null,
            record.evidence && record.evidence.length
              ? h('div', { className: 'shh-history-evidence' }, `${t('deploy.evidence')}：${record.evidence.join('；')}`)
              : null,
          ),
        ),
      )
    }

    function SettingsTab(props) {
      const { host, t, onDelete } = props
      return h(
        'div',
        null,
        h('div', { className: 'shh-note shh-note--plain', style: { marginTop: 0 } }, t('settings.info.hint')),
        h('div', { className: 'shh-note shh-note--warn', style: { marginTop: '16px' } },
          h('b', null, t('settings.danger')),
          h('p', { style: { margin: '4px 0 8px' } }, t('settings.delete_hint')),
          h('button', { type: 'button', className: 'shh-btn shh-btn--danger', onClick: onDelete }, t('action.delete')),
        ),
      )
    }

    function HostDialog(props) {
      const { t, host, onClose, onSaved, postAction } = props
      const editing = Boolean(host)
      const [name, setName] = React.useState(host ? host.name : '')
      const [hostAddr, setHostAddr] = React.useState(host ? host.host : '')
      const [port, setPort] = React.useState(host ? String(host.port) : '22')
      const [user, setUser] = React.useState(host ? host.user : '')
      const [password, setPassword] = React.useState('')
      const [keyPath, setKeyPath] = React.useState(host ? host.keyPath : '')
      const [busy, setBusy] = React.useState(false)
      const [testing, setTesting] = React.useState(false)
      const [error, setError] = React.useState('')
      const [testResult, setTestResult] = React.useState(null)

      function formPayload() {
        const payload = { name: name.trim(), host: hostAddr.trim(), port: Number(port) || 22, user: user.trim(), keyPath: keyPath.trim() }
        if (!editing || password) payload.password = password
        if (editing) payload.id = host.id
        return payload
      }

      async function runTest() {
        setTesting(true)
        setError('')
        setTestResult(null)
        try {
          const result = await postAction({ action: 'host.test', host: formPayload() })
          setTestResult(result)
        } catch (err) {
          setTestResult({ ok: false, error: err && err.message ? err.message : String(err) })
        } finally {
          setTesting(false)
        }
      }

      async function submit(event) {
        if (event) event.preventDefault()
        if (!name.trim() || !hostAddr.trim() || !user.trim()) {
          setError(t('dialog.host.required'))
          return
        }
        setBusy(true)
        setError('')
        try {
          await postAction({ action: 'host.save', host: formPayload() })
          onSaved()
        } catch (err) {
          setError(err && err.message ? err.message : String(err))
          setBusy(false)
        }
      }

      return h(
        'div',
        { className: 'shh-overlay', onMouseDown: (event) => { if (event.target === event.currentTarget) onClose() } },
        h(
          'form',
          { className: 'shh-modal', onSubmit: submit },
          h('h2', null, editing ? t('dialog.host.edit_title') : t('dialog.host.new_title')),
          error ? h('div', { className: 'shh-note shh-note--error', style: { marginBottom: '10px' } }, error) : null,
          h(
            'div',
            { className: 'shh-fieldrow' },
            h(
              'div',
              { className: 'shh-field' },
              h('label', null, t('dialog.host.name')),
              h('input', { value: name, placeholder: t('dialog.host.name.placeholder'), onChange: (event) => setName(event.target.value), autoFocus: true }),
            ),
            h(
              'div',
              { className: 'shh-field' },
              h('label', null, t('dialog.host.port')),
              h('input', { type: 'number', min: 1, max: 65535, value: port, onChange: (event) => setPort(event.target.value) }),
            ),
          ),
          h(
            'div',
            { className: 'shh-fieldrow' },
            h(
              'div',
              { className: 'shh-field' },
              h('label', null, t('dialog.host.host')),
              h('input', { value: hostAddr, placeholder: t('dialog.host.host.placeholder'), onChange: (event) => setHostAddr(event.target.value) }),
            ),
            h(
              'div',
              { className: 'shh-field' },
              h('label', null, t('dialog.host.user')),
              h('input', { value: user, onChange: (event) => setUser(event.target.value) }),
            ),
          ),
          h(
            'div',
            { className: 'shh-fieldrow' },
            h(
              'div',
              { className: 'shh-field' },
              h('label', null, t('dialog.host.password')),
              h('input', { type: 'password', value: password, onChange: (event) => setPassword(event.target.value), autoComplete: 'new-password' }),
              editing ? h('div', { className: 'shh-console-hint', style: { marginTop: '4px' } }, t('dialog.host.password.edit_hint')) : null,
            ),
            h(
              'div',
              { className: 'shh-field' },
              h('label', null, t('dialog.host.keypath')),
              h('input', { value: keyPath, placeholder: t('dialog.host.keypath.placeholder'), onChange: (event) => setKeyPath(event.target.value) }),
            ),
          ),
          testResult
            ? h(
                'div',
                { className: `shh-note ${testResult.ok ? 'shh-note--ok' : 'shh-note--error'}` },
                testResult.ok
                  ? `${(t('dialog.host.test.ok') || '').replace('{banner}', testResult.banner || '')} · ${testResult.latencyMs}ms`
                  : (t('dialog.host.test.fail') || '').replace('{error}', testResult.error || ''),
              )
            : null,
          h(
            'div',
            { className: 'shh-modal-actions' },
            h(
              'button',
              { type: 'button', className: 'shh-btn shh-modal-test', disabled: testing || busy, onClick: runTest },
              testing ? t('dialog.host.testing') : t('action.test'),
            ),
            h('button', { type: 'button', className: 'shh-btn shh-btn--ghost', onClick: onClose, disabled: busy }, t('action.cancel')),
            h('button', { type: 'submit', className: 'shh-btn shh-btn--primary', disabled: busy }, busy ? t('action.saving') : t('action.save')),
          ),
        ),
      )
    }

    function ProjectDialog(props) {
      const { t, workspaces, defaultHostId, project, onClose, onSaved, postAction } = props
      const editing = Boolean(project)
      const [name, setName] = React.useState(project ? project.name : '')
      const [localRoot, setLocalRoot] = React.useState(project ? project.localRoot : '')
      const [remoteRoot, setRemoteRoot] = React.useState(project ? project.remoteRoot : '')
      const [notes, setNotes] = React.useState(project ? project.notes : '')
      const [busy, setBusy] = React.useState(false)
      const [error, setError] = React.useState('')

      async function submit(event) {
        if (event) event.preventDefault()
        if (!name.trim() || !localRoot.trim() || !remoteRoot.trim()) {
          setError(t('dialog.project.required'))
          return
        }
        setBusy(true)
        setError('')
        try {
          await postAction({
            action: 'project.save',
            project: {
              ...(editing ? { id: project.id } : {}),
              name: name.trim(),
              hostId: defaultHostId || (project ? project.hostId : ''),
              localRoot: localRoot.trim(),
              remoteRoot: remoteRoot.trim(),
              notes: notes.trim(),
            },
          })
          onSaved()
        } catch (err) {
          setError(err && err.message ? err.message : String(err))
          setBusy(false)
        }
      }

      return h(
        'div',
        { className: 'shh-overlay', onMouseDown: (event) => { if (event.target === event.currentTarget) onClose() } },
        h(
          'form',
          { className: 'shh-modal', onSubmit: submit },
          h('h2', null, editing ? t('dialog.project.edit_title') : t('dialog.project.new_title')),
          error ? h('div', { className: 'shh-note shh-note--error', style: { marginBottom: '10px' } }, error) : null,
          h(
            'div',
            { className: 'shh-field' },
            h('label', null, t('dialog.project.name')),
            h('input', { value: name, placeholder: t('dialog.project.name.placeholder'), onChange: (event) => setName(event.target.value), autoFocus: true }),
          ),
          h(
            'div',
            { className: 'shh-field' },
            h('label', null, t('dialog.project.localroot')),
            workspaces.length === 0
              ? h('div', { className: 'shh-console-hint' }, t('dialog.project.localroot.none'))
              : h(
                  'select',
                  { value: localRoot, onChange: (event) => setLocalRoot(event.target.value) },
                  h('option', { value: '' }, '—'),
                  ...workspaces.map((ws) => h('option', { key: ws.id, value: ws.path }, `${ws.title}${ws.path ? `（${ws.path}）` : ''}`)),
                ),
          ),
          h(
            'div',
            { className: 'shh-field' },
            h('label', null, t('dialog.project.remoteroot')),
            h('input', { value: remoteRoot, placeholder: t('dialog.project.remoteroot.placeholder'), onChange: (event) => setRemoteRoot(event.target.value) }),
          ),
          h(
            'div',
            { className: 'shh-field' },
            h('label', null, t('dialog.project.notes')),
            h('textarea', { value: notes, rows: 3, placeholder: t('dialog.project.notes.placeholder'), onChange: (event) => setNotes(event.target.value), style: { resize: 'vertical' } }),
          ),
          h(
            'div',
            { className: 'shh-modal-actions' },
            h('button', { type: 'button', className: 'shh-btn shh-btn--ghost', onClick: onClose, disabled: busy }, t('action.cancel')),
            h('button', { type: 'submit', className: 'shh-btn shh-btn--primary', disabled: busy }, busy ? t('action.saving') : t('action.save')),
          ),
        ),
      )
    }

    function ConfirmDialog(props) {
      const { t, title, message, busy, onClose, onConfirm } = props
      return h(
        'div',
        { className: 'shh-overlay', onMouseDown: (event) => { if (event.target === event.currentTarget) onClose() } },
        h(
          'div',
          { className: 'shh-modal', style: { width: 'min(430px,100%)' } },
          h('h2', null, title),
          h('div', { style: { fontSize: '12.5px', color: 'var(--dsw-alias-label-secondary,#6b7280)' } }, message),
          h(
            'div',
            { className: 'shh-modal-actions' },
            h('button', { type: 'button', className: 'shh-btn shh-btn--ghost', onClick: onClose, disabled: busy }, t('action.cancel')),
            h('button', { type: 'button', className: 'shh-btn shh-btn--danger', onClick: onConfirm, disabled: busy }, t('action.delete')),
          ),
        ),
      )
    }

    function WorkbenchPanel(props) {
      const { host, sshState, isDefault, projects, deployments, workspaces, busy, t, postAction, onEdit, onProjectEdit, onProjectDelete, onNewProject, onMsg, refreshNow } = props
      const [tab, setTab] = React.useState('overview')
      const tabs = [
        { key: 'overview', label: t('tab.overview') },
        { key: 'projects', label: t('tab.projects') },
        { key: 'deployments', label: t('tab.deployments') },
        { key: 'settings', label: t('tab.settings') },
      ]
      const isConnected = Boolean(sshState && sshState.state === 'ready')

      async function poolToggle() {
        try {
          if (isConnected) {
            await postAction({ action: 'host.disconnect', id: host.id })
            onMsg({ tone: 'ok', text: t('msg.disconnected') })
          } else {
            await postAction({ action: 'host.connect', id: host.id })
            onMsg({ tone: 'ok', text: t('msg.connected') })
          }
        } catch (err) {
          onMsg({ tone: 'error', text: `${t('msg.action_error')}：${err && err.message ? err.message : String(err)}` })
        }
      }

      async function testSaved() {
        try {
          const result = await postAction({ action: 'host.test', host: { id: host.id } })
          onMsg(
            result.ok
              ? { tone: 'ok', text: `${t('msg.tested')}：${result.banner || ''} · ${result.latencyMs}ms` }
              : { tone: 'error', text: `${t('msg.action_error')}：${result.error}` },
          )
        } catch (err) {
          onMsg({ tone: 'error', text: `${t('msg.action_error')}：${err && err.message ? err.message : String(err)}` })
        }
      }

      async function makeDefault() {
        try {
          await postAction({ action: 'host.default', id: host.id })
          onMsg({ tone: 'ok', text: t('default.set') })
        } catch (err) {
          onMsg({ tone: 'error', text: `${t('msg.action_error')}：${err && err.message ? err.message : String(err)}` })
        }
      }

      return h(
        'div',
        { className: 'shh-panel' },
        h(
          'div',
          { className: 'shh-panel-head' },
          h('span', { className: 'shh-panel-title', title: host.name }, host.name),
          h('span', { className: 'shh-chip shh-chip--accent' }, `${host.user}@${host.host}:${host.port}`),
          isDefault ? h('span', { className: 'shh-chip' }, `★ ${t('default.mark')}`) : null,
          h(
            'div',
            { className: 'shh-panel-actions' },
            h('button', { type: 'button', className: 'shh-btn', onClick: poolToggle }, isConnected ? t('action.disconnect') : t('action.connect')),
            h('button', { type: 'button', className: 'shh-btn', onClick: testSaved }, t('action.test')),
            isDefault ? null : h('button', { type: 'button', className: 'shh-btn shh-btn--ghost', onClick: makeDefault }, t('action.make_default')),
            h('button', { type: 'button', className: 'shh-btn shh-btn--ghost', onClick: onEdit }, t('action.edit')),
          ),
        ),
        h(
          'div',
          { className: 'shh-tabs' },
          ...tabs.map((item) =>
            h(
              'button',
              {
                type: 'button',
                key: item.key,
                className: `shh-tab${tab === item.key ? ' shh-tab--active' : ''}`,
                onClick: () => setTab(item.key),
              },
              item.label,
            ),
          ),
        ),
        h(
          'div',
          { className: 'shh-tabbody' },
          tab === 'overview' ? h(OverviewTab, { host, sshState, projectCount: projects.filter((p) => p.hostId === host.id).length, t }) : null,
          tab === 'projects'
            ? h(
                'div',
                null,
                h(
                  'div',
                  { style: { display: 'flex', justifyContent: 'flex-end', marginBottom: '10px' } },
                  h('button', { type: 'button', className: 'shh-btn shh-btn--primary', onClick: onNewProject }, t('action.new_project')),
                ),
                h(ProjectsTab, { host, projects, deployments, busy, t, postAction, onEdit: onProjectEdit, onDelete: onProjectDelete, onMsg, refreshNow }),
              )
            : null,
          tab === 'deployments' ? h(DeploymentsTab, { deployments, projects, t }) : null,
          tab === 'settings' ? h(SettingsTab, { host, t, onDelete }) : null,
        ),
      )
    }

    function HostManagerPage(props) {
      const t = props.t
      const [data, setData] = React.useState(null)
      const [loadError, setLoadError] = React.useState('')
      const [selectedId, setSelectedId] = React.useState('')
      const [msg, setMsg] = React.useState(null)
      const [dialog, setDialog] = React.useState(null) // { kind: 'host' | 'project', host | project }
      const [confirming, setConfirming] = React.useState(null) // { kind, host | project }
      const [busy, setBusy] = React.useState(false)
      const stampRef = React.useRef('')
      const refreshRef = React.useRef(() => {})
      const msgTimer = React.useRef(null)

      const showMsg = React.useCallback((next) => {
        setMsg(next)
        if (msgTimer.current) clearTimeout(msgTimer.current)
        msgTimer.current = setTimeout(() => setMsg(null), 6000)
      }, [])

      React.useEffect(() => {
        let alive = true
        async function tick() {
          try {
            const response = await fetch(STATE_URL, { cache: 'no-store' })
            const body = await response.json().catch(() => null)
            if (!response.ok || !body || !body.ok) throw new Error((body && body.error) || `HTTP ${response.status}`)
            if (!alive) return
            if (body.stamp !== stampRef.current) {
              stampRef.current = body.stamp
              setData(body)
              setLoadError('')
            }
          } catch (err) {
            if (!alive) return
            setLoadError(`${t('msg.load_error')}：${err && err.message ? err.message : String(err)}`)
          }
        }
        refreshRef.current = tick
        tick()
        const timer = setInterval(tick, POLL_MS)
        return () => {
          alive = false
          clearInterval(timer)
        }
      }, [t])

      const postAction = React.useCallback(async (payload) => {
        setBusy(true)
        try {
          const response = await fetch(ACTION_URL, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(payload),
          })
          const body = await response.json().catch(() => ({}))
          if (!response.ok || !body || !body.ok) throw new Error((body && body.error) || `HTTP ${response.status}`)
          refreshRef.current()
          return body
        } finally {
          setBusy(false)
        }
      }, [])

      const hosts = (data && data.hosts) || []
      const sshStatus = new Map(((data && data.sshStatus) || []).map((item) => [item.id, item]))
      const selected = hosts.find((item) => item.id === selectedId) || hosts[0] || null

      React.useEffect(() => {
        if (selectedId && !hosts.some((item) => item.id === selectedId)) setSelectedId('')
      }, [hosts, selectedId])

      async function deleteConfirmed() {
        if (!confirming) return
        setBusy(true)
        try {
          if (confirming.kind === 'host') {
            await postAction({ action: 'host.delete', id: confirming.host.id })
            showMsg({ tone: 'ok', text: t('msg.host_deleted') })
          } else {
            await postAction({ action: 'project.delete', id: confirming.project.id })
            showMsg({ tone: 'ok', text: t('msg.project_deleted') })
          }
          setConfirming(null)
        } catch (err) {
          showMsg({ tone: 'error', text: `${t('msg.action_error')}：${err && err.message ? err.message : String(err)}` })
          setConfirming(null)
        } finally {
          setBusy(false)
        }
      }

      return h(
        'div',
        { className: 'shh-page' },
        h(
          'div',
          { className: 'shh-head' },
          h('h1', { className: 'shh-title' }, t('page.title')),
          h(
            'div',
            { className: 'shh-head-actions' },
            h('button', { type: 'button', className: 'shh-btn', onClick: () => refreshRef.current() }, t('action.refresh')),
            h(
              'button',
              { type: 'button', className: 'shh-btn shh-btn--primary', onClick: () => setDialog({ kind: 'host' }), disabled: !data || busy },
              t('action.new_host'),
            ),
          ),
        ),
        h('p', { className: 'shh-sub' }, t('page.subtitle')),
        h(MsgBar, { msg: loadError ? { tone: 'error', text: loadError } : msg }),
        data === null
          ? h('div', { className: 'shh-empty', style: { marginTop: '30px' } }, t('action.saving'))
          : h(
              'div',
              { className: 'shh-body' },
              h(
                'div',
                { className: 'shh-rail' },
                ...(hosts.length === 0
                  ? [
                      h(
                        'div',
                        { className: 'shh-empty' },
                        h('b', null, t('empty.rail')),
                        t('empty.rail.hint'),
                      ),
                    ]
                  : hosts.map((host) =>
                      h(RailCard, {
                        key: host.id,
                        host,
                        sshState: sshStatus.get(host.id),
                        active: Boolean(selected && selected.id === host.id),
                        isDefault: data.defaultHostId === host.id,
                        onSelect: () => setSelectedId(host.id),
                        onMakeDefault: () => {
                          postAction({ action: 'host.default', id: host.id })
                            .then(() => showMsg({ tone: 'ok', text: t('default.set') }))
                            .catch((err) => showMsg({ tone: 'error', text: `${t('msg.action_error')}：${err && err.message ? err.message : String(err)}` }))
                        },
                        t,
                      }),
                    )),
              ),
              selected
                ? h(WorkbenchPanel, {
                    key: selected.id,
                    host: selected,
                    sshState: sshStatus.get(selected.id),
                    isDefault: data.defaultHostId === selected.id,
                    projects: data.projects || [],
                    deployments: data.deployments || [],
                    workspaces: data.workspaces || [],
                    busy,
                    t,
                    postAction,
                    onMsg: showMsg,
                    refreshNow: () => refreshRef.current(),
                    onEdit: () => setDialog({ kind: 'host', host: selected }),
                    onNewProject: () => setDialog({ kind: 'project' }),
                    onProjectEdit: (project) => setDialog({ kind: 'project', project }),
                    onProjectDelete: (project) => setConfirming({ kind: 'project', project }),
                  })
                : null,
            ),
        dialog && dialog.kind === 'host'
          ? h(HostDialog, {
              key: dialog.host ? dialog.host.id : 'new-host',
              t,
              host: dialog.host,
              onClose: () => setDialog(null),
              onSaved: () => {
                setDialog(null)
                showMsg({ tone: 'ok', text: t('msg.host_saved') })
              },
              postAction,
            })
          : null,
        dialog && dialog.kind === 'project'
          ? h(ProjectDialog, {
              key: dialog.project ? dialog.project.id : 'new-project',
              t,
              workspaces: (data && data.workspaces) || [],
              defaultHostId: selected ? selected.id : (data && data.defaultHostId) || '',
              project: dialog.project,
              onClose: () => setDialog(null),
              onSaved: () => {
                setDialog(null)
                showMsg({ tone: 'ok', text: t('msg.project_saved') })
              },
              postAction,
            })
          : null,
        confirming
          ? h(ConfirmDialog, {
              t,
              title: confirming.kind === 'host' ? t('confirm.host.title') : t('confirm.project.title'),
              message: confirming.kind === 'host' ? t('confirm.host.message') : t('confirm.project.message'),
              busy,
              onClose: () => setConfirming(null),
              onConfirm: deleteConfirmed,
            })
          : null,
      )
    }

    const STYLE_ID = 'shanhai-host-styles'

    function mountStyles() {
      if (typeof document === 'undefined' || !document.head) return () => {}
      if (document.getElementById(STYLE_ID)) return () => {}
      const element = document.createElement('style')
      element.id = STYLE_ID
      element.textContent = CSS
      document.head.appendChild(element)
      return () => {
        if (element.parentNode) element.parentNode.removeChild(element)
      }
    }

    function apply(ctx) {
      ctx.effect(() => mountStyles())
      ctx.effect(() => ctx.locale.register(NS, { zh, en }))
      const t = ctx.locale.bind(NS)
      ctx.slots.inject('sidebar.panellist', () =>
        ctx.slots.register(
          { name: 'sidebar.panellist', id: SLOT_ID, order: 26, label: () => t('sidebar.label') },
          (props) => h(HostIcon, { size: props && props.size, active: props && props.active }),
        ),
      )
      ctx.slots.inject('main', () =>
        ctx.slots.register({ name: 'main', key: SLOT_ID }, () => h(HostManagerPage, { t })),
      )
    }

    module.exports = { inject: ['slots', 'locale'], apply, HostManagerPage, HostIcon, WorkbenchPanel, HostDialog, ProjectDialog }
    return module.exports
  },
})
