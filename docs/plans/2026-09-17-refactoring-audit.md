# 系统级重构排查记录（2026-09-17）

**Goal:** 对照《系统级重构与迁移总计划》，区分已有实现、已验证能力、待修正问题和缺失业务，为并行分工提供依据。

**Architecture:** 保持 Node.js / TypeScript、官方 Cordis、原前端及同源统一交付；业务数据由数据库管理。本文记录排查结果，不改变运行代码、旧库或正在由 Kimi 实施的身份模块。

**Tech Stack:** 当前仓库的 Node 24、TypeScript、Cordis、Fastify、React、PostgreSQL、Vitest。

初次代码与测试快照：2026-09-17 21:48—21:52，Asia/Shanghai；22:06 后针对并行更新补充复核。代码仍在其他任务中演进，后续领取任务前须复核。关联：[总计划](2026-09-17-system-refactoring.md)、[并行任务清单](2026-09-17-parallel-refactoring-worklist.md)。

## 1. 范围与证据

- 核对总计划全部阶段和跨端/云化约束、初次快照的 7 个现有业务/基础包、API/CLI 入口、4 个 SQL 迁移、构建部署、迁移盘点文档与原前端传输代码。
- 只读检查旧项目模块与入口目录：当前为 **34 个 `backend/internal/modules` 目录、23 个 `backend/cmd` 目录**。旧清单写“约 31 个领域”，需要更新；不根据旧清单推断每张表都已完成字段映射。
- 代码追踪覆盖模型请求/回执、工具派发、协作分支、WS、子进程宿主、Cordis 资源释放、固定租户作用域及公开入口。
- 运行前后端类型检查、选定后端测试、全量客户端 Vitest、依赖守卫和前端基线；用纯内存/本机假 HTTP 服务复现四个缺口。没有使用真实供应商密钥，也没有向旧数据库写入。
- 本次不是全部旧代码逐行审计、真实身份验收或生产切换验收。后续各域仍需逐路由、逐表、逐场景对账。

**并行更新补记：** 其他任务已修正 Gateway 的 WS 升级分发；本轮 22:06 重跑 dev-ui 与 collaboration-ws 共 11 项全部通过，R10 转为回归保持。随后可见 Kimi 在途的 `packages/identity/`、认证路由及 `migrations/0005_identity.sql`，不再标为“没有身份代码”；本轮未验收该未完成任务。P01 的目录、0005 编号与公共文件修改窗口均保留。

本地原始输出位于 `.local/refactoring-audit/`：`source-hashes.json`、`source-hashes-followup.json`、`behavior-probes.json` 及各检查日志。它们是本地辅助证据，本文保存可供其他任务阅读的结论。

## 2. 当前能力重新定级

| 部分                               | 核实后的状态                                                                                     | 后续工作                                                          | 任务             |
| ---------------------------------- | ------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------- | ---------------- |
| 官方 Cordis                        | `apps/api/src/runtime.ts` 直接创建 Context，Monitor 是官方插件；独立 `cordis-runtime` 包已不存在 | 验证全部资源的失败清理，更新过期描述                              | P00、P02、P18    |
| 原前端                             | 源码已在 `src/client`，Vite 产物为 `dist/client`；390 个测试文件通过                             | 业务 API 兼容、真实页面验收、生产打包                             | P19、P20、各领域 |
| Agent 账本                         | 有 Run/call/attempt/outbox/checkpoint、内存及 PG 仓储                                            | 工具准入、提交崩溃窗口、取消和调度正确性                          | P02              |
| 协作                               | 外层状态机、SSE、分支记录和汇合存在                                                              | 幂等范围、真实 Agent 绑定、多分支恢复和协作回退                   | P05、P12         |
| 协作 WebSocket                     | 两个旧路径及子协议已有实现，不再是“尚未开始”                                                     | 完整命令、历史 REST、身份/Origin/撤权、客户端实测                 | P06、P01、P19    |
| 模型适配                           | OpenAI Chat / Anthropic 非流式 HTTP 适配器和 mock 测试存在                                       | 数据库模型入口、协议完整性、流式/取消及真实调用                   | P03、P04         |
| 模型数据                           | 新项目没有模型领域仓储；又出现 `models.default.apiKey` YAML 入口                                 | 按用户确认改回数据库管理供应商/密钥/模型，YAML 配基础设施与主密钥 | P03、P00         |
| 隔离执行                           | 同用户 Node 子进程、空 env、fd 3 协议、超时 kill                                                 | 不是安全沙箱；文件/网络/进程权限、启动超时及资源上限待实现        | P07              |
| 生态导入                           | 只接受自定义静态清单，结果 `executable: false`                                                   | 真实生态格式、安装、准入、启停及版本兼容                          | P10、P11         |
| PostgreSQL                         | schema 隔离和迁移机制已有                                                                        | 领域迁移、测试资源隔离、备份与切换                                | P22、P23         |
| Redis                              | 仅配置结构，没有客户端或业务消费者                                                               | 连接生命周期、键空间、原子限流/配额等按需接入                     | P08、P09、P01    |
| 身份                               | Kimi 正在实施；补查已出现 identity 包、认证路由和 0005 迁移，未验收                              | 保留 Kimi 所有权，依其实际交付验收                                | P01              |
| Document/制品/知识/渠道/Agent 编写 | 有原前端与旧文档，没有对应新后端领域实现                                                         | 逐域实施及数据核对                                                | P12—P16、P21     |
| 企业运行形态                       | 没有独立 worker、持久调度与多副本故障验收                                                        | 调度、排空、审计、容量、部署矩阵                                  | P17、P18、P20    |
| SDK/设备/移动                      | 有设计约束，没有 SDK 或设备执行节点                                                              | 公开协议先行；客户端另行交付                                      | P19、P24         |

## 3. 优先修正项

优先级：P0 为进入真实凭据、多用户或不受信执行前必须修正；P1 为阶段验收前必须修正。下表的任务编号指并行清单。

| 编号 | 优先级           | 证据与触发                                                                                                                                         | 影响与修正要求                                                                                               | 负责人任务                   |
| ---- | ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ | ---------------------------- |
| R01  | P0               | `agent-runtime/src/service.ts` 按模型返回的 tool name 创建调用，target 仅检查注册表；本地复现 `tools: []` 时仍执行模型指定的已注册 `audit.private` | 注册不等于授权；执行前交叉校验 Run 允许工具、认证主体、能力版本与参数 schema，撤权后不得继续派发             | P02；授权端口来自 P01        |
| R02  | P0               | `execution/providers.ts` 的非 2xx 分支直接将响应正文前 200 字符拼入 Error；本机假上游回显占位密钥后，错误信息包含该占位密钥                        | 可传播至回执、Run 错误与观测；错误只保留可公开字段，禁止记录原始凭据/供应商错误正文                          | P04                          |
| R03  | P0               | `execution/isolated.ts` 只设置 `env: {}`，子进程继承同一 OS 用户和文件权限                                                                         | 不能宣称凭据不可达；配置文件 `0600` 对同用户子进程不构成隔离。强化前仅允许受信代码/显式禁用不受信入口        | P07                          |
| R04  | P0               | `app.ts` 使用进程级固定 `runtime.tenantId/workspaceId`；WS 明确未认证，部分 actor/owner 来自请求                                                   | Kimi 提供身份，领域负责人在查询/写入/订阅/重放处消费授权；不能只加一个登录页面或 HTTP hook                   | P01 + 各领域；P00 接线       |
| R05  | P1               | `config/index.ts`、`app.ts`、README 出现 `models.default.apiKey`，与用户明确的数据归属冲突                                                         | 从数据库读取供应商/路由/授权和加密凭据；错误的 YAML 业务配置不作为目标架构继续扩展                           | P03、P00                     |
| R06  | P1               | 模型重放将原工具参数重建为 `{}`；本机假上游 `finish_reason: length` 返回被当正常响应接受                                                           | 持久化原始工具调用及必要协议元数据，处理截断/拒绝/无效结构；供应商工具名映射另做协议验证                     | P02 持久化契约，P04 协议适配 |
| R07  | P1               | 协作 `submitRun()` 的摘要仅含 prompt；换 `agents` 列表同 requestKey 被当 duplicate，本机复现                                                       | 摘要覆盖全部语义输入，明确 collaboration/主体/操作范围；核对现有 `(tenant, workspace, request_key)` 唯一约束 | P05                          |
| R08  | P1               | 分支目前执行相同 prompt，工具为空；agentId 主要记录在分支；`dispatchAll()` 单次逐项 await                                                          | 已有分支账本不等于完成真实多 Agent 配置和受控并发。绑定已发布 Agent/模型/工具，证明并行且有配额              | P05、P12、P17                |
| R09  | P1               | `POST /api/v1/runs` 在返回 202 前 `await service.dispatchAll()`；后台 setInterval 也可重叠运行                                                     | 慢模型仍阻塞提交响应；持久接收后返回、后台有界消费，防止重叠扫描与关停竞态                                   | P02、P17、P00                |
| R10  | 已修正，保留回归 | 初次 `tests/dev-ui.test.ts:156` 两次失败；其他任务随后改为 Gateway 单点仲裁，22:06 两文件 11 项复测通过                                            | 不再重复修复；P20/P06 保持 HMR 与业务 WS 共存测试，真实开发页面另验                                          | P20 与 P06；P00 接线         |
| R11  | P1               | WS `UNSUPPORTED_COMMANDS` 包含 input.provide、approval.decide、plan.* 等；旧前端会调用                                                             | 两个 WS 入口已存在但协议不完整；补齐或明确阻塞对应功能，不能宣称旧协作页面已兼容                             | P06                          |
| R12  | P1               | `deploy/Dockerfile` 的 npm ci 前未 COPY agent-runtime/collaboration/imports manifest；`apps/api/package.json` 未声明这些直接导入的包               | 当前本机 hoisting 可能掩盖问题；必须在干净容器安装、构建、启动验证                                           | P20、P00                     |
| R13  | P1               | `scripts/check-boundaries.mjs` 的 workspace 图只遍历 apps/packages；源规则主要检查 `from`；客户端已迁入 src/client                                 | 扩展 SDK/客户端及动态导入、别名和新增适配器边界；现有守卫通过不等于所有新边界已覆盖                          | P19、P00                     |

还需专项故障测试：Run 创建→初始 checkpoint→首次 call 间退出；外层 planning→分支提交中途退出；超出租约的模型请求；取消时进程树未停；子进程 ready 永不返回/无换行超大帧/伪造回执；Monitor 异常影响控制流。这些是按代码路径发现的待验证项，本文不把它们全部宣称为已复现缺陷。

## 4. 本轮实际验证

| 检查                                              | 结果                                                               |
| ------------------------------------------------- | ------------------------------------------------------------------ |
| 服务端 `tsc -b`                                   | 通过                                                               |
| 工具/测试 `tsc -p tsconfig.tools.json --noEmit`   | 通过                                                               |
| 客户端独立 TypeScript 检查                        | 通过                                                               |
| 根 ESLint                                         | 通过；其配置排除客户端，不能代替客户端 lint                        |
| `scripts/check-boundaries.mjs`                    | 通过；覆盖不足见 R13                                               |
| `scripts/check-frontend-baseline.mjs`             | 3 个摘要通过，不等于全 API 兼容                                    |
| 后端无数据库选定测试                              | 9 文件、68 项：67 通过、1 失败（R10）                              |
| 初次单独重跑 dev-ui                               | 5 项：4 通过、同一项失败                                           |
| 并行修正后复测 dev-ui + collaboration-ws          | 22:06 两文件、11 项全部通过；日志 ws-concurrent-recheck.log        |
| 客户端 Vitest/jsdom                               | 390 文件、2,984 项全部通过；存在 jsdom getComputedStyle 伪元素提示 |
| 四个本地行为探针                                  | R01/R02/R06 的截断/R07 均复现                                      |
| PostgreSQL 组合约/镜像构建/真实模型/身份 E2E/负载 | 本轮未执行                                                         |

执行环境 Node 不在默认 PATH，npm 也未在当前 shell 中提供；本轮用已安装的工具入口运行上述检查，不宣称 `npm run check` 全绿。`.local/test-database.yaml` 指向回环专用测试库且与 local.yaml 数据库不同；但现有测试会 TRUNCATE 多表，而其他任务正在执行，因此本轮不接管该共享测试库。并行实现时每任务独立测试库/schema，并由集成人串行跑共享集成测试。

主要命令（项目根目录；客户端测试在 `src/client` 运行）：

```sh
node node_modules/typescript/bin/tsc -b
node node_modules/typescript/bin/tsc -p tsconfig.tools.json --noEmit
node src/client/node_modules/typescript/bin/tsc -p src/client/tsconfig.json
node node_modules/eslint/bin/eslint.js .
node scripts/check-boundaries.mjs
node scripts/check-frontend-baseline.mjs
node node_modules/vitest/vitest.mjs run tests/foundation.test.ts tests/dev-ui.test.ts tests/isolated-host.test.ts tests/model-adapters.test.ts tests/cli-runs.test.ts tests/api-runs.test.ts tests/api-collaborations.test.ts tests/collaboration-ws.test.ts tests/collaboration-domain.test.ts
# cwd: src/client
node node_modules/vitest/vitest.mjs run --environment jsdom
```

## 5. 文档与迁移策略冲突

1. 总计划 S0 写“已完成”，其完成条件又写“五份清单尚未生成”；文件实际都存在，但 API 盘点仍是端点组，部分表格被未转义的 `|` 拆坏，数据映射不是字段级成品。
2. 总计划基线还写 Cordis 待移包、Monitor 待插件化、只导入 430 个前端制品；与当前源码结构不符。本轮更新总计划现状，不重写历史验收记录。
3. 初次 WS 文档和总计划落后于代码；其他任务已补交 WS 描述与升级修正，本轮进一步区分“已支持命令”和“完整旧协议”。不能继续分配从零实现，也不能只剩认证一项就宣称全部兼容。
4. `data-mapping.md` 写“未连接旧库”，而后续记录已有同库 schema 复用；“public 零接触”应明确为不修改旧业务表，受控读取/迁移另有边界。共享数据库不意味着模型模块已接入旧表。
5. 部分模型盘点使用 `model_catalog`、`model_provider_routes`；前序实际只读核查对应表是 `models`、`model_routes`。P22 需按当前 schema 和 forward migrations 重建映射，不能据文档直接造 SQL。
6. 密钥记录互相矛盾：不能笼统要求“旧 security 全部不复用”，也不能复制所有密钥就假设兼容。读取旧密文需要匹配旧主密钥/历史密钥，或先受控解密重加密；会话、网关 API Key、签名证明分别确定继承/轮换策略，与 Kimi 对齐。禁止输出明文或把供应商密钥清单放 YAML。
7. 自有 `tlaic-build-plane` 不能因依赖 BuildKit 等外部工具就整体归为“外部服务”而绕过 Go 退役要求。自有控制代码由 P12/P20/P22 明确重写或经业务确认退役，第三方工具单列。
8. 当前 `git ls-files` 为 0，分支 `codex/foundation` 无提交。没有可供隔离 worktree 使用的版本化基线；先由 P00 建立不含密钥的基线交付方式，不能让多个智能体假设有一个稳定 HEAD 后直接开分支。

## 6. 排查结论

工程已具备可继续发展的运行时基础，前端源码迁移也已有较强的单元验证；**S1 仍需修正与集成验收，S0 的文档闭环也未完成**。应先并行修正执行授权、模型/凭据边界、协作幂等、执行宿主与统一入口，再将数据库模型网关、身份、制品存储等作为后续领域接入点。

身份实现归 Kimi；本文没有向 Kimi 发消息、另开身份任务、修改其代码，也没有替其宣称验收通过。执行分组和接口交接规则见[并行任务清单](2026-09-17-parallel-refactoring-worklist.md)。
