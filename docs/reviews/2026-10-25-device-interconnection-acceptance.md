# 设备互联 P1—P6 隔离验收记录

状态：桌面／本地 API 与云中继的软件回归通过；**整体交付尚未完成**。Android 原生会话互联与在线多云会话隔离已通过；iOS 共享入口原生模拟器验收已通过，跨物理设备、云端原 ID 移交装配及安装包验收仍有缺口。本文不改变原设计范围，也不将宿主端口或模拟网卡等同于手机实现。

基线：[协议设计](../plans/2026-10-24-device-interconnection-protocol-design.md)、[实施计划](../plans/2026-10-24-device-interconnection-delivery-plan.md)。用户确认：源 Run 停止并封存，目标以自己的主体和授权创建关联新 Run；未知外部调用先核对；资源权威移交保持原资源 ID。

## 已实现的调用路径

- 智能体经原插件工具目录发现目标、准备材料、委托、订阅事件、回应获准审批和查询结果。两端独立账号，原 inbox/outbox、Run、预算及审批所有者继续负责持久事实；默认禁止目标再次委托。
- `session.continue.remote` 先请求原 Run 取消，并通过原 native bridge 收敛；原检查点拒绝活动 writer、未决调用和目标变化。大历史使用原可续传材料链路，控制信封只有固定摘要引用。目标校验当前授权后恢复源请求并新建 Run，不改写原执行绑定、不重演历史工具。
- 会话历史携带原可见输入的附件引用。会话正文授权不包含附件字节：每个附件分别要求原制品内容授权；独立导入还要求独立导入许可。缺少授权时保持准备等待，不先启动目标 Run。
- 文本经原附件读取／解析端口进入任务上下文；图片等原生媒体以原 `ModelContentPart` 进入模型请求。目标所有的材料引用持久保存在原 Run 输入，内容参与幂等摘要；不接受前端或远端直接填入此受信上下文字段。
- 选择性副本沿原 SyncService 与领域投影提交游标。会话、文档、制品、记忆已接正文与独立导入；独立实体使用接收端新 UUID v7。模型配置当前仅元数据，不复制凭据。会话导入不创建历史输入、Run、审批或通知。
- 文档、会话、制品、记忆共用原权威移交状态机，保持原资源 ID；目标账号独立。制品通过原发布端口校验字节，原 ID 发布与权威激活同事务提交；准备副本随激活／中止释放。记忆携带完整版本和命令回执，沿用目标个人范围默认值并拒绝覆盖非空范围。会话携带原可见历史与附件引用，不复制源成员权限或 Run；原会话写入、输入接收及 Run 绑定受冻结围栏限制。附件不会随会话被隐式移交，目标须已有对应原 ID 制品及授权。
- 多云按实例与连接隔离，WSS 中继使用原云设备授权，内部仍是设备 TLS。WebRTC 继续承载同一 TLS 协议；撤销 WebRTC 用途后只能回到仍获准的中继。不存在任意跨云桥接或超时自动改派。
- 原连接状态机已拆出 `PeerConnectionsCore`，TLS／网卡／证书／可选 WebRTC 由宿主端口提供。原身份存储接受显式原生密码学端口。便携包无 Node 运行导入；Android 已完成原生 TLS 与共享会话装配，详见下文；iOS 原生 TLS／HTTPS 已补入，低层测试通过，共享会话入口仍在验收。

## 本轮证据

- API 构建、相关文件 ESLint、`.local/tsconfig.peer-completion.json` 严格类型检查通过。
- 29 个文件、146 项隔离测试通过，覆盖 LAN、材料、原生委托、多云、中继、同步、导入、接续与文档权威移交。见 `/tmp/keeco-peer-completion-regression.log`。
- 完整云入口另补测真实 WebRTC 建链、回到获准中继及同一 Run 去重，1 项通过。见 `/tmp/keeco-peer-rtc-fallback-test.log`。模型只调用一次。
- 接续集成测试实际检查目标模型 HTTP 请求含原文本与 PNG 字节；源执行主体与目标不同，源/目标 Run ID 不同；目标历史工具调用数为零。另测源模型仍在流式响应时取消收敛、未知外部调用阻止封存、材料中断后重启，以及同幂等键更换媒体摘要被拒绝。
- 原领域补充回归 3 文件／64 项通过：`personal-local-delegation-inbox`、`run-approvals`、`authoring-plugin-execution`。覆盖结果到期、取消水位、运行到期后不派发、旧审批失效及插件版本更新／停用。
- 材料所有者新增 ENOSPC 注入：写入 17 字节后失败，不确认块、不发布资源；重启后原传输重试，最终完整字节一致，7 项材料用例通过。
- 完整原生委托新增真实等待超期场景：事件中的审批到期时间受原订单截止时间约束；超期回应被拒绝，过期审批不再作为待处理返回，目标确认取消。
- `node scripts/acceptance/verify-peer-portable.mjs` 通过。该结果仅证明共享代码闭包，不证明手机原生 TLS、发现或执行可用。
- 浏览器隔离入口 `scripts/acceptance/peer-files.mjs` 最新报告 `passed=true`、`cleaned=true`、`pageErrors=[]`，16 项路径检查（含首次状态读取失败后的键盘重试）。证据目录 `.local/peer-interconnect-completion-acceptance/`。界面只管理信任与明确授权，无人工材料传输或任务执行入口。
- 日常 8080 页面仍是当前工作区 Vite，API `/health/ready` 返回 SQLite ready；未切换配置或使用测试发布快照。
- 所有业务测试使用临时 SQLite／独立 PostgreSQL schema、独立附件及 cookie，退出清理。模型为本机协议替身；网络为真实 TLS/WebRTC/WSS 加隔离 loopback 网卡事实，不是实际手机或物理局域网。浏览器阻止了记录中的外部 CDN 字体请求，不能称为“从未尝试外网请求”。

## A01—A38 对照

“已测”均限上述隔离环境；下表明确保留未取得的证据。

| 项  | 隔离证据                                                                                                 | 未完成或适用边界                                            |
| --- | -------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| A01 | peer-files、peer-lan、peer-delegation-complete-native：严格 DTO、消息限额、TLS 降级拒绝                  | 未做外部协议模糊测试                                        |
| A02 | peer-lan、peer-files-native、peer-delegation-native：独立本地账号、无云配置闭环                          | 断公网的物理网络抓包未做                                    |
| A03 | peer-advertisement：组播失败释放；peer-lan：邀请码配对                                                   | 实际网络屏蔽组播未做                                        |
| A04 | peer-lan：原网卡消失/恢复、候选证书错误、同身份新端点                                                    | 双物理网卡和真实 DHCP 未做                                  |
| A05 | peer-lan：邀请超时、重复、撤销、回执丢失和重启                                                           | 已测                                                        |
| A06 | peer-lan、peer-run-continuation-native：独立 accountId／执行主体                                         | 已测                                                        |
| A07 | peer-files：目录、软硬链接、越界、反向及无权限拒绝                                                       | 手机宿主未接通                                              |
| A08 | peer-lan：密钥锁定/换证书、离线撤权送达事实                                                              | 已测                                                        |
| A09 | device-multicloud-isolated.pg：两云实例与相同旧 tenant 文本隔离                                          | 已测                                                        |
| A10 | peer-lan、peer-files：错误证书持有者/资源/动作拒绝                                                       | 已测                                                        |
| A11 | peer-delegation-complete-native、personal-local-delegation-run-budget：能力、预算、期限及再委托限制      | 已测                                                        |
| A12 | material-resumable、peer-files、peer-run-continuation-native：持久块与重启续传                           | 已测                                                        |
| A13 | material-resumable、peer-files：坏块、冲突块、源版本变化                                                 | 已测                                                        |
| A14 | material-resumable：原提交恢复、丢失回执同 artifact ID                                                   | 已测                                                        |
| A15 | material-resumable、peer-files：容量预留、撤权、到期暂存清理与已提交对象保留                             | 已注入部分写入 ENOSPC 并验证重启恢复；未填满真实物理卷      |
| A16 | peer-delegation-native、peer-delegation-complete-native：原生智能体插件与原 Run 账本                     | 已测                                                        |
| A17 | peer-relay-cloud.pg：中继、WebRTC、LAN 同订单同 Run，模型调用一次                                        | 已测                                                        |
| A18 | peer-delegation-complete-native、remote-run-continuation：内容/材料摘要变更冲突                          | 已测                                                        |
| A19 | peer-delegation-native、peer-relay-cloud.pg：失联、缺路径与恢复                                          | 未验证真实云故障隔离域                                      |
| A20 | peer-delegation-complete-native、peer-run-continuation-native：工具／材料准备等待、恢复后只执行一次      | 物理设备长期离线未做                                        |
| A21 | peer-delegation-native、peer-run-continuation-stop：取消屏障与 native writer 收敛                        | 已测                                                        |
| A22 | remote-run-continuation：未决外部调用不封存；原调用回执约束                                              | 未对真实第三方副作用做故障注入                              |
| A23 | 原委托结果保留/读取契约与 native 委托结果回传                                                            | 原 inbox 确定性时钟验证到期只保留最小回执；未做多日物理运行 |
| A24 | 便携代码闭包和注入宿主回归                                                                               | **手机原生接口、前后台、回收及真实权限拒绝未完成**          |
| A25 | peer-relay-cloud.pg、device-multicloud-isolated.pg：用途撤销、实例和受众隔离                             | 已测；不支持任意跨云转发                                    |
| A26 | device-multicloud-isolated.pg、delegation-pg-migration-parity、sync-restart                              | 未对用户历史数据库执行迁移演练                              |
| A27 | peer-lan、peer-delegation-native：配置持久化、重启与撤权                                                 | 原插件 owner 升级/停用已补测；未覆盖所有物理端组合          |
| A28 | 原 inbox 持久订单；路径移除不会伪造远端取消                                                              | 实际关闭原生 UI 尚需物理验收                                |
| A29 | peer-files：占满数据槽时控制请求仍可推进；material-resumable：有界保留与清理                             | 长期负载和真实磁盘满未做                                    |
| A30 | peer-delegation-complete-native：审批摘要、更换参数、权限变化、事件游标重读                              | 已补原生委托真实截止时间后的回应拒绝及 pending 清除         |
| A31 | device-multicloud-isolated.pg、peer-relay-cloud.pg：无共同批准路径拒绝，云凭据失效后 LAN 可用            | 已测                                                        |
| A32 | sync-selection-authority、sync-cursor-enumeration、peer-sync-native                                      | 已测                                                        |
| A33 | sync-replica、sync-restart、peer-sync-native：基线、断链、游标重建、回执恢复                             | 已测                                                        |
| A34 | peer-sync-native、peer-session-attachments-native、session-import-isolated.pg：独立新 ID、冲突和来源约束 | 已测                                                        |
| A35 | sync-domains-sqlite、sync-restart、会话导入集成：墓碑和历史不执行                                        | 实际长期离线未做                                            |
| A36 | peer-webrtc、peer-relay-cloud.pg：真实 ICE/TLS、无公共 STUN、失败回到批准中继                            | 复杂 NAT／实际公网未做                                      |
| A37 | 原父 Run 预算预留、目标能力交集；peer-delegation-complete-native 拒绝再次委托                            | 已测默认有限子任务；不开放隐式多跳                          |
| A38 | peer-handoff-native、peer-document-handoff、接续三组测试：封存、恢复、旧写入拒绝、未知调用               | 四类本地所有者均已装配；手机与物理跨机未验收                |

## 继续实施的边界

不能把本报告改为“全部完成”：还需补 Android/iOS 的实际原生设施及共享入口装配、余下故障矩阵与跨机验收。现有手机运行底座缺失的能力须继续明确不可用，不新建手机配对、权限或任务系统，也不在 UI 暴露空操作。

2026-10-25 用户已明确：会话、制品、记忆与文档全部要求保留原 ID 移交权威。此范围已进入同一原所有者移交路径，不能以授权读取或独立新 ID 导入替代。当前三类新增适配均为 SQLite 本地所有者，不能由本次隔离结果推称所有平台均已装配。

## 原 ID 移交补充记录（2026-10-25）

- `LocalResourceHandoff` 提取原文档状态机编排，`SqliteHandoffStore` 按资源类型绑定原所有者；没有新增任务、身份或授权账本。
- 新领域测试：`peer-artifact-handoff`、`peer-memory-handoff`、`peer-session-handoff`。双端 `peer-handoff-native` 现由真实原生 Run 分别调用四类 `device.handoff.receive`，验证原 ID、独立账号、封存后源写入拒绝及重启恢复。
- 目标身份冲突导致未建立本地准备时，`status` 可查询同一配对、授权和目标绑定的源记录；显式 `abort` 仅在源封存前恢复写入，不提供超时抢占。
- 授权表单沿用原入口，增加四类资源选择，切换类型清空旧选择，不增加执行按钮。迁移条目显示实际类型及数量。
- 快照沿原 32 MiB 材料边界；制品的 Base64 快照计入此上限，过大对象明确拒绝，不能宣称任意尺寸均可移交。会话只携带原读取契约可见历史，不迁移活跃目标、待处理输入或未核对运行调用。

新增实现最终验证：API 构建、严格类型、前端类型检查及相关 ESLint 通过。扩大回归首轮为 28 文件 123 项通过、云中继 1 项因 1 秒默认轮询窗口失败；该窗口与原网卡监测周期相同。测试显式等待完整监测和关闭周期后，该云中继／WebRTC 项独立复验通过，业务超时和回退策略未修改。日志为 `/tmp/keeco-resource-handoff-full.log` 与 `/tmp/keeco-resource-handoff-relay-recheck.log`。

最新浏览器隔离验收为 17 项，增加四类迁移授权可选择、切换类型清除旧选择的检查；`passed=true`、`cleaned=true`、`pageErrors=[]`，证据目录 `.local/peer-resource-handoff-acceptance/`。本轮未实现 Android/iOS 原生网络端口，也未完成跨物理设备、安装包及所有云端领域所有者的移交装配验收，因此不标记 P1—P6 整体完成。

最终补充：会话快照的附件逐项写入原 Manifest，`external-authority` 明示其仍为独立资源，不隐式增加文件移交权限；目标材料未满足时拒绝准备及封存。原所有者链按已验证的本地绑定跨独立账号关联，A→B→C 测试确认旧 A→B 证明在 B 再次封存后被拒绝。以上调整后的四类所有者及原生双端路径 5 文件5项再次通过，见 `/tmp/keeco-resource-handoff-final-tests.log`。容量还受原 SQLite 单次请求／结果预算约束；超限失败保持明确错误和封存前显式中止路径，不绕过存储保护。

## 跨设备会话与在线多云补充（2026-10-25）

- 已按用户确认实现单 SystemInstance 节点与各账号独立会话 Grant。原云端设备连接凭据、账号解析、会话成员、原 draft/input/Run 与实时撤权共同约束访问，不为账号或浏览器另建节点。
- 原导航按设备／实例显示获准会话，共享 Session 页面直接读取和继续原会话。手机输入、原提交状态查询、事件游标与草稿恢复均作用于远端原 ID；本机不会产生会话或输入副本。
- 原提问应答接通同一 `input.submit` 授权；桌面 TLS、PG 云端验证跨账号拒绝、只读拒绝、原回答持久化、重复回执与撤权拒绝。任意 GenUI 动作仍不因会话授权而开放。
- Android 的真实 QuickJS 共享包与系统 KeyStore TLS 1.3 已装配；修复生命周期等待真实 Promise 完成和 SQLite trigger 脚本分割问题。原生模拟器→独立桌面测试实际产生一次模型调用，确认两端账号不同、原会话输入、无本机副本、suspend/resume 后节点不变和撤权 403。最新日志 `/tmp/keeco-peer-android-current-final.log`，1 项通过；原生生命周期／SQLite／TLS 回归 21 项通过，见 `/tmp/keeco-peer-mobile-regression2.log`。
- iOS 使用原 Keychain／CryptoKit 密钥层新增带 AAD 的凭据封装，旧格式保留受控读取；49 项密钥库／ABI／运行底座回归通过，见 `/tmp/keeco-peer-ios-regression.log`。随后新增原生 HTTPS、计时器、TLS 1.3 双向证书及固定指纹适配，低层 3 项通过，见 `/tmp/keeco-peer-ios-native-test.log`。尚未以此宣称实际共享会话全链路通过。
- 云端完整测试使用临时 PG schema：同实例两账号、伪造实例、跨账号设备与 Grant、原模型执行一次及原 Run 撤权检查通过；双独立云+本地 SQLite 客户端验证同名来源分组、不串会话、不串授权和只撤销一云。日志 `/tmp/keeco-peer-cloud-regression.log` 中两项旧 schema draft 兼容失败已修复，相关 2 文件14项复验通过（`/tmp/keeco-peer-cloud-admission-recheck.log`）。问题应答补齐后 3 文件11项通过（`/tmp/keeco-peer-questions-test.log`）。
- 浏览器实际 390px 路径完成授权选择、保存、重开恢复、Escape 关闭和键盘撤销；`.local/peer-cloud-ui/report.json` 为 passed/cleaned，页面无异常。共享弹窗补齐 Escape 行为，保留忙碌及禁止键盘关闭约束，25 项组件回归通过。桌面远端会话浏览器报告 `.local/peer-sessions-acceptance-cloud-wiring/report.json` 同样通过并清理。
- Android/iOS 目前显式选择实际网卡并使用邀请配对，原生组播发现未装配；不会将广播缺失显示为已发现。手机入站执行仍受原手机 model-only 底座范围约束，未装配的工具／审批／文件能力明确拒绝。

这些证据不覆盖跨物理设备、复杂公网 NAT、真实系统权限拒绝、商店／安装包验收，亦不补足云端 PostgreSQL 四类资源原 ID 移交所有者的装配。P1—P6 整体完成状态保持未完成，后续验证须逐项更新，不能靠改文档状态通过验收。

## 最新原生与 PostgreSQL 所有者进度（2026-10-25）

此前段落保留当轮验收边界；以下为后续新增证据，不追溯改写旧轮次结果。

- iOS 原生模拟器真实共享包 → 独立桌面宿主会话链路通过，日志 `/tmp/keeco-peer-ios-session-final.log`；原 SQLite、Keychain、TLS 1.3、HTTPS、计时器与生命周期共 87 项通过，日志 `/tmp/keeco-peer-ios-final-regression.log`。包括原节点重启保持、独立账号、原会话继续且模型调用一次、撤权拒绝。物理手机、系统局域网权限拒绝及安装包未由模拟器结果替代。
- Android 最新共享包重建并安装到本轮独立模拟器后，会话链路再次通过（`/tmp/keeco-peer-android-session-final2.log`）；生命周期、SQLite 与双向 TLS 原生 21 项通过（`/tmp/keeco-peer-android-native-final.log`）。
- 手机授权表单改用共享纵向表单，390px 实际完成选择、保存、重开和键盘撤销；最新 `.local/peer-cloud-ui/report.json` 为 passed/cleaned，截图无字段挤压。共享 Modal 的忙碌、Escape 与键盘禁用行为保留。
- 原移交编排现在面向 `OwnedHandoffStore`，SQLite 行为不变。PG 本地绑定不可换主体；资源激活 SQL 与权威 CAS 同事务，领域协调复用原锁。文档版本、提案、回执保持原 ID，故障注入证明目标插入失败整体回滚；相关 PG/SQLite/原状态库 3 文件13项通过，日志 `/tmp/keeco-peer-pg-owner-tests.log`。
- PG 制品复用原材料发布及 blob 所有者；准备发布物在原 ID 激活时退役，存储不重复计费。PG 记忆复用原范围权威、版本与命令回执，目标以自身账号空范围接收，重开原提供者后源写入仍被拒绝。完整迁移 schema 下的双独立账号领域验收通过，日志 `/tmp/keeco-peer-pg-resources-tests2.log`。
- PG 会话复用原历史快照与成员表。准备阶段不可读取或抢先发布目标，目标成员插入失败时资源和权威状态整体回滚；源端直接 SQL 修改也被原表触发器拒绝。3 文件3项通过，日志 `/tmp/keeco-peer-pg-session-tests.log`。运行账本约束与云端装配为此后新增工作，须再验收后更新结果。

上述 PG 结果是领域及持久化验收，尚不等于四类资源的云端设备 Grant、材料传输和智能体插件端到端移交已全部验收。整体 P1—P6 仍在推进。

## 当前工作区复验与未完成项（2026-10-25）

- 最新共享包重新生成并装入两个原生测试宿主。Android 原生 21 项通过（`/tmp/keeco-peer-android-current-regression2.log`），真实共享会话链路 1 项通过（`/tmp/keeco-peer-android-current-session2.log`）。iOS 原生 87 项通过（`/tmp/keeco-peer-ios-current-regression.log`），共享会话链路 1 项通过（`/tmp/keeco-peer-ios-current-session.log`）。这轮首次 Android 命令使用了错误测试包名，首次会话命令缺少 ANDROID_HOME，均未得到有效业务验收；纠正命令后复验，未放宽产品校验。
- PostgreSQL 四类所有者已在云端原应用装配；共享原事务作用域保证嵌套失败整体回滚并拒绝事务结束后的异步泄漏。目标激活原子推进原同步授权代次，保留历史时间戳同时迫使旧游标重建基线。5 文件15项通过，日志 `/tmp/keeco-peer-owner-tx-regression.log`。此前最小旧 schema 回归因无本地所有者表失败，已限定为装配领域 owner 时读取；显式构建后原状态库2文件12项通过，日志 `/tmp/keeco-peer-owner-compat-built.log`。
- 会话领域用例已移除“运行已停止”的布尔替身，直接调用原 PgRunStore，验证活跃 Run、未决调用、目标激活回滚及原表封存屏障；1 项通过，日志 `/tmp/keeco-peer-session-owner-ledger.log`。该用例写入隔离 Run 账本测试事实，不冒充真实模型执行；真实执行另由上述原生会话链路及云端会话用例覆盖。
- API／mobile TypeScript 构建通过。原生载体生成与真实原生测试分开记录；没有发布安装包、切换日常工作区或向日常数据库写入测试实体。

| 范围                   | 当前事实                                                       | 仍需完成                                               |
| ---------------------- | -------------------------------------------------------------- | ------------------------------------------------------ |
| 共享前端跨设备会话     | 原导航按来源分组，共享页面读取／继续，390px 授权与键盘路径通过 | 物理手机软键盘、权限拒绝及实际网络前后台验收           |
| Android／iOS LAN       | 原生密钥、TLS 1.3、实际网卡、邀请配对、有限会话授权与继续通过  | 原生组播发现；文件、材料、同步及资源权威移交的手机装配 |
| 单云实例与独立账号会话 | 同实例双账号、双独立云及原 Session／Run 隔离通过               | 不能把此结果扩展为任意云资源互访                       |
| 四类原 ID 移交         | SQLite 插件端到端与 PostgreSQL 原领域原子激活通过              | 云端具体资源 Grant、材料和插件移交通道；手机领域装配   |
| WebRTC／多路径         | Node 真实 ICE、内层 TLS、已授权中继恢复通过                    | 手机原生 WebRTC、复杂 NAT／公网及跨物理设备验收        |

云端原 ID 移交的前置关系待用户确认：是否将云端登录连接绑定至宿主现有节点 ID 并校验密钥持有证明。用户已确认的单 SystemInstance 节点与各账号独立会话授权保持不变；不把云端分配的登录设备 ID 静默视为 LAN 节点 ID，也不新增未经确认的映射规则。整体仍未完成，不以本轮局部通过作为 P1—P6 退出。

本轮结束已核对名称并清理自有 Android `keeco_peer_isolated` 模拟器及临时 AVD、iOS `KeeCo-Peer-Isolated` Simulator；未清理其他任务设备。新增领域源码和用例 ESLint、相关文件 diff 空白检查通过。日志与浏览器报告保留，原生派生构建目录保留用于复核；后续原生复验须重新创建独立模拟器。
