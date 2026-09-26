# KeeCo

全平台 Node.js / TypeScript 后端重构的独立核心工程，直接使用官方 Cordis。**继续使用原项目的前端，不重建 React 页面，不调整原有界面、交互或前端组件。**

当前交付为 Foundation 0.1 + S1 运行时核心：可独立安装、启动、构建、测试和观察的后端基础设施，以及带调用权威账本、事务 outbox、崩溃恢复与回退屏障的 Agent 运行时。没有 Go 依赖；Node 统一托管原前端制品与 API，不分别部署前后端。目前尚未实现旧业务 API 的完整替代。

**整体重构入口：[系统级重构与迁移总计划](docs/plans/2026-09-17-system-refactoring.md)。** 覆盖 S0—S4：基础收口与盘点、原生运行时和导入、平台服务、Document 与企业部署、数据切换及 Go 全面退役；标明各阶段状态、交付物和验收条件。

**当前重点：Cordis、能力与可回滚组合。** 普通 Cordis 插件提供能力，组合通过 profile 与不可变修订生成原生 preset；依赖激活、服务隔离和卸载使用官方机制。API 基础插件已接入批量装配，能力替换、候选失败清理和历史组合重新挂载已有定向验证。生产发布持久化、历史代码归档及调度切换仍待接续，开发者用法见[能力插件与组合](packages/plugins/README.md)。

**插件底座重写进度（2026-09-26）：** API 与 CLI Worker 已用有序、版本化 bundle 解析各自的 Cordis profile，启动前核对 Cordis/Loader peer 版本；系统状态返回配置修订 ID。市场中的受信插件只有在实际激活完成后才报告 `active`，释放也有显式过渡态。持久发布记录固定代码制品引用与摘要；Run 提交事务封存发布 ID 和代际，静态节点遇到已发布组合时拒绝接单。节点按精确版本装载、旧 Run 排空、跨进程热切换与自动回滚仍待实现，详见[架构当前状态](docs/architecture.md)。

标准 Skill/MCP 安装已有持久生命周期恢复：API 重启后自动清理中断的新版本激活，并在封存 Run 排空后继续完成释放；多个 API 实例对同一安装串行清理。旧版本启用流程没有持有跨进程锁，其遗留的 `activating` 状态仍须显式恢复；释放失败仍保持可见并需显式处理。此处不代表发布级热回滚已完成。
使用标准插件生命周期时，数据库连接池至少配置两个连接，以便释放锁和 owner 清理并行使用。

**核心能力插件接入：** Document、渠道提供者/运行、Budget、Agent Loop 与 Orchestration 已接入官方 Cordis；API/Worker 复用执行与预算工厂，原领域账本和授权保持为权威。预算当前覆盖执行边界、限流和费用记账；钉钉当前仅发送。范围、卸载及回滚边界见[核心能力插件接入](docs/plans/2026-09-25-core-capability-plugins.md)。

**个人多设备与端云协作（设计待实施）：** 单一入口为[多端统一产品及实施规格](docs/plans/2026-09-22-multi-device-product-spec.md)。扫码连接后自动检查新设备缺项，确认后补齐云模型配置并按授权同步更新；已有配置默认保留。共享会话、记忆、成果及审批，按轮选择手机/电脑/企业执行；连接自己的设备与邀请他人协作分别授权。规格包含逐状态体验、具体契约/事务边界、源码接入映射、D0—D5 交付与 U01—U16 验收。模型全部在云端，受信官方 Cordis 插件提供增量能力，原前端保持不变，真实多端功能仍待实现。

工程展开见[基于 Cordis 插件的设备互联技术方案](docs/plans/2026-09-23-cordis-device-network-design.md)：每台电脑/个人服务器独立安装，默认扫码或设备码配对、WebRTC 自动直连及中继兜底，SSH 为可选服务器入口。多个设备进入协作仍是同一个用户；方案明确插件职责、现成组件、最小代码增量、安装与负载预算及实机验收门槛。

当前 Web 基础不等于已完成四端客户端。方案第 0、4.5—4.8 节补充标准宿主契约、Windows/macOS 桌面与 Android/iOS 移动的分别适配；共享协议和宿主代码，按平台交付安装、系统能力与生命周期证据，不用浏览器访问替代原生适配。

**2026-09-19 接续：** 当前已增加身份会话、数据库模型目录、插件/技能/发布、Document/制品及知识/记忆/Matter 等领域实现，完整迁移尚未验收。最新证据见[接手验证](docs/verification/2026-09-19-takeover.md)，剩余范围见[阶段验收账本](docs/plans/2026-09-19-migration-status.md)。下方 Foundation/S1 功能列表保留早期交付窗口，不能作为完整当前能力或退役范围清单。

## 快速开始

需要 Node.js 24、npm 11；可通过 .nvmrc 选择 Node 版本。

```sh
npm ci
npm run setup
npm run dev
# 单端口开发（可选）：在 config 的 YAML 里取消 dev.ui 注释并重启 dev，
# http://127.0.0.1:4310 即同端口提供原前端热更新页面与 API
# 未启用时也可双端口开发前端：npm run dev:client（Vite 5173，/api 代理到网关）
```

API 默认地址：http://127.0.0.1:4310。dev 管理 TypeScript 增量构建与 Node 自动重启，Ctrl+C 关闭子进程。setup 仅在缺失时创建 config/local.yaml，不覆盖已有配置。服务配置来自 YAML，不读取环境变量或 .env。

`config/local.yaml` 仅用于经校验的本地基础设施与运行设置，不提交到仓库。模型、供应商、路由、grant 与加密凭据由数据库模型网关管理；已有目录和受控导入实现，旧业务数据 apply 与对账另行验收。当前源码仍有 catalog-less 的开发模型/Echo 路径及 worker 代替真实提交者的待修接线，不能作为认证生产运行能力；E01 正在实现真实主体、发布修订和调用授权闭环。不要按早期配置说明把模型业务目录搬回 YAML，也不要用 Echo 证明真实模型成功。

不受信工具须通过实测可用的 OS 隔离执行；同用户子进程和清空环境变量不构成凭据隔离。当前有 macOS Seatbelt 与进程树关闭证据，Linux/Windows 不受信执行及资源配额仍待验收，未支持平台拒绝执行。具体限制见 [P07](docs/verification/P07.md)。

Redis 连接配置缺省为 `redis: null`。客户端及计量配额等消费者已有接线，部署、故障及关闭行为继续按 [P08](docs/verification/P08.md) 与 [P09](docs/verification/P09.md) 验收；业务执行权威仍在持久领域账本中。

```sh
npm run build
npm start
npm run cli -- doctor
npm run cli -- monitor
npm run cli -- runs list --status running   # 账本观测；服务未运行也可查（runs --help 看全部）
# 自定义配置：npm start -- --config config/custom.yaml
```

原前端源码已迁入 `src/client`，`npm run build` 同时产出服务端与客户端（`dist/client`），http://127.0.0.1:4310 同端口提供原有前端页面和 Node API；生产形态不需要 Vite/独立前端服务器。未构建客户端时可单独开发后端，CLI 明确显示 ui: not-imported。

## 已实现

| 部分         | 内容                                                                                                                                                                                                                                                                                                              |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 工程         | npm workspaces、严格 TS、ESM、锁文件、ESLint、Prettier、架构守卫                                                                                                                                                                                                                                                  |
| Gateway      | Fastify、原前端静态托管、SPA 回退、同源 API、请求 ID、安全响应头、live/ready 分离                                                                                                                                                                                                                                 |
| Cordis       | 官方 cordis@4.0.0-rc.10，启动入口直接装配、Monitor 官方插件接入                                                                                                                                                                                                                                                   |
| Monitor      | L2—L5 事件、有界内存、淘汰计数、HTTP/SSE 和订阅清理                                                                                                                                                                                                                                                               |
| Agent 运行时 | Run/调用/attempt/检查点权威账本、事务 outbox、代际幂等键、租约恢复、取消收敛、回退屏障、预算                                                                                                                                                                                                                      |
| 执行平面     | ExecutionTarget/能力/命令/回执契约、sideEffect 分类、本地受信适配器、隔离插件宿主（子进程 + scrubbed env + 逐调用超时）、ModelClient 端口（Echo/Scripted 测试适配器 + openai.chat/anthropic.messages HTTP 适配器）                                                                                                |
| 生态导入     | DSH/Skill/MCP 清单静态检查、importable/partial/rejected 判定、入库查询；导入恒不可执行                                                                                                                                                                                                                            |
| 协作         | 外层 Run 状态机与命令矩阵、参与者准入、消息线程、每协作事件日志（EventsAfter + SSE 实时尾随）、外层↔内层 reconcile 收敛、waiting_input 协议、多代理并行分支编排（agents 2–8 扇出 + 逐分支事件 + 汇合/失败取消兄弟分支）、旧前端协作 WebSocket 兼容层（channel 只读流 + runtime 全双工信封，子协议协商与回放续传） |
| PostgreSQL   | 有界连接池、事务迁移、advisory lock、已应用迁移校验和、Run 账本表、同库复用的 keeco schema 隔离                                                                                                                                                                                                                   |
| CLI          | doctor / monitor / db migrate / db migrate-identity（旧身份迁移对账，dry-run 先行）/ runs list·show·events（账本观测，服务离线可查）/ users list·create·reset-password（身份引导与恢复）/ acp serve·connect（ACP stdio Agent 角色与隔离对端）                                                                     |
| 身份         | 邮箱密码登录、HttpOnly SameSite=Strict 会话 Cookie（PG 持久会话、可撤销）、登录失败限流锁定（loginAttempt 契约）、/me 三端点、修改密码（撤销其他会话）、PBKDF2-SHA256 600k 兼容哈希；单租户本地作用域                                                                                                             |
| 验证与运维   | 单元/API/真实数据库测试（内存与 PG 双后端组合约）、容器配置、CI、前端契约基线核对                                                                                                                                                                                                                                 |

身份已有密码登录、会话撤销、限流与改密，以及协作 actor/participant 写操作守卫；两个协作 WS 已增加存续期会话复验。运行主体、同作用域资源权限、企业组织/租户授权和 participant 读隔离继续验收。详见各域报告，不能用登录成功推导完整授权。

旧 OAuth、邮箱 OTP/找回密码、品牌登录入口、组织同步、服务账号、跨租户选择和旧哈希兼容等目前未实现或受到限制，仍须按原接口/数据清单核对迁移。登录配置公告“禁用”只反映当前可用性，不构成退役这些产品能力的批准；不得沿用早期“合理迁移”的文字把它们从总目标删去。

模型网关和 Document 已有领域实现。模型协议、SSE 及供应商选择的本地测试不替代真实供应商与持久授权验收；分支账本及汇合已存在，实际并发执行仍须单独证明。协作 SSE 和两个旧 WS 已部分适配，完整命令、重连与原页面流程的缺口见 [WS 协议映射](docs/migration/collaboration-ws-protocol.md)。

Cordis 结构已直接使用官方原生 API：启动入口负责装配，Monitor 作为插件接入，自有协作运行时负责业务状态与回退。详见[架构及当前状态](docs/architecture.md)。

## 保留原前端

原前端（app / admin / shared 三个界面树、静态资源、本地插件依赖包、文档站源码）已从 TongminLAIC-AI-Platform/frontend 迁入 `src/client`，迁移只修正目录引用，页面、交互和组件保持原样。后端适配现有前端的路径、方法、请求/响应、Cookie/租户上下文和实时协议。新 Monitor 的 SSE 是诊断接口，不替换原协作 WebSocket。原生后端模型可独立设计，通过接口适配保持前端行为。

已记录现有传输层的三个文件摘要，可只读检查基线变化：

```sh
npm run frontend:check
```

这不是全量兼容测试；尚不能将旧前端流量直接全部切到新后端。详见 [前端兼容边界](docs/frontend-compatibility.md)。

## API

| 路径                                                      | 用途                                                                                           |
| --------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| GET /health/live                                          | 进程存活                                                                                       |
| GET /health/ready                                         | 当前配置所需依赖就绪；数据库失败或未迁移返回 503                                               |
| GET /api/v1/system                                        | 真实进程、Cordis、组件与数据库状态                                                             |
| GET /api/public/v1/login-config                           | 登录能力公告（仅密码登录；OAuth/OTP 均公告为禁用）                                             |
| POST /api/v1/auth/login                                   | 邮箱密码登录，Set-Cookie 发会话；失败限流带 loginAttempt                                       |
| POST /api/v1/auth/active                                  | 两步登录第二步：确认会话并绑定 surface/租户（单租户直选）                                      |
| POST /api/center/v1/auth/logout                           | 登出（撤销会话并清 Cookie）                                                                    |
| GET /api/center/v1/me · /api/v1/me · /api/self/v1/profile | 当前会话主体（旧前端 MeResponse 形状）                                                         |
| POST /api/center/v1/auth/change-password                  | 修改密码（校验当前密码，撤销其他会话）                                                         |
| POST /api/v1/runs                                         | 提交 Run（幂等键去重；断线不取消，后台推进）                                                   |
| GET /api/v1/runs                                          | 分页列出 Run                                                                                   |
| GET /api/v1/runs/:id                                      | Run 详情（含状态、输出、用量）                                                                 |
| GET /api/v1/runs/:id/events                               | 持久业务事件 + 游标；断档返回快照重取信号                                                      |
| GET /api/v1/runs/:id/checkpoints                          | 检查点列表                                                                                     |
| POST /api/v1/runs/:id/cancel                              | 取消（显式命令，收敛迟到回执）                                                                 |
| POST /api/v1/runs/:id/rewind                              | 回退到检查点（代际递增，旧回执归档）                                                           |
| POST /api/v1/imports                                      | 清单静态检查并记录（恒不执行）                                                                 |
| GET /api/v1/imports                                       | / :id 导入记录查询                                                                             |
| POST /api/v1/collaborations                               | 创建协作（属主自动入席）                                                                       |
| GET /api/v1/collaborations                                | 键集分页列出协作                                                                               |
| GET /api/v1/collaborations/:id                            | / participants / messages / events 协作详情、参与者、消息线程、事件游标                        |
| GET /api/v1/collaborations/:id/events/stream              | SSE 实时尾随事件日志（id=seq，?after= / Last-Event-ID 续传）                                   |
| POST /api/v1/collaborations/:id/participants              | 参与者准入（代理仅能以理由加代理为 contributor@task）                                          |
| POST /api/v1/collaborations/:id/messages                  | 发消息（:messageId/withdraw 撤回）                                                             |
| POST /api/v1/collaborations/:id/runs                      | 提交外层 Run（requestKey+prompt 摘要幂等）                                                     |
| POST .../runs/:runId/command                              | cancel/interrupt/resume/retry/pause/continue 命令矩阵                                          |
| POST .../runs/:runId/ask / input                          | waiting_input 问询与答复（答复续接新 attempt）                                                 |
| GET /api/v1/monitor/events                                | 当前诊断窗口                                                                                   |
| GET /api/v1/monitor/stream                                | SSE 替换窗口快照                                                                               |
| GET /api/self/v1/collaboration-channel                    | 旧前端兼容 WS 只读事件流（子协议 tlaic.collaboration-channel.v1，afterSequence 续传）          |
| GET /api/self/v1/collaboration-runtime-channel            | 旧前端兼容 WS 全双工命令/事件信封（子协议 tlaic.collaboration-runtime.v1，订阅/回放/run 控制） |

除表末两个 `/api/self/v1` WebSocket 兼容端点外，这些是新平台公开协议，未宣称兼容旧前端的业务路由。Run 状态以数据库账本为权威（无数据库时为单节点内存）；Monitor 仅保存内存诊断，不是持久运行状态或审计账本。

## 数据库与容器

默认 database: null，可先验证无业务持久化的基础工程。启用 PostgreSQL：

```sh
npm run infra:up
# 按 config/example.yaml 注释显式启用 config/local.yaml 中的 database
npm run build
npm run db:migrate
npm start
```

开发数据库绑定 127.0.0.1:55432，使用独立数据卷，示例密码仅供本地开发。npm run infra:down 停容器但保留卷。服务启动不会自动迁移。

所有表都创建在独立的 `keeco` schema（`database.schema`，默认即它）。因此可以直接**复用已有系统共用的数据库**：连接串指向同一库、同一凭据即可，public 中已有表不受任何影响，同名表也不会冲突。复用旧项目数据库时，把其真实连接串粘贴进 gitignored 的 config/local.yaml（注释里已留占位模板），再运行 `npm run cli -- db migrate --config config/local.yaml`；凭据不进入源码、日志或文档。

已有 KeeCo schema 若尚未到 UUID v7 数据切换阶段，可用 `npm run cli -- db migrate --through 0112 --config config/local.yaml` 只执行到指定版本的连续迁移。迁移器仍核对所有已应用文件的校验和，且不会跳过中间版本；`0113/0114` 会改写历史数字主键，普通迁移在已有 schema 上保持拒绝，必须等备份、停写和完整演练后再单独安排切换。

```sh
docker compose -f deploy/compose.yaml --profile platform up --build -d
```

Compose 在迁移成功后启动 API，绑定 127.0.0.1:4310。已配置数据库时身份激活，业务 API 与协作 WS 端点要求会话登录；角色级授权与多租户隔离仍待后续实现，部署面仍限可信本地使用。外部 PostgreSQL 镜像用其标准初始化变量，平台应用依然只读 YAML。

## 验证

```sh
npm run check
```

包含 lint、架构守卫、类型检查、单元/HTTP/SSE/生命周期测试、构建和格式检查。真实 PostgreSQL 测试读取 .local/test-database.yaml，缺失会明确跳过；仅指向专用测试数据库。CI 建立独立测试库。[验证记录](docs/verification.md)列出实际结果及未验证项。

## 当前代码目录

```text
apps/api/                 Node Gateway、页面托管与 API 组合根
apps/cli/                 Node 诊断与迁移命令
src/client/               原前端（app/admin/shared + Vite/TS/Vitest 工具链，workspace @keeco/client）
packages/contracts/       wire schema 与类型
packages/config/          YAML 配置
packages/monitor/         有界诊断采集
packages/plugins/         Cordis Loader 装配清单（API / worker profile）
packages/storage/         PostgreSQL 与迁移
packages/agent-runtime/   Run 账本、Agent Loop、执行平面与恢复
packages/imports/         生态清单静态检查与记录
packages/collaboration/   外层协作协调（状态机、参与者、消息、事件、收敛）
packages/identity/        身份域：用户/会话存储、密码哈希、登录限流
public/                   客户端静态资源源目录（头像、Logo 等）
vendor/                   本地插件依赖包（@keeco/plugin-* tarball）
docs/site/                原文档站源码（Docusaurus，内容在 docs/site/content）
migrations/               forward-only SQL
deploy/                   后端容器、开发数据库与边缘代理配置
tests/                    后端验证
```

设计见 [架构](docs/architecture.md)和[实施计划](docs/plans/2026-09-17-foundation.md)。保留业务能力、数据、Document 和协作语义；Node 直接实现原前端所需接口，新工程不引入 Go 源码、工具链，也不建设临时或永久的旧 Go 服务兼容接入。
