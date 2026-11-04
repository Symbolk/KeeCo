# 无云局域网智能体任务委托实施与隔离验收

日期：2026-10-24。

历史批次说明：本文保留首批模型任务的实现和验收事实。后续通用工具、材料准备、远程审批与事件订阅已继续实现，当前范围见 [P3 补齐记录](2026-10-24-device-interconnection-p3.md)；下文“尚未接通”均指首批时点。

基线：[设备互联协议设计](../plans/2026-10-24-device-interconnection-protocol-design.md)、[P3 实施计划](../plans/2026-10-24-device-interconnection-delivery-plan.md#5-p3本机与-lan-原生整轮委托)。本记录描述已落地的范围，不修改原设计的整轮委托目标。

本批打通受限模型任务的原生智能体调用闭环：发现获准目标、提交委托、目标本机执行、查询原回执和结果、取消、重启恢复。目标使用自己的账号、模型及计费体系。没有新增人工提交任务、传输文件或恢复任务按钮。

**P3 尚未全部完成。** 当前目标运行的工具集合为空；通用工具执行、委托材料自动准备、远程审批、事件订阅和游标补读尚未接通。含非空材料信封的委托明确拒绝，不静默丢弃材料后执行。P2 已有的智能体材料读取与传输路径继续保留；智能体可以在既有授权允许的情况下读取材料、将必要内容放入原任务 context，这不等于材料信封自动准备已实现。

## 1. 原所有者与插件装配

| 职责             | 实现与复用                                                                                                                                                                     |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 智能体入口       | 原 sessions 工具插件新增 `session.targets`、`session.delegation.cancel`；扩展原 `session.delegate`，继续由原 `session.delegations` 返回任务事实                                |
| 设备通道适配     | `apps/api/src/local-peer-delegation.ts` 中的 `keeco-peer-delegation` Cordis 插件注入原 `peerConnections`，挂载 TLS 任务端口和原 transport resolver；卸载撤回端口并清理凭据缓存 |
| 身份、信任与授权 | 原账号、设备配对、`SqlitePeerAuthorizationStore`、短期凭据和证书绑定；增加 `task.execute` 动作与有限执行约束，不合并两端账号                                                   |
| 源端委托         | 原 SessionDelegation、initiator、outbox、准入、执行绑定和会话归属校验；LAN 目标不会静默回退到云                                                                                |
| 目标接单和执行   | 同一个 `RemoteDelegationService`、原 inbox、`createAgentRunDelegationExecution`、AgentRunService、RunStore 和恢复循环                                                          |
| 预算与结算       | 原预算预留与计费所有者；目标本机模型的实际用量继续由原计费链路核算                                                                                                             |
| 材料             | 保留 P2 的文件、附件、MaterialTransfer 和 Artifact 权威；本批不创建另一套材料表或旁路文件读取                                                                                  |

原生工具仍经过能力发现、运行绑定、会话/账号校验和 ask/plan/execute 模式限制。目标不会继承源端账号、私有历史、模型凭据或本机工具注册表。执行侧补齐了非会话 Run 对封存工具集合的限制：即使宿主安装了工具，`tools: []` 的委托运行也不能获得它们。

## 2. 字段和授权边界

| 字段或操作   | 当前映射                                                                                                                                |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------- |
| 目标引用     | `device:<peerDeviceId>:<grantId>`；它是协议定位引用，不是新实体 ID                                                                      |
| 授权         | 原 grant 的 `action=task.execute`、设备 resourceId、有效期和 revision；`execution={maxCalls,runDeadlineMs,budgetCents}`                 |
| 执行限制     | maxCalls 1–100，时限 1 秒–1 小时，budgetCents 为正整数；实际调用上限取源运行上限与目标批准上限的较小值                                  |
| TLS 请求信封 | `{pairingId,grantId,request}`；设备证书与短期 token 绑定，双方独立认证                                                                  |
| 提交         | `/v1/tasks/submit`，request 为 `{protocolVersion:1,identity,payload}`；identity/payload 复用原委托严格 Schema、摘要、关联引用和截止字段 |
| 查询与取消   | `/v1/tasks/receipt`、`result`、`cancel`，request 为 `{protocolVersion:1,orderKey}`                                                      |
| 延期         | `/v1/tasks/renew`，在引用字段上增加原 renewalSeq、extendedDeadline、requestedAt；不能超出目标批准总时限或 grant 有效期                  |
| 权限上限     | 当前 LAN 源端只携带原预算与空 capabilities；目标保存经过认证的 peer/grant/revision 与源摘要绑定，不接受源端指定目标执行身份             |
| 材料字段     | 原 materials/materialsDigest 非空时返回 `peer_task_materials_unavailable`，不降级成无材料执行                                           |

每个请求重新验证当前目标账号、配对状态、动作、资源和 grant。运行派发、后续模型调用和恢复检查继续验证撤销与期限；正在执行时撤权会进入原运行取消流程。取消请求和停止事实分别记录。

`budgetCents` 表示本机原预算账本中的预留额度，**不是新增的精确消费封顶保证**。实际模型费用按原用量结算。授权界面明确显示“预算预留（分）”及实际结算含义。预留使用稳定的原任务关联键和固定日窗口，重试不会改变预算身份；未创建运行的拒绝或取消屏障释放预留。

目标 inbox 使用 `peer:<已认证设备ID>:<原orderKey>` 隔离关联键，回传原 orderKey。不能仅凭另一设备的 orderKey 读取或取消任务。源端会话委托 ID 由原 sessions 服务内的命令映射使用 `newEntityId()` 分配 UUID v7；映射只维护重试键与既有实体 ID 的关联，不拥有任务状态。

## 3. 状态与恢复

继续使用原 inbox 状态：`received → accepted → completed/failed`，以及原 `rejected`、`cancel_barred`、`canceling`、`result_expired`。源端会话委托使用自己的原状态，取回并结算后为 `settled`；不把源端状态与目标 receipt 状态混为一类。

- 相同 orderKey 和摘要重投返回同一原 Run；同 key 不同内容拒绝。两端重启后仍读取原 inbox/outbox/Run，不重新分配等价任务。
- 源端先持久记录取消意图，再尝试发送。目标不可达时继续保留待确认事实，不因取消投递失败而重新提交任务。
- LAN 取消先到时，原 inbox 所有者保存取消屏障，返回 `cancel_pending`。后到的原始订单只能成为 `cancel_barred`，不能创建 Run。它不是“已经停止”的回执。
- 新取消屏障为原 inbox 的附属迁移；旧 HTTP 调用默认保持 `unknown_order` 行为，只有显式启用的 LAN 路径捕获未知订单取消。每 tenant 最多 4096 条屏障，当前没有自动清理策略，达到上限明确拒绝；后续需按既定重放保留条件补齐回收。
- 恢复复用原 converge/fence/billing/reconcile 循环，单次恢复未完成时不重叠启动下一轮。目标结果按原保留期限读取，不冒充永久同步副本。
- 已接单任务如果只依赖目标本机模型与已提交的固定 context，可在源宿主关闭后完成；本批验证了这一条件。它不证明依赖源文件、远程批准或其他在线能力的任务可离线完成。

控制请求沿用 32 KiB 限制，结果 JSON 最大 64 KiB；超大结果明确拒绝，不截断后报成功。目标未终结订单上限为 50。目标发现沿用最多 200 个配对的目录范围，目前逐设备查询，离线设备较多时可能等待多个通道超时；没有宣称已完成低延迟大规模设备发现。

## 4. 文案与界面

修复全局能力目录把模型调用说明写入展示 description 的回归。产品展示采用简短能力文案，原模型说明和执行标识保留在原调用定义中；`system-capability-catalog.test.ts` 的相关回归已通过。

人的界面继续只管理信任及授权。任务执行范围复用既有“授权”入口，保存、重新加载和撤销均使用原 grant；没有人工任务调度面板。授权弹窗仅保留标题、字段、必要限制及操作后果，390px 下无横向溢出。未将智能体操作包装为人工按钮。

## 5. 隔离验收证据

`tests/peer-delegation-native.test.ts` 启动两个完整临时 personal-local 宿主，各自独立 SQLite、账号、附件目录、项目、cookie 和随机测试密钥。通过原会话提交运行，由本机确定性模型协议夹具调用原生工具，经过真实 Cordis、权限、任务所有者和 TLS 1.3 通道；模型协议夹具不代表真实外部模型或物理双机验收。

覆盖智能体能力发现 → 目标发现 → 委托 → 目标运行 → 原结果结算；独立账号、空工具上限、未授权拒绝、UUID v7、摘要冲突、相同 Run 重放、双端重启、取消先到后重启、材料不支持时拒绝、运行中撤权取消、源端关闭后目标完成与重启取回结果，以及不存在人工 task-submit HTTP 入口。

扩展回归 20 个文件、274 项通过，包括原 initiator/inbox/restart/budget/renewal/approval、委托 API、P1/P2、材料续传、原生身份上下文、插件目录及文案。追加源端离线场景和兼容性修正后，最终专项复核 4 个文件、68 项通过；二者有重叠，不相加为独立测试数。首次补充离线用例因夹具遗留 HTTP 流未关闭而超时，清理所有测试连接后复跑通过，未放宽业务超时或授权。

浏览器复用 `scripts/acceptance/peer-files.mjs`，以当前 Vite 连接隔离双后端：11 项检查通过，`passed=true, cleaned=true, pageErrors=[]`。新增检查覆盖既有入口任务授权、限额持久化、撤销、无人工任务操作。报告和截图在工作区 `.local/peer-delegation-acceptance/`；临时数据库、附件、项目及凭据已清理。

网卡事实使用 loopback 适配，禁用 multicast 广播；浏览器外网请求被阻断。没有连接云业务数据库，没有向日常库写测试实体。物理 LAN、多网卡切换、Windows、Android/iOS、安装包和多云场景未验收。

API TypeScript 构建、前端类型检查、新增原生用例严格类型检查及修改源码 ESLint 通过。一次构建因磁盘空间耗尽未能写出声明文件，空间恢复后重跑通过。日常 API 监听 4310 的进程工作目录仍为当前 KeeCo 工作区；8080 页面返回 200，加载工作区 Vite 和最新任务授权代码，未认证的 LAN 状态 API 返回 401。未切换运行目录或修改日常账号/模型配置。

## 6. 后续按原计划继续

P3 仍需完成原权限上限到目标实际工具集合的映射、原材料信封准备与依赖恢复、审批响应、事件订阅/游标、复杂未知结果及真实移动后台场景。应继续扩展现有所有者和端口，不能把当前空工具的安全边界直接放开，也不能新增人工调度按钮代替智能体调用。P4 多云、P5 同步与 P6 连接优化保持原阶段关系。
