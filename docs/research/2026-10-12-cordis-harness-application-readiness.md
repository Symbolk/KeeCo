# Cordis / DeepSeek Harness 应用级并发、性能、资源与存储评估

日期：2026-10-12。参考固定提交：上游 Cordis `c261dd2c13d65b1994adb1cdc10d7dba61542523`；DeepSeek Harness `d743267388641bc76f17c45ce8b4c231aed1d32c`。本报告扩展[内核差异与 10 类复现](2026-10-12-deepseek-harness-cordis-review.md)，不重新宣称这些提交始终是远端最新。

## 1. 判断与证据等级

**两者都有应用运行方面的限制，也有已复现的缺陷；最明显的风险出现在长期运行、多根 Agent 并发、大历史/附件、慢磁盘和多实例共享存储。** Cordis 是进程内插件装配框架，本身不是数据库、集群调度器或隔离执行平台；缺少这些能力属于应用需要补齐的职责，不能全部算作框架 bug。Harness 补充了 Agent 运行链路，但其本地存储与内存所有权不能直接支撑多个写入实例共享一套状态。

单线程不等于不能高并发：模型和网络等待可以重叠。真正影响容量和尾延迟的是同线程不可中断工作、无界排队、资源生命周期、数据总量，以及应用状态的一致性。当前证据不足以给出最大用户数、QPS 或整体性能优劣排名。

- **R：本地复现。** 固定源码在隔离进程/临时文件中观察到行为。
- **S：源码或明确契约。** 已定位实现和限制，尚未以生产规模验证影响。
- **I：场景推断。** 由已确认机制推断高负载后果，不宣称已经发生生产故障。

## 2. 总体问题矩阵

| 维度 | 上游 Cordis | DeepSeek Harness | 应用影响与证据 |
|---|---|---|---|
| I/O 并发 | Promise 事件分发，可重叠等待；不自动限流 | 工具 rolling pool、子智能体池、job admission | 已有局部限额，但不是所有根 Agent 的统一预算；多用户接入仍需总量管理（S/I） |
| CPU 与尾延迟 | 插件共享 JS 事件循环，同步工作阻塞；依赖变化扫描注册 Fiber | 继承这一点，另有同步 SQLite、JSON 处理、部分同步解压 | 80ms 同步回调阻塞 0ms timer 已复现；真实业务 p95/p99 尚未压测（R/S） |
| 内存与排队 | 依赖插件正确解除监听和 effect；卸载期重入仍有反例 | 已完成 jobs、活跃会话日志、持久化 buffer、图片等待队列、客户端事件队列需要关注 | “并发数有限”并不代表等待数、总字节或总 RSS 有限（R/S/I） |
| 资源隔离 | Context/service 隔离是逻辑可见性，不隔离进程内存和崩溃 | Node/Python PTC 与子进程有独立执行边界；普通插件及 in-process subagent 仍共宿主 | 原生插件崩溃、失控 CPU/内存仍可能影响宿主；有界进程执行只覆盖对应 provider（S） |
| 生命周期与热更新 | 部分重入清理和清理链异常问题仍在 | 重入清理更强，但漏同步上游监听器/revision 等修复 | 长期热更新可积累监听器；清理不结束可阻塞卸载（R） |
| 会话持久化 | core 不提供 Agent 会话存储 | JSONL/Zstd、fsync、单会话写锁、崩溃尾恢复、历史迁移 | 有可靠性保护；冷读成本、单写者故障接管和磁盘增长仍有边界（S） |
| KV/业务一致性 | 由应用选择存储 | 默认 JSON、Domain 内存权威状态；可选 SQLite | 多独立实例存在覆盖/旧读/丢失更新；没有跨表事务（R/S） |
| 搜索与历史读取 | 由应用提供 | 可选同步 SQLite FTS；会话冷读后切片 | 不能把 API 分页等同于底层按范围 I/O；大历史可能阻塞或放大内存（S/I） |
| 容量与回收 | 由宿主实现 | 会话与附件不自动回收；spill 仅启动时清理 | 长期进程和不断增长的数据集需要额外保留策略、GC 与磁盘配额（S/I） |
| 多实例/高可用 | 不提供分布式 owner/租约/恢复协议 | 本地文件、进程内 Domain/Job 和单 owner 索引 | 直接加副本不能自动得到正确性、任务恢复或共享存储能力（R/S） |

## 3. 并发与性能的具体问题

### 3.1 事件循环和插件图

Cordis `parallel()` 在当前线程调用回调，再等待 Promise。同步计算及回调开始到首个 await 之前的工作仍串行占用宿主。上一轮两版都实测 80ms 同步计算使零延迟 timer 延后约 80ms；这是机制验证，不是吞吐基准。

上游 `ReflectService.notify()` 遍历 registry 中的 runtime 和 fiber，再检查变化服务是否为其依赖；单次通知与被扫描 Fiber 数及服务名数相关。大量插件/Agent 作用域且频繁替换服务时，扫描与依赖重启会增加工作量。事件派发也要过滤该事件的监听器。这些是可定位的成本，不足以证明 Proxy 或 Cordis 本身必然是实际瓶颈；需要 profile 区分模型等待、业务计算、序列化与框架调度。

源码：[上游事件分发](https://github.com/cordiverse/cordis/blob/c261dd2c13d65b1994adb1cdc10d7dba61542523/packages/core/src/events.ts)、[依赖通知](https://github.com/cordiverse/cordis/blob/c261dd2c13d65b1994adb1cdc10d7dba61542523/packages/core/src/reflect.ts)。

### 3.2 局部并发控制不覆盖应用总量

Harness 每 step 默认 10 个可并发工具、每连续父子链默认 8 个活跃 subagent、每 exact owner 默认 10 个活跃/stopping job。各自合理，但多根 Agent 的总工作量可以相加。单 step 的 exclusive 工具屏障也不是跨 Agent 对同一文件、浏览器或设备的全局锁。

需要区分三个预算：正在运行的数量、排队的数量、每项及总计资源字节。只控制第一项可能把负载从 CPU 转移到等待队列和堆。

图片 `CompressionLimiter` 默认并发 2，FIFO `waiting` 数组没有该层长度或字节上限，也没有等待任务的取消参数。本轮对真实 limiter 提交 1,000 个受控等待任务，观察到 active=2、queued=998；释放后全部 drain。这证明“没有拒绝排队”而非证明 1,000 张实际图片已经耗尽内存。实际队列保留多少图片数据、入口是否提前限流，应按完整调用路径再测。

源码：[工具调度](https://github.com/deepseek-ai/deepseek-harness/blob/d743267388641bc76f17c45ce8b4c231aed1d32c/packages/core/agent-loop/src/tool-calls.ts)、[图片 limiter](https://github.com/deepseek-ai/deepseek-harness/blob/d743267388641bc76f17c45ce8b4c231aed1d32c/packages/attachment/attachment-local/src/compression-limiter.ts)。

### 3.3 同步存储/搜索与冷历史

可选 `storage-sqlite` 用 `DatabaseSync`。`putRecord()` 虽返回 Promise，实际 SQL 在 `Promise.resolve(operation())` 内同步执行；不是异步驱动。`loadAll()` 还会同步 `.all()`、解析各 JSON，再交给 Domain 全量保存在内存。高写率、大 domain 或慢介质会增加主事件循环占用；没有本轮实测的规模阈值。

`session-query-sqlite` 的 FTS 查询同样同步，取消只能在语句之间观察；每个索引路径只支持一个进程 owner。**当前 base/web profile 默认 `openAt: never`，全文搜索不是默认运行的负担**；默认 Domain 存储也为 JSON，不应误报为全部应用请求都在同步 SQLite 上。

会话 `handle.read(offset,length)` 的当前实现先 `readStoredLog()` 获得完整逻辑日志，再 `slice`。缓存未命中时读取稳定文件快照并解码；cold memo 只保留 2 个 session，按条目数而非字节限制。大日志即使读取少量事件也可能支付完整解析成本；多大 session 轮换可反复 miss。当前压缩日志在帧间按 500ms 的调度阈值 yield，单帧同步解码不可中断；这不是“保证最多阻塞 500ms”。历史迁移有独立 Worker 校验及分片机制，不能据此推断所有普通冷读均在 Worker 中完成。

源码：[SQLite unit](https://github.com/deepseek-ai/deepseek-harness/blob/d743267388641bc76f17c45ce8b4c231aed1d32c/packages/storage/storage-sqlite/src/unit.ts)、[FTS 限制](https://github.com/deepseek-ai/deepseek-harness/blob/d743267388641bc76f17c45ce8b4c231aed1d32c/packages/session-query/session-query-sqlite/README.md)、[web 默认配置](https://github.com/deepseek-ai/deepseek-harness/blob/d743267388641bc76f17c45ce8b4c231aed1d32c/packages/bundle/web-app/cordis.patch.yml)、[日志冷读及解码](https://github.com/deepseek-ai/deepseek-harness/blob/d743267388641bc76f17c45ce8b4c231aed1d32c/packages/session/session-persistence-jsonl/src/index.ts)、[切片位置](https://github.com/deepseek-ai/deepseek-harness/blob/d743267388641bc76f17c45ce8b4c231aed1d32c/packages/session/session-persistence-jsonl/src/storage.ts)。

## 4. 存储一致性：最应优先理解的边界

### 4.1 JSON 原子替换不等于多写者一致性

`storage-json` 的 single layout 每次写入序列化整个 unit，使用临时文件、fsync、rename 发布。它防止单个文件被发布成半份内容，但没有跨进程写锁；两个实例各自持有旧内存快照时，后发布的文件覆盖前一实例新增的记录。per-record 缩小了改写范围，但同记录多写者仍需协调。

本轮在隔离目录，直接使用真实 `openSingleUnit()` 创建两个独立 owner：A 写 key=a，B 写 key=b。A 的内存只有 a，B 的内存只有 b，重新从磁盘打开后只有 b。**这是已复现的扩容边界，不是受支持单 owner 路径的随机丢数据。**

### 4.2 改用 SQLite 不自动解决 Domain 的旧读与丢失更新

Domain 在启动时 `loadAll`，运行时以自己的 Map 为权威，`domain/changed` 只在进程内传播。每个 Domain 的 write chain 只保护该实例内的读改写顺序；既无跨实例 revision/CAS，也无跨表事务。把介质换成 SQLite 后，两个实例仍可以分别从旧值算出同一个新值。

本轮用同一临时 SQLite 文件的两条真实独立连接，加两个真实 DomainImpl（只替换事件通知出口为空实现）：两者初始 counter=0，A update 到 1，B 仍读 0，B 再 update 后磁盘仍为 1。两次递增没有得到 2。这模拟两个宿主的独立内存权威状态，**并非完整的多 OS 进程部署压测**。

SQLite backend 本身没有 busy 等待/重试策略；第三条连接持有 `BEGIN IMMEDIATE` 时，目标写入立即报 `database is locked`。这可能是合理的 fail-fast 选择，但调用方必须承担排队、重试或单 writer 协调，不能假设 Promise 接口已经处理竞争。

源码：[JSON 限制](https://github.com/deepseek-ai/deepseek-harness/blob/d743267388641bc76f17c45ce8b4c231aed1d32c/packages/storage/storage-json/README.md)、[Domain 实现](https://github.com/deepseek-ai/deepseek-harness/blob/d743267388641bc76f17c45ce8b4c231aed1d32c/packages/storage/storage-domain/src/domain.ts)、[Domain 限制](https://github.com/deepseek-ai/deepseek-harness/blob/d743267388641bc76f17c45ce8b4c231aed1d32c/packages/storage/storage-domain/README.md)、[SQLite 限制](https://github.com/deepseek-ai/deepseek-harness/blob/d743267388641bc76f17c45ce8b4c231aed1d32c/packages/storage/storage-sqlite/README.md)。

### 4.3 会话日志比 KV 层有更强保护，但不是集群存储

JSONL 后端有跨进程的单会话写入排他保护：POSIX advisory flock；Windows 按路径派生的登录会话内 kernel semaphore。首次发布不覆盖已有日志，后续批次 fsync，失败回滚长度，恢复时识别撕裂尾部和未知工具结果。语义 checkpoint 在模型请求、顶层工具执行之前等待日志 flush，失败会阻止对应调用。故不能描述为“所有数据都无锁”“没有崩溃恢复”或“执行前不落盘”。

代价是单会话单 writer；活着但卡死的 owner 仍阻止接管，需进程监督与安全恢复。部分网络文件系统上的 flock 不可靠；不能把本地路径直接放到共享挂载后就假设有分布式租约。历史格式迁移保留前代文件、不提供自动回退；Domain KV 的版本不匹配则拒绝打开，不能把会话迁移能力归给整个应用的数据模型。

源码：[会话持久化契约与限制](https://github.com/deepseek-ai/deepseek-harness/blob/d743267388641bc76f17c45ce8b4c231aed1d32c/packages/session/session-persistence-jsonl/README.md)、[执行前 checkpoint](https://github.com/deepseek-ai/deepseek-harness/blob/d743267388641bc76f17c45ce8b4c231aed1d32c/packages/session/session-checkpoint-policy/src/index.ts)。

## 5. 长期资源与容量

### 5.1 历史和附件增长

Session 内存日志是 append-only；上下文 compaction 隐藏被替代的活动历史，不删除原始事件。不能把 token 数下降等同于宿主堆或日志文件同步缩小。冷读 memo 有条目数边界，活跃 Session 自身的日志仍需生命周期和容量政策。

JSONL 后端没有会话删除 API，文件积累直到外部删除。attachment-local 对相同内容去重，并限制图片输入、像素与压缩并发，但对象不自动删除，无未引用对象 GC；普通文件附件的该存储层不设 admission 限额，具体入口可以有另外的限制。去重只能减少重复数据，无法限制不断新增的唯一附件。删除聊天的 UI 行为也不能被假定等于释放对应所有附件。

spill-local 默认清理早于 30 天的文件，但只在插件激活时执行一次 sweep，`0` 可关闭；长期不重启的服务不会因此获得每天定时清理。不能说它完全没有清理，也不能把这个启动策略当作持续的磁盘上限。

源码：[Session 历史语义](https://github.com/deepseek-ai/deepseek-harness/blob/d743267388641bc76f17c45ce8b4c231aed1d32c/packages/core/session/README.md)、[附件保留](https://github.com/deepseek-ai/deepseek-harness/blob/d743267388641bc76f17c45ce8b4c231aed1d32c/packages/attachment/attachment-local/README.md)、[spill 启动 sweep](https://github.com/deepseek-ai/deepseek-harness/blob/d743267388641bc76f17c45ce8b4c231aed1d32c/packages/spill/spill-local/src/index.ts)。

### 5.2 慢下游和失败时的排队

JSONL live-write buffer 对每个事件 `structuredClone` 后排队，200ms 是批处理开始的调度窗口，不是每个事件已落盘的硬期限。该层没有事件数/字节的 admission 上限；写入失败会把批次放回 buffer 并暂停后台 drain，后续显式 flush 重试并暴露失败。保留数据有利于恢复，但如果生产者持续快于磁盘或忽略错误，内存压力可增加；checkpoint 可以阻止后续受控调用，不能把该风险说成必然无限增长。

Gateway 的 WebSocket stream 对 uplink 有字节限制，下行 pump 等待发送回调，已有反压机制；但是独立的 `RemoteEventQueue.frames` 未设置队列容量，stream Map 在该层也没有最大 stream 数。慢客户端/大量订阅场景仍需入口与生产者配额。这里是局部源码发现，未对整站认证、限流或网络故障进行完整验收，不能据此声称所有传输都无反压。

Job 的 live 输出 ring 有界，但结束记录保留到 owner/service dispose；清理依赖 producer 的合作。普通插件、in-process subagent、原生依赖仍共享宿主故障域。详细的取消卡住和 effect 清理失败反例见前一报告。

源码：[live buffer](https://github.com/deepseek-ai/deepseek-harness/blob/d743267388641bc76f17c45ce8b4c231aed1d32c/packages/session/session-persistence-jsonl/src/storage.ts)、[远程事件队列](https://github.com/deepseek-ai/deepseek-harness/blob/d743267388641bc76f17c45ce8b4c231aed1d32c/packages/api/gateway/src/index.ts)、[stream 反压与连接管理](https://github.com/deepseek-ai/deepseek-harness/blob/d743267388641bc76f17c45ce8b4c231aed1d32c/packages/api/gateway/src/stream-server.ts)。

## 6. 对不同应用形态的含义

| 使用形态 | 评估 |
|---|---|
| 单人本地、有限同时任务 | 可以在这些边界内使用；重点是修复已知生命周期缺陷、磁盘保留、长会话冷读和用户可见的恢复状态 |
| 长期在线、少量用户共享一个宿主 | 需要总量 admission、队列字节限制、持久化故障处理、历史/附件清理和进程监督；通过压力及长稳测试决定容量 |
| 多实例共享同一数据根目录 | 当前 JSON/Domain/索引机制不能直接满足多写者一致性，属于优先阻断扩容的问题；先明确单 owner 路由或改造状态层 |
| 不受信插件、重 CPU、严格租户配额 | Context 隔离不足；需要独立受控执行进程/容器及 OS 资源限制，授权仍在每次资源操作校验 |

这不是断言“个人场景已全面稳定”或“Node 永远不能服务多用户”。可用范围取决于实际负载与可接受故障影响；本轮未测出容量数字。

## 7. KeeCo 建议与优先级（提案，未实施）

**P1：先处理可能丢失更新或破坏生命周期的正确性问题。** 合并双方已定位修复；为每个共享状态指定权威 owner，或用数据库事务/CAS 提供并发更新语义，补跨实例变更传播。不能只替换存储驱动而保留多个独立内存权威副本。

**P1：为资源总量建立明确边界。** 分别限制账号/节点的运行数、排队数/字节、子进程树资源、磁盘与附件容量；处理慢客户端、不可取消任务和清理失败。企业约束跟随实际资源，不能据聊天内容推断工作空间。

**P2：对有证据的热点做执行分离和索引化。** CPU、同步 SQL/解压等重工作移到 Worker/独立服务或受控进程；会话采用分段/范围索引和按字节预算的缓存。保持日志可重建、checkpoint 和故障恢复语义，不能为吞吐静默降低持久性。

**P2：建立数据保留与可恢复删除。** 区分聊天归档、日志删除、共享附件引用、审计保留和临时文件。做真实引用 GC、定期清理、备份恢复与格式升级演练，不能直接删除仍被 fork/resume 引用的对象。

**架构决策建议：** 保留 Cordis 的受信装配职责；将高成本/不受信执行及共享业务状态分别交给具有相应隔离和一致性能力的组件。收益是减少重写插件体系；代价是增加执行宿主、跨进程协议及运维。当前证据不支持仅为“单线程”整体重写 Cordis，也不支持把完整 Harness 无改造地作为多用户集群底座。

后续验收应同时记录 event-loop lag、接口/工具 p95/p99、host 与子进程 RSS、GC、运行/等待数量和字节、fsync/flush 时延、日志/附件增量；加入慢盘/磁盘满、进程中断、写锁竞争、慢客户端、热更新循环和跨实例更新。具体门槛应从 KeeCo 产品目标制定，本轮不虚构 SLA。所有 KeeCo 验收继续遵守独立测试库/schema、附件目录与 cookie 的约定。

## 8. 本轮验证记录

新增复现脚本：[application-check.mjs](evidence/2026-10-12-cordis/application-check.mjs)；结果：[application-results.json](evidence/2026-10-12-cordis/application-results.json)。Node `v24.18.0`，用已有 esbuild 构建原始源码组件，没有替换业务存储实现；Domain 只使用空事件出口隔离无关观察者。SQLite/JSON 全在新建临时目录，无共享业务数据；句柄关闭后目录自动清理。没有启动 KeeCo/Harness 应用服务。

复现命令（KeeCo 根目录，Node 24 与现有依赖可用）：

```sh
node docs/research/evidence/2026-10-12-cordis/application-check.mjs /Users/zhpeng/workspace/opensource/deepseek-harness /tmp/cordis-application-results.json
```

| 用例 | 实测 |
|---|---|
| 两个 JSON single owner 各写不同 key | 最终磁盘只剩后写入 owner 的 key |
| 两个 SQLite Domain 各递增一次 | 后一个仍读旧值 0，最终持久值为 1 |
| SQLite 连接持有写事务时另一连接写入 | `database is locked`，本机计时 0ms；只表示立即失败路径 |
| 图片 limiter 并发=2 时提交 1,000 个等待任务 | 运行 2，等待 998；释放 gate 后等待归零 |

前一轮已复现的 10 类内核场景沿用原始结果。本轮未运行全量套件、真实图片峰值测试、多 OS 进程集群、高可用故障演练、长期堆/磁盘压力或生产吞吐测试；所有规模影响保持为 S/I 级结论。
