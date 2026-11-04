# KeeCo 资源整改实施与验收

> 后续状态已更新：最小工作集、插件宿主进程隔离、持久挂载配额、SQLite 会话存储及远端恢复见[续批实施与部署](2026-10-13-resource-remediation-continuation.md)。下文保留前批验收范围与当时的部署状态，不应据此判断远端仍停止。

日期：2026-10-13。对应 [整改计划](../plans/2026-10-12-keeco-resource-remediation.md) 和 [原始审计](2026-10-12-keeco-concurrency-resource-storage-audit.md)。本记录描述当前工作区代码；不是发布声明，也不是完整容量认证。

## 实施状态

| 项目                   | 当前结果                                                                                                                                                | 边界 / 后续工作                                                                                                                                          |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| F1 / P1 附件发布与删除 | 已修复。记录和 digest 协调；发布前持久化 verifying 意图；物理对象使用独立 generation；删除失败保留引用及容量占用。PG、SQLite、内存遵循同一契约。        | S3 已验证本地协议替身；本轮不操作用户的真实 S3 对象。总量为保守逻辑计额，跨用户重复引用会重复计额，不等同于磁盘实际可用空间。                            |
| F2 / P1 释放误判       | 已修复。尽力运行所有嵌套清理；失败聚合、限时等待、失败资源保留；重试不会重复已确认的清理。真实 Cordis → Composition → owner 的失败可达 release_failed。 | 超时表示未确认，不代表任意第三方代码已被终止；不能用成功回执掩盖不合作的清理函数。                                                                       |
| F3 / P1 自动归档       | 已修复。定时器明确 apply；按真实 tenant 轮转；跨实例锁；按 xmin 验证删除；内容摘要后缀保护不可变对象；API 关闭等待正在执行的归档。                      | 存储失败后未入账的不可变对象仍需独立的孤儿对象保留/回收策略。不能未经核验删除已有冷数据。                                                                |
| F4 / P1 并发预算       | 已修复已接入的语言模型及受支持原生操作的准入竞态。共享 provider 归属决定预算桶；真实 inference HTTP 前原子 reserve；按实际 usage settle；重试逐次预留。 | 不是对供应商错误价格/usage 的保证。输入计数不可信时按模型容量预留，因此比估算更保守。带上限但缺失定价/容量、不可验证的原生媒体操作会拒绝，不能静默放行。 |
| F5 / P2 热更新         | 已修复已复现问题。revision 淘汰过时加载；更新钩子随 effect 释放；next 单次调用；插件 handle 操作原 Fiber。                                              | 通过 1000 次重启回归，未做所有插件组合的长期浸泡。                                                                                                       |
| F6 / P2 检查点恢复 | 已接入 Session 完整运行状态检查点＋持久事件后缀恢复，包含投影版本、工具历史、上下文、Surface、关系状态与绝对序号；带摘要校验、writer fence 和失效回放。1千/1万/10万事件、fork、未完成调用和真实 AgentFactory 恢复通过。 | 检查点仍保存受字节预算约束的完整历史，不能称最小工作集或无限历史。自定义消息投影、格式/版本不兼容时回退有界原始事件重放；原始事实不删除。 |
| F7 / P2 SSE            | 已修复已复现积压。异步权限等待期间按 item/attempt/epoch/kind 合并 preview；队列/帧/缓存有界；权限超时关闭；慢连接强制结束。                             | preview 可丢弃；恢复依赖持久事件 cursor。不是可靠消息队列。                                                                                              |
| F8 / P2 公平准入 | PG 跨实例资源队列与 SQLite 单所有者队列按用户轮转、同用户 FIFO；模型、受支持原生操作和工具执行共用资源准入；真实 Run outbox 和 bridge 领取按用户公平。未配置消费上限的模型同样受并发约束。 | 实际执行中失联的槽不靠超时自动归还，须上游结束证明；排队者消失可占据队首到等待截止。容量初值固定，未进行大规模长时 SLO 压测。 |
| F9 / P2 附件维护       | 已实现 API 定时 GC、上传截止与过期恢复、分页对象枚举、有限批次和上传/存储预算；关闭时释放扫描器。                                                       | 单次外部 I/O/数据库等待仍受底层超时控制；整个平台的 trace、日志、备份和沙箱磁盘配额尚未统一。                                                            |
| F10 / P2 CPU / 隔离 | 异步 trace codec、SQLite worker；新增固定上游版本的 OpenSandbox server/workspace 镜像与启动前内核探针，CPU/内存/无 swap/PID/FD/单文件/总临时盘/日志/只读根目录受限，真实超限试验通过。API compose 同时设置进程资源上限。 | 受信 Cordis 插件仍共享 API 进程；同步 JSON/任意插件代码没有独立 CPU 隔离。持久 host mount 还需宿主文件系统 quota。新镜像已独立验收，未替换远端常驻部署。 |

四项 P1 保持已修复。本轮补齐 F6 完整运行状态恢复、F8 跨实例公平准入及 F10 外部执行资源隔离，并在隔离环境验收。完整历史的最小工作集化、受信插件独立进程、持久挂载文件系统 quota 和长时容量认证仍属于未完成边界，不能据此宣称所有资源问题已消除。

## SQLite 与 PostgreSQL 的职责

遵循 [多端存储分层设计](../plans/2026-10-01-local-storage-tiers-design.md)：完整节点继续使用 PG；desktop-lite 可采用 SQLite；移动端实现平台 SQLite 的同一领域端口。此次没有把完整 PG 应用切换到 SQLite，也没有引入内存后端作为缺失能力的静默替代。

新增 `SqliteDatabase` 受信宿主：独立 worker、WAL、FULL synchronous、foreign_keys、busy_timeout、版本检查、原子命令批次、有限 IPC 队列、请求截止。独立 owner 数据库持有 OS 锁，禁止同一文件两个写入所有者；进程退出后由 OS 释放。路径规范化，拒绝硬链接入口，数据库文件权限 0600。

当前领域适配器仅有：

- `SqliteArtifactMetaStore`：附件发布、引用、状态、幂等、存储用量。
- `SqliteBudgetReservations`：与 PG 相同的原子预留、幂等结算、未知用量保留、受控恢复。
- `SqliteFairScheduler`：领域资源队列、原子领取、按用户轮转和受控释放；与 PG 适配器共用契约。

尚无完整 lite profile、身份/会话/Run/outbox 全部适配、多端复制和移动端实现。资源调度 v1→v2 升级已验证保留未确认执行的占额；其他领域的历史数据升级与整库备份/恢复仍需单独演练，不能将此项视为所有历史版本的升级认证。Worker 的请求截止会拒绝调用并请求终止线程，不等于对任意长时间 native SQL 的内核 CPU 限制。

## 配额与恢复语义

- 默认附件单对象 128 MiB、总逻辑存储 100 GiB、单用户 10 GiB；在途上传全局 32、单用户 4。配置位于 `artifacts.limits`。上传按最大对象容量预留；最大时长 5 分钟、空闲 30 秒，15 分钟后可回收失联上传。
- 输入队列全局 1000 项 / 64 MiB；单用户 32 项 / 4 MiB；单项 1 MiB。幂等回放不重复占额，终态释放额度。
- 产品上下文最多 10000 行 / 16 MiB；Harness 冷恢复原始事件行数保护为 100 万、累计事件 16 MiB，冷恢复同时 4 个、60 秒准备期限。超限明确拒绝，不静默截断原始历史。Session 普通事件预算 15 MiB，另留 1 MiB 给结束/收敛事实；缓存检查点本身最多 16 MiB，过大时保留原始事实、跳过缓存。
- 资源排队全局 1000、每资源 128、每用户 32；默认等待 30 秒，上限 60 秒。模型全局 32、同 provider 16、同用户 4；工具全局 32、同用户 4。PG 实例共享额度，SQLite 在唯一宿主事务内执行。模型先取得 provider 槽再取得全局槽，避免等待 provider 占满全局。workflow 编排父调用不占工具执行槽，其实际子调用仍受约束。
- 每 512 条新增已持久化事实尝试生成检查点。检查点为可丢弃的 V8 序列化缓存；摘要、身份、版本、序号或写入所有权失效时不作为权威事实。PG 元数据读取不加载检查点大字段。
- SSE 单连接待检查 preview 最多 32 个键 / 256 KiB；权限检查 5 秒；hub 最多保留 128 个 session、每个 32 帧、每帧 16 KiB。
- trace 异步 codec 同时 4 个，展开上限 8 MiB。归档逐条读正文，不保留一整个批次的正文/压缩缓冲。
- 未收到可信 usage 的预留 **不会仅因时间经过而释放**。它保留请求关联，等待确认上游结束后按完整预留保守结算。未知请求可能导致后续调用拒绝，这比崩溃后重复超支更安全；本轮没有自动推断远端结束的逻辑。
- 已确认且窗口到期的预算行由有界维护删除；reserve 重放必须与原内容一致，冲突报错。预算行是准入状态，不替代 usage 审计账本。

受控恢复入口（默认只读，配置必须明确指定）：

```sh
npx tsx scripts/maintenance/provider-budget.ts --config /private/config.yaml
npx tsx scripts/maintenance/provider-budget.ts --sqlite /private/authority.db
```

只有在核实对应请求的上游执行已结束后，才执行：

```sh
npx tsx scripts/maintenance/provider-budget.ts --config /private/config.yaml \
  --confirm-ended <reservation-uuid-v7> --upstream-terminal-verified
```

该操作按全额预留计费到准入窗口，不凭空生成真实 usage，也不把失联请求按零用量放行。SQLite 维护入口须由当前唯一宿主执行，或停止宿主后使用；不能抢占它的 owner 锁。

资源槽的只读检查和确认释放另用 `scripts/maintenance/dispatch-capacity.ts`，接受相同的 `--config` / `--sqlite` 参数；确认操作同样必须显式传入 `--confirm-ended <slot-uuid-v7> --upstream-terminal-verified`。列表保留请求关联，不能以进程消失或时间经过作为远端已结束的证明。

## 验收与证据

可重复入口：`node scripts/acceptance/resource-remediation.mjs`。先构建当前工作区，再执行隔离测试。PG 只使用 `.local/test-database.yaml` 中的独立 TEST 数据库，各套件创建唯一 schema；API 同时拥有独立附件目录、cookie 和本地模型/对象存储替身；清理在 finally/afterAll 中执行。SQLite 使用临时目录，包含强杀独立进程后的 WAL/owner 恢复与 integrity_check。

本轮去重后 **34 个测试文件、254 项通过、0 项失败、2 项真实 S3 测试跳过**。后端构建、所选整改测试类型检查通过；改动范围 ESLint 为 0 error / 2 个旧 disable 注释 warning。汇总见 [summary.json](evidence/2026-10-13-resource-remediation/summary.json)。

证据目录：[2026-10-13-resource-remediation](evidence/2026-10-13-resource-remediation/)。主要行为：

- 两个 PG 连接池竞争同一预算；Memory / PG / SQLite 的并发发布、删除失败计额和未知预算恢复契约。
- 真实 Cordis 嵌套清理失败、挂起、重试及发布所有者回执；1000 次重启不积累钩子。
- 实际 API 原生网关被预算拒绝时返回 429，不触达本地上游；成功时输出上限落实到协议正文，usage 结算。
- 实际 API 定时器 → HTTP 对象存储 → 多 tenant 冷账本；关闭等待归档；双 archiver 与更新行竞争不误删。
- SQLite 忙 SQL 不阻塞主线程，128 项队列溢出拒绝；强杀恢复不出现未提交行。
- 慢权限检查下 1000 个 preview 合并，保留最新帧；上下文的压缩、权限和 fork 既有回归继续执行。
- 新旧回归还覆盖调度续租、会话持久化、对象读取消、S3 协议替身和 OpenSandbox 模拟资源回收。

新增 P2 回归覆盖：双 PG 连接池共享并发额度、用户公平轮转、队列上限、取消与未知执行保留；真实 PG outbox 连续用户 A/A/B 领取顺序为 A/B/A；10 万条 turn 事实恢复保持绝对序号、工具/上下文状态与 fork 边界；检查点 writer fence、损坏摘要及真实 AgentFactory 缓存恢复/损坏回退。性能数据只用于本轮回归，不构成延迟承诺。

在远端独立创建本轮 OpenSandbox server，构建配套资源镜像，通过 SSH 专用转发执行 `agent-studio-browser.mjs --verify --opensandbox-config <本轮私有配置>`。真实 API / 临时 TEST schema / 独立附件与 cookie / 确定性模型完成 5 次调用，沙箱文件读写、命令、禁止外网及终态收敛通过。见 [opensandbox-resource-profile.json](evidence/2026-10-13-resource-remediation/opensandbox-resource-profile.json)。

另用 `sandbox-resource-limits.mjs <私有配置>` 在专用临时沙箱内验证：FD 打开到 1021 后 EMFILE、244 个新增子进程后 EAGAIN、多文件写满 256 MiB 后 ENOSPC、CPU throttling 增长、超额内存子进程被 OOM kill 且服务继续响应、只读根目录拒绝写入。全部通过并清理，见 [kernel-resource-limits.json](evidence/2026-10-13-resource-remediation/kernel-resource-limits.json)。这不是对生产任意镜像、持久挂载或长期吞吐的认证。

测试后已清理临时数据库 schema、附件、沙箱、独立 server、SSH 隧道及私有配置；构建镜像保留供后续部署，原常驻 OpenSandbox 未替换。远端测试 API 按用户授权停止，未恢复旧代码连接迁移后的共享库。

没有运行未隔离的全量旧测试；全局 `tsconfig.tools.json` 检查仍包含许多其他旧测试的类型错误。改动范围的独立类型检查和构建另行记录，不能称整个仓库所有检查通过。

## 迁移及运行环境

已完成日常库前向迁移至 `0249_dispatch_queue_order.sql`。包括此前待应用的 0243–0245，以及本轮新增 0246 资源公平调度、0247 Session 检查点和 0248 请求关联，以及 0249 独立于等待期限的排队序号。未改已应用迁移校验和，未重写实体 ID 或历史密文，未向日常库写测试实体。

用户授权暂时停止远端 `keeco-test-api-1` 后，按运行所有权保护完成迁移，没有绕过 admission 锁。当前本地由工作区 `scripts/dev.ts` 管理自动编译、API 重启及 Vite；API 进程 cwd 是当前 KeeCo 工作区，Vite cwd 为当前工作区 `src/client`。8080 页面含 Vite 热更新入口，`/health/ready` 返回 ready/database ready；数据库迁移头、监听进程及 TEST 清理结果见 [local-runtime.json](evidence/2026-10-13-resource-remediation/local-runtime.json)。没有切换到独立发布快照。

远端测试 API 仍停止。恢复它需要按当前源码构建并部署匹配的 API 与沙箱资源镜像；本轮没有将老容器重启，也没有更换远端常驻服务配置。当前本地 8080 已可用。新沙箱启动探针强制检查资源约束，旧的无配额 profile 会明确拒绝；配套部署方式见 [OpenSandbox resource profile](../../deploy/opensandbox/README.md)。
