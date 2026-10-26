# 无云局域网 P3 工具、材料、审批与事件

日期：2026-10-24。

基线：[协议设计](../plans/2026-10-24-device-interconnection-protocol-design.md)第 7—8 节、[P3 计划](../plans/2026-10-24-device-interconnection-delivery-plan.md#5-p3本机与-lan-原生整轮委托)。本批延续[首批委托](2026-10-24-device-interconnection-peer-delegation.md)，补齐 Node 受信宿主的四项调用链，不另建任务、身份、授权、材料或审批账本。

## 1. 智能体调用与原所有者

| 环节     | 实现                                                                                                                                                     |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 目标发现 | 原 `session.targets` 返回获准设备、执行限额、工具集合、协议能力及源端向该设备开放的材料范围。配对仍不代表授权。                                          |
| 通用工具 | 原 `session.delegate` 将源运行绑定的工具与目标 grant 批准的工具取交集，目标封存到原 Run。仍通过原 NativeAgentTools、执行目标、能力授权及逐资源检查执行。 |
| 材料准备 | 智能体在原委托输入提供材料 grant 与路径。原 PeerFiles 固定源版本，目标通过 MaterialTransfer 拉取、验证、提交附件，再由原 Office 读取。                   |
| 事件     | 原 sessions 插件新增 `session.delegation.events`，映射原 RunStore 事件序号与审批快照。没有第二条任务消息账本。                                           |
| 审批     | 原 sessions 插件新增 `session.delegation.respond`，目标调用原 RunToolApprovalPort 或原 RunStore 审批入口，恢复原运行。                                   |
| 恢复     | 原 RemoteDelegationService、inbox/outbox、运行幂等关联、材料块确认、取消屏障与预算恢复。                                                                 |

`keeco-peer-delegation` 继续作为 Cordis 通道适配插件注入 `peerConnections`；卸载撤回端口和凭据缓存。材料继续由原 `peerFiles` 插件及附件权威持有，插件目录注册两个新增操作。两端账号、模型、凭据和资源归属保持独立，源端不指定目标账号，也不复制源端历史。

目标仅接受源上限内、目标明确授权且已装配的能力。默认禁止再委托；源端交集与目标接收端均排除 `session.delegate`、`session.delegation.respond`。这些排除不会被直接构造协议请求绕过。目标账号自身停用工具或撤回资源权限仍会在实际调用处生效。

## 2. 协议字段与授权

继续使用 TLS 1.3、证书绑定和有限短期凭据。所有任务操作仍带 `{pairingId, grantId, request}`，每次验证当前账号、配对、grant、动作、资源及修订；使用原设备隔离 orderKey 和原订单摘要。实体 ID 仍由既有后端所有者以 UUID v7 分配。

| 内容               | 字段与限制                                                                                                                                                                                                      |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| task.execute grant | 原 `execution={maxCalls,runDeadlineMs,budgetCents}` 增加可选 `capabilities:string[]`（最多 32）、`approvalMode:on_demand\|always_ask`、`respond:boolean`。旧 grant 默认为无工具、按原规则审批、不允许远程答复。 |
| 源权限上限         | 原 `authorityCeiling={capabilities,budget}`；工具取当前源运行绑定与目标授权交集，调用次数和期限取双方上限，原资源检查仍有效。                                                                                   |
| 委托输入           | `session.delegate.materials=[{grantId,path}]`，最多 4 项。幂等关联由受信运行上下文分配，模型不提供材料实体 ID 或接收端账号。                                                                                    |
| 固定材料信封       | 原 `materials=[{grantId,transferId,digest,version}]`，摘要为 `sha256:` 加 64 位小写十六进制；保留原 `materialsDigest`、订单摘要与关联引用。                                                                     |
| 事件订阅           | `POST /v1/tasks/events`：`{protocolVersion:1,orderKey,after,limit,waitMs}`。after 为原非负序号，limit 1–50，waitMs 0–1000。智能体入口默认 20 项、1000ms。                                                       |
| 事件响应           | 原 `cursor/head/snapshotRequired`；事件只投影 `eventSeq,eventId,type,occurredAt`；同时返回原 receipt 和待审批操作。尚未产生 Run 时返回 `waiting:received` 等原状态。                                            |
| 待审批操作         | `{callId,toolName,requestDigest,argumentsJson,expiresAt}`，均来自原审批/调用记录。                                                                                                                              |
| 审批响应           | `POST /v1/tasks/respond`：`{protocolVersion:1,orderKey,callId,requestDigest,decision}`；decision 为 approved/rejected，摘要为 64 位小写十六进制。                                                               |
| 能力协商           | 在原 task.execute 上增加 task.events、task.respond、task.materials。旧端拒绝扩展 hello 时只回退原 hello 协商，不切换云或匿名通道。                                                                              |

远程答复必须由目标 grant 显式允许，且源运行自身获准调用该插件。`always_ask` 使用原具体操作审批，不能被目标运行的自动允许模式消解；`on_demand` 沿用原策略。审批绑定 run、call、内容摘要及有效期，不能批准另一操作或改动后的参数。相同决定重放返回 duplicate；相反决定、错误摘要、过期或失效操作由原审批权威拒绝。新决定写回原运行审计事件，记录来源设备与 grant。

控制请求仍限制 32 KiB，事件/结果 JSON 限制 64 KiB，超限明确失败，不截断后报成功。事件按原游标补读；缺口或越过当前尾部返回 snapshotRequired，不把结果轮询冒充事件流。本批使用有限长轮询承载订阅，不宣称 P4 WSS 推送已完成。

## 3. 材料、等待与恢复

1. 源运行先校验原账号、会话、当前运行及源文件 grant，原文件服务生成固定快照。路径范围、只读约束、策略与传输限额继续由原所有者检查。
2. 目标持久保存原订单后准备材料。通过原传输状态核对来源设备、grant、项目、路径、版本和摘要，按原委托关联恢复接收记录。附件归属目标自身，不伪造源会话为目标本地会话。
3. 分块接收逐块检查任务、授权和截止。原块确认持久保存，重启只补缺块；源文件随后改变不会混入原快照。
4. 材料或已声明工具暂不可用时，适配返回 waiting，原 inbox 保持 received、runId 为空。恢复循环重试准备，不能先创建运行再忽略材料。具体材料传输事实仍在原 MaterialTransfer；本批未另加 inbox 等待原因表。
5. 验证并提交原附件后读取内容，将固定引用和原解析结果放入原任务上下文。解析器不可用时如实返回 attachment_parse_unavailable 并保留附件引用，不伪造已理解内容。
6. 所有依赖满足后由原 AgentRunService 准入，原 inbox 关联 Run 后唤醒执行。准入与关联之间崩溃时按原幂等键找回已有 Run，不能重复生成运行或因源已离线而重新准备同一材料。

继续使用 received → accepted → completed/failed 及原取消、拒绝、结果过期状态。取消先到、授权撤销和原调用不确定性处理沿用首批链路。等待期间预算继续预留；只有原 inbox 已拒绝/屏障取消且原 Run 所有者证明该关联下无执行时才按零用量释放。已存在的运行仍按原实际用量或保守终结证明结算，不能因 inbox 尚未关联就当作零费用。

源端可离线仍取决于真实依赖：已提交材料可在目标继续使用；尚需源块、在线工具或源端审批时必须等待。远程审批资格不等于永久在线或无限授权。

## 4. 界面与适用边界

没有新增人工任务提交、文件传输、续传、事件订阅或远程审批按钮。人的既有授权弹窗仅增加必要的工具范围、审批模式和答复资格字段，保存后重新加载并由执行链路消费。授权列表展示实际限额与状态。中英文能力文案保持简短，模型操作说明不作为界面介绍段落。

通用工具通过原注册与执行链路开放，并不绕过各工具要求的业务会话、项目或资源上下文。目标委托 Run 不会自动复制源会话或新建一套目标会话；要求这些上下文的工具仍按原契约检查，缺失时拒绝。未知外部副作用沿用原调用账本，不能据本批验收声称任意工具都具备安全重试保证。

budgetCents 仍为原预算预留额度，不是新增精确消费封顶。物理双机、移动后台、Windows/手机、安装包、多云与 WSS 未在本批验收。

## 5. 隔离验收

`tests/peer-delegation-complete-native.test.ts` 使用两个完整 personal-local 宿主，独立账号、SQLite、附件、项目、cookie 和随机测试密钥，真实 Cordis 装配、原权限与运行账本、真实 TLS over loopback。本机确定性模型协议夹具驱动插件调用，未调用外部付费模型。

覆盖智能体发现 → 准备授权 DOCX 固定快照 → 提交 → 缺块等待 → 目标重启 → 补缺块 → 原附件解析 → 目标工具调用 → 原审批 → 源智能体答复 → 结果结算。目标实际调用 `agent.capabilities` 和 `agent.plan`，分别审批后执行，核对工具返回及封存集合。故障注入在第二块返回 503，确认首块仅读取一次，源文件改变仍得到原固定内容。覆盖事件游标、越界快照要求、错误审批摘要、决定重放、材料摘要错误、超出工具范围、直接请求再委托、撤权后事件及答复拒绝，以及双端重启仍为原 Run、无额外模型调用。

浏览器复用 `scripts/acceptance/peer-files.mjs`，当前工作区 Vite 接入隔离双后端，验证已有授权入口的工具与审批字段保存、重载及撤销，390px 窄屏、无人工执行/传输按钮、无人工数据通道 API。报告 `.local/peer-delegation-p3-acceptance/report.json` 为 12 项通过、passed=true、cleaned=true、pageErrors=[]。外网请求阻断，网卡事实为 loopback 测试适配，未发布 multicast。 窄屏复核曾遇下拉弹层定位超时，验收脚本改用原选择控件的键盘交互，重新完成保存及后端值核对后通过。

扩展回归 21 个测试文件、275 项通过。后续补充预算无 Run 证明、审批重放和第二工具后，专项 4 个文件共 12 项分批复核通过，包含原首批委托、完整委托、预算装配及重启；这些数量有重叠，不相加。第二工具用例曾因夹具在目标继续执行时提前断言源端已收到审批回执，以及遗留单工具集合断言失败，调整为在源端收到回执后核对并更新预期集合后通过，未放宽业务审批与超时。

最终 API TypeScript 构建、前端类型检查、新增原生用例严格类型检查、修改源码 ESLint 和 diff 空白检查通过。构建曾被同工作区会议日历模块的类型错误阻塞，该模块修复后完整复跑通过；本批未修改该模块。日常 API 进程仍运行当前工作区，开发管理器在构建后自动重启，8080 返回 200 并加载新的授权字段，匿名 LAN 状态接口返回 401。

临时数据库、附件、项目、测试密钥和模型夹具随宿主关闭清理；失败用例的临时目录亦已核实清理。不连接云业务数据库，不向日常库写测试实体，不能用编译通过代替安装或真机验收。
