# KeeCo Android 设备操作 Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** 保留 Cordis 核心与统一授权，接入可选 Shizuku Android 执行能力，并通过性能、有限后台、取消恢复与跨平台隔离验收。

**Architecture:** 共享业务和原应用/交互权限权威 → Cordis 中立 Provider → 可信异步 facility → Kotlin → Shizuku UserService。原资源/执行账本持有业务事实；高权限进程只消费受限操作，不持有身份、业务数据库或第二套任务权威。

**Tech Stack:** Node 24 / npm 11（构建与桌面）、ESM TypeScript、现有 Cordis、Android QuickJS/Kotlin/AIDL、现有 SQLite 与附件端口、iOS JavaScriptCore/Swift。

---

状态：2026-11-02 第一步软件项已实施；用户明确授权继续第二步，现已接入固定 Shizuku SDK、真实 AIDL/UserService 和只读查询、OS 授权/撤权/失联软件路径，复用原应用声明与权限权威。已在 1 台专用实机通过首次 OS 授权、真实 Binder 只读查询、自有服务失联/显式重连及撤权后拒绝（4 项非 skip 测试），环境基线及少量端到端耗时已采集；daemon 自身死亡、物理停止和性能门禁未放行，步骤 3–6 未实施；没有新产品 UI 或 Agent 查询工具。当前依据为[接入设计](2026-11-02-android-device-execution-design.md)；软件验收、独立审查及实机缺口见[审查记录](../reviews/2026-11-02-shizuku-integration-assessment.md)。

## 执行约定

- 编辑前重读目标文件及目录约束，保留同时发生的未提交修改。每个小块独立验证、更新审查记录、按实际变更单独提交；不要自动 stage 整个工作区。规划本身不提交代码。
- 不改 Cordis 内核、不恢复旧云端数据库、不搬主密钥、不引入完整 Node 移动运行时；用户端数据实体 ID 仍只消费后端/受信宿主分配值。
- 先写验证实际边界的失败用例，再做最小实现并运行相关检查。确定性设施可测试协议、账本、取消等逻辑；Shizuku 调试/性能必须真实服务，模型行为验收必须真实网关。无配置或设备时标记未验证，不降级为模拟后宣称通过。
- 所有下文标为“新增”的测试、脚本、类型和类名都是待实现项；命令不代表本轮已执行。已有文件以仓库当前消费者为准，不为满足本计划的路径而恢复过时模块。
- 任何持久格式变更用新迁移；共享 SQLite/PG 格式同步验证。只需 Android 原生临时状态时不新增业务表。

## 阶段与依赖

| 步骤 | 可独立交付                       | 前置 | 放行门槛                                                       |
| ---- | -------------------------------- | ---- | -------------------------------------------------------------- |
| 1    | 基线、平台中立契约与统一授权     | 无   | 无 Shizuku 时普通功能不变；同一授权路径拒绝越权；基线/预算冻结 |
| 2    | 原生绑定、能力描述、应用只读查询 | 1    | 真实 Binder、拒绝/撤权/失联/版本检查通过                       |
| 3    | 异步结果和有界图像通路           | 2    | 无整图重复复制、无阻塞 JS、队列压力不影响核心                  |
| 4    | 有限后台、取消、恢复与升级       | 3    | 停止确认/unknown、期限、父进程死亡和重连全部通过               |
| 5    | 打开/观察/输入闭环与用户路径     | 4    | 真实目标变化与效果核验、完整授权和可恢复体验通过               |
| 6    | 真机性能、平台回归与发布门禁     | 5    | 四组性能对照、至少两类 ROM 实机、iOS/桌面回归及清理通过        |

步骤 2/3 仅开放隔离试验的只读能力；不得先发布输入，再补步骤 4 的取消和后台控制。步骤 6 失败保留旧可用路径，Android 增强能力不置为可用。

## 第 1 步：基线、契约、装配与授权

### 1.1 基线和复现证据

**新增文件：**

- `scripts/acceptance/android-device-execution.mjs`：隔离设备验证和统一测量入口。
- `scripts/acceptance/android-device-execution-budgets.json`：脱敏、版本控制的机型预算与基线证据引用；未测量项为未设定并阻止性能通过，不能填入推测值。
- `.local/android-device-execution/<case>/`：本机证据目录，不提交个人数据、密钥或截图。

**操作：**

1. 入口先检查测试 APK/专用设备标记、包名、独立数据/附件路径；指定 serial 不等于已证明隔离。不符合条件立即拒绝，不自动清理用户设备。
2. 记录 OS/ROM、屏幕、温度、电量、Shizuku 身份/版本、构建摘要；以当前代码形成 A 组基线。不得安装/卸载其他日常应用或修改真实设置。
3. 单独复现旧文件读取分块路径，统计整缓冲复制次数/字节及 JVM 分配；验证评估中的累计复制推算，不把推算填入测量字段。
4. 在预算文件冻结目标机型源图像素上限、PSS 上限、启动/核心调用 p95 与 CPU/功耗允许偏差，并在 evidence 保存同一摘要副本；阈值与重复测量噪声一起说明并写回审查记录。没有基线不进入“性能通过”。

### 1.2 契约与平台装配

**修改：**

- `packages/interaction-runtime/src/provider.ts`、`packages/interaction-contracts/src/capabilities.ts`、`errors.ts`、`receipts.ts`（仅必要的可辨识平台/调用分支）。
- `packages/plugins/src/builtin/computer/plugin.ts`、`cordis.ts`、`service/src/service.ts`：中立 Provider 注入，保留现有桌面构造消费方式。
- `apps/mobile/src/trusted-abi.ts`、`apps/mobile/host/trusted-entries.ts`、`packages/plugins/src/composition/profiles/index.ts`：可选设施与现有根下装配。
- `apps/mobile/TRUSTED-ABI.md`、`apps/mobile/scripts/trusted-build-policy.mjs`：ABI 兼容表及依赖闭包约束；不得降低 Node 禁入规则。

**新增：** `apps/mobile/src/trusted-device-execution.ts`、`apps/mobile/host/device-execution-provider.ts`、`tests/mobile-device-execution-contract.test.ts`。

**操作：**

1. 为 facility 缺失、未知 ABI、过大消息、错误 incarnation/fence、未支持动作写拒绝用例。
2. 从原 `Provider` 映射 describe/open/observe/act/close；仅输出真实能力，无法采集 AX 时 modes 不包含 ax。手机目标用受信 attach 记录，不虚构隔离启动。
3. facility 提交返回临时 handle，完成经受信异步事件进入 Promise；禁止 payload 中携带脚本、任意二进制路径、raw shell 或可执行 JavaScript。
4. 用兼容测试验证老 Android/iOS 无此设施仍可加载；新版 optional facility 与旧宿主协商失败仅禁用此能力，不能把版本检查静默删掉。
5. 修改桌面装配测试，确保 CUA 二进制校验、原租约/回执和释放行为不变；不全局替换 cua 文本。

### 1.3 统一应用权限与调用分支

**修改：**

- `packages/execution-plane/src/application-permission-port.ts`、`capability-permissions-core.ts`、`system-capability-catalog.ts`。
- `packages/plugins/src/composition/business-capabilities.ts` 及真实应用声明来源。
- `apps/mobile/host/trusted-chat-entries.ts`、`trusted-entries.ts`：复用现有 permissions，而非 new 一个独立授权服务。
- `packages/interaction-runtime/src/authority.ts`、`controller.ts`、`store-sqlite.ts`、`store-pg.ts`（人类分支确需扩展时新增迁移）。
- `apps/api/src/interaction-human-launch.ts`：提取/复用其已验证的真实人类主体规则，不从移动端导入 Node API 模块。

**新增：** `tests/mobile-device-execution-authorization.test.ts`、`tests/mobile-device-human-path.test.ts`。

**操作：**

1. 验证 owner/app/permission/scope、OS 授权、真实主体、声明、任务确认、企业资源限制取交集；拒绝缺少任一条件的调用。
2. 把 computer 能力纳入原应用权限映射；界面观察和输入范围分开、应用集合和整屏观察范围真实可见。
3. 保持 run-bound 必填字段；无 Run 的直接人类操作使用辨识分支和原调用回执，不用假 Run、不把所有 runId 改成 optional。
4. 验证旧逐执行者授权没有被取并集或扩展到新应用；应用明确拒绝对人和智能体调用都生效，用户自有本机内容仍按原规则处理。
5. 验证队列等待后撤权、期限到达、作用域缩小都会在实际派发前拒绝；用手机 UI 点击不能绕过已知领域强制限制。

**验证命令：**

```sh
npm run build:test
npx --no-install vitest run tests/mobile-device-execution-contract.test.ts tests/mobile-device-execution-authorization.test.ts tests/mobile-device-human-path.test.ts tests/interaction/computer-compose.test.ts tests/interaction/authority.test.ts tests/app-store-application-policy.test.ts
npm run build:trusted -w @keeco/mobile
```

期望：定向用例全通过、Node 依赖闭包拒绝规则继续有效；若涉及 PG 迁移，新增对应 `.pg.test.ts` 并在独立测试 schema 跑，skip 不记通过。尚不证明实际 Shizuku 能力。

## 第 2 步：真实原生绑定与只读入口

**新增：**

- `apps/mobile/android/app/src/main/java/ac/cn/tlaic/keeco/trusted/KeecoDeviceExecutionForeground.kt`：宿主前台状态；有界执行队列由下述原生 client 持有，不再增加一层 facade。
- 同目录 `shizuku/KeecoShizukuClient.kt`、`shizuku/KeecoShizukuService.kt`：Binder 绑定和限定 UserService。
- `apps/mobile/android/app/src/main/aidl/ac/cn/tlaic/keeco/trusted/shizuku/IKeecoDeviceExecution.aidl`。
- `apps/mobile/android/app/src/androidTest/java/ac/cn/tlaic/keeco/trusted/ShizukuBindingInstrumentedTest.kt`。

**修改：** `apps/mobile/android/app/build.gradle`、`proguard-rules.pro`、`src/main/AndroidManifest.xml`、`TrustedQuickJsEngine.kt`、`src/main/assets/keeco/trusted-dispatch.js`。

**操作：**

1. 固定实际验证过的 Shizuku API/provider 依赖版本，保留依赖许可；版本选择以该阶段官方兼容性与实测为准，不使用 latest 动态依赖。
2. 显式请求用户授权，验证 Binder received/dead、未安装、未启动、拒绝、API 不支持；安装检测不产生权限。
3. UserService 验证调用 UID/私有绑定/随机会话秘密；非 KeeCo caller、伪造命令、跨用户/应用越界均拒绝。若后端 UID=0，首期明确 unsupported，不静默当作普通 shell 使用。
4. 只实现应用包信息/允许入口和能力描述；输出字节数和查询个数有界，隐藏 API 按版本探测，不通过调用失败后全量 shell 兜底。
5. release 实际关闭 KeeCo 自有句柄/服务；不停止共享 Shizuku，不 force-stop 第三方应用。重复关闭幂等，资源未释放就返回 leftovers。

**当前只读范围：** `system-info` 与最多 16 个指定包的元数据；允许入口/启动动作留给后续操作步骤。`computer.query` 使用原声明与权限存储，新描述修订 .2 不扩大旧 .1 安装；暂停保留未完成的 OS 请求，主动断开撤销请求；清理失败保留原句柄，不能新绑定或宣布释放。

**验证：**隔离真实服务运行 `ShizukuBindingInstrumentedTest`；确认拒绝授权仍可用 KeeCo 原系统选择器、文件和本地数据。构建和测试命令见公共原生检查；未连接真实服务时本阶段只能记编译/协议通过。

## 第 3 步：异步通知与图像通路

**修改：**

- `TrustedQuickJsEngine.kt`：独立有界设备事件缓冲与公平合并，复用既有 pump 所有权。
- `KeecoDeviceFacilities.kt`、`apps/mobile/host/trusted-device-entries.ts`：旧文件读取去掉逐块整缓冲复制；不改变用户选择/确认边界。
- `apps/mobile/host/trusted-attachment-entries.ts`、`apps/mobile/android/app/src/main/java/ac/cn/tlaic/keeco/trusted/TrustedFiles.kt`：复用私有附件写入与读取授权。
- 第 2 步原生执行类：FD/流、裁剪缩放编码、受控回传。

**新增：** `tests/mobile-device-execution-events.test.ts`、`tests/mobile-device-execution-media.test.ts`、`apps/mobile/android/app/src/androidTest/java/ac/cn/tlaic/keeco/trusted/DeviceExecutionMediaInstrumentedTest.kt`。

**操作：**

1. 在新异步通路测试乱序/重复/旧代次/超量事件、回执通道拥塞和保留终局；禁止溢出导致全部 realm 被隔离。
2. 在 Kotlin 完成单帧采集和编码，经受限 FD/流进入附件；限制最长边、图像像素、编码大小、两块在途和所有缓冲总量；内存预算涵盖 JS/JVM/native/graphics。
3. 对旧 64 KiB 读取路径验证 1/4/16 MiB 的完整性、复制字节与分配；总复制规模须随输入线性增长，不再每块复制完整文件。该回归可用生成的非用户二进制数据，不涉及模型。
4. 在真实服务下采集专用测试应用画面、旋转与安全窗口；不能采集时明确 unavailable，不返回黑色占位图当成功。
5. 并行执行轻量本地读取与截图压力，统计 JS 排队和事件队列；保留取消/撤权事件的及时交付。

**验证命令：**

```sh
npx --no-install vitest run tests/mobile-device-entries.test.ts tests/mobile-device-execution-events.test.ts tests/mobile-device-execution-media.test.ts
npm run build:trusted -w @keeco/mobile
```

另运行真实 Android `DeviceExecutionMediaInstrumentedTest`；1/2/5 次每秒仅为压力负载，产品首期仍按需/最多 1 次每秒自动观察。不得把流传输测试表述为视频能力已实现。

## 第 4 步：后台、取消和恢复

**新增：**

- `apps/mobile/android/app/src/main/java/ac/cn/tlaic/keeco/trusted/KeecoDeviceExecutionService.kt`。
- `apps/mobile/android/app/src/main/java/ac/cn/tlaic/keeco/trusted/DeviceExecutionLease.kt`：既有授权的原生短期执行限制镜像，不是 grants 存储。
- `tests/mobile-device-execution-lifecycle.test.ts`、`tests/mobile-device-execution-cancel.test.ts`。
- `apps/mobile/android/app/src/androidTest/java/ac/cn/tlaic/keeco/trusted/DeviceExecutionLifecycleInstrumentedTest.kt`。

**修改：** `MainActivity.java`、`TrustedHostHolder.kt`、`TrustedHost.kt`、`TrustedQuickJsEngine.kt`、`AndroidManifest.xml`、`apps/mobile/host/trusted-engine-core.ts`、`packages/interaction-runtime/src/controller.ts`、`recovery.ts`、第 2 步原生类。

**操作：**

1. 用户可见前台明确开始后建立 120 s 窗口；Android 14+ 按实际用途声明 shortService，低版本同样以应用时限停止。通知权限/渠道导致停止入口不可见时不启动跨应用窗口，不只依赖后台不可达的网页按钮。
2. UI onStop 关闭页面交互准入；仅有效窗口允许已绑定执行继续。禁止删除整个 suspend 门闩；返回前台复用同一 owner/数据库/Context。
3. 覆盖服务启动失败、onTimeout、用户停止、onTaskRemoved、锁屏、Activity 重建；到期不自续、不从 BOOT_COMPLETED 自动恢复输入。
4. 单调时间租约最长 15 s、5 s 宿主续期；父进程死亡或续期检查失败后停新输入并中止可中止活动。UserService 不自签/自续业务授权。
5. 将实际原生 cancel/settle 接入 AbortSignal；队列取消原子移除，执行中取消先阻止后续命令，再确认已发生部分。2 s 未确认即返回未知呈现并继续隔离资源。
6. 验证持久 intent→派发→效果→回执各崩溃窗口；同 ID 同参不重执行，异参拒绝，缓存丢失依原 ledger 标为 unknown。晚到回执不能复活旧 fence。
7. 验证 close 只清理 KeeCo 自有资源，不能为了“停止成功”杀用户应用；Shizuku 失联无法确认时保留 leftovers。
8. 在途更新不能重绑定新版 UserService；不能共存时等待旧 activation 排空再激活，普通更新提示不影响原版本执行。

**验证命令：**

```sh
npx --no-install vitest run tests/mobile-device-execution-lifecycle.test.ts tests/mobile-device-execution-cancel.test.ts tests/interaction/recovery.test.ts
npm run build:trusted -w @keeco/mobile
```

原生真实故障演练必须包含：杀 KeeCo 测试进程、停止 Shizuku、撤销其授权、确认超时、重复提交和服务升级。通过标准为实际不再派发、无重复效果、unknown 不显示成功、资源不提前释放；只验证取消 Promise 被 reject 不算通过。

## 第 5 步：操作闭环与用户路径

**修改：** 第 2 步 UserService、第 1 步 provider/应用策略、共享 `packages/interaction-contracts/src/actions.ts`（仅确有缺口时）。

**新增：** `tests/mobile-device-execution-actions.test.ts`、`apps/mobile/android/app/src/androidTest/java/ac/cn/tlaic/keeco/trusted/DeviceExecutionActionsInstrumentedTest.kt`。

**界面新增：** `src/client/app/components/DeviceExecutionStatus.tsx` 及对应测试，作为现有操作入口/共享任务状态的组成，不新建会话页。

**界面修改：** `src/client/app/pages/AppStorePage.tsx`、`AppStoreDetailOverview.tsx`（真实所属应用权限/依赖入口）、`src/client/app/genui/approvalPresentation.ts` 及其测试；仅在实际已有操作宿主接入状态组件，不为演示新建虚假菜单。样式必须使用共享组件和现有令牌。

**操作：**

1. 实现打开→观察→输入→再观察闭环；只声明实际支持的动作。中文/emoji/选择替换未通过时明确 unsupported，不能自动改剪贴板或换输入法规避授权。
2. 输入绑定 display、旋转、前台应用、OS 用户、观察版本；目标变化拒绝并要求重新观察。只靠坐标和包名检查不能宣称无竞态。
3. 区分输入发送、系统执行、目标后置条件；对点击无后置证明的结果保留 possible/not_checked，不假定已完成付款/发消息等业务。
4. 正常路径：选已有目标→按需补齐 OS 条件和 KeeCo 权限→开始→可见运行状态→停止或结果。返回保留目标/任务；失败保留可恢复内容。
5. 长期授权使用原应用权限声明；任务卡仅原有拒绝/本次/任务选项，禁止新增全局“所有应用全部允许”。
6. Android 系统通知停止与 KeeCo 停止同一处理路径；iOS 显示真实不可用原因但原有正式 API 功能可用，不显示 Shizuku 安装按钮。
7. 验收 320/390 px、横竖屏、大字体、TalkBack/键盘焦点、通知返回与重复点击；浏览器布局测试与原生 OS 授权测试分开记录。

**验证命令：**

```sh
npx --no-install vitest run tests/mobile-device-execution-actions.test.ts
npm run test:client
npm run lint
npm run build:client
```

客户端回归若全量存在无关失败，保留实际失败并定位本次相关范围；不能改高样式违规基线。真实手机闭环在专用测试应用执行，不向真实联系人发送消息，不改日常配置。

## 第 6 步：性能、跨平台与发布门禁

**修改：** `scripts/acceptance/android-device-execution.mjs`、`scripts/acceptance/README.md`、`apps/mobile/ANDROID-NATIVE.md`、审查记录。

**iOS 回归文件：** `apps/mobile/ios/App/AppTests/KeeTrustedAbiConformanceTests.swift`、`KeeSceneLifecycleTests.swift`、`KeeNativeBridgeIntegrationTests.swift`；仅验证共享变更兼容和 unsupported 状态，本期不新增 iOS 通用控制器。

**验证条件：**

- Android 11/12 启动路径、Android 14 shortService、targetSdk 对应 Android 16 行为分别覆盖；未覆盖版本不宣称支持。至少一台原生系与一台目标 OEM 的专用真机，记录确切型号/ROM。模拟器只证明协议/功能逻辑，不替代耗电和机型兼容性。
- 四组对照 A/B/C/D，交替顺序至少三轮；小控制每组至少 200 次，启动与长时功耗独立采样。记录 p50/p95/p99 和样本量；基线及 budgets 在第 1 步冻结，失败不得放宽到“通过”。
- 加入混合负载、文件边界、内存压力、通知不可见、切后台、锁屏、撤权、网络断开、进程死亡、升级。无企业个人闭环先过，再测真实企业资源策略及退出后的拒绝。
- 若任务包含模型驱动，走现有真实网关/授权/计量与隔离数据；模型不可用就只报告底层设施通过、模型未验证。
- iOS Simulator 及至少实际支持 iOS 版本的 TestFlight 真机验证现有设备能力不退化；本轮不据此发布。桌面 CUA 使用原定向用例与平台冒烟，不引入 Shizuku 依赖。

**完整验收命令（脚本实现后；变量必须指向已确认隔离的设备）：**

```sh
node scripts/acceptance/android-device-execution.mjs --android-serial "$KEECO_ACCEPTANCE_ANDROID_SERIAL" --phase all --evidence .local/android-device-execution/final
```

脚本须拒绝未设置/未知 serial，运行前验证专用测试包/目录并在报告列出本次创建资源，结束仅清理自己的包、文件、授权与服务。平台 settings 若测试中改变须记录原值并恢复，清理失败则不能标记 cleaned=true。

**报告字段：** 构建/设备版本、provider 能力逐项结果、授权/取消/恢复证据、基线预算与各阶段耗时/内存、未验证项、清理明细、passed/cleaned。compiled、protocolPassed、devicePassed、performancePassed、modelVerified 分开，不允许一个总 PASS 遮盖跳过项。

发布前另行执行仓库既有渠道流程；本计划不授权上传、签名材料变更或旧版本删除。先默认禁用，仅对白名单验收机型开放；升级失败保留原可用版本，撤销适配器只影响对应能力。

## 公共原生检查命令

先安装配置项目规定的 Node 24/npm 11、JDK 21 和 SDK，使用既有 Gradle wrapper；不自动改日常运行配置。仅构建应用模块。

```sh
npm run build:trusted -w @keeco/mobile
npm run sync:native-trusted -w @keeco/mobile
```

在 `apps/mobile/android` 中：

```sh
./gradlew :app:assembleDebug :app:testDebugUnitTest :app:assembleDebugAndroidTest
```

真实 instrumented 测试由隔离脚本统一调用指定设备/测试类；禁止不指定目标直接向任意已连接设备运行 `connectedDebugAndroidTest`。

iOS 构建/定向 ABI 回归在专用模拟器执行（在 `apps/mobile/ios/App` 中，环境变量必须有效）：

```sh
xcodebuild -project App.xcodeproj -scheme App -destination "platform=iOS Simulator,id=$KEECO_ACCEPTANCE_IOS_UDID" -derivedDataPath ../../../../.local/android-device-execution/ios-derived test -only-testing:AppTests/KeeTrustedAbiConformanceTests -only-testing:AppTests/KeeSceneLifecycleTests
```

此命令不证明 TestFlight 实机体验。若本机缺少工具链/签名/设备，只报告相应缺口；不要把尚未执行的命令记录为验证成功。

## 后续能力批次（不阻塞首期，不算已交付）

| 批次           | 范围                                          | 独立门槛                                                                                     |
| -------------- | --------------------------------------------- | -------------------------------------------------------------------------------------------- |
| 结构化界面观察 | 控件树、定位、事件等待                        | 确认实际观察后端及其权限、与已有无障碍服务共存、隐藏 API 版本适配；不可假定 Shizuku 自动提供 |
| 设备管理       | 包安装/卸载、系统设置、部分权限调整           | 具体权限项/风险/恢复与人类确认；不能通过通用 input 授权开放管理能力                          |
| 长时/高频      | 更长后台、录屏或持续观察                      | 服务用途与渠道条件、真机功耗/资源预算、停止恢复另验；不扩大首期 120 s 与单帧承诺             |
| iOS 系统协作   | App Intents/快捷指令、ReplayKit、系统后台任务 | 每类正式 API 单独设计与验收；不作为 Shizuku 对等实现，不突破 iOS 沙箱                        |

## 完成定义

六步全部有独立可复核证据后，才可宣称首期设备操作接入完成；任一机型/动作/渠道未过即保持相应不可用。计划编写完成、构建通过、模拟器通过、真实模型通过和分发验收是不同结论，分别记录。
