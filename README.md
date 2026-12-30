# dsh-shanhai-host

山海主机管理 —— DeepSeek Harness SSH 主机与部署插件（山海紫穹系列）。

保存 SSH 主机的地址、账户与密码（本机加密存储），主机下挂项目：每个项目绑定「本地根目录 ↔ 远端目标目录」。侧边栏「主机管理」里点「开始部署」，Agent 会扫描项目根目录、识别前后端服务、构建并上传到主机、重启服务并验证汇报；平时也可以在会话里用 `host_*` 工具直接操作主机。

## 功能

**侧边栏「主机管理」页面**

- 主机管理：新建 / 编辑 / 删除主机（地址、端口、账户、密码或私钥路径），保存前一键「测试」（握手 + `uname`）
- 项目管理：每台主机下挂多个项目，指定本地根目录（DSH 工作区）与远端目标目录
- 一键部署：项目卡片上的「开始部署」按钮 → 创建部署会话并下发部署指令，状态实时更新（部署中 / 成功 / 失败 / 中断），部署中可取消
- 部署历史：每条记录含起止时间、耗时、结论与关键步骤证据

**会话工具（对模型可用）**

| 工具 | 作用 | 说明 |
|---|---|---|
| `host_profiles` | 列出已保存主机，切换当前会话的工作主机 | 切换时立刻验证连通性 |
| `host_exec` | 在主机上执行 shell 命令 | 返回退出码 / stdout / stderr；超时与输出长度受限 |
| `host_put` | 上传本地文件或整个目录到主机（SFTP 递归） | 自动创建远端目录 |
| `host_get` | 从主机下载文件到本地 | 用于取回日志、配置 |
| `deploy_report` | 部署会话的收尾上报（可选） | 仅部署任务创建的会话可见 |

## 部署流程

点「开始部署」后，插件会：

1. 校验项目的本地根目录是 DSH 工作区（不是则提示先打开）
2. 创建该工作区的部署会话，应用 `danger-full-access` 权限预设
3. 下发部署指令：扫描根目录 → 给出部署计划 → 逐服务构建（`host_put` 上传产物）→ 远端安装依赖 / 重启服务（`host_exec`）→ 验证（`systemctl status` / `pm2 list` / `curl`）
4. Agent 调 `deploy_report` 上报结果；未上报时按回合结束推断（完成→成功、阻塞→中断、出错→失败）
5. 部署记录落历史，状态随页面轮询自动刷新

## 特性

- **凭据加密**：SSH 密码 AES-256-GCM 加密存本机，密钥首次使用时生成；密码不进入 HTTP 响应、工具输出和模型上下文
- **SSH 长连接复用**：每台主机一条连接，指纹变更自动重建，空闲 5 分钟回收
- **SFTP 兼容性**：全部 SFTP 操作走回调包装（ssh2 的 Promise 模式在部分服务端会错配响应），递归上传自动建目录
- **原子落盘**：数据文件临时文件 + rename 写入，Windows 文件锁竞态自动重试；损坏时备份原件后重建
- **HTTP 鉴权 fail-closed**：鉴权服务缺失或未就绪时接口一律拒绝

## 兼容性

| 项目 | 范围 | 说明 |
|---|---|---|
| DSH | `^0.4.0-rc.1`（`package.json` `engines.dsh`） | 验证基线：DSH 0.4.0-rc.2 |
| Node.js | `>=24.9.0`（`package.json` `engines.node`） | 与 DSH 运行时要求一致 |
| 目标主机 | 任何标准 SSH 服务端（OpenSSH 等） | 密码与私钥（OpenSSH 格式）两种认证 |
| 第三方运行依赖 | `ssh2`（随插件安装） | 纯 JS 实现 |

`engines.dsh` 由 DSH 安装器与 profile 启动检查：运行中的 DSH 不满足该范围时，安装或启动会被拒绝。

## 权限与边界

| 能力 | 声明 | 具体行为 |
|---|---|---|
| 文件 | 读写插件数据目录 + 项目目录 | 插件自身仅读写 `%DSH_HOME%/shanhai-host/`（数据与密钥）；`host_put` / `host_get` 按你指定的路径在本地与主机之间传输文件 |
| 网络 | 本地 API + 你配置的主机 SSH | Host 半在 DSH `webServer` 上注册 `/api/shanhai-host/*`（仅 owner 连接可用，鉴权服务缺失时拒绝）；按你保存的地址直连主机 SSH 端口。无遥测 |
| 凭据 | SSH 账户密码 / 私钥路径 | 只保存在本机数据目录且加密存储；不读取其他凭据、环境变量或 API Key；密码不出现在接口响应、工具输出和模型上下文中 |
| 命令 | 主机上执行真实命令 | `host_exec` 在目标主机执行任意 shell 命令——这是插件的核心用途。指令提示词要求 Agent 对破坏性操作（rm -rf、systemctl stop 等）先确认，请在受控环境使用 |
| 数据可见性 | 命令输出进入会话 | `host_exec` 的 stdout/stderr 会返回给模型；避免在会话中 cat 含敏感信息的文件 |
| 风险边界 | 部署会真实变更远端 | 「开始部署」会让 Agent 上传文件并在主机上执行重启命令；首次部署建议先在测试主机验证 |
| 失败边界 | 独立降级 | SSH 连接失败、驱动缺失只影响本插件；DSH 重启时进行中的部署标记为中断 |

## 安装

### 方式一：npm 安装（推荐）

```bash
dsh plugin --profile web add dsh-shanhai-host
```

锁定版本：

```bash
dsh plugin --profile web add dsh-shanhai-host@0.1.0
```

### 方式二：从 GitHub 安装

```bash
dsh plugin --profile web add github:cn-zhangpeng/dsh-shanhai-host
```

锁定版本：

```bash
dsh plugin --profile web add github:cn-zhangpeng/dsh-shanhai-host#v0.1.0
```

更新 / 卸载：

```bash
dsh plugin --profile web update dsh-shanhai-host
dsh plugin --profile web remove dsh-shanhai-host
```

### 手动部署 / 本地调试

把本目录放到（或软链到）DSH profile 的插件目录，用 `pnpm add <路径>` 安装后重启 DSH；`ssh2` 依赖会在安装时一并拉取。

> 参考官方文档：[第一个插件](https://deepseek-harness.github.io/deepseek-harness/develop/basic/)

## 上架复核

DSH STORE 的自动检查与复核材料见 [STORE_REVIEW.md](STORE_REVIEW.md)：记录能力声明、依赖清单、权限边界，以及一次性 Profile 的安装 / 启动 / 卸载验证结果。

## 架构

```
Host 半（Cordis 插件，index.js + lib/）
  lib/secret.js   凭据加密（AES-256-GCM + 本机密钥）
  lib/store.js    主机 / 项目 / 部署记录存储（原子落盘、损坏自愈）
  lib/ssh.js      SSH 长连接管理（exec / 递归上传 / 下载）
  → 工具注册：host_profiles / host_exec / host_put / host_get + deploy_report
  → 部署编排：工作区会话 + 部署指令 + 回合收尾
  → HTTP：GET /api/shanhai-host/state、POST /api/shanhai-host/action

Client 半（浏览器 bundle，client.js）
  左侧主机列表 + 右侧「概览 / 项目 / 部署历史 / 设置」
  → 5s 轮询状态，部署状态自动更新
```

## 目录

```
dsh-shanhai-host/
  package.json        # 插件元信息、engines 与 ssh2 依赖
  cordis.patch.yml    # 插件注册补丁
  index.js            # Host 半：工具 + 部署编排 + HTTP 装配
  client.js           # Client 半：主机管理页面
  lib/                # 加密 / 存储 / SSH
  locale/             # 商店详情页元信息（zh/en）
  icon.svg            # 插件图标
  tests/              # 冒烟测试（lib / host / client / ssh E2E）
  STORE_REVIEW.md     # DSH STORE 上架复核材料
```

## 开发

```bash
node tests/smoke-lib.mjs     # 加密 / 存储 / 错误文案
node tests/smoke-host.mjs    # 假 ctx 装载 + 部署编排全流程
node tests/smoke-client.mjs  # 浏览器模块工厂装载
TEST_SSH_PORT=14522 TEST_SSH_USER=deploy TEST_SSH_KEY=<私钥路径> \
  node tests/smoke-ssh.mjs   # 真机 SSH E2E（可选，需可连的 sshd）
npm test                     # 前三项
```

## License

MIT
