# KeeCo 并发、性能、资源与存储审计

审计日期：2026-10-12。对象：**当前工作区源码，包括未提交修改**；基线 HEAD `30948e8bca98067f3b747e4a9ad239843189787b`。这是代码审计与隔离复现，不是生产容量认证；没有修改业务实现、启动/切换服务、连接日常共享数据库或执行生产维护脚本。

对照材料：[Cordis/Harness 核心比较](../research/2026-10-12-deepseek-harness-cordis-review.md)、[应用就绪性审查](../research/2026-10-12-cordis-harness-application-readiness.md)。外部版本沿用前次核验的 Harness `d743267388641bc76f17c45ce8b4c231aed1d32c`、Cordis `c261dd2c13d65b1994adb1cdc10d7dba61542523`。

## 结论

**KeeCo 已经解决或显著改善 Harness 默认存储、跨进程执行所有权、请求幂等和部分资源释放问题，但仍存在可复现的数据丢失、释放误判、归档失效和并发超额问题。** 不能称为“和原版一样只能单线程用”，也不能因为接入 PostgreSQL、提供 Worker 和并发参数就判定资源治理完成。

本次没有确认 P0（正在发生的全局数据损坏或全站故障）。应优先处理下面四项 P1；规模与长时运行问题列为 P2。P1/P2 是整改优先级，不表示已在生产发生事故。

| 编号 | 级别 | 问题 | 确认程度 |
| --- | --- | --- | --- |
| F1 | P1 | 去重附件的发布、删除、GC 未形成同一并发协议，可误删仍需使用的 blob | 实际服务＋真实临时文件复现；元数据为内存实现，PG 同样是分离 SQL |
| F2 | P1 | Cordis 内层清理失败跳过后续清理，外层吞错；上层可能误记释放成功；永不完成的 disposer 卡住释放 | 当前核心源码复现＋调用链审查 |
| F3 | P1 | 自动 trace 归档只执行 dry-run；且定时器仅覆盖配置中的单个 tenant | 调用点确认＋归档函数默认行为复现 |
| F4 | P1 | TPM、消费上限采用检查旧计数后执行、事后扣账，不能提供并发硬限额 | TPM 超额复现；消费门禁同形源码证据 |
| F5 | P2 | 热更新期间配置更新丢失、更新钩子随重启积累；waterfall 可重复执行终端回调 | 当前核心源码复现 |
| F6 | P2 | 长会话上下文先全量加载历史；冷恢复读取完整日志；分页不等于内存有界 | 快照复现＋冷读调用链 |
| F7 | P2 | SSE socket 已设限，但预览 Promise 链在权限检查前无界；连接/权限缓存按进程或连接计数 | 1,000 帧延迟检查复现＋源码 |
| F8 | P2 | 并发限制分散在执行路径，缺少贯穿输入排队、bridge、模型、工具、附件的资源预算 | 架构/调用链审查，未做压力测试 |
| F9 | P2 | 附件通用 GC 未接入定时任务，陈旧 uploading 不过期；GC 全量枚举，存储总量无统一预算 | 调用点检索＋陈旧 staging 复现 |
| F10 | P2 | 主进程 CPU 隔离不完整、同步归档压缩；沙箱保护取决于执行目标，不能覆盖所有插件 | 当前核心阻塞复现＋目标实现审查 |

## 对照上游：哪些已经解决，哪些只是部分解决

“已解决”仅表示这里指明的代码路径具备相应机制，不表示本次验证过生产故障切换、负载上限或所有部署配置。

| 上游问题/维度 | KeeCo 当前状态 | 依据与边界 |
| --- | --- | --- |
| JSON 单文件全量重写、双实例内存快照覆盖 | **正式主存储路径已替换** | `packages/storage/src/index.ts:15` 使用异步 pg Pool；session/run/账本写入由 PG 实现，不依赖 Harness 默认 JSON Domain |
| SQLite 同步调用阻塞事件循环 | **对应主存储问题已消除** | 主路径异步 PostgreSQL；不代表 JSON 序列化/压缩等 CPU 工作异步化 |
| 同会话重复提交、重复调度 | **已有实质解决机制** | `packages/session/src/admission-pg.ts:33` 事务、提交凭据唯一性、session 行锁；`packages/agent-runtime/src/store/pg.ts:1391` SKIP LOCKED、条件抢占 |
| 多执行者、旧执行者迟到写入 | **已有实质解决机制** | `packages/plugin-platform/src/session-persistence.ts:14`、`:134` 绑定不可变 fence、数据库时钟租约；run ledger 校验；并非单纯本地锁 |
| 无运行并发控制 | **部分解决** | `AgentRunService` 有 normal/debug 分槽及续租；配置默认 4＋1；bridge 和直接模型/插件路径不能据此自动认定受同一限制 |
| 无共享限流 | **部分解决** | `apps/api/src/app.ts:2710` 选择 Redis/PG；`packages/quota/src/pg.ts:5` 原子窗口；RPM 原子消费与 TPM/消费上限的事后记账是不同保证 |
| 插件版本漂移、运行期间被新配置覆盖 | **上层明显改善** | composition revision、publication、owner claim、run 绑定；本次相关测试通过；底层 `fiber.update()` 的 F5 仍存在 |
| 异步 effect 初始化与重入卸载竞态 | **继承 Harness 的修复有效** | 重入 restart 等待 setup；初始化失败回滚；UNLOADING 拒绝新 effect，均复现通过 |
| 清理出错/不返回 | **仍存在底层缺口** | F2；上层记录失败的机制不能观察到已被 Cordis 吞掉的异常 |
| 子进程/文件句柄不能确认释放 | **部分解决** | ArtifactByteReader 实际 destroy＋close 确认；OpenSandbox kill/close、TTL、清理重试；本次 byte-reader 7 项通过 |
| 所有工具无资源隔离 | **不能这样概括** | OpenSandbox 请求 CPU=1、memory=1Gi、TTL、输出上限、maxSandboxes；本地 Seatbelt 能力明确拒绝不支持的隔离；可信插件仍在进程内 |
| 网络下行无界 | **部分解决** | session SSE 默认最多 200 条/进程、socket 待写 >2MiB 关闭、poll 合并；preview 入队仍有 F7 |
| 监控事件无限保存 | **已有限制** | `packages/monitor/src/index.ts:14` 默认 300、最多 10,000 条，message 截断，最多 32 订阅；不是持久追踪保留策略 |
| 长日志/会话读取全量化 | **仍存在** | F6；PG 分页 API 与日志快照不等于调用方按内存预算消费 |
| 只压缩 prompt、原始日志仍增长 | **仍需生命周期政策** | 保留原始事实是合理设计；需要热冷分层、删除/保留规则和预算，不能用静默截断替代 |
| 附件只有写入，没有删除和补偿 | **接口已改善，正确性未完成** | `ArtifactService.remove/collectGarbage` 和内容去重已实现；F1/F9 说明不能直接上线并行回收 |
| 追踪无归档能力 | **实现存在、自动执行有缺陷** | 手动 API 传 `apply`；自动 tick 漏传，见 F3 |
| 多副本随意扩展 | **有保护但不等于可线性扩容** | `runtime-admission.ts:71` schema 锁、`:99` executionAuthority 独占锁；同 authority 需要明确路由/分片，不能只增加相同进程数 |
| 数据库无连接/超时边界 | **已改善** | pool 默认 5、最多 50；连接等待和 SQL 超时 5 秒；物理 client 错误监听；仍需全实例连接预算和排队背压 |
| 缺乏观测 | **已有基础，容量证据不足** | `app.ts:4760` 连接池拥堵诊断；`:5030` RSS/heap；还需事件循环延迟、队列年龄/字节、租约续租延迟、GC/归档进度的持续指标 |

前次 Harness 的 background jobs、浏览器 session Map、CompressionLimiter 等插件级结论不能直接认定 KeeCo 同样存在：本次没有找到这些原实现直接装配的同名路径。KeeCo 自有自动化/执行目标/上下文路径按 F6–F10 的实际代码评估；没有完成所有外部插件逐包审计，不把检索未命中当作全局不存在。

## P1：先处理正确性和长期可用性

### F1 — 附件引用与 blob 删除之间存在数据丢失窗口

证据：`packages/artifacts/src/service.ts:85–119,163–180,202–248`；`blob.ts:196–212`；`pg.ts:118–155`。内容寻址的 blob 被多个 artifact、甚至不同 tenant 引用，但提交、元数据状态更新、引用计数查询、删除是分离操作。

实际复现：

1. A 上传内容成功。B 上传同样内容，在 blob commit 后、metadata available 前暂停。
2. 删除 A，此时 B 的 blobKey 尚未发布，引用计数为 0，共享文件被删。
3. B 继续完成，返回 `status=available`，随后读取失败。

另外两种危险路径也复现：B 元数据提交返回 false 时，补偿逻辑直接删共享 blob，使 A 不可读；上传处于 verifying、staging 仍待 commit 时运行 GC，会把它当残留删除。后者是 **GC 并发调用的缺陷**，本次没有发现应用定时调用该 GC，不能声称正在自动误删。

整改：引入 **blob 对象行＋引用/上传保留状态＋租约/代次**。发布前在同一权威协调协议下保留 blob；删除进入待回收状态，经过安全窗口并重新确认引用及活跃上传后才删除。所有上传、remove、GC、失败补偿使用同一协议；不要单独给 GC 加一个进程内 mutex，也不要让失败上传直接删除一个可能已被其他记录使用的内容 key。状态更新增加 CAS/版本条件；同 idempotencyKey 的活跃上传必须返回同一结果或等待，不能随意 discard 对方 staging。

验收：两个独立服务实例＋独立测试 schema/附件目录，强制上述交错；再覆盖同 digest 不同 tenant、重复 idempotencyKey、元数据失败/中断、GC 和进程崩溃恢复。任何 available 记录都能读取其 digest 对应内容；不使用失效上传声明阻止永久回收。

### F2 — 上层的“释放完成”可能建立在底层吞错之上

`packages/cordis/src/fiber.ts:439` 把同一个 generator effect 的 disposer 反向串联。后执行的 disposer 先抛错时，剩余 disposer 不执行；`:694` 的 `_unload()` 捕获并只记录错误，dispose 仍 resolve。`packages/plugins/src/mount.ts:223` 只等待 loaderFiber.dispose；`owner-release.ts:15–37` 以该 Promise 是否 reject 决定 released/releaseFailed。

复现：同一 effect 的两个清理动作，首个执行者抛错，另一个没有执行，root dispose 却完成。另一个清理 Promise 不结束时，dispose 持续 pending，释放 gate 后才能完成。60ms 检查只用于确定 pending 状态，不是建议的生产超时。

整改：每个 effect 的所有清理动作独立尝试并聚合错误；错误上抛到 composition owner；失败资源保留可重试/诊断状态。为准备、drain、释放分别设定截止时间及状态迁移。**超时只能表示释放未确认，不能等价成功**；进程内不合作代码进入隔离/重启策略，子进程或沙箱由所有者执行 kill 并确认退出。避免处于不确定状态时再次分配同一外部资源。

验收：真实 Cordis effect 接上真实 composition/owner 适配层，不只 mock 一个会 reject 的 dispose；覆盖同步抛错、异步拒绝、永不返回、重复释放、外部资源仍存活。数据库 release receipt 不得成功，剩余清理仍应尝试。

### F3 — 自动归档配置生效，也不会真正归档

`apps/api/src/app.ts:4595–4607` 的 tick 调用 `archiveDueTraces(options)`，没有第二参数；`packages/traces/src/archive.ts:58–77` 默认 `run={}`，`!run.apply` 立即返回 dry-run。复现报告 `scanned=1, deleted=0, objectWrites=0`。因此“有定时器/归档接口”不能证明磁盘增长受控。

另有范围缺口：定时器只传 `config.runtime.tenantId`。多个人账号/企业实际资源 tenant 不等于该配置时，其他 tenant 不会被该任务扫描。手动 API `apps/api/src/traces.ts:179` 传递 apply，和该缺陷不同；已有一次性生产维护脚本也不能补足长期策略。

整改：自动 worker 明确调用 `{apply:true}`；按实际有到期数据的 tenant 分页公平调度，设每轮行数/字节/时长预算，启用跨实例任务认领，保留人工 dry-run。补上热表→冷存储→最终过期删除及租户政策；不要直接用无界 DELETE 替代。提供 backlog 最老时间、扫描/迁移/失败数、对象与账本一致性指标。

验收：虚拟定时器或隔离任务入口实际触发 tick，确认多个 tenant 都发生对象写入、账本提交、热行删除；重入、重复 tick、对象写成功后进程中断、并行 worker 均可收敛。

### F4 — 原子计数不等于并发预算预留

`packages/execution-plane/src/model-governance.ts:97–155` 的 TPM/消费检查是 peek；`:213–238` 完成后才扣实际 tokens，失败只记录诊断。PG/Redis 可以让每次扣账原子，却不能阻止多个调用同时通过尚未扣账的余额检查。

复现用实际 gate、QuotaGuard、accounting client，模拟模型响应：TPM=100，20 个调用先通过检查，每个返回 10 tokens，合计 200 后后续请求才被拒绝。没有发送真实模型请求。这是硬上限语义不足，不是 PG 计数丢失；最终用量账本与 token 窗口也不能混为同一保证。

整改：以真实资源 owner/provider 凭据为预算主体（同时保留个人/企业授权边界），在发送前原子 reserve 输入估算＋最大输出额度；完成后按实际 reconcile，失败/取消/超时有到期回收与已消耗结算，幂等 settlement。对无法预估或无法严格封顶的资源，明确软限额语义并加并发槽。不要只把 peek 改成 consume(1)。

验收：多进程并发、剩余额度仅容纳一个请求、流式中断、未知 usage、重复结算、窗口切换、worker crash、共享 provider 配额的多调用入口；未获预算的调用不触达 provider。

## P2：扩容与长期运行前补齐

### F5 — Cordis 更新与事件生命周期仍有上游缺陷

`fiber.ts:751` loading 时更新配置，复现只执行旧值 `[1]`，最终配置仍为 1；`events.ts:175` 的 internal/update 钩子没挂进 effect 生命周期，重启三次数量为 `[1,2,3,4]`；`:277` waterfall 的 next 两次调用会让最终回调执行两次；`:342` 动态事件取消后留下空 key（100 次留下 100 个）。

整改：用明确配置 revision/作业代次使相同依赖 epoch 下的更新也失效旧加载；按激活生命周期注册/清理 update 钩子；next 一次性防护；删空事件桶。按上游变更语义移植并保留 KeeCo/Harness 的 effect 修复，不能只整体替换依赖版本。KeeCo 不可变 composition revision 测试通过，说明上层已有保护，但无法覆盖所有原始 Cordis API 使用者。

验收：异步加载被更新/重启/卸载反复打断，最终只激活最新 revision；1,000 次激活/卸载后钩子、事件 key 和实际资源回到基线；二次 next 明确拒绝。

### F6 — 全量历史加载使单次请求成本随会话增长

`packages/session/src/context.ts:191–200,775–811` 每次 snapshot 从起点遍历所有 inputs/items，读完才找 compaction。实际 3,000 条输入读 4 页，构造 3,000 个 section / 300,000 字符；传入 inputChars=1 也不改变结果（该 budgets 字段当前未生效）。这是输入保真策略与资源预算之间的缺口，不能用删除/静默截断事实修复。

`packages/harness/src/runtime/agent-loop.ts:2776` 冷恢复 `handle.read(0, undefined)`；`packages/plugin-platform/src/session-persistence.ts:134` 未传 length 时无 SQL LIMIT。PG 消除了 JSON 全文件覆盖，但没有消除完整重放占用。

整改：先读取经权限过滤的最新有效快照/摘要锚点，再增量读取其后数据；历史明细按需展开/引用；按字节和 token 预算构建输入，超过预算触发有出处的压缩或明确拒绝。持久日志保真，应用投影可以增量重建。恢复采用经校验的 checkpoint＋分页重放，限制同进程并行冷恢复数。

验收：1千/1万/10万条历史，各种授权视图、摘要、fork、恢复，测 SQL 行数/字节、RSS 峰值、event-loop p99 和首次响应时间；有有效 checkpoint 时，新轮次的读取规模应主要取决于增量，不随总历史线性增长。

### F7 — socket 上限之前仍有应用层积压

`apps/api/src/session-events.ts:303` 检查 socket writableLength >2MiB；`:408–416` previewChain 每来一帧都追加 Promise，在串行权限检查结束前没有帧数/字节预算；`:389` previewRuns 也没有 TTL/容量回收（权限变化和连接终止才释放）。

复现：挂起第一次 previewVisible 后发送 1,000 帧，socketBytes=0、写出=0；释放检查后全部 1,000 帧依次写出，说明 socket 上限不能约束这段等待。未模拟真实带宽/RSS 压测。持久 poll 已做 pollPending 合并；heartbeat 仍进入 tail。

整改：预览是可丢弃数据，按 item 合并最新帧，设每连接/账号/进程帧数和字节上限；权限判定设截止时间，失败关闭/重新同步，不能跳过授权。缓存按活跃 run 淘汰；heartbeat 合并；持久事件只靠 cursor 回放，不能当预览丢弃。超过 socket 阈值后的连接清理需有最终 destroy 截止时间。

验收：权限服务慢/挂起、客户端不读、数千预览、长期连接/多 run、撤销权限；内存有界，连接与订阅最终释放，重连无持久事实丢失。

### F8 — 并发配置覆盖范围小于整个应用

`packages/config/src/index.ts:155` 明确 maxConcurrentAttempts 是每进程 attempt 限制。`AgentRunService` 默认实现为 1，应用装配配置默认 4＋1 debug；它不是全局用户数、全局模型请求数或 CPU 核数。bridge `apps/api/src/app.ts:1571` → `run-orchestrator.ts:136–178` 另行持有 live run；未见在该入口使用同一个 attempt 槽。每 step 默认 10 工具并发也只是局部上限。

`session/admission-pg.ts:426` 有 debug 的原子活跃配额，但普通会话输入不走该 debug 检查；没有看到对应通用的 pending 输入数量/字节/最长等待准入。数据库可以持久排队，但不会自动解决队列无限增长或租户饥饿。

整改：列全运行入口，统一进入可观察的资源准入：全局→资源 owner/用户→执行目标→run；为 in-flight 与 queued 数量/字节分开设预算和等待 deadline。bridge、直接 gateway、workflow、后台任务与普通 dispatcher 共享需要共享的模型/进程/沙箱预算。公平调度、指数退避/抖动，避免恢复风暴；不要把企业 scope 变成用户需要切换的工作空间。

数据库另设总连接预算：API/worker/管理连接之和不能超过 DB 可分配连接；把长计算和网络等待移到事务外。现有 5秒 SQL timeout 是单语句保护，不是整个业务操作 deadline，也不是 ingress 背压。

验收：两种 agent 路径＋直接模型＋workflow 同时运行，分别证明全局和个人公平配额；下游暂停时入口拒绝/有界等待，恢复时不突发耗尽连接池。多副本先确定 executionAuthority 的分片/所有权方案，再做扩容。

### F9 — 存储回收和容量预算仍未闭环

全仓调用检索仅在 `tests/artifacts.test.ts` 找到 `collectGarbage()` 调用，没有在 API/worker 定时装配中找到。GC 跳过所有 uploading，不检查更新时间/租约；复现 1970 年的 uploading staging 仍保留。listBlobs/listStaging 返回全量数组；collectGarbage 的 limit 只限制元数据 collectable 行，并不限制文件枚举/孤儿查询，规模大时会有全盘扫描＋逐个 SQL。

ArtifactService.put/通用 BlobStore 没有统一上传字节/时长/主体存储预算。**不能说上传接口毫无限制**：Agent/Document 附件入口有 30MiB 级限制与流式读取保护；接口限制不能自动覆盖所有内部插件输出和总存储量。

整改顺序：先修 F1，再接入带租约的周期 GC。统一 uploading/verifying 状态过期与恢复；分页对象枚举＋批量查引用，行数/字节/时长预算；孤儿 grace period；失败补偿入可重试账本。预算覆盖单对象、并发上传、账号/资源存储总量、派生文件、热冷日志；保留法律/业务要求的事实应进入归档而非不加区分清理。

验收：中断上传、DB 失败、对象提交后 crash、百万对象分页模拟、GC 重入；回收不会误删活跃文件，每轮工作量有界，任务进度可持续观测。

### F10 — 单事件循环和隔离仍要按实际路径判断

Cordis Fiber 不是线程；实际源码中一个 80ms 同步 listener 令零延迟定时器延迟约 80ms。同进程普通插件、序列化和同步压缩会影响 API/心跳。`packages/traces/src/codec.ts:27,32` gzipSync/gunzipSync 在主线程；冷归档读取 API 使用该解码函数。归档 worker 的行数限制没有直接约束未压缩字节量。

已有隔离不可忽略：`packages/agent-runtime/src/execution/opensandbox.ts:133–146` 请求 CPU=1/memory=1Gi，`:238` maxSandboxes 在 await 前预留，并提供 TTL/清理重试；这是远程沙箱路径，实际配额执行仍需沙箱服务验收。本地 `sandbox-policy.ts:151–176` 明确 memoryLimits=false、不支持的 OS 隔离拒绝执行；可信插件没有自动转移到沙箱。

整改：按信任与成本划分执行目标，CPU 重活/压缩转 worker_threads 或独立进程，危险/不合作代码转隔离执行目标；RSS、CPU、PIDs、FD、磁盘、输出和 wall clock 分别设边界。AbortSignal 只传取消意图，不能中止无限同步循环。OpenSandbox 的 retired Set 随已释放 run 累积（`:92,183`），改为有恢复依据的有界 tombstone，不能简单删掉后允许过期工作空间静默重建。

验收：测 CPU 阻塞与内存压力下 API 响应、租约续租尾延迟和沙箱退出确认；验证真实远端 OOM/PID/磁盘政策。多进程可以用多核，但不会解决共享存储和总资源超额；增加 maxConcurrentAttempts 也不会让 JS CPU 工作并行。

## 证据、验证和边界

- [核心复现脚本](evidence/2026-10-12-keeco-resources/core-check.mjs)／[结果](evidence/2026-10-12-keeco-resources/core-results.json)：10 组场景，从当前 TS 源码打包；与前次 Harness 的关键缺口一致。
- [存储复现脚本](evidence/2026-10-12-keeco-resources/storage-check.mjs)／[结果](evidence/2026-10-12-keeco-resources/storage-results.json)：5 组；真实 FsBlobStore/ArtifactService，元数据内存实现；归档用假 PG 只读返回，验证默认调用语义。
- [运行复现脚本](evidence/2026-10-12-keeco-resources/runtime-check.mjs)／[结果](evidence/2026-10-12-keeco-resources/runtime-results.json)：3 组；实际上下文构造、SSE route、TPM gate，外部 IO 使用可控替身。
- [定向测试结果](evidence/2026-10-12-keeco-resources/unit-results.json)：7 文件 **47 通过、0 失败、4 PostgreSQL 合同测试跳过**；覆盖 bounded dispatcher、租约丢失、composition revision、owner release、文件读取取消、session event route、PG pool 错误边界。
- 使用[临时审计配置](evidence/2026-10-12-keeco-resources/vitest.config.mjs)与[source aliases](evidence/2026-10-12-keeco-resources/source-aliases.mjs)，把 workspace exports 指向当前 TypeScript，避免误测旧 dist。最初别名不支持 wildcard 的验证脚手架问题已修正；最终运行结果如上。
- 临时 bundle/附件目录在 finally 清理；没有连接测试/共享数据库，没有真实模型调用，只有现有 session route 测试使用临时本地监听端口。
- [源码指纹](evidence/2026-10-12-keeco-resources/source-manifest.json)记录审查文件的 SHA-256。其他任务仍可修改工作区；结论以这些版本及保留的结果为准。

没有实测生产 QPS、最大同时在线人数、PG 锁等待、磁盘增长速度、实际远端沙箱内核配额、完整断电/双进程恢复、S3 最终删除竞态；因此不给出“支持 N 用户”的无依据承诺。下一阶段应按[整改与验收顺序](../plans/2026-10-12-keeco-resource-remediation.md)实施，而不是先提高并发参数。
