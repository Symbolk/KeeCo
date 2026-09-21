# 平台支持矩阵与假设盘点（platform matrix）

盘点日期：2026-09-17。来源：旧系统代码与部署资产的只读核查 + KeeCo 当前工程核查。本文件归类每条平台假设的归属（客户端 / OS 适配 / 服务部署），并给出首批真实支持目标。支持状态分级：设计预留 < 协议测试 < 模拟器验证 < 目标 OS/真机验证 < 可发布。

## 1. 假设归类

| #   | 假设/约束                                                                                                                           | 出处                                                 | 归类         | KeeCo 处置                                                                           |
| --- | ----------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- | ------------ | ------------------------------------------------------------------------------------ |
| 1   | 同源交付：SPA 与 API 同源，`apiBaseUrl()=''`；开发态 Vite 5173 代理                                                                 | frontend/shared/src/api/client.ts、apiProxyTarget.ts | 服务部署     | 已实现（同端口托管 + SPA 回退）；开发代理不再需要                                    |
| 2   | 会话 Cookie HttpOnly Secure SameSite=Strict；无 CSRF token；`X-TLAIC-Client-App` 标注                                               | session.ts、client.ts                                | 客户端+服务  | S2 身份域保持同约定                                                                  |
| 3   | 租户上下文 query `tenantId`（HTTP）/ `tid`（WS）                                                                                    | client.ts、collaborationChannel.ts                   | 服务协议     | S2 保留；新公开协议使用显式认证上下文，不信任自报                                    |
| 4   | WS 子协议三个：collaboration-channel/runtime/asr-stream；序号游标 + 1011 重放 + 1008 REST 重同步                                    | shared/src/api/*                                     | 服务协议     | S1—S2 契约保留（见 api-inventory 第 3 节）                                           |
| 5   | SSE 网关流（data:/event:/[DONE]/finish_reason、reasoning_content、think 标签）                                                      | gateway.ts                                           | 服务协议     | S2 网关迁移逐项测试                                                                  |
| 6   | 进程信号 SIGINT/SIGTERM 优雅排空（stop_grace 11m）                                                                                  | 各 main.go、compose                                  | 服务部署     | Node 入口同等实现；排空语义 S3 worker 化后验收                                       |
| 7   | 外部二进制依赖 PATH：pdftotext/pdfinfo/pdftoppm（poppler）、tesseract                                                               | orchestration/integration/document/*.go              | OS 适配      | 能力适配器声明 + 缺失时能力状态「未支持」，不进状态机                                |
| 8   | Windows 兼容仅编译级 shim（6 个 build tag 文件）；无生产部署证据                                                                    | pluginbuild/*_{unix,other}.go                        | OS 适配      | 首批矩阵不含 Windows 真机；进程树终止差异在适配器实现                                |
| 9   | 无 cgo；纯 Go 驱动；沙箱架构 amd64/arm64                                                                                            | Dockerfile*、config.go                               | 服务部署     | Node 无对应约束；原生依赖按导入清单声明                                              |
| 10  | 沙箱依赖 Docker daemon（docker.sock 挂入 API 容器，sibling 容器）                                                                   | compose、entrypoint                                  | OS 适配/部署 | 不受信执行宿主 S1 起独立设计；不挂 docker.sock 进 Gateway                            |
| 11  | 插件可为 Python/Ruby/Go/TS 独立进程（本地依赖 Python3、Ruby）                                                                       | plugins/*、start-local.sh                            | OS 适配      | 导入报告记录运行时要求；KeeCo 内置工具不依赖解释器                                   |
| 12  | 单一 YAML 配置（无环境变量读取）；密钥在 YAML；容器内 /etc/tlaic/platform.yaml → /run 0600                                          | platform/config/load.go、entrypoint                  | 服务部署     | KeeCo 已实现同等（校验 YAML、无 env 读取）                                           |
| 13  | PostgreSQL 17 必需（事件/状态/租约/密文/bytea + pg_notify LISTEN）；Redis 必需（限流/OTP/配额）                                     | config.go、repository                                | 服务部署     | PG 为权威存储已确立；pg_notify 唤醒换为轮询/游标（不作为正确性依赖）；Redis 按需后置 |
| 14  | 无对象存储；文件全在本地卷与 bytea                                                                                                  | deploy、0344                                         | OS 适配      | S3 制品存储适配（元数据/字节分离）                                                   |
| 15  | 端口拓扑：API 8080/28080、gateway 8081、edge Caddy 80/443(h3)、内部 DNS runtime-api.internal/gateway.internal、host.docker.internal | compose、config.go                                   | 服务部署     | KeeCo 默认 4310 单入口；内部拓扑是多副本阶段（S3）适配项                             |
| 16  | CORS 白名单 + WS Origin 精确匹配；网关绕过 fake-IP 的 DNS 233.5.5.5                                                                 | middleware、.env                                     | 服务部署     | S2 网关域处理；本地回环服务仍验证来源                                                |
| 17  | 前端 localStorage（主题/语言/侧栏/草稿/预览等 ~15 类键）与 sessionStorage（runtime 游标）                                           | frontend grep                                        | 客户端       | 不改原前端行为；新客户端按 3.4 节缓存分区设计                                        |
| 18  | 浏览器权限：麦克风（getUserMedia+AudioContext+MediaRecorder PCM/webm）、剪贴板；无 Web Notifications                                | streamingSpeechCapture.ts、copyText.ts               | 客户端       | ASR 流 S2 迁移时保留；通知走服务端渠道                                               |
| 19  | 桌面优先 SPA；viewport/Tailwind 响应式前缀；无独立移动布局/PWA                                                                      | app/index.html、styles                               | 客户端       | 后续客户端阶段处理；本轮不宣称移动支持                                               |
| 20  | 静态托管期望：/assets/ 一年不可变、/healthz、/docs 会话门禁、/platform-config.json 外部工具用                                       | nginx.conf、Caddyfile                                | 服务部署     | KeeCo 已覆盖 SPA/资产；docs 与 platform-config 待按域实现                            |
| 21  | 上传上限 nginx 256m / Caddy 32MiB；下载必须鉴权 XHR；无 presigned URL                                                               | nginx.conf、Caddyfile                                | 服务协议     | S3 制品存储设计分块/断点/摘要时对齐                                                  |
| 22  | KeeCo 当前：Node 24（.nvmrc）、npm workspaces、macOS 开发机验证                                                                     | 本工程                                               | 服务部署     | CI 与 Linux 容器为既有验证边界（见 verification.md）                                 |

## 2. 首批真实支持目标

| 维度              | 首批目标                                                       | 状态                                                       | 后续目标                      |
| ----------------- | -------------------------------------------------------------- | ---------------------------------------------------------- | ----------------------------- |
| 服务端 OS         | Linux x64 容器（Node 24 官方支持矩阵内）、macOS arm64 本地开发 | 协议测试 + macOS 实测；容器配置检查（daemon 未起，未运行） | S3 首批矩阵实测安装/启停/升级 |
| CPU               | x64、arm64                                                     | 设计预留（无原生依赖）                                     | 随 OS 矩阵验证                |
| 浏览器客户端      | 原有 React SPA（同源）                                         | 已托管加载（业务 API 未迁移）                              | S2 起逐域兼容                 |
| CLI               | Node CLI（doctor/monitor/db）                                  | 可用                                                       | S1 增加运行时观测             |
| 桌面壳 / 移动 App | 不在本轮                                                       | 设计预留（公开契约不依赖 Node/Cordis/宿主）                | 客户端阶段                    |
| 数据库            | PostgreSQL 17                                                  | 事务迁移已真实验证                                         | S1 起领域表；S3 多副本        |
| 沙箱/不受信执行   | 进程级隔离边界                                                 | S1 契约 + 本地受信执行                                     | 独立宿主（S2—S3）             |

## 3. 差异进适配器的落地约束（对 KeeCo 代码）

- 文件路径、进程启动/终止（Windows 进程树 vs Unix 信号）、外部二进制（poppler/tesseract）只允许出现在能力适配器及其清单声明中；Agent 状态机与领域服务不出现 `process.platform` 分支（当前已核查 `apps/api/src`、`scripts/dev.ts` 仅使用 Node 标准 API，未做跨平台验收声明）。
- 本机服务即使只监听回环也要校验调用身份与来源（S2 身份前置前，运行时写命令仅限本地可信使用）。
- 部署拓扑差异（单机/多副本/云端调度设备）通过装配与基础设施适配解决，不改变领域模型。
