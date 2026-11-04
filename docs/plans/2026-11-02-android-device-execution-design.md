# Android 设备操作接入设计

日期：2026-11-02。状态：当前设计依据；第一步软件契约、声明/人类调用装配与可信构建已实施；第二步已接入真实 SDK/AIDL/UserService 的只读原生代码与授权生命周期，软件回归见过程记录。已在 1 台专用 Android 实机完成首次授权、只读查询、自有 UserService 失联重连与撤权后拒绝，环境基线已采集；性能/后台停止尚未通过；产品页面和步骤 3–6 未交付。

用户要求：保持现有 Cordis 核心和统一授权，完整规划 Shizuku 接入；纳入性能、后台运行与取消问题，明确改动、阶段与验收，并说明 iOS 边界。

配套：[实施计划](2026-11-02-android-device-execution-plan.md)、[源码评估与过程记录](../reviews/2026-11-02-shizuku-integration-assessment.md)。本设计新增 Android 执行适配专项，不取代 Cordis、统一授权、应用商店或设备所有者总纲。

## 1. 目标与范围

KeeCo 通过 Android 受信宿主提供可选设备操作能力，Shizuku 作为原生执行适配实现。共享 Cordis、业务操作、应用授权、交互资源和执行回执继续使用原权威；高权限进程不持有 KeeCo 身份、主密钥、主数据库或第二套任务运行时。

首期交付：已授权应用的只读发现、打开、按需单帧观察、基本点击/滑动/按键，以及验证通过的文本输入；同一显示器输入串行；用户从前台明确开始的有限操作窗口；正常停止、撤权、失联与恢复。首期试点 Android 11 及以上已验收机型，不因当前 minSdk=24 宣称 Android 7–10 已支持此适配。较旧设备保持原有 KeeCo 功能并报告该适配不支持。

首期不包含：无人值守无限常驻、持续视频/高帧率流、任意 shell、root 特权集、修改其他应用私有数据、自动批准 OS 授权、绕过锁屏/安全窗口、云端转发手机控制、新设备配对协议、外部 Agent 移动端执行、应用安装卸载/系统权限批量修改。后两类设备管理能力列入扩展评估，不能随界面操作授权一起开放。

## 2. 平台边界

| 层或能力                     | Android                                           | iOS/iPadOS                                                                                                      |
| ---------------------------- | ------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| 共享业务、Cordis、授权与回执 | 保留                                              | 保留                                                                                                            |
| 可信 JS 引擎                 | 当前 QuickJS                                      | 当前 JavaScriptCore                                                                                             |
| 原生设施                     | Kotlin                                            | Swift                                                                                                           |
| Shizuku Binder/UserService   | 可选，需安装、运行、真实授权和版本适配            | 不支持；Shizuku 是 Android 机制                                                                                 |
| 相册/文件/通讯录/日历等      | 继续正式 API/选择器                               | 继续 Photos/Contacts/EventKit/文档选择器等正式 API                                                              |
| 打开其他应用                 | 允许的公开入口，按目标校验                        | 对端支持的 URL/Universal Link 等；不等于任意控制                                                                |
| 任意应用点击/读取控件树      | 首期逐项实现和验收，不能仅凭 Shizuku 可用宣称支持 | 普通未越狱客户端无对应通用能力；返回 unsupported，不以 XCTest 当生产执行器                                      |
| 屏幕采集                     | 独立实现按需截图，保留安全窗口边界                | ReplayKit 可另立用户发起的录制/广播能力；不等于静默截图或输入控制，本期不实现                                   |
| 与系统自动化协作             | 后续按 OS 能力装配                                | App Intents/快捷指令仅承接自身或对端明确公开的动作，需单独适配；不是任意调用第三方私有行为                      |
| 后台                         | 受 Android 服务类型、启动条件、时间与资源预算限制 | 受系统后台 API 限制；iOS 26 的 BGContinuedProcessingTask 可承接前台发起任务，但系统可终止，且不授予跨应用控制权 |

iOS 当前 `KeeDeviceFacilities.swift` 已描述图片/文件选择与导出、联系人选择、日历、短信编辑、分享等操作；这只是源码存在，完整实机范围仍依各能力验收。Android 能力新增后，共享包必须在 iOS 保持可加载；缺少可选 facility 返回不支持，不阻塞本机所有者、会话或原有系统操作。

边界来自 [Shizuku API](https://github.com/RikkaApps/Shizuku-API)、[Apple 沙箱模型](https://support.apple.com/en-au/guide/security/sec15bfe098e/web)、[App Intents](https://developer.apple.com/documentation/appintents)、[ReplayKit](https://developer.apple.com/documentation/replaykit)、[BackgroundTasks](https://developer.apple.com/documentation/backgroundtasks)、[BGContinuedProcessingTask](https://developer.apple.com/documentation/backgroundtasks/bgcontinuedprocessingtask)。本设计不引入越狱、私有 entitlement 或 MDM 管理路径，也不将其他系统级功能解释为第三方应用获得通用控制权。

## 3. 架构与所有权

```mermaid
flowchart TD
  UI[用户操作或既有任务] --> OP[KeeCo 统一操作入口]
  OP --> AUTH[原应用权限与交互授权]
  AUTH --> LEDGER[原资源租约和调用回执]
  LEDGER --> CORDIS[Cordis 管理的平台适配]
  CORDIS --> PORT[受信 Android 异步 facility]
  PORT --> NATIVE[Kotlin 有界执行与生命周期管理]
  NATIVE --> SS[Shizuku UserService]
  SS --> OS[Android 系统服务]
  OS --> SS
  SS --> RESULT[小回执与受限图像流]
  RESULT --> LEDGER
```

- 保持一套 Cordis 组合权威，按现有作用域挂载 optional 设备执行服务；不新增根 Context，不改 `packages/cordis` 内核来适应 Shizuku。
- 契约继续放在 `@keeco/interaction-contracts` / `@keeco/interaction-runtime`；Android provider 是共享 `Provider` 的实现，`computer` 是既有交互资源 kind，不另造 phone 资源账本。Android 使用宿主登记的 attach 目标，不能宣称真实手机应用进程是隔离实例。
- 当前 `ComputerUsePlugin` 与 `ComputerUseHost` 固定 CuaProvider/`cua`，需改为中立 Provider 注入；桌面 CUA 专属构造放回对应平台装配。移动包不能导入 CUA CLI、child_process、Node loader 或完整 Node 后端。
- Shizuku 状态只影响此 provider 的 readiness；普通业务启动不等待它。Android 原生桥不暴露给 WebView，继续使用固定可信脚本和版本化 ABI。
- Shizuku 是驱动依赖，不新建外部应用/connector/connection 业务权威，也不把它冒充日历等 OS 原生应用。既有计算机操作能力按商店真实组成登记；不重写旧 kind=system-app 或不可变版本。
- 当前移动 mobileProfile 并未装配 computer provider，应用级映射也不覆盖所有 computer 能力；这两项是实施任务，不能把现有通用端口当成移动集成已完成。

## 4. 统一授权与信任链

### 4.1 同一权威，四个执行条件

有效范围 = 本机所有者/真实发起人的资源权利 ∩ 当前所有者＋应用＋权限项＋范围的使用授权 ∩ 本次操作声明/确认与执行绑定 ∩ OS/Shizuku 实际能力。企业约束跟随具体企业资源，不因打开某个应用推定个人/企业工作空间。

Shizuku 授权只是平台能力上限；KeeCo 权限不会替用户完成 Shizuku/OS 授权。没有授权时仅提供真实补充授权入口。人的操作与智能体调用统一应用操作端口、参数校验、资源范围、派发和结果记录；真实主体仍不同，人的自有数据按已有所有权规则处理。

现有权威：`CapabilityPermissions`、`ApplicationPermissionPort`、`SqliteCapabilityPermissionStorage`、`InteractionAuthority` 与原调用/资源存储。按当前应用授权设计扩展映射，保留旧逐执行者记录原范围；不增加 Shizuku 专用 grants 表，不取历史授权并集、不默认给所有应用或智能体授权。

### 4.2 作用范围

- `computer.open/observe/act/close` 复用现有动作契约；在原应用策略目录明确设备、OS 用户、应用集合、观察/输入动作、期限和风险。截图可覆盖通知栏/键盘/叠加层，整屏观察必须显示实际范围；不能把应用名称白名单谎称为像素隔离。
- 既有日历/文件/通讯录等领域操作继续申请对应系统权限并走原适配，不能通过界面控制故意绕过明确的领域拒绝。通用点击无法可靠证明“发送/付款/删除”等业务语义时，按未知外部效果处理并使用既有确认链；无法满足强制限制就拒绝自动执行或交还人操作，不能宣称 UI 输入已覆盖全部业务政策。
- 用户直接操作没有 Run 时不伪造 Run。当前交互 envelope/controller 有 runId 必填处，实施时在原契约中增加有辨识字段的人类调用分支，保留原 run-bound 分支所有必填项、主体来源和 fence；对应 SQL 只能新增前向迁移。复用现有人类资源启动和应用操作回执权威，不另建任务实体。
- 运行绑定固定 adapter 构建版本、Shizuku API/server 兼容信息、设备、OS 用户、资源 activation 和策略 revision。普通新版提示不撤销运行；实际服务死亡/权限撤销需停止该通道。

### 4.3 原生执行者只消费已校验的限制

共享授权层在持久 intent 之前检查声明、主体、范围、风险与权限；派发前重新核验租约和撤销。Kotlin 通过私有可信桥向 UserService 绑定短期执行会话；Binder 入口验证 caller UID、绑定通道和随机会话秘密，不能只相信前端传入 ownerId 或调用参数。秘密由受信原生安全随机源生成、不写日志；实体 ID 仍由 `@keeco/ids` 的 newEntityId 分配，数字 native handle 仅为临时引用。

每个命令绑定既有 invocation/operation、参数摘要、activation、fence、版本与时限。UserService 验证这份已收窄的执行限制，不重新决定业务授权；旧 fence、过期会话、参数冲突、错误包名/OS 用户直接拒绝。只读能力描述不得自动触发权限请求。

## 5. 异步协议与性能

### 5.1 可选 facility

新增 `apps/mobile/src/trusted-device-execution.ts` 作为共享 ABI 的可选平台设施。原 `TrustedDeviceFacility` 的选择器/前台确认行为保持；不以去掉 foreground_required 来让它承担跨应用控制。

facility 仅传已验证的操作描述：describe、submit、cancel、queryStatus、release。submit 同步只做有界入队/拒绝并返回临时 handle，禁止等待 Binder/图像/子进程。完成/停止结果走现有原生异步机制；queryStatus 只用于重连对账或诊断，不恢复 250 ms 热轮询。Android adapter 把 AbortSignal 传入实际执行取消，不能把共享 ABI cancel 当作底层停止证明。

消息有 ABI 版本、服务 incarnation、单调 seq、既有操作引用、状态与有界元数据。未知协议拒绝，不静默退回 shell/ADB/无障碍。iOS 缺少此 facility 时继续正常初始化。

### 5.2 初始保护预算（设计值，非性能实测）

| 项目         | 初始限制                                                           | 超限处理                                                   |
| ------------ | ------------------------------------------------------------------ | ---------------------------------------------------------- |
| 输入动作     | 每显示器最多 1 个执行中；待执行上限 8                              | 返回忙，不多线程抢同一前台                                 |
| 截图         | 每设备最多 1 个采集中；最多保留 1 个待消费快照                     | 合并未消费观察请求，不丢终局回执                           |
| 观察尺寸     | 继承现有 imageLongEdgePx ≤1600；首期按需单帧，自动观察上限 1 次/秒 | 返回受限描述，不默默升到原图/视频                          |
| 图像流       | 64 KiB 分块、最多 2 块在途、单图编码 ≤4 MiB                        | 背压/明确拒绝；原生源图像素预算另按真实显示器冻结          |
| 小控制消息   | 每条 UTF-8 ≤64 KiB，并保持现有可信回执 ≤256 KiB                    | 在解析/分配前拒绝                                          |
| 原生等待任务 | 截图/查询默认 5 s、输入动作默认 10 s，均不能超过调用或租约期限     | 停止请求/结算未知；不以超时假定无副作用                    |
| 后台窗口     | 从用户前台开始计时，首期硬上限 120 s                               | 到期停止新派发，排空或取消并返回等待                       |
| 原生许可     | 5 s 续期、最长 15 s 单调时钟租期，且不超后台窗口                   | 父进程失联后拒绝新动作、终止可中止活动；已发生效果仍需回执 |

这些值作为首期保守配置随版本封存；实施第 1 步冻结目标机型的源图像素上限、进程内存预算和性能基线。调整必须有新测量与评审记录，不通过抬高全局 JS 128 MiB 上限掩盖图像通路问题。

### 5.3 大数据与公平调度

- 修复 `KeecoDeviceFacilities.read` 每块先整缓冲复制的问题；旧选文件/媒体路径也做同一真实数据验证。截图从原生流写入受控附件，不先拼整图 Base64 再灌入 JS。
- Binder 只传小控制消息与受限 FD/流。文件存于 KeeCo 私有附件目录，既有附件 owner 与读取权限继续生效；不用公共外存传图，不让 WebView 得到任意文件路径。
- 观察事件使用独立有界缓冲并合并；终局/撤权事件有保留容量和序号，满时停止该能力准入、保留可查询结果，不能把高频设备事件塞满共享 pump 后隔离全部 realm。
- 原生重任务放独立有界队列；JS 只处理短回调。无操作时没有高频轮询或无限 wake lock；释放自己的 UserService，不关闭其他应用共享的 Shizuku 服务。
- Binder/系统 API 不保证可中断。超时后限制线程/进程数量，无法证明旧输入已停则隔离资源，不再叠加新 worker 来绕过阻塞。

## 6. 后台运行生命周期

保留 UI 信任边界。`MainActivity.onStop` 仍关闭页面交互准入；只有原生确认存在有效、限定操作窗口时，进程宿主才维持对应执行上下文，不维持任意页面入口。窗口由既有调用绑定持有，不新增 WorkItem 或调度器。

状态：未准备 → 前台准备 → 执行中 → 请求停止 → 已停止/结果未知；设备锁屏、目标切换、授权失效、期限到达、系统终止都参与转移。页面可以隐藏或重建，但只重建视图，不能重新打开数据库所有者或新的 Cordis 根。

首期从可见 Activity 中明确开始，Android 14+ 采用符合实际用途的 `shortService` 短时前台服务；KeeCo 的 120 s 窗口早于该类型约三分钟系统限额。Android 11–13 同样使用显式前台服务和 120 s 应用时限。Manifest、通知、服务启动条件/异常、onTimeout、onTaskRemoved 和进程死亡全部验证。启动失败就不能进入跨应用执行，不以隐藏进程或声明不相干的服务类型兜底。

若目标版本/分发渠道的用途审核或服务机制不支持该路径，保留前台只读能力，跨应用执行标记不可用；不能把“SDK 构建通过”当作运行条件满足。长任务使用 specialUse 等机制需要后续独立用途、渠道与机型验收，本期不预授也不自动续窗。依据：[Android 服务类型](https://developer.android.com/develop/background-work/services/fgs/service-types)、[后台启动条件](https://developer.android.com/develop/background-work/services/fgs/restrictions-bg-start)。

原生续期仅在真实发起人/授权/运行绑定有效时发出，不能由 UserService 自续。输入前检查实际前台包名、OS 用户、display、旋转与观察代次；用户切换到范围外应用或锁屏即停止新输入。检查与注入之间仍有 OS 竞态，不能承诺任意第三方界面的绝对原子隔离；敏感流程不做无人值守自动确认。通知栏显示真实运行状态和停止操作，服务结束即移除；返回 KeeCo 保留原任务上下文。

## 7. 取消、回执与恢复

沿用既有 `ActionReceipt` 的 execution / effect / verification 三个独立事实和 `CloseReceipt.cleanedUp/leftovers`，不另造成功状态掩盖不确定性。

| 场景                     | 原生与账本处理                                                          | 对用户的结果           |
| ------------------------ | ----------------------------------------------------------------------- | ---------------------- |
| 未派发/队列中取消        | 原子禁止出队，确认没有效果；原操作结算 interrupted/none                 | 已停止                 |
| 已派发且执行端确认停止   | 记录实际完成部分；effect 按证据为 none/possible/confirmed               | 已停止，保留已发生结果 |
| 已完成后收到取消         | 保留 completed 事实，停止后续操作，不倒改回执                           | 已完成；后续操作已停止 |
| Binder 死亡/取消确认超时 | execution=unknown、effect=possible、verification=inconclusive；资源隔离 | 停止未确认/结果待确认  |
| 无法中断的系统调用       | 不再派发；必要时只终止 KeeCo 自有 UserService，并核对是否仍有系统效果   | 不声称动作已回滚       |

请求停止后 2 s 内未获确认即呈现“停止未确认”，不是把 2 s 当作 OS 强杀保证。清理可以继续，但不能释放给新运行使用，直到收到停止/完成证据或安全结束 activation。默认绝不 force-stop 被用户操作的第三方应用；close 只释放 KeeCo 的观察/控制/文件句柄。

恢复使用既有 operation identity、argsDigest 和 fence。持久 intent 必须在原生派发前；原生会话有有界去重/结果缓存，仅为执行证据，不是另一套业务账本。重复同参查询原结果，不重执行；同 ID 异参拒绝。重启后缓存消失、无法证明是否派发时，以原账本 executing 标记结算 unknown，重新观察只作核对，不自动重发输入。晚到回执不能覆盖新代次的权威结果。

安全撤销即时阻止新派发并停止既有活动；普通版本更新与撤销分开。Shizuku server/UserService 重启导致 incarnation 改变，原引用失效；完成重新授权检查、资源排空和新观察后才创建新 activation。版本升级不强替换在途服务，不能共存时延迟激活。

## 8. 用户路径与平台呈现

实施遵循 product-first-frontend 和设计令牌/页面骨架；不新增“运行内核”“Harness”或“Binder”产品面板。

- 在相关设备操作入口呈现目标应用、观察/输入范围和一个主要操作；环境未准备时说明缺少 Shizuku/未启动/未授权/版本不支持及对应真实入口，回来后恢复原目标。
- 使用原应用“权限声明”管理长期使用范围，原共享审批卡处理本次/任务确认；不另建 Shizuku 全局全权限开关。OS 授权由人完成。
- 开始后显示真实执行/等待/停止状态；停止入口在 KeeCo 和前台服务通知均可达。点击停止立即反馈请求已发出，确认前不写已停止。
- 截图范围与保存去向在对应授权处说明；默认只形成原 owner 的临时附件，不上传云端。安全窗口不可见时明确失败，不显示伪造预览。
- iOS 不显示无效的安装 Shizuku 入口；明确不支持通用跨应用控制，仍可使用已有正式系统能力。
- 复用共享会话与应用详情，不替换全局导航；窄屏、键盘/辅助功能、返回后上下文、失败恢复都属于验收。

## 9. 分步交付与验收权威

实施六步：①基线/契约/统一授权；②Android 原生绑定与只读能力；③异步与图像性能通路；④有限后台与停止恢复；⑤完整设备操作及用户路径；⑥真机性能/故障/跨平台回归与发布门禁。第④步通过前不开放跨应用输入。

每步文件、具体用例、命令、交付物见配套计划。先验收无企业的个人本机所有者闭环，再验收真实企业资源约束与退出后行为；不伪造企业上下文。涉及模型时必须真实网关调用，其失败如实阻塞该项，不拿适配器确定性测试替代。

冻结 A 当前版本 / B 集成禁用 / C 绑定空闲 / D 实际执行四组对照，区分冷/热、初始化、空闲和执行成本。指标包含启动、主线程帧、JS 排队、p50/p95/p99、CPU、PSS/JS/JVM/native/graphics、复制字节、事件队列、取消确认时间、功耗和恢复。每个基线关联设备/ROM、构建摘要与测试负载。

必须通过：无越权/重复副作用/ANR/无限积压；未安装或拒绝 Shizuku 不阻塞普通业务；图片复制为线性而非每块复制整图；空闲无热轮询；终局不丢失；后台超时停止准入；取消未知保持隔离；iOS 和桌面 CUA 原路径回归通过。绝对性能阈值须在第①步基线后、适配实现前冻结，实施后不可为通过而放宽。

## 10. 决策记录

| 决策 | 选择与理由                                    | 代价/拒绝的替代方案                                           |
| ---- | --------------------------------------------- | ------------------------------------------------------------- |
| 核心 | 保持 Cordis 与共享业务，Android 可选 provider | 需要补齐装配/移动权限映射；不引入完整 Node 或第二 Cordis 根   |
| 权限 | 复用应用策略、交互授权与原回执                | OS grant 不自动变业务授权；不另建高权限总开关                 |
| 传输 | 小控制＋异步通知＋受限图像流                  | 需实现背压、停止与故障对账；不传整图 JSON、不逐动作启动 shell |
| 后台 | 首期用户发起、120 s 有限窗口                  | 不能承诺全天执行；长时服务用途另行验收                        |
| 取消 | 执行结果、外部效果、验证分别记录              | 可能需要用户核对 unknown；不宣称取消等于撤销                  |
| iOS  | 同一契约、Swift 正式 API、真实不支持状态      | 不对齐任意应用控制，不使用测试/越狱能力冒充可发布功能         |

本设计与六步计划完成不等于接入、真机性能或分发验收完成。
