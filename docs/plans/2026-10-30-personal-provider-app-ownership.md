# 个人提供方应用所有者模型与使用闭环

> **For Claude:** 按本计划限定范围执行，使用 executing-plans 的分批检查方式；用户明确授权 `claude --model=zai/glm-5.3`、`--permission-mode auto`，由监督者复核与验收。不得改权限模式或提交发布。

**Goal:** 个人用户无需企业管理员即可登记自己的提供方应用，重新打开后选择并用于连接授权；同租户其他人、其他租户和另一类主体不能读取或覆盖。

**Architecture:** 所有者来自服务端 Principal，以 `{ kind: 'account' | 'local-owner'; id: string }` 表达 accountId/ownerId。核心存储是应用归属权威；统一授权门和认证引擎都校验持久归属。HTTP 不接受 owner 字段，前端仅消费已过滤的应用目录。现有 account/local-owner 解析边界保持不变，本批不冒充已完成设备身份迁移。

**Tech Stack:** TypeScript、Cordis、SQLite/PostgreSQL、Fastify、React、Vitest、Claude Code。

## 固定接口与边界

1. `connection-core-store.ts` 导出 `ProviderAppOwner { kind: 'account' | 'local-owner'; id: string }`；`ProviderAppRecord.owner: ProviderAppOwner | null`，缺失/空 owner 的历史 personal 应用不具备可使用的个人归属。
2. `saveApp` 输入增加 `owner?: ProviderAppOwner | null`，personal 新写必须显式提供合法 owner；非 personal 禁止 owner。`listApps` 增加 `owner?: ProviderAppOwner` 过滤（与其他显式过滤条件取交集）。存储层不把 tenant/user ID 猜成 owner。
3. personal 的 `tenantId` 只保留首次登记时的内部凭据分区，更新时保持该值；owner 是唯一归属权威。唯一性为 provider + appType + ownerKind + ownerId + clientId，独立于当前租户。enterprise 按租户、product 全局独立唯一，三类不会互相覆盖。秘密按已保存应用的 tenantId 读取/更新，不能使用调用者临时租户替换原凭据分区。
4. SQLite 添加版本化迁移，不修改 v1 语句校验和，重开不得重跑低版本迁移；PG 新增 `0336_personal_provider_app_owners.sql`，不修改 0335。旧 ID、外部账号/连接引用和旧秘密保留；旧 personal 的 owner 保持 null，不自动认领。隔离迁移测试验证前后引用与重开。
5. 引擎 `saveAppFor`、`listAppsFor` 改接 Principal。`BeginAuthInput` 增加可选 `principal?: Principal` 以保留已存在内部 product/enterprise 调用；使用 personal 时必须有服务器 Principal 并与传入 scope 一致。路由显式传入已验证 Principal，不接受请求体 owner/Principal。
6. 列表只包含自己的 personal、已允许的企业目录和受信产品配置；显式 appId 及重新授权都验证真实归属。省略 appId 时优先自己的 personal；同优先级多应用要求显式选择，不能随机选。产品写入仍拒绝；企业管理员评估器缺失仍拒绝。桌面/移动禁止 confidential 客户端，Web 可按现有凭据加密端口保存，秘密不得出现在列表/日志/响应中。
7. 个人页面支持保存、重开读取、显式选择和继续连接，失败保留可恢复草稿。连接 API 请求外形保持现有 `/api/v1/connections/apps` 与 attempts；前端增加 appId/connectionId 传递，重新授权绑定既有连接。目录行新增 `personalAppClientTypes: readonly ClientType[]`（服务端根据提供方与宿主过滤，设备端不含 confidential）；前端据此提供登记选项。`providerCatalog` 可用性不能因缺产品应用而藏掉可登记个人应用的入口。

## 委派与文件范围

| 任务    | 文件范围                                                                                                                                                                   | 验证与交接                                                                                               |
| ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| 2A 存储 | connection-core-store.ts、新 PG 迁移、connections-core-store.test.ts / .pg.test.ts                                                                                         | SQLite 新建/升级/重开、并发唯一性、跨所有者、旧数据保留；PG 使用独立测试库临时 schema                    |
| 2B 后端 | auth/engine.ts、management-authorization.ts、registry.ts（目录能力）、connections-v1.ts、auth-engine / management-authorization / registry 测试、新 personal-app-flow 测试 | Principal 归属、跨同租户用户、跨主体种类、显式 appId、无企业个人闭环、秘密分区、未授权零副作用           |
| 2C 前端 | shared/connections 下相关文件、ProfileConnectionsPage 与对应 CSS/测试；独立 acceptance 脚本                                                                                | 登记→保存→重开→选择→开始授权、失败草稿、键盘与窄屏；真实 SQLite/API 的浏览器验证与提供方协议测试分开表述 |

三项按固定契约并行，只修改各自文件；共享 dist 由监督者统一构建。执行者先完成代码与有意义测试、定向 lint/格式和可独立静态检查，再交接；不单独全仓构建、不写日常数据、不读真实秘密、不启动更多代理。任务冲突通过交接文件反馈，不能跨范围覆盖。

## 监督验收

- 保存批前工作区基线到 `.local/identity-connector-personal-apps/`，仅比较本批增量。
- 核对 CLI init 的模型与 auto，监督文件差异并返工；所有执行者结束后统一 build、定向测试/类型/lint/格式与全仓 check。
- PostgreSQL 只使用独立测试库的临时 schema；浏览器只使用独立 SQLite/附件/cookie/端口，结束清理。禁止日常库测试写入与自动迁移演练。
- 协议/权限测试可用确定性外部提供方夹具，但明确不是 GitHub/飞书授权验收。本批不涉及模型行为，不调用或替换模型。真实外部授权如缺用户提供方配置则如实记录未验收。
- 不将 API、单测或构建通过等同于生产安装、外部服务授权或设备身份迁移完成。

## 状态

| 任务 | Claude session                         | 状态                                                     |
| ---- | -------------------------------------- | -------------------------------------------------------- |
| 2A   | `a101f685-7b1d-4411-afdb-0ee6c234ee9f` | 完成：所有者存储、SQLite v2 / PG 0336、历史保留与隔离    |
| 2B   | `9da6c401-58ee-4f18-ab78-4f7cb2d6ff1c` | 完成：Principal 归属、双重授权校验、秘密分区与 HTTP 契约 |
| 2C   | `54ed1768-0494-4dee-a1de-8e7dd9e334e0` | 完成：登记/选择/重授权、异步失效处理、真实 HTTP 传输     |

全部委派与续跑初始化日志均已核验 `model=zai/glm-5.3`、`permissionMode=auto`。本批命令额外指定 `--effort medium`；模型和权限模式不变。监督通过中断并恢复原 session 返工，最后三项均正常交接，所有本批 CLI 进程已退出。中间被监督中断的运行不计作成功交接。

## 监督修正与实际验收（2026-10-30）

- SQLite v1 的 8 条迁移语句与批前基线逐字节一致。新增迁移保留旧行与引用；异常的带租户 product 历史行不进入合法全局 product 唯一索引，不删除或合并。个人记录按 owner 唯一，更新保留首次凭据分区。
- 重新授权固定原连接的应用，拒绝更换绑定及缺应用的历史连接；个人应用在管理门与引擎内分别核验 owner。HTTP 严格拒绝伪造 owner，响应不回传 owner、秘密或秘密引用。
- 机密应用新登记缺秘密在落行前拒绝；秘密服务错误不暴露原文；秘密写失败残留行不能开始授权。设备宿主对所有应用种类拒绝 confidential。
- 真实联调修正 POST attempts / 未完成 continue 返回值，统一返回已持久化的 AuthAttemptView，避免前端缺 pending 状态而空白。连接客户端按真实 API helper 签名直接发送 body，取消/断开用 DELETE、操作更新用 PATCH；新增最终 fetch 方法/路径/JSON 断言。
- 个人入口完成登记、保存、重新打开选择、已有连接继续添加，以及按原 appId/connectionId 重新授权。保存/授权的迟到响应不能清新草稿或覆盖新绑定，关闭/卸载取消已知尝试；首次 OAuth 登记不会因尚无应用而隐藏回调地址输入。
- 监督者修正测试夹具的 UUID v7 与类型声明，并将浏览器脚本改为明确命名的本地协议提供方，避免把伪令牌用于真实 GitHub。新弹窗使用当前共享设计令牌；未修改其他并行任务的全局样式和规则。

| 检查         | 实际结果                                                                                                                                                                                                                                |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 后端构建     | `npm run build:server` 通过；最终 `npx tsc -b apps/api --force` 通过，确保验收使用最新产物                                                                                                                                              |
| 后端定向回归 | 14 文件、214 测试通过，含真实 SQLite 路由闭环、所有者/迁移、授权门、认证引擎、沙箱与已有调用回归                                                                                                                                        |
| PostgreSQL   | 独立临时数据库内运行 core-store PG 集成，2 测试通过；数据库与临时配置已删除，`created=true/cleaned=true/exitCode=0`                                                                                                                     |
| 前端回归     | 共享 connections 与 ProfileConnectionsPage 共 15 文件、107 测试通过                                                                                                                                                                     |
| 前端类型     | `npm run typecheck -w @keeco/client` 通过                                                                                                                                                                                               |
| 定向静态检查 | 本批源码/测试/验收脚本 ESLint、Prettier 通过；`node scripts/check-style-tokens.mjs` 通过                                                                                                                                                |
| 浏览器       | 真实独立 personal-local 宿主、SQLite、附件、cookie、端口：登记失败保留草稿→键盘重试→真实保存→宿主重启→读回同一 appId→显式选择→协议连接完成→原绑定重授权→已有连接添加入口；1440/390/320px 核验，`passed=true/cleaned=true/pageErrors=[]` |
| 全仓限制     | 本轮全仓 lint 快照仍为既有 219 errors / 5 warnings；tools 类型检查剩余 36 errors，全部位于本批未改文件，本批文件零错误。全仓 check 不记为通过，未继续执行可能触达默认共享数据库的全仓测试链                                             |

证据位于 `.local/identity-connector-personal-apps/`：`logs/backend-final.log`、`logs/client-tests-final.log`、`logs/pg-tests.log`、`logs/pg-isolation-report.json`、`browser/report.json` 与窄屏/完成截图。原始 CLI 日志和批前文件摘要同目录保存。新增浏览器入口为 `scripts/acceptance/personal-provider-apps.mjs`。

## 保留边界

本批恢复个人**提供方应用**闭环，未宣称完成整份连接器架构。真实 GitHub/飞书/腾讯 OAuth 未验收；浏览器完成的是明确声明的 secret-input 协议夹具，不涉及模型。客户端零账号、本机 ownerId/设备身份迁移、旧无主个人应用的可恢复认领迁移、Agent 委托与持久审计等仍属后续任务。企业管理员评估器缺失时继续拒绝。未提交、推送或发布；验收数据使用独立存储，未修改日常运行配置。
