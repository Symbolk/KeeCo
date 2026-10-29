# Harness 核心、会话排队与跨设备会话审查

日期：2026-10-29

本次按用户要求审查三部分：Harness 核心（宿主、生命周期、包闭包、会话日志、执行循环、工具与模型注册）；暂停、失败、错误后会话内外消息持续排队的原因（含会议模块）；跨设备会话（LAN/中继对端会话、云端已连接对端、移动端受信宿主）。

**状态：整改进行中，尚未完成全部实现或验收。** 原始审查阶段： 全程只读代码与 `git diff`，未运行测试、构建、服务或探针。下文“已核实”表示审查者回到代码逐行确认；“子审查确认”表示由并行子审查报告、主审查未逐行复核；“推断”表示机制成立但触发条件未验证。修复后的验证必须按 AGENTS.md 使用独立测试库、临时 schema 和真实模型调用，不能以模拟模型结果代替。

工作区存在未提交的进行中改动（`agent-loop.ts` 输入交接窗口、`output-continuation.ts`、`isRunCancellationRequested`、对端传输等），对应 [2026-10-28 并发检查](2026-10-28-harness-concurrency-review.md) 等工作。涉及这些改动的条目单独标注“未提交改动”，修改前需与该工作的负责人确认。

## 一、总根因

三部分审查指向同一组执行侧缺陷。会话接纳层在“主线运行仍存活”或“会话已暂停”时把新输入置为 `queued`；以下缺陷让主线运行到不了终态、执行槽不释放、暂停无法解除，从而表现为会话内外消息都排队：

1. 写入租约一旦按墙钟过期就无法续租，休眠或移动端挂起超过 30 秒后运行变成僵尸（Q3、X1）。
2. 以 `blocked` 结束的回合永不确认输入，结算永久返回 `input-pending`（Q2）。
3. 僵尸运行一直占用每进程 4 个的执行槽，被拒的运行在桌面端没有重新路由（Q6）。
4. 会话级停止等于暂停；远端设备只能停止，不能继续（Q1、X2）。
5. 会议整理任务占用会话主线，暂停时无限等待（M1）。

## 二、会话排队

| 编号 | 级别 | 问题 | 证据 | 状态 |
| --- | --- | --- | --- | --- |
| Q1 | 高 | 停止默认按会话作用域执行，写入 `dispatch_paused`；之后所有新输入排队，只有 `continue` 能解除。停止时即使没有运行在跑也会暂停。输入框暂停时仍显示“发送”，无提示 | `admission-sqlite.ts:342-345, 805-811, 1126-1131`；`service.ts:888`；`useSessionView.ts:859-865` | 已核实 |
| Q2 | 高 | 回合以 `blocked` 结束（预算耗尽、截止时间、连续授权失败、自动决策阻断、`binding_not_durable`）时 `foldInputProcessing` 不计为已处理，输入不确认；`settleBridgedRun` 返回 `input-pending`，编排器先退避、后每 30 秒永久重试，运行保持 `running`，槽位不释放 | `harness/src/sessions.ts:331-339`；`run-ledger-sqlite.ts:1757-1769`；`personal-local-bridge.ts:225-229`；`run-orchestrator.ts:358-400` | 已核实 |
| Q3 | 高 | 写入租约丢失后成为僵尸：`markHoldLost` 只触发中止，不停续租定时器、不释放运行；`whenIdle` 跳过输入确认；`selectOrCreate` 原样返回失租的运行；结算永久返回 `writer-lost` 或 `input-pending`。`renewWriter` 要求 `lease_expires_at > now`，休眠超过租期必然触发 | `runs.ts:535-563, 1143, 1194-1198`；`run-ledger-sqlite.ts:1222-1236`；`run-orchestrator.ts:189-197` | 已核实 |
| Q4 | 中 | 未提交改动：续租定时器先查取消再续租，取消查询失败即按 `renew-error` 判失租，放大 Q3 | `runs.ts:540-557`；`sessions.ts:600-604` | 已核实 |
| Q5 | 中 | 队首输入投递持续被延迟或抛错时无次数上限，不转终态，阻塞后续输入；停在 `accepted`/`attached` 的输入在界面不可见、不可撤回。SQLite 接纳只检查已回答问题，账本按 `asked` 判忙，二者不一致 | `admission-sqlite.ts:1162-1168, 977-988`；`service.ts:641-665`；`session-advance.ts:1189-1205`；`sqlite-session-ledger.ts:136-151` | 子审查确认 |
| Q6 | 高 | 桌面端执行槽默认 4 个；容量不足返回 `unrouted`，注释称下个周期重试但代码没有重试，只在提交、人工决策后和启动时 `adopt()` 一次路由。僵尸运行积满后所有会话的新运行停在 `pending` | `personal-local-bridge.ts:382-384, 459-472`；`run-orchestrator.ts:132, 202-203`；`local-entry.ts:4377, 4386-4393, 5250` | 已核实 |
| Q7 | 中 | 启动接管时 `input_reconciliation_required` 只释放写入权不写终态；`adopt()` 逐个 `await` 无错误隔离，且位于执行泵和会话循环启动之前 | `runs.ts:1033-1042, 1159-1189`；`personal-local-bridge.ts:465-469`；`local-entry.ts:5250` | 子审查确认，启动影响为推断 |
| Q8 | 中 | SQLite 调度扫描把所有跑过运行的会话和暂停会话都纳入候选，每轮 50 个；运行结算后不唤醒对应会话；`recoverCapabilities` 抛错会跳过整轮 `pump()` | `admission-sqlite.ts:1240-1248`；`session-scheduler.ts:43-68`；`personal-local-session-execution.ts:195-198` | 子审查确认 |
| Q9 | 低 | 每个提交者待处理输入上限 32 条，计入运行中输入且不分租户；所有会议整理共用 `meeting-organizer` 提交者 | `admission-sqlite.ts:118-125, 524-545`；`admission-pg.ts:439-454`；`meeting-task.ts:51-53` | 子审查确认 |
| Q10 | 说明 | 等待人工决策期间运行保持 `running`，后续消息排队，属设计行为；界面有“等待你的决策”提示 | `run-orchestrator.ts:351-356` | 已核实 |

前端没有本地消息队列，忙碌状态按会话隔离（`useSessionView.ts:138, 379-404`；`SessionComposerAdapter.tsx:391-398, 1498-1501`），排队由服务端决定。

### 会议模块

| 编号 | 级别 | 问题 | 证据 | 状态 |
| --- | --- | --- | --- | --- |
| M1 | 高 | 会议整理以 `advance` 提交并成为会话主线；`session.meeting.next` 在 `paused`/`recording` 时无限等待（工具超时 24 小时），只有 steer 插话能让出主线；默认“排队”模式下普通消息全部排在后面 | `meeting-task.ts:178`；`meeting/service.ts:834-851`；`meeting/tools.ts:40-42`；`meeting-task.ts:149-156` | 已核实 |
| M2 | 高 | 页面刷新或渲染进程崩溃后服务端停在 `recording`：`pendingFinish` 只在内存；PG 无清理；SQLite 只在进程启动时处理 `recording`，不处理 `paused` | `useUnifiedMeeting.tsx:222, 687-694, 807-817`；`meeting/sqlite.ts:38` | 子审查确认 |
| M3 | 中 | 转写队列队头失败不移出（如永久 409），并拦截同会话聊天发送 | `useUnifiedMeeting.tsx:303-319`；`SessionComposerAdapter.tsx:1222-1226`；`meeting/service.ts:595-608` | 子审查确认 |
| M4 | 中 | 录音片段队列队头阻塞；`retry()` 先处理片段，片段卡住时转写和 `paused`/`ended` 状态无法补交，落回 M2 | `audioJournal.ts:170-185`；`useUnifiedMeeting.tsx:680, 878-885, 895-903` | 子审查确认 |
| M5 | 低 | 整理失败后 `analysisError` 不清除，自动整理不再触发；会后跟进退避上限 15 分钟但次数不限 | `useUnifiedMeeting.tsx:370-384`；`meeting/service.ts:466-493, 664-666` | 子审查确认 |
| M6 | 推断 | 24 小时等待工具超出 graph/legacy 路径的租约续期上限，过期后可能重复派发并占槽。本机默认 harness 路径是否受影响未核实 | `agent-runtime/src/service.ts:2216-2230, 2284-2299` | 推断 |

## 三、跨设备会话

| 编号 | 级别 | 问题 | 证据 | 状态 |
| --- | --- | --- | --- | --- |
| X1 | 高 | 移动端挂起超过租期（30 秒）后桥接运行成为僵尸（同 Q3）；`onSuspend` 只关闭对端连接，不暂停聊天泵、不释放持有。挂起 4 次即可占满槽位；进程被杀反而能恢复 | `trusted-entries.ts:736-739`；`run-ledger-sqlite.ts:1222-1236`；iOS `SceneDelegate.swift:79`；Android `MainActivity.java:218-226` | 已核实（挂起路径）；槽位占满为推断 |
| X2 | 高 | 对端只允许 `action: 'stop'`，且允许 `scope: 'session'`；远端停止后会话暂停，远端用户不能继续、不能撤回排队输入，之后的输入只排队 | `peer-sessions.ts:55-58`；`SessionPage.tsx:1409, 1813` | 已核实 |
| X3 | 高 | 远端首次打开会话发送 `from: 'head'`，但 JSON 分页分支只在 SSE 分支处理 `from`，实际从第 0 条事件回放；对端把 GET `limit` 压到 20，长会话需要数分钟才追上实时输出，期间反复触发重新加载 | `SessionAccess.tsx:65-67`；`session-events.ts:172-199`；`local-peer-sessions.ts:101` | 已核实 |
| X4 | 高 | 对端每设备每监听器 180 次/分钟限额，被事件轮询（约 80 次）、条目刷新、3 秒详情轮询和每 15 秒逐会话的目录请求共同消耗；超限后重试又触发 `loadDetail`，会话表现为卡住 | `peer-tls.ts:277-285`；`useSessionView.ts:464-477, 575, 613-614`；`peer-sessions.ts:128-148` | 子审查确认，请求量为静态估算 |
| X5 | 高 | 凭据缓存用 A 端时钟比较 B 端签发的绝对过期时间，余量 10 秒；授权改版使缓存凭据失效；403 不清缓存不重试，客户端统一视为 `SESSION_REVOKED` 并永久停止事件流 | `peer-sessions.ts:76-85`；`peer-authorization-sqlite.ts:237-253`；`SessionAccess.tsx:82`；`useSessionView.ts:648-655` | 子审查确认 |
| X6 | 中 | 移动端挂起时解绑对端授权检查器，后台继续推进的对端运行在下一次模型/工具调用被判 `peer_session_authorization_revoked`；Android 在 `onPause`（系统选择器、权限框）即挂起 | `trusted-peer-entries.ts:285-292`；`agent-runtime/src/store/sqlite.ts:2174-2177`；`current-context.ts:38-40` | 子审查确认 |
| X7 | 中 | 设备目录发现只有一层 try：单个会话 403/429 或单个授权失败就把整台设备标为不可达；云端实现会逐个跳过 | `peer-sessions.ts:131-148`；`cloud-peer-sessions.ts:281-283` | 已核实 |
| X8 | 中 | 远端操作以设备 B 机主身份执行并继承完整权限上限，运行主体标为 `source: 'automation'` 且不带对端访问证据，审计记为机主自动化。`runId` 归属与提交令牌绑定已校验；`callId` 与运行的绑定、是否允许跨账号配对未核实 | `local-peer-sessions.ts:49-52, 91-98, 102` | 部分已核实 |
| X9 | 中 | 授权在请求前后各检查一次，但只有 `session-inputs` 有提交前屏障；审批、回答、停止、附件在撤销窗口内仍会生效 | `peer-sessions.ts:103-113`；`peer-access-sqlite.ts:13-28` | 子审查确认 |
| X10 | 中 | 5 秒固定超时被归为连接失败，触发重新发现与中继重发；附件 `commit` 和无幂等令牌的问题回答可能重复执行 | `peer-tls.ts:133-135, 195-199`；`peer-connections-core.ts:964-1024`；`remoteSessionAttachments.ts:67` | 子审查确认 |
| X11 | 中 | 云端已连接对端优先：只按 `instanceId` 匹配，不核对 `pairingId`/`grantId`；连接存在但断开时不回落 LAN；合并后的 LAN 会话被发往云端 | `peer-sessions.ts:152-168`；`connected-peer-sessions.ts:139-143` | 子审查确认，串设备风险未核实 |
| X12 | 中 | 账本租约使用 `Date.now()`，与“原生时钟主导”注释不符；墙钟前跳超过 30 秒会让所有在途运行同时失租 | `trusted-chat-entries.ts:543-545`；`run-ledger-sqlite.ts:354, 1229-1234, 1876`；`personal-local-bridge.ts:203` | 子审查确认 |
| X13 | 低 | `pending-queue.ts` 隔离条目被绕过、瞬时失败无上限卡住队首、按墙钟排序、`enqueue` 非原子；`sync-outbox.ts` 遇错 `break` 不带错误码。两者目前无生产调用方 | `apps/mobile/src/pending-queue.ts:14-16, 162-166, 211-274`；`packages/plugins/src/edge/sync-outbox.ts:127-144` | 子审查确认 |
| X14 | 低 | 移动端 realm 的 `structuredClone` 拒绝 typed array/Map/类实例；`AbortSignal.any` 遇已中止源时遗留监听器；每个在途运行每秒一次 `synchronous=FULL` 续租写 | `realm-standard.ts:412-417, 498-501`；`runs.ts:2987` | 推断 |

跨设备双执行：会话同步只复制元数据，不复制运行或队列；对端访问是代理到会话所属设备执行。未发现两端同时执行同一会话的路径。`account-claim` 对带在途运行会话的处理未深入核实。

### 未提交的对端传输改动

| 编号 | 级别 | 问题 | 证据 |
| --- | --- | --- | --- |
| XD1 | 高 | 所有 CERT/SELF_SIGNED/SIGNATURE 错误归为 `peer_tls_identity_failed`（403），而重新发现只对 `peer_tls_connection_failed` 生效；对端换 IP 后原地址被其他 TLS 主机占用时，不再自动重新发现，客户端进入永久撤销状态 | `peer-tls.ts:195-199`；`peer-connections-core.ts:965-976` |
| XD2 | 中 | WebRTC 回落中继只对 4 个错误码生效，信令阶段 429/503 等原可经中继成功的请求现在直接失败 | `peer-connections-core.ts:1015-1017` |
| XD3 | 中 | 每次建立事件流 `previewSeq = 0`；对端预览缓存已截断时返回 `previewsTruncated`，客户端触发整页重新同步，加剧 X4 | `SessionAccess.tsx:61, 71`；`session-preview-poll.ts:66` |
| XD4 | 中 | 附件读取映射为 `attachment.submit` 并要求绑定的授权 `revision` 完全一致：只读授权读不到附件，B 端本机或智能体产出的附件、授权改版前上传的附件也读不到 | `peer-sessions.ts:21-25`；`peer-session-attachments.ts:26-31, 63` |
| XD5 | 低 | 384 KB 请求体在认证前解析；会话轮询期间证书续签几乎总是返回忙；`set(hello.limits)` 覆盖已合并的附件限额 | `apps/api/src/peer-connections.ts:44-46`；`peer-connections-core.ts:513, 927-933` |

## 四、Harness 核心

| 编号 | 级别 | 问题 | 证据 | 状态 |
| --- | --- | --- | --- | --- |
| H1 | 高 | 未提交改动：流式期间接收的输入以 `surfaceOp: 'append'` 写入，排在本步 assistant 回复之前；认领时因带 `inputId` 不重新追加，下一轮请求以 assistant 消息结尾。需与 2026-10-28 并发检查的回归用例对照复现 | `agent-loop.ts:1645-1647, 1612-1618, 1993-1998`；`runs.ts:1336-1345`；`session.ts:3309-3323` | 已核实机制 |
| H2 | 高 | 工具参数在策略、宿主审批和人工审批之后才在 `defineTool` 内转换和校验，审批与执行看到的不是同一份参数；直接 `register()` 的工具不校验参数 | `tools.ts:2524-2530, 2584-2609, 3494-3498, 2145-2163` | 已核实 |
| H3 | 中 | 未提交改动：运行中的唤醒也被记录，回合以 `waiting-decision`/`blocked`/`error` 抛出后 `kick` 立即开新一轮，人工决策门禁失效 | `agent-loop.ts:1377-1383, 1425-1429` | 已核实 |
| H4 | 中 | 未提交改动：`handoffInput` 等待只能由空闲、流式窗口或交接结束唤醒，无中止信号和截止时间，工具执行或审批期间投递会长时间挂起 | `agent-loop.ts:1220-1225` | 已核实 |
| H5 | 中 | `foldInputProcessing` 需要从序号 0 开始的完整日志，约 10 处调用方传入检查点释放后的驻留事件，下标错位可能把未处理输入判为已完成 | `sessions.ts:296-349`；`session.ts:2720-2735, 2819`；`native-host-recovery.ts:11, 21` | 已核实机制 |
| H6 | 中 | 租约释放回调在 `isReleased` 为 false 时调用 `untrack`，租约永不从排空表移除；排空报告把历史租约全部计为已取消 | `scopes.ts:116-128, 157-159`；`host-core.ts:669-673` | 已核实 |
| H7 | 中 | 插件在自带 `node_modules` 中夹带的 Cordis 等宿主 peer 绕过单实例校验 | `packages.ts:800-801, 366-374` | 已核实 |
| H8 | 中 | 持久化的代次 ID 和管理操作 ID 使用 v4，不符合 UUID v7 约束 | `host-core.ts:153`；`runtime/values.ts:58-66`；`lifecycle.ts:14, 293` | 已核实 |
| H9 | 中 | 从检查点恢复的会话投影固定为空；有消息投影的会话无法生成检查点且错误被吞；`readHistory` 回退归档时连未刷盘尾部也从归档读 | `session.ts:2809, 1429-1432, 2849-2862` | 子审查确认 |
| H10 | 低 | `LlmRuntime` 注册先改表后通知，通知抛 `INVARIANT` 时撤销函数未交给 Cordis，路由残留 | `models.ts:2502-2515, 2581-2589, 2448-2483` | 已核实 |
| H11 | 低 | 管理操作 body 返回 `failed` 而非抛出时不释放已获取资源 | `lifecycle.ts:366-375` | 已核实 |
| H12 | 低 | `HarnessHost.close()` 缓存首次结果，推迟释放后无法重试；推迟释放时清空 `activeId`。唯一调用方只在全部释放后调用 | `host-core.ts:686-693, 711-724`；`execution-plane/src/harness/bootstrap.ts:960-988` | 已核实 |
| H13 | 低 | `PackageStore.sweep` 不检查运行中代次引用、不与安装互斥；`hasContent` 每次全量重算目录摘要 | `packages.ts:132-146, 400-461` | 已核实 |
| H14 | 低 | 审批服务缺失或未实现 `check` 时工具默认放行；`CapabilityView.pin()` 不校验调用作用域（目前无生产调用方） | `tools.ts:2602-2609, 2727-2739`；`capabilities.ts:140-143` | 子审查确认 |
| H15 | 低 | 未提交改动：输出续写提示在取消后仍留在历史；停滞判断注释与实现不一致 | `output-continuation.ts:103-134` | 子审查确认 |

## 五、修改方案

按依赖与影响排序。每个工作包修改后单独验收，不合并成一次大改。

### W1 运行收敛与执行槽释放（Q2、Q3、Q4、Q6、Q7、X1、X12）

目标：任何异常结束的运行在有限时间内到达终态或交还给新持有者，槽位随之释放。

1. `run-ledger-sqlite.ts` `renewWriter`/`assertLiveHold`：个人本地账本以 fence 为准，fence 相同且 `released_at IS NULL` 时允许续租已过期的租约；PG 账本保持现有语义，另行评估。账本时间统一使用注入的 `now`。
2. `runs.ts`：`markHoldLost` 停止续租定时器，取消循环；续租定时器检查 `hold.lost`。取消查询与续租拆成两个独立 try，取消查询失败只记录诊断，不判失租。
3. `run-orchestrator.ts`：失租的运行调用 `releaseRun` 释放槽位和映射，随后 `router.route(runId)` 由新 fence 走接管对账；`selectOrCreate` 遇到 `holdState().lost` 先释放再重新 claim。结算返回 `writer-lost` 时释放后重新接管，不再原地重试同一 fence。
4. `blocked` 回合：harness 在非等待人工的 `blocked` 结束时写出可证明的结论（`decision/settled outcome: 'error'` 或等价事件），`foldInputProcessing` 将其计为已处理；结算以 `failed` 写终态并给出原因码。`input-pending`、`external-unknown` 超过重试窗口后给出明确失败落点，不无限重试。
5. 启动接管对账无法证明时以 `recovery_unavailable` 等明确原因结算为 `failed`；`adopt()` 逐个隔离错误，并移到执行泵启动之后。
6. 桌面端会话循环或执行泵每轮复用 `scanBridgeRecoverableRunIds` 重新路由 `pending` 的 harness 运行；槽位释放时主动触发一次。槽位数改为可配置项。
7. 移动端 `onSuspend`/`onResume`：挂起前停止聊天泵并 quiesce 持有；恢复时对失租运行执行释放与接管。Android 挂起改在 `onStop`。

验收：真实模型运行中分别制造预算耗尽、截止时间、连续授权失败、系统休眠/应用挂起超过租期、启动时对账失败；运行在限定时间内到终态或被新 fence 接管，槽位计数回到 0，同会话与其他会话的排队输入依次执行，模型与工具调用次数不重复。

### W2 暂停与远端控制（Q1、X2）

1. 会话页“停止”默认改为 `scope: 'run'`，只停止当前运行；整会话暂停作为单独、明确的操作保留。
2. 用户已选定“发送消息时自动继续”。owner/editor 的人类 `advance`/`queue` 在接纳成功的同一事务内继续（清除 `dispatch_paused`，`stop_epoch` 与 `control_revision` 加 1，写 `control.acknowledged`），SQLite、PG、内存实现一致；发送失败不改变暂停状态。保留显式“继续”操作。
3. `peer-sessions.ts`：对端停止强制 `scope: 'run'`；持有 `control.stop` 的授权同时允许 `continue`，或新增 `control.resume`；允许远端撤回自己提交的排队输入。会话暂停时对端提交返回明确的暂停状态。
4. 前端：远端会话显示“继续”（取决于授权），队列项可撤回。

验收：本机与远端分别停止、继续、在暂停期间发送；排队输入可见、可撤回，继续后按序执行。

### W3 队首阻塞与调度（Q5、Q8、Q9）

1. 输入投递失败计数，超过上限标记 `rejected` 并写 `input.rejected` 事件附原因，队列继续推进；界面显示原因并提供重试与撤回，包括停在 `accepted`/`attached` 的输入。
2. SQLite `accept` 的阻塞问题判断与运行账本一致（同时检查 `asked`），或把人类新消息视为放弃待回答问题。
3. SQLite `scanSessionsNeedingAdvance` 收窄到有排队、已接受、有活跃运行的会话；运行结算后唤醒对应会话；`recoverCapabilities` 单独隔离错误。
4. 提交配额：服务提交者按 `onBehalfOf` 用户或租户计数，运行中输入不计入排队上限。

### W4 会议模块（M1–M5）

1. `session.meeting.next` 遇到 `paused` 返回 `{ status: 'paused' }`，由模型保存后正常结束任务；恢复录音后沿用已有的“上一任务结束后新转写自动续跑”逻辑。并让 `pendingInput` 同时识别同会话排队的 `advance`/`queue` 输入，有排队消息时返回 `input_pending`。单次等待控制在 1 小时以内。
2. 录音心跳：客户端定期上报，服务端超过阈值判为 `interrupted`；PG 补上与 SQLite 等价的过期清理，SQLite 同时处理 `paused`。
3. 转写与录音片段队列：400/403/404/409 视为不可重试，移入可见的未保存区，可导出或丢弃；聊天发送不依赖 `flush()` 成功；`retry()` 改为 `allSettled`。
4. `start()` 时清除 `analysisError`；会后跟进对永久失败停止重试。

验收：真实模型下开始会议、暂停 10 分钟以上，在默认排队模式发送消息并观察是否按序执行；刷新页面后服务端状态收敛；人为制造 409 后聊天仍可发送。

### W5 跨设备传输（X3–X11、XD1–XD5）

1. `session-events.ts` JSON 分页分支支持 `from=head`；远端事件分页不压到 20。
2. 请求量：B 端提供一次性返回的会话目录接口；事件轮询顺带返回变化条目或改为长轮询；远端模式关闭 3 秒详情轮询；目录请求单独计数。预览首次以当前 head 为起点，截断时只清空预览。
3. 凭据：过期时间按 A 端“签发时刻 + 有效期”计算；`peer_resource_denied`/`peer_use_credential_*` 时清缓存并重新获取一次；区分传输层与业务层 403。
4. 目录发现逐会话、逐授权隔离错误。
5. 超时单独定义错误码，不重发非幂等操作；附件 `commit` 改为异步加状态查询。
6. 身份失败对“已固定证书不匹配”仍允许按固定证书重新发现地址，不映射为 403；WebRTC 只在身份失败或授权拒绝时停止回落。
7. 附件读取归入 `read`，校验附件属于该会话，不绑定授权 revision。
8. 云端路径核对 `pairingId`/`grantId`，断开时回落 LAN，合并后保留会话来源。
9. 远端操作在执行主体中携带对端访问证据，审计与机主自动化区分；审批、回答、停止、附件补提交前屏障。核实 `callId` 与运行绑定及跨账号配对策略。
10. 移动端挂起保留授权检查器绑定，解绑期间返回“暂不可判定”。

验收：两台设备真实配对，长会话远端打开立即显示最新输出；单会话长回答期间不触发 429；授权改版和 A/B 时钟偏差 1 分钟时不误判撤销；对端换 IP 后自动恢复。

### W6 Harness 核心（H1–H15）

1. H1：认领时把已接收输入移到历史尾部，或接收事件在认领前不进入 surface；先补可复现用例。
2. H2：在 `createExecution` 用钉住的 schema 转换和校验参数，冻结转换结果为 `exec.arguments`；校验失败返回 `INVALID_ARGS`，不进入审批；`register()` 检查参数 schema。
3. H3：只在回合正常结束时保留唤醒记录；`waiting-decision`/`blocked` 结束时清除。H4：`handoffInput` 加中止信号和截止时间。
4. H5：`foldInputProcessing` 读取完整持久日志，或把 inbox 队列状态纳入检查点。
5. H6：`ExecutionLease.release()` 先置已释放再调回调，或 `untrack` 不依赖 `isReleased`。
6. H7：`buildClosure` 对 `harnessHostPeers` 禁止嵌套跳过。
7. H8：代次 ID、管理操作 ID 改用 `newEntityId()`；已持久化的历史值不改写。
8. H9–H15 按条目建议修复，H9 需先确认检查点与投影的预期语义。

## 六、实施决定

1. 用户已明确选择：**暂停期间发送消息自动继续**。只有成功接纳的人类推进／排队输入改变暂停状态；服务输入不会隐式恢复。
2. 默认“停止”只停止当前运行；整会话暂停单独操作。远端 `continue` 沿用 `control.stop`，撤回沿用 `input.submit`，且必须匹配原输入的设备、配对和授权，不能撤回其他提交者的输入。
3. 保留现有显式设备配对与资源授权契约，不按账号名称合并身份。跨账号设备需经过配对批准及会话授权；账号、设备和资源主体分别保留。远端运行的 `source` 为 `peer-device`，携带 `peerAccess`；审计沿用已有 `host` 主体类型，以远端设备为主体并记录配对／授权／操作。审批记录的 `decidedBy` 保持权威用户 ID；设备证据记录在独立审计事实中，不能拼入用户 ID 破坏执行侧身份校验。审计中的 `authorized` 只证明请求通过授权，不宣称业务已经成功提交。
4. 在现有工作区继续修改并保留其他进行中变更。以下证据针对实际测试时的工作区；未提交文件、构建通过、模拟器构建通过均不能替代运行验收。原始发现及行号保留为审查基线，当前实现位置应按符号查找。

## 七、整改与验收记录（2026-10-29）

**整体仍未验收完成，不能关闭本目标。** W1–W6 的主要代码整改已落地；已通过的验证与待完成的场景分列如下。所有模型场景使用已有授权网关及真实模型，未用模拟输出替代；存储／投影／组件测试不执行模型。

### 7.1 逐项落地情况

| 工作包／条目 | 已落地行为 | 已验证与边界 |
| --- | --- | --- |
| W1：Q2 | `blocked` 的非等待回合能确认已结束输入并失败结算；结算最多快速重试 5 次，再按当前 fence 失败收敛；外部效果未知的证据保留 | 真实模型预算、截止时间、结算失败通过；未知调用没有自动重放或伪造成功 |
| W1：Q3、Q4、X12 | SQLite 当前未释放 fence 可在租约过期后续租，旧 fence／已释放持有者拒绝；统一注入时钟；取消查询失败与续租失败分离；失租停止续租并释放，`writer-lost` 不再原地重试旧持有者 | SQLite 时钟前进 90 秒、接管后旧持有者拒绝用例通过；真实系统休眠仍待测。PG 没有改成 SQLite 续租语义 |
| W1：Q6、Q7 | 桌面周期接管待运行任务、逐项隔离启动错误、释放唤醒调度；并发量取运行配置；对账无法证明时失败收敛；释放失败自动重试释放，不重跑执行 | 真实重启、检查点处理后重启、结算后重启、不可证明工具意图与释放首次失败通过；四槽饱和后同会话队列与第五会话推进通过 |
| W1：X1、X6 | 移动端挂起停止执行泵并排空持有，恢复重建；Android 改在 `onStop`；授权检查不可用保留 `unavailable` 原因，不冒充撤销 | 移动端 TypeScript／受信 bundle 构建通过；URL 加载问题修复后 iOS 模拟器原生复测通过；物理设备后台超过 30 秒仍待测 |
| W2：Q1、X2 | 成功发送自动继续；停止默认 run；远端继续、撤回自己的未认领输入；共享界面显示对应操作 | SQLite 接纳与队列组件用例通过；同机双宿主真实 TLS／真实模型控制路径通过，物理双设备仍待验收 |
| W3：Q5 | 投递失败持久计数，第 5 次拒绝并写事件，释放队首；运行已绑定不误计失败；asked 问题与账本一致；accepted／attached 可见，未认领时可撤回；失败输入可带附件回填重试 | 存储拒绝后队列继续、远端自有输入撤回及失败回填组件用例通过 |
| W3：Q8、Q9 | 调度扫描只纳入待处理输入、控制与真实活跃运行；排除只剩历史 mainRun 的会话和暂停队列；能力恢复错误不跳过整轮；配额按租户及有效提交者计算，运行中输入不占排队额度 | SQLite 接纳回归通过；高负载扫描与跨租户容量压力尚未实测 |
| Q10 | 保留等待人工决策的运行与提示；不把真实待决策误结算 | 这是保留的产品行为，不能将“等待决定”记作僵尸运行修复 |
| W4：M1、M6 | 会议 next 遇 paused／普通排队输入立即返回；等待上限 55 分钟，工具上限 1 小时，与 legacy 续租预算一致；聊天发送不再等待转写 flush | 真实会议暂停 615,860 ms、两条排队消息结算通过，会议结束后 finalized=true、analysis=idle；该批次后续播放器可见性检查失败，整批仍记录 false |
| W4：M2 | 20 秒心跳，服务端读取／等待时检查 120 秒过期；SQLite 启动同时处理 recording 与 paused；未完成的结束状态持久保存并独立重试 | 当前为访问时收敛；真实桌面渲染进程崩溃后约 115 秒观察到 interrupted（从最后心跳计约 120 秒）；不宣称 PG 后台定时扫表 |
| W4：M3、M4 | 永久 400／403／404／409 转入可见未保存区，可导出或丢弃；录音阻塞项不再卡后项；结束状态不依赖上传成功；重试并行收集结果 | 录音 journal 用例及真实会议转写 409 后聊天通过；界面显示未保存、导出、丢弃；保留整理未完成的实际状态 |
| W4：M5 | 新录音清除旧整理错误；会后跟进永久失败或达到 7 次失败后停止自动重试 | 构建通过；真实故障后的恢复路径待测 |
| W5：X3、X4、XD3 | JSON 支持 from=head，分页 200；目录按授权批量返回会话并跳过已覆盖授权；远端关闭 3 秒详情轮询；目录独立限流；预览 head／截断只处理预览缓存 | 协议与附件回归通过；实际长回答、请求量及 429 压力仍需验收，不宣称无限授权数量无性能边界 |
| W5：X5、X7 | 凭据用本地签发时刻加有效期；仅传输认证错误刷新一次；业务 403 不冒充 SESSION_REVOKED；目录逐会话／授权隔离失败 | 静态与相关协议回归；真实两端一分钟时钟偏差仍待测 |
| W5：X8、X9 | 远端主体与访问证据贯穿运行／审批；执行绑定词表接纳 peer-device 并强制校验 UUID v7 配对／授权／设备／会话及正整数 revision；审批绑定 runId、callId、参数摘要；SQLite 提交屏障覆盖受控写入；PG 共享授权锁覆盖原业务提交及草稿绑定；撤销后的已派发结果不自动重发 | SQLite 审批和 PG 真数据库并发撤销测试通过；PG 用例证明锁住授权期间撤销等待、撤销后旧授权被拒，不代表所有云端路由端到端都已通过 |
| W5：X10 | 区分发送前连接失败与发送后结果未知；业务请求发出后不回落重放；附件 commit 异步返回状态，原操作仅发布一次；结束宿主等待正在提交的附件 | 双宿主真实 TLS 附件上传／读取回归通过；上传缓冲和状态仍在进程内，重启不自动恢复上传，客户端必须重新开始 |
| W5：X11 | 已连接云端路径核对设备、配对、授权与会话；失联发现返回 LAN 回落；业务已派发后不回落；目录发现短缓存 | 构建通过；云端断连到 LAN 的完整实测待补 |
| W5：XD1、XD2、XD5 | TLS 固定身份不匹配可按原固定证书重新发现，错误不再伪装 403；WebRTC 信令阶段可回落，身份／授权失败不回落；认证前拒绝大请求体；续证限时排空，限额合并保留附件设置 | 相关传输改动与工作区既有修复合并；真实换 IP、信令 429／503、续证负载验收待补 |
| W5：XD4 | 附件读取归 read，校验会话关联，不再要求当前上传授权 revision；提交仍要求原上传绑定 | 只读授权读取旧授权版本上传附件用例通过 |
| X13 | pending queue 串行入队、按 rowid 排序、隔离项阻断越过、5 次瞬时失败后隔离；显式重试重置；sync outbox 返回错误码 | 相关队列存储测试通过；两模块暂无生产调用方，不宣称已接入生产同步 |
| X14 | realm 深克隆支持共享 buffer／view、Map／Set／循环、类实例记录、稀疏数组；AbortSignal.any 提前验证并解绑；续租频率按租期计算 | 纯运行库回归通过；不代表 QuickJS／iOS／Android 全部平台运行验收 |
| W6：H1、H3、H4、H15 | 认领输入移至历史尾部；异常回合清除待唤醒；输入交接有取消和 10 秒上限；取消续写清理临时提示，避免进入后续上下文 | 真实模型追加输入、取消与检查点回归通过；不支持持久输出能力的网关不作该能力通过声明 |
| W6：H2、H14 | 参数以钉住 schema 在审批前转换／校验并冻结；直接注册校验 schema；审批服务缺失及后续重查缺失均拒绝；pin 校验调用作用域 | 真实工具审批链使用正式策略和审批端口；共享 JSON Schema 依赖所需的纯 URL 标准在模块加载前提供，fetch／定时器仍要求原生设施；完整 JSON Schema（含边界、联合与额外字段）及注册后原 schema 变更回归通过；所有授权失败组合尚未完整验收 |
| W6：H5、H9 | 执行折叠读取完整历史并拒绝缺口；检查点保存投影及类型，恢复必须有对应解释器；归档拼接正确保留驻留尾部，稀疏检查点锚点不当作连续历史 | 11 项检查点回归通过；真实 processed 重启发现的 history discontinuity 已修复并复测通过 |
| W6：H6、H8、H11、H12 | 先标记释放再解除追踪；代次和管理操作 UUID v7；failed 返回释放资源；close 可重试且保留未释放代次 | 构建及相关既有回归；没有改写历史 ID 或删除旧引用 |
| W6：H7、H10、H13 | 嵌套 node_modules 也拒绝宿主 peer；模型注册通知失败回滚；PackageStore 安装／清理 SQLite 排他锁、进程存活引用保护、文件指纹摘要缓存；崩溃自动释放锁 | 15 项 package closure 测试通过，含持锁子进程退出后重新安装；跨宿主共享网络文件系统不在本轮验收范围 |

### 7.2 真实模型证据

入口：`scripts/acceptance/harness-real-model.ts` 与 `harness-real-worker.ts`。使用独立 PostgreSQL 临时 schema，经现有网关授权和计量，退出删除临时数据。汇总为 [本轮逐场景报告](../../.local/harness-queue-review/report.json)。汇总保留原批次是否通过；**失败批次中先完成的单项不会被改写成“整批通过”**。

| 场景 | 真实模型请求／工具执行 | 结果 |
| --- | --- | --- |
| 正常完成、重复输入身份 | 2／1 | 成功，无重复输入事件 |
| 运行期间追加消息 | 3／1 | 追加输入被真实答复消费；原工具不重复 |
| 预算耗尽／截止时间 | 各 1／0 | 输入处理与运行 failed 收敛 |
| 结算连续失败 5 次 | 2／1 | failed 收敛，不重复外部工作 |
| 输入持久化失败后重启、工具回执后重启 | 各 2／1 | 恢复完成，工具只执行一次 |
| 输入处理后重启 | 2／1 | 检查点／历史恢复完成，3 次旧 fence 回执写被拒绝 |
| 已结算后重启 | 2／1 | 拒绝再次启动已终结运行 |
| 真实调用在途取消 | 1／0 | canceled 收敛，取消回执保留 |
| 模型派发入口落账后故障 | 0／0 | 尚未发出网络请求；未知状态保留并 failed，不算真实推理完成 |
| 工具意图落账后故障 | 1／0 | 无法证明输入完成，明确拒绝恢复并 failed，不伪造处理回执 |
| 释放首次失败 | 2／1 | 仅重试释放，第 2 次成功，槽位解除占用 |
| 审批策略未装配 | 2／0 | 工具没有执行，运行 failed 有界结算 |

对应报告目录：`harness-queue-real-model-retry`、`harness-queue-real-limits-retry`、`harness-queue-real-recovery`、`harness-queue-real-recovery-final`、`harness-queue-real-unknown`、`harness-queue-real-unproven`、`harness-queue-real-release`，均位于 `.local/`，其中已列出的临时 schema 清理结果为 true。

### 7.3 构建、存储及界面验证

- 服务端增量构建、应用端 TypeScript、移动端 TypeScript 通过。最新受信 bundle 构建通过，786 个模块，无 Node builtin／pg／动态模块加载；仍需在原生 carrier 重建后复核。
- 最后一轮 `harness-queue-recovery`、`session-admission-sqlite`、`session-checkpoint-regressions`、`peer-session-upload`：4 个文件、37 项通过。
- 追加的 `harness-queue-recovery` 复测 4 项通过，包含 peer-device 绑定证据校验。
- `peer-session-commit-guard.pg` 与 `mobile-realm-standard`：2 项通过；前者使用独立 PostgreSQL schema，后者不调用模型或网络。
- `harness-package-closure`：15 项通过，含崩溃锁恢复。移动 pending queue、sync outbox 和 peer operation 的相关既有回归通过。
- 共享 `SessionPage` 36 项通过；队列 5 项、录音 journal 7 项通过。修复了重试回填状态为空时吞掉新会话启动草稿的问题。组件测试不替代桌面、窄屏及键盘完整浏览器验收。
- H2 补充：参数转换、校验、模型 schema 与审批元数据统一取注册时快照；验证器内部注释使用独立工作副本，避免污染对外 JSON。`native-tool-input-schema` 纯工具管线回归通过，无模型调用。该修复后服务端、移动 bundle 构建及纯 URL 回归再次通过。
- 定向 ESLint 与 diff 空白检查通过。全仓边界检查仍有 5 处既有／并行变更问题；工具与测试全量 TypeScript 仍有其他文件错误，本轮新增用例的类型错误已修正。没有通过扩大基线来掩盖错误，也不声称全仓检查通过。

移动端新增真实验证：[封闭 bundle 模型配置及重启报告](../../.local/harness-queue-mobile-model-retry/report.json)，`passed=true`、`cleaned=true`，包含真实检查、重复检查合并、默认模型重启恢复及停用后的不可用状态。URL 回归仅运行 `trusted-engine-vm` 的纯标准用例，1 项通过，其余 35 项跳过，未运行其中的模拟模型用例。该结果来自 Node 提供原生设施适配的封闭 bundle，不等于物理手机验收。

双宿主真实执行最终通过：[本轮远端执行报告](../../.local/harness-queue-review/peer-execution-real.json)，`passed=true`、`cleaned=true`，7 次真实模型请求、1 次远端写入审批，临时 `result.json` 求和正确、原文件未改、最终运行 succeeded。期间修复了 peer-device 遗漏执行绑定词表，以及设备证据拼入 `decidedBy` 导致已批准调用仍被拒绝的问题；`decidedBy` 已恢复权威用户 ID，设备事实保留在独立审计中。此前失败批次保留，未算作通过。

新增 `KEECO_REAL_PEER_CONTROLS=1` 模式用于验证远端继续、撤回自己的排队输入、停止强制 run 范围和暂停后发送自动继续。磁盘耗尽时的首轮在隔离库迁移阶段失败；释放空间后复测通过，报告为 `.local/harness-queue-review/peer-controls-real.json`，`passed=true`、`cleaned=true`。期间修正了验收脚本遗漏合法 `processed` 完成状态的问题；保留此前失败报告，不改写历史结果。

新增 `tests/harness-capacity-real.test.ts`：四个真实模型运行占满默认四槽，第五个会话及原会话队列保持等待；取消四个运行后，两条等待消息均成功结算。6 次运行模型请求，没有重复派发；另外的会话标题生成调用独立统计。报告 `.local/harness-queue-review/capacity-real.json` 为 `passed=true`、`cleaned=true`。

清理后 iOS 模拟器重新构建并运行通过：受信 bundle 初始化、真实固定证书 TLS 配对、真实模型流式回答、引擎挂起／恢复及撤销授权。关闭代码签名的首次构建无法创建 Keychain 设备证书，使用正常模拟器临时签名重建后通过，没有修改产品身份校验。证据为 `.local/harness-queue-review/ios-native-signed.log` 和 `ios-native-signed-detail.log`；该结果不代表物理手机或真实后台超过 30 秒验收。

### 7.4 未完成与环境阻塞

1. 原系统盘耗尽阻塞已解除。用户明确授权“允许你深度清理”后，复查时已有约 17 GiB 可用；本轮删除 10 个已确认的历史打包 staging／inputs 目录，清理前后净增约 4.9 GiB。路径与空间记录在 `.local/harness-queue-review/cleanup-20261029.json`；源码、未提交改动、安装包、报告、业务附件和备份均保留。恢复原生及会议验收后持续观察剩余空间。
2. iOS 原生初始化错误已修复，清理后以正常模拟器签名重建并通过真实模型与 TLS 运行验收。`devicectl` 列出的 iPhone 与 iPad 当前均为 unavailable；没有可用 adb，物理手机后台与 Android 实测未执行。
3. 真实系统休眠／手机后台超过 30 秒仍待测。四槽饱和推进、缺少审批策略时连续拒绝执行并有界结算、真实转写 409 后聊天、渲染进程崩溃后的心跳收敛、十分钟暂停和队列推进的单项已经通过。审批失败证据限定在本次真实场景，不概括为全部授权原因均已验证。
4. 真实双设备长会话、一分钟时钟偏差、换 IP、信令回落、云端断连回 LAN、原生手机操作与窄屏键盘路径仍需实测。单机双宿主真实 TLS 结果不能冒充两台物理设备。
5. 当前真实网关未提供 durable-output-v1；依赖此能力的输出恢复验证不能宣称通过。未知副作用状态保持明确失败／人工核对边界。
6. 长会议入口 `--queue-pause-soak` 的暂停、两条消息及会议结束整理已通过。报告 `.local/harness-queue-meeting-soak-retry/report.json` 的 `queuePauseSoak.elapsedMs=615860`、`messagesSettled=2`，清理完成；整批因后续播放器所在工作区被窄屏检查收起而失败。增加回到会议工作区的前置操作后，独立 `--workspace-return` 完整流程已通过，不把原批次改写为通过。

7. 宿主密钥握手不可用和隔离 SQLite 磁盘 I/O 错误均是历史失败，清理后已恢复真实验收；没有复制密钥、覆盖日常模型配置或降级为模拟输出。

### 7.5 清理后追加证据

- `.local/harness-queue-meeting-failure-retry/report.json`：`passed=true`、`cleaned=true`。将真实 ASR 请求的采集绑定改为不匹配值，真实服务返回 409；随后真实聊天完成。渲染进程崩溃约 115 秒后观察到 interrupted；整理仍为 failed 并显示未完成原因，不把录音状态收敛当成整理成功。
- `.local/harness-queue-real-approval/report.json`：`passed=true`、`cleaned=true`。正式审批存储存在而策略缺失，两次真实模型请求均提出 `record_check` 调用，实际工具执行 0 次，运行 failed 结算。该项覆盖策略缺失导致的连续拒绝，不冒充所有授权失败原因。
- 真实 TLS 局域网回归 18 项、WebRTC 4 项、远程传输及请求交付等 10 项通过。地址重发现用例按本次既定行为更新：原地址被另一证书设备占用时仍可发现原固定证书的新地址；没有接受陌生证书。此组不调用模型，接口枚举／ICE 候选为隔离测试配置，不是物理网络迁移验收。
- `.local/harness-queue-review/narrow-paused-meeting.json` 与截图：390 像素视口没有横向溢出；从会议工作区点“对话”返回输入框，保留暂停录音；Tab 可从输入框移到后续操作。没有宣称覆盖全部移动键盘路径。
- `.local/harness-queue-meeting-soak-retry/report.json`：14 次真实模型调用；暂停队列场景、会议结束、整理修订与数据质量断言通过；后续播放器可见性断言失败，`passed=false`、`cleaned=true`。失败截图同时保留两条消息的真实回答和会议已结束状态。
- `.local/harness-queue-meeting-workspace-return/report.json`：10 次真实模型调用，`passed=true`、`cleaned=true`；主动收起工作区后重新打开会议并完成播放、转写定位及重读等原有完整流程。
- 新增验收入口定向 ESLint 通过；工具全量 TypeScript 仍存在其他文件错误，本轮新增测试未报告类型错误。

后续完成上述项目后，再依据实际证据更新状态并关闭目标。没有提交、推送或发布本轮工作区。
