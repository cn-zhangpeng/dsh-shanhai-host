# DSH STORE 上架复核 —— dsh-shanhai-host

本文记录 DSH STORE 自动检查涉及的三项材料，以及一次性 Profile 的实测证据。

## 检查项一：engines 显式声明

`package.json` 明确声明了两项（不依赖 peerDeps 回退）：

```json
"engines": {
  "node": ">=24.9.0",
  "dsh": "^0.4.0-rc.1"
}
```

## 检查项二：README 权限与边界说明

[README.md](README.md) 包含「权限与边界」一节，逐项声明：文件（插件数据目录 + 项目目录的传输）、网络（本地 API + 用户配置的 SSH 直连，无遥测）、凭据（密码/私钥本机加密存储、不进模型上下文）、命令（**host_exec 在主机上执行真实命令是插件核心用途**，已标注风险）、数据可见性、部署的真实变更风险、失败边界。另有「兼容性」表。

## 检查项三：一次性 Profile 实测

实测时间：2026-11-30，DSH CLI 0.2.2-rc.1，Windows 10 x64。

| 步骤 | 操作与结果 |
|---|---|
| 环境 | 临时 `DSH_HOME`（Temp 目录），`dsh --profile hosttest --from-default-profile web` 创建干净 profile |
| 安装 | `dsh plugin --profile hosttest add <本地插件路径>` → pnpm 以 `link:` 方式装入，CLI 自动把 `dsh-shanhai-host` 写进 profile `dsh.profile.bundles` |
| 启动 | `dsh --profile hosttest --from-default-profile web --port N` → web 服务正常启动、无插件报错 |
| 路由验证 | `curl http://127.0.0.1:N/api/shanhai-host/state` → **HTTP 403（未认证）**：路由已由本插件注册（未加载会是 404），且处于 owner 鉴权保护之下 |
| 卸载 | `dsh plugin --profile hosttest remove dsh-shanhai-host` → profile `package.json`（含 bundles）中不再包含 `dsh-shanhai-host` |
| 清理 | 结束临时 web 进程、删除临时 `DSH_HOME` |

功能层的深度验证：

- 假 ctx 全流程（`tests/smoke-host.mjs`）：主机/项目增删改、部署编排全链路（工作区校验 → 会话创建 → 指令下发 → deploy_report 上报 → 回合收尾推断 → 取消）、鉴权 fail-closed。
- 真机 SSH E2E（`tests/smoke-ssh.mjs`，一次性 docker `linuxserver/openssh-server` 容器 + ed25519 密钥）：连接握手、远端命令与退出码、嵌套目录递归上传（文件数与字节数核对）、文件下载内容一致性，全部通过。
- 冒烟（`npm test`）：lib 加密/存储 7 项、host 装载 18 项、client 装载 4 项。
