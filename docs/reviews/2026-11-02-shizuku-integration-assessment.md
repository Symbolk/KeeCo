# KeeCo 与 Shizuku 接入评估（2026-11-02）

## 用户要求与范围

用户原话：

> 我也想知道，是否会产生性能等核心部分的影响？需要检查好，然后以及我希望你能够梳理一下借助Shizuku的能力？

承接前文：以 KeeCo 整体为对象，核查 Cordis、Node.js、Android QuickJS 与原生宿主的差异；不限定考拉场景。

验收：检查当前源码与构建边界；列出核心性能、并发、生命周期、权限及故障影响；依据官方资料整理 Shizuku 能力与限制；明确已证实、架构推断与待实机测量，给出可执行验证方案。无设计图。

不做范围：本轮不实现或启用 Shizuku、不修改日常设备/权限/数据、不迁移 Node 核心、不把资料或源码审查当作真实设备性能验收；如涉及模型验收必须真实模型并隔离数据，本轮无模型调试。

## 进度

- 已确认 Android 使用 QuickJS 加载共享 TypeScript，移动业务装配创建 Cordis Context；可信 bundle 排除 Node 内置模块。
- 已完成：当前源码静态审查、官方资料核对、能力矩阵、性能影响分析与实机验证方案。
- 未完成且不计为通过：Shizuku 接入实现、Android 实机功能/性能/耗电/后台恢复验证、型号兼容性验证。
- 本轮仅新增本记录，没有修改运行代码或启动服务，也没有运行模型或向日常数据写入测试实体。

## 结论

Shizuku 适合成为 KeeCo Android 受信宿主的可选能力实现；无需替换 Cordis，也无需为此在 Android 引入完整 Node.js。共享业务、授权、数据与执行权威保留在 KeeCo。高权限原生进程只承载限定操作，不接管主数据库、身份、密钥库或整个运行时。

性能影响不是零，但可以围绕平台适配约束；尚无实机数据证明影响可接受。普通低频控制、图像/界面观察、持续后台运行必须分别评估。当前最明确的接入前问题是同步桥的阻塞风险、图片重复复制、250 ms 轮询、后台暂停、取消语义及 CUA 专属装配。

没有发现 Shizuku 接入代码。本机 PATH 与已检查的常用 SDK 路径未找到 adb，Android local.properties 也不存在；本轮未确认可用隔离实机环境，不能给出端到端延迟、内存或耗电实测数字。没有用桌面 Node 微基准或模拟器结果代替手机性能数据。

## 当前代码证据与影响

以下行号为本次读取位置，工作区可能同时变化；函数名为主要定位依据。

| 检查项            | 源码证据                                                                                                                                                 | 判断与接入要求                                                                                                                                           |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Cordis 与 JS 引擎 | `apps/mobile/host/trusted-entries.ts:544` 创建 Context 并 openComposition；`TrustedQuickJsEngine.kt:444` 创建单线程 QuickJS                              | Android 已运行共享 Cordis 装配；Node 与 QuickJS 差异是既有差异，不能全算作 Shizuku 新增开销                                                              |
| Node 边界         | `apps/mobile/scripts/build-trusted.mjs:20`、`trusted-build-policy.mjs` 拒绝 Node 内置模块、Node loader、pg                                               | 不将 child_process/fs 或桌面 CUA CLI 搬入移动可信包；桥接到 Kotlin                                                                                       |
| CUA 专属装配      | `packages/plugins/src/builtin/computer/plugin.ts:52` 固定 providerId=cua 与 CuaProvider；`cua/src/cli-client.ts:23` 引用 child_process                   | 交互契约可复用，但平台装配需改造；不声称新 Provider 注册即可运行                                                                                         |
| 同步原生边界      | `TrustedQuickJsEngine.kt:603` 同步绑定 __keecoDevice；`KeecoDeviceFacilities.kt:76` 同步 call                                                            | 在绑定中等待 Binder、截图或 shell 会占用 JS 执行通道；不得在 UI 主线程或 JS 所在线程等待长操作                                                           |
| 已有异步基础      | `TrustedQuickJsEngine.kt:1329` schedulePump 合并事件，runPumpLoop 串行交付                                                                               | 可借鉴现有有界工作队列、事件投递方式；Shizuku 事件必须限量、合并、带代次，防止挤占其他业务                                                               |
| 运行预算          | `TrustedQuickJsEngine.kt:343`：JS 内存 128 MiB、栈 1 MiB、求值超时 30 s；`TrustedHost.kt:47`：待处理调用上限 64                                          | 这些是配置上限，不是实测占用或吞吐；JS 上限不覆盖 JVM/原生/图形缓冲/UserService 进程内存。Binder 阻塞不能仅靠 JS 求值超时保证可终止                      |
| 小回执约束        | `TrustedWire.kt:27`：JSON 最大 256 KiB、深度 16、节点 4096                                                                                               | 这是可信调用/回执边界的约束，不是所有 facility 的统一载荷限制。大截图/控件树不能直接塞入终局 JSON                                                        |
| 设备操作轮询      | `trusted-device-entries.ts:283-311` pending 时每 250 ms 轮询，轮询前再次授权                                                                             | 存在约一个轮询周期的结果发现粒度；实际总延迟可更高，不是严格 250 ms 上界。每个持续 pending 操作约每秒四次检查；高频观察应采用事件通知并保留派发/撤销校验 |
| 图片重复复制      | `KeecoDeviceFacilities.kt:111-115` 每次 read 先 job.bytes.toByteArray，再切 64 KiB 并 Base64；`trusted-device-entries.ts:184` JS 分块读入完整 Uint8Array | 单次 16 MiB 文件有 256 次 read，仅完整缓冲复制累计约 4 GiB；这是源码推算的分配/复制总量，不是峰值内存或实测。不能照搬为截图流                            |
| 前台约束          | `KeecoDeviceFacilities.kt:138` 要求 Activity RESUMED；uiOwner 限制同时系统 UI 操作，原生 jobs 上限 4                                                     | 现有设施针对用户选择器/确认，不是后台跨应用操作服务，不能通过简单取消前台检查来复用                                                                      |
| 后台暂停          | `MainActivity.java:228` onStop 调 requestPause；`trusted-engine-core.ts:535` 关闭新准入、失效结果传输、等待已准入调用排空                                | 打开其他应用会影响后续调用和恢复；不是所有在途操作立刻被杀死。需要分清 UI 生命周期与有授权的执行生命周期，不能删掉安全门闩或直接宣称持续运行             |
| 取消语义          | `trusted-engine-core.ts:32` 与 cancel 实现只抑制本地结果交付；device release 不撤回已打开的第三方界面                                                    | 必须额外定义原生 cancel/settle；发出停止请求不等于远端执行已停止。结果未知不能自动重试有副作用操作                                                       |

## 性能与稳定性分析

### 1. 控制调用

建议路径为共享 Cordis 服务 → KeeCo 授权/准入 → Android facility → Kotlin 有界异步队列 → Binder/UserService → Android 服务 → 原生结果通知 → KeeCo 回执。

新增成本包含请求编码、JS/原生边界、进程间通信、调度与结果验证。直接 Binder 包装与 UserService 的路径不同，不能把两者当作相同 hop 数。正常调用不必每次重新启动 adb 或建立网络连接。

设计预期：低频小载荷控制可避免大幅侵入共享核心，但具体时延必须实测；不能声称 Binder 必然快多少、Cordis 零开销或 CPU 无影响。优先复用有效服务绑定，避免每次动作启动新的 shell/Java 进程。官方已建议迁离旧 newProcess 接口到 UserService。[Shizuku API](https://github.com/RikkaApps/Shizuku-API)

### 2. 图像与界面观察

截图的采集、像素拷贝、编码、Base64、JSON 与 JS 解码可能比小控制指令昂贵，需要分别打点。Base64 字符数约为原始字节数的 4/3，字符串实际内存取决于各运行时实现；不可把 4/3 当作整条链路的峰值内存倍率。

举例：1080×2400、RGBA 4 字节/像素的一帧原始像素为 10,368,000 字节（约 9.89 MiB）；仅按 5 帧/秒计算就涉及约 49.4 MiB/秒原始像素量，尚未包含编码、复制和保留。这是算术示例，不是设备支持帧率或性能数据。

建议原生完成裁剪/缩放/编码，通过受限文件描述符/流传递到 KeeCo 私有附件存储，上层仅拿授权引用与元数据；实际共享描述符需逐项校验读取范围、有效期和释放，不放宽现有 WebView 隔离。按需抓取、只保留最新可丢弃的观察快照；不能丢弃动作终局/授权撤销事件。

Android 文档明确 Binder 事务缓冲约 1 MB，且由进程内所有在途事务共享；不是每个调用独享 1 MB。不得将整帧作为一个大 Binder Parcel。[Android Binder 限制](https://developer.android.com/reference/android/os/TransactionTooLargeException)

### 3. 常驻、耗电与故障影响

UserService 带来额外进程/线程和运行内存；频繁截图、扫描界面、轮询或维持唤醒才是需要重点测量的持续负载。未使用时应延迟绑定或释放自己的服务，不能关闭其他应用共享的 Shizuku 服务。

Shizuku 的独立进程有助于隔离适配器执行，但不能隔离整机 CPU、内存、功耗竞争。当前 async 队列溢出会隔离共享 realm；因此不能把未经限流的高频事件直接灌入该队列。需要按能力设置并发/字节/时限预算，普通业务不依赖 Shizuku readiness。

UserService 不是普通 Android Application 进程，不能把现有 ContentResolver、广播接收或主宿主初始化整体迁进去；官方还明确 unbind 不自动杀死 UserService，需实现资源释放和销毁。[Shizuku 生命周期说明](https://github.com/RikkaApps/Shizuku-API)

非 root 启动在设备重启后需重新启动，厂商可能限制后台；Android 前台服务本身也有启动条件和类型约束。不能以 Shizuku 存活推导 KeeCo 永久常驻。[启动与兼容性](https://shizuku.rikka.app/guide/setup/)、[Android 后台启动限制](https://developer.android.com/develop/background-work/services/fgs/restrictions-bg-start)

## 能力矩阵

以下是候选能力，均非 KeeCo 已实现功能。首期建议以非 root 的 shell 身份为基线。AOSP 源码与文档证明机制存在，不证明每台设备支持；须绑定 OS/厂商版本、用户/工作资料范围与实际授权逐项探测。root 范围不同，不作为普通功能的隐含回退。

| 能力                                             | 可用于 KeeCo 的方向                                      | 关键限制/验收                                                                                                                                                                    | 建议顺序             |
| ------------------------------------------------ | -------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------- |
| 应用清单与包信息                                 | 展示 Android 应用版本、可启动入口、安装状态              | 不等于 KeeCo 商店安装/授权权威；限定 OS 用户范围，查询结果按真实设备能力返回                                                                                                     | 首批只读             |
| 打开应用/指定入口                                | 启动已选应用或其公开入口                                 | 启动返回不代表页面完成；锁屏、任务栈、导出组件与厂商限制需检查                                                                                                                   | 首批                 |
| 点击、滑动、拖动、按键                           | 执行跨应用界面操作                                       | 坐标绑定屏幕方向、显示器、观察版本；前台切换后重验；中文/emoji 不能以 input text 的存在推定支持                                                                                  | 首批隔离验证         |
| 屏幕截图                                         | 预览、操作前后验证、设备协助                             | 需要独立采集/编码实现；安全窗口/DRM 不承诺可见，禁止把黑图当成功观察；高频与视频另行预算                                                                                         | 首批按需单帧         |
| 界面结构/控件树                                  | 找控件、读取可访问文本、等待状态                         | Shizuku 不自带控件树。需专门 UiAutomation/无障碍等适配；UI Automator 的 Instrumentation 依赖不能假定 UserService 自带；自绘/部分 WebView 可能不暴露语义                          | 第二批技术验证       |
| 应用安装、更新、卸载、启停                       | 本机应用维护                                             | shell 通常具备部分管理能力；策略、签名、安装限制、系统保护包和用户范围仍有效；删除数据/停用单列确认；KeeCo 商店仍保有自身安装权威                                                | 第二批管理功能       |
| 系统设置与部分权限管理                           | 亮度、旋转等设置；检查/调整允许修改的运行时权限或 AppOps | 按具体键/权限白名单与 OS 版本验证；不是所有 signature/privileged 权限可授予；OS 授权不等于 KeeCo 业务授权，不自动更改拒绝状态                                                    | 第二批逐项           |
| 系统诊断                                         | 内存、进程、输入、网络、电池等诊断摘要                   | 限定服务、字段、超时与输出量；不全量抓日志/敏感内容，也不能用 dumpsys 重扫充当高频事件监听                                                                                       | 首批只读             |
| 文件访问                                         | 处理 shell 确有权限访问的文件                            | shell 不能普遍读取其他应用的 /data/user/0 私有数据；共享存储和其他目录也需版本/SELinux/用户检查                                                                                  | 按需                 |
| 日历、通讯录、媒体、短信等系统数据               | 内置领域的 OS 来源                                       | 继续优先现有正式 API/用户选择器；Shell manifest 有声明不等于可直接调用成功，AppOps、归属校验、角色与 UserService Context 都可能限制；不得静默扩大现有“只选一个/只打开编辑页”范围 | 保持原路径，例外单审 |
| 通知/剪贴板/系统事件                             | 设备协同、状态变化触发                                   | 无统一任意订阅保证；优先正式通知访问/系统 API，隐藏接口逐版本验证，不能许诺读取所有消息与所有事件                                                                                | 单独评估             |
| HTTP/远端应用业务接口                            | 与外部服务交换结构化业务数据                             | Shizuku 不提供飞书/微信等平台业务 API、账号授权或云端权限；仍走 KeeCo 既有外部应用与授权路径                                                                                     | 无需 Shizuku         |
| 任意应用私有数据库、账号密钥、锁屏绕过、永久后台 | 不作为接入承诺                                           | shell 不是 root；授权 Shizuku 不代表获得这些能力，也不代表可以突破 KeeCo 的数据/权限边界                                                                                         | 不纳入基线           |

能力依据：

- [AOSP 输入操作实现](https://android.googlesource.com/platform/frameworks/base/+/81f52b053da6/services/core/java/com/android/server/input/InputShellCommand.java)：tap/swipe/keyevent/text 等机制。
- [AOSP 包管理命令实现](https://android.googlesource.com/platform/frameworks/base/+/73b787b38a0b25c7cfa3fec69e1cbddbd1b1a0b8/services/core/java/com/android/server/pm/PackageManagerShellCommand.java)：安装/启停/运行时权限等机制。
- [AOSP 屏幕采集实现](https://android.googlesource.com/platform/frameworks/base/+/ae82d1bf4313/cmds/screencap/screencap.cpp)与 [FLAG_SECURE](https://developer.android.com/reference/android/view/WindowManager.LayoutParams#FLAG_SECURE)：采集和安全窗口边界。
- [UI Automator UiDevice](https://developer.android.com/reference/androidx/test/uiautomator/UiDevice)：控件树与 Instrumentation 依赖，不代表 Shizuku 内建这些能力。
- [AOSP 系统设置服务](https://android.googlesource.com/platform/frameworks/base/+/master/packages/SettingsProvider/src/com/android/providers/settings/SettingsService.java)与 [Shell 权限声明](https://android.googlesource.com/platform/frameworks/base/+/refs/heads/main/packages/Shell/AndroidManifest.xml)：可评估范围，仍须运行时验证。
- [Android dumpsys 文档](https://developer.android.com/tools/dumpsys)：诊断信息及版本差异。

## 建议的接入决定（评估建议，尚未实施）

1. 保留 Cordis 核心、共享业务契约和现有授权/账本。新增 Android 平台适配；声明与 handler 受相同 Cordis owner 管理，明确实际 readiness，服务发现不授予权限。
2. 小接口控制与大数据传输分离；Binder/UserService 只在原生侧出现，不暴露给 WebView，不让普通业务等 Shizuku 启动。正式 Android API 已满足的能力继续原路。
3. 操作通道采用有界异步任务和原生结果通知。UserService 默认以普通 shell 能力集验收；root 后端如果出现，明确识别并按既定能力集约束，不能自动扩大权限。
4. 在实现跨应用操作前，处理 Activity 隐藏后继续执行/暂停的生命周期；需要后台执行时明确原生宿主持有、可见运行状态、停止入口和 OS 限制。保留恢复与撤销校验，不把全部业务装入高权限进程。
5. 普通新版提示不阻断既有运行。UserService 版本变化可能触发替换/销毁，升级须排空旧执行或支持明确版本共存，不在运行中重新绑定新代码。

取舍：沿用 QuickJS/原生桥能够减少第二套运行环境和重复权威，但必须优化图像通路和异步调度；完整嵌入 Node 或把 KeeCo 核心迁入高权限进程会增加运行包、进程/内存、构建与安全复杂度，本次没有证据支持这种改造。

## 必须完成的真实验证方案

### 对照条件

使用独立测试 APK/应用数据目录、SQLite、附件目录与测试应用；不得在用户日常手机上安装/卸载业务应用、改系统设置或发送消息。先空白模拟器验证协议/失败逻辑，再在专用真机测性能/耗电。保留改前基线并交替执行，记录 Android/API、ROM、Shizuku 版本与 UID、KeeCo 内容版本、屏幕尺寸、温度、充电/网络状态。

四组：A 当前 KeeCo；B 集成但禁用/未绑定；C 已绑定但空闲；D 执行动作/观察。B/C 可判断初始化和常驻影响，D 评估负载；不能只对比 D 与没有任何操作的 A 后把所有差值归于桥接。

### 测量与验收

| 场景                                            | 测量                                                                                                            | 正确性与通过要求                                                              |
| ----------------------------------------------- | --------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| 冷/热启动、普通列表和本地读写                   | 启动耗时、主线程掉帧、JS 排队、PSS/RSS                                                                          | 未安装/拒绝 Shizuku 时正常核心功能仍可用；无主线程等待其启动                  |
| 只读查询与基本控制                              | 准入、桥接、Binder、动作结束、回执各阶段 p50/p95/p99，冷绑定单独测                                              | 确认目标范围和真实效果，不能仅用命令退出码判断业务成功                        |
| 按需截图与观察压力                              | 低分辨率/原分辨率；1/2/5 次每秒作为测试负载而非产品承诺；CPU、JS/JVM/native/graphics 内存、GC、字节量、事件积压 | 有限队列与背压，不持续积压；负载结束资源回落，无整帧 JSON/Binder 传输         |
| 连续点击/输入/中文与 emoji                      | 指令到实际结果时延、错误率；方向切换、焦点变化                                                                  | 不串到其他应用，不使用过期坐标；不自动重放结果未知的操作                      |
| 与本地核心业务并行                              | 小查询/会话读取时延、存储访问、取消响应                                                                         | Shizuku 工作队列不占满 JS 通道；故障不隔离整个核心 realm                      |
| 切后台、锁屏、恢复、进程死亡、Shizuku 重启/撤权 | 状态转移、停止确认、重连时间、资源泄漏                                                                          | 暂停/等待/未知准确；无重复执行；主进程死后执行者不能无限继续未经续期的动作    |
| 空闲和持续使用                                  | 相同设备/温度/亮度条件下功耗、唤醒次数、CPU 时间；统计 KeeCo+Shizuku+UserService                                | 无高频空轮询；常驻成本和使用成本分别报告，不能用一次 battery 百分比变化给结论 |
| 升级与停用                                      | 执行中更新、卸载适配、失联取消                                                                                  | 旧运行保持绑定或延迟升级；停用撤销后无新派发，原生资源有确认释放              |

小控制建议每组至少 200 次、分至少三轮；启动和长时间功耗单独采样。具体性能预算应在获得目标设备基线后确定，不能事后放宽阈值掩盖回归。功能门槛先固定：无 ANR、无权限越界、无重放副作用、无无限积压、无未使用功能强制依赖 Shizuku。

本轮没有运行上述验收，因此所有设备能力、绝对时延、峰值内存、兼容性和耗电均仍待验证。若后续加入模型驱动场景，必须经真实模型网关与现有授权/计量链路，使用隔离数据；不以确定性控制测试替代模型行为验收。

## 2026-11-02 接入方案编写

用户原话：

> 那先把接入方案梳理完整，保持现有 Cordis 核心和统一授权，把你发现的性能、后台运行和取消问题一起纳入，明确哪些要改、分几步实现和怎么验收。以及是不是只能在Android上，IOS是不是用不了

本轮交付：正式设计、分步实施计划及索引更新；明确 Android/iOS 支持边界、变更文件、授权路径、性能预算制定、后台服务与停止/恢复语义及隔离验收。
不做范围：本轮仅规划，不实施接入、不调整日常服务/设备权限、不宣称真机能力已验证。设计图：无。
进度：方案编写完成，接入实现尚未开始。

交付：

- [接入设计](../plans/2026-11-02-android-device-execution-design.md)：平台边界、Cordis/权限所有权、可选异步设施、图像与队列预算、120 s 后台窗口、取消/unknown/恢复、用户路径和决策取舍。
- [六步实施计划](../plans/2026-11-02-android-device-execution-plan.md)：逐步变更文件、新增测试/脚本、命令、依赖、通过门槛及隔离实机验证；后续管理/控件树/长时/iOS 系统协作单列。
- [当前设计索引](../plans/README.md)新增 Android 设备操作专项；不取代原 Cordis/授权总纲，无被取代文档需归档。

补充核对：移动端应用策略已存在 ApplicationPermissionPort，但 computer 映射及移动 provider 装配仍需补齐；当前交互契约包含 runId 必填，人的直接调用必须在原权威中以明确分支支持，不能伪造 Run。iOS 原生源码已有正式设备 API，Shizuku 不适用；iOS 26 BGContinuedProcessingTask 不提供跨应用控制，也不能保证永驻。

本轮验证：两份新文档的 Markdown 围栏、尾部空白、相对链接与索引唯一登记检查通过；20 个现有关键变更/回归入口文件已核验，iOS App scheme/测试 target 与客户端 test 脚本已核对；相关已有文件 git diff --check 无输出。当前 shell 未找到 node，本轮没有执行 Prettier、构建或运行时测试。上述检查仅证明文档结构和引用可用。

未验证：六步所有实现、真实 Shizuku Binder/设备功能、性能/耗电/取消后台恢复、目标 ROM、iOS TestFlight 与桌面 CUA 回归、模型行为和分发渠道。没有修改日常运行代码、服务、数据库或设备配置，没有发布或提交 Git。

## 2026-11-02 第一步实施

用户原话：

> 那就按这个方案开始实施，先完成第一步的基线、契约和统一授权，保持现有 Cordis 核心和其他端功能不受影响，逐步验收，缺少实机验证的部分如实记录。
> 借助这些能力，我们能够实现的比较好的点在哪些细节上具体能够实现比较好的技术设计理念，我们现在其实已经有一部分系统能力的设计了，但是可能借助Shizuku的核心环节

范围：第一步的隔离基线入口、可选设施契约、中立装配及原授权边界；提供具体能力收益。设计图：无。验收：拒绝缺失/错误设施、越权、过期与旧代次，保留桌面构造与移动旧宿主；构建及定向测试，实机缺口独立记录。不做：原生 SDK 接入、后台服务、截图管线、UI/发布和真实模型验收。

进度：实施中。环境已找到 Node 24.18.0（不改系统 PATH 或日常服务）。
Ruling: 在当前 test 工作区保留并增量修改其他任务未提交内容，不切换日常工作区或批量提交；错误代价是共享文件冲突，编辑前重读并保存本轮起点副本。
发现的计划偏差：移动端目前未挂载应用声明权威；现有 SQLite 应用声明实现依赖 Node AsyncLocalStorage/crypto，交互控制器也依赖 Node crypto。不得把 Node 模块加入 QuickJS 或新建另一套授权存储。新增能力必须在现有应用声明权威未就绪时拒绝，不能借旧逐执行者授权放行；该装配缺口需在验收状态中明确。

### 第一批软件变更与逐块验收（进行中）

- 基线入口：专用设备声明、独立数据/附件路径、TEST_ONLY + DEBUGGABLE APK、设备内相同隔离标记；只读采集环境。当前无设备/清单，生成 blocked/unmeasured 报告，预算 targets=[]，没有推测时延或内存。
- 中立装配：从桌面 CUA 构造提取 Provider 注入与原关闭逻辑，保留桌面构造；服务增加受信 attachEndpointRef，默认仍 isolated。Cordis 内核未改。
- 可选设施：独立 ABI 1、小消息 64 KiB、最多 8 个在途请求、incarnation、真实动作/观察能力、原交互回执；原宿主可以不提供。启动不订阅或轮询原生服务，授权权威未就绪返回 unavailable；无工具注册、无用户可执行入口。
- 授权：原 ApplicationPermissionPort 增加 computer 四项精确映射；原 CapabilityPermissions 增加强制应用映射入口。旧桌面无新映射时保持旧路径，新 Android 不允许借旧逐执行者授权运行。新增适配器授权函数复核原资源/运行/租约/操作账本，不持有第二套授予记录。
- 取消边界：超时/取消/原生提交异常保留不确定清理记录，不报告已停、不重试；关闭与等待授权并发时禁止再派发。
- 已运行 7 个原回归文件共 113 项通过（交互契约、四阶段授权、桌面人的启动、旧移动桥/会话、应用策略、Provider 生命周期）。新增授权/设施定向 12 项通过；仍需最终汇总回归。
- 完整移动 build:trusted 失败：办公模块 service.ts 已有 @keeco/office-kernel/node-host 导入不能解析。以本轮修改前 trusted-entries.ts 做内存覆盖构建得到同一失败；证据 `.local/android-device-execution/step1/build-trusted-before.json`。不降低 Node 禁入规则。新增设备模块单独以相同 alias/syntax/builtin 拒绝策略打包通过（device-closure.json）。
- 现有 computer-compose 回归有 1 项仍期待 accountId，当前实际上下文已采用 subjectId；本轮未改该身份消费路径，不通过改回 accountId 掩盖。

未完成放行条件：真实设备 A 组基线及预算冻结；移动 ApplicationPermissionPort 声明权威的可移植装配、真实应用版本/权限声明与 native-call 解析绑定；人的直接 Android 调用辨识分支与原账本接线；完整移动可信包构建。当前步骤 1 是部分实现，不称为整体完成，不进入步骤 2/发布。接口用例不证明 Binder、性能、后台、取消真机或模型效果。

### 本批最终结果

**状态：步骤 1 部分完成，未整体验收通过。** 已交付可审查代码；不存在已启用的 Shizuku 工具，也未进入原生接入/发布。

实现落点：

- `scripts/acceptance/android-device-execution.mjs` / `.d.mts` / `android-device-execution-budgets.json`：隔离只读采集与未测门禁，使用方式加入 acceptance README。
- `packages/plugins/src/builtin/computer/provider-plugin.ts`、原 plugin/cordis/service：Provider 中立生命周期与受信 attach 参数。默认桌面仍原 CUA。
- `packages/interaction-runtime/src/provider.ts` / `resources.ts`：open 增加可选权威 binding 参数，原 ResourceManager 生成并传递；旧 Provider 可忽略，未修改持久格式。
- `apps/mobile/src/trusted-device-execution.ts` / `host/device-execution-provider.ts`：严格可选设施、结果校验、失联/取消未知状态与清理记录；原 ABI 加 optional 字段，当前根 Cordis 仅管理未开放适配器生命周期。
- `host/device-execution-authorization.ts`：读取原运行/资源/激活/租约/操作事实，调用同一 CapabilityPermissions.assertApplicationCall；本轮没有另一套授权表。
- 原 application-permission-port 增 computer 精确映射；capability-permissions-core 增强制应用映射入口。local-entry 对此域明确无已准备 host，不凭目录存在创建安装。
- interaction-contracts 的 TypeScript 与独立 JSON Schema 同步允许不可用 Provider 报空动作/观察/输入/执行集合；effectiveCapabilities 在 unavailable 时不返回可执行能力。

最终验证（实际执行）：

- `npm run build:test`：退出 0。
- `npx --no-install tsc -p tsconfig.tools.json --noEmit`：退出 0、无诊断；含测试和工具类型检查。
- 12 个定向 Vitest 文件 **148/148 通过**，命令/结果见 `.local/android-device-execution/step1/final-tests.log`。包括新增基线/契约/授权/Provider 生命周期和原交互契约、四阶段授权、桌面人类启动、旧移动桥/会话、应用策略回归。既有 computer-compose 的 accountId 断言已按代码现行 subjectId 契约修正，仅改期望字段；实际身份实现未改。
- 新增源文件/测试/脚本定向 ESLint 通过；相关 diff 空白检查通过。
- 新模块依赖闭包以原 aliases/syntax 和 Node 禁入规则构建通过；可重跑 `.local/android-device-execution/step1/verify-device-closure.mjs`。不等价于完整可信包通过。
- `npm run build:trusted -w @keeco/mobile`：仍退出 1；原 office service.ts:99 的 `@keeco/office-kernel/node-host` 导入解析失败。修改前入口同样失败。原有 Node 禁入检查保留，未为通过构建添加 shim 或外部化依赖。
- 基线采集：退出 2，`blocked / unmeasured`，原因 `isolated_device_manifest_required`。预算没有机型测量值，未冻结。localBundleDigest 仅代表本机文件，不代表设备安装 APK；安装摘要和真实执行 UID 仍明确未采集。

独立最终审查：按 executing-plans 技能运行一次只读 reviewer。发现四项 Important、无 Critical；全部在同一修复批处理，并验证 RED→GREEN：发布等待期间取消/关闭/重启，原 ResourceManager activation 的交接和 open/dispose 闭环，畸形/错配结果的隔离，以及 unknown/interrupted 保留清理记录。最终新增跨语言 JSON Schema 兼容用例也先失败后通过。无遗留 Minor。
Final: Ruling: reviewer 未判断的 Binder、真机、后台/性能、模型效果与未装配的移动声明/人类分支均按未验证/未完成处理，不推断为通过；错误放行会扩大尚未验证的控制保证，故步骤 1 保持不放行。

下一验收块明确为：从现有应用声明及交互实现抽出安全的可移植端口（保留原权威与上下文隔离），装配真实应用准备/版本、native-call 声明解析与资源/领域约束，再接人的辨识分支；解决完整移动构建阻塞；最后在专用测试 APK/设备形成 A 组基线并冻结预算。上述都是本步骤剩余工作，不能被现有 148 项协议回归替代。

用户所问的技术收益：正式系统 API 优先提供结构化、可核对的数据操作；设备适配仅补接口缺口。具体可沿同一应用权限将日程/文件等领域操作与应用定位连接；把前台包、OS 用户、显示器、旋转及观察版本绑定到动作以减少陈旧坐标误操作；按需单帧、原生编码和附件引用限制 JS 压力；使用现有回执把执行结束、可能效果和核验结果分开，失联不重试副作用；本机所有者和原数据来源保持，OS 授权不能扩大应用权限。这些收益除本批契约/拒绝边界外，仍需后续原生和实机证据。

没有运行真实模型，没有改日常数据库/设备配置，没有提交或发布；保留共享工作区其他任务的改动。

## 2026-11-02 第一步续作

用户原话：

> 那继续把第一步剩下的部分完成，补齐移动端应用声明权威和人的直接操作路径，解决移动构建阻塞，保持现有 Cordis 和统一授权不变。能在当前环境验收的先验收，实机部分单独记录，不要把接口测试当成实机通过。
> 以及基于Shizuku解决之前无法解决的核心问题

验收目标：完整可信包不包含 Node；同一应用声明/权限存储可在移动 SQLite 驱动上使用；人的直接调用使用真实本机所有者和人类租约、不伪造 Run；原生设施缺失时普通功能可用；声明、scope、撤权、资源 fence 与回执均验证。专用实机、Binder、性能/耗电、后台/实际停止及真实模型另记，不用接口测试替代。不做本轮原生 SDK、发布、日常数据写入。设计图无。
进度：开始续作。已复核原记录与源码，办公构建阻塞来自两处模板读取直接调用 Node host，已有 OfficePlatform 可复用；应用声明与应用商店仍需抽出原实现的可移植端口，不能复制权限权威。

### 续作软件落点与审查修复

- 已解决 office 模板读取直接导入 Node host 的构建阻塞，两处改用已安装的 OfficePlatform.host。针对该边界新增测试，先 RED 后 GREEN。
- 原应用声明类抽为同一 core，Node 适配保留 AsyncLocalStorage；移动没有相应上下文时只拒绝依赖该上下文的源读取，不模拟全局 current。原迁移、writer fence、native preparation、scope 和不可变声明记录保持。
- 原商店 SQLite 实现适配移动 driver，保留原事务批次和准备 CAS；异步消费方法缺少真实 guard 就拒绝。没有第二套安装、声明或授权表。只读本机能力探测用原 claim/completePreparation，当前源/安装记录并不替代真实设施可用性。
- NativeAppStoreSource 的校验实现抽为共享 core，桌面/服务器仍装配原随包描述，移动只装配设备应用描述；避免为 optional facility 加载桌面历史声明。闭包测试先确认历史模块被引入（RED），拆分后拒绝该依赖（GREEN）。Node OperationController 的原 crypto 路径保持，未把移动执行塞进 Node 核心。
- 移动 trusted root 在 optional facility 存在时装配原 applications 端口；首次身份仍由原 owners.ensure 创建，真实当前身份仍由 bootstrap/resolve 决定。设施缺失的旧宿主不启用新服务。未注册智能体 computer 执行工具，后续原生/工具闭环沿现有 native-call 解析器及声明权威接入；本轮已用真实 SQLite 原 ledger 验证声明绑定，不以假 Run 实现人的操作。
- 人的 open/observe/act/close 可信入口复用原 ResourceManager、LeaseManager、ControlChannel 与同一个 CapabilityPermissions。人的 envelope 无 runId；检查应用版本/控制代次、owner、租约、fence、deadline、最新观察与变换；附件只验证持久元数据，不在 JS 里加载整图。事件只记录意图摘要/执行引用和原回执，重放标记不会重复发送输入。
- 暂停关闭现有控制与原生句柄；恢复只重建已确认清理、同一安装和服务代次的适配器，必须显式重新打开。真实后台窗口和服务重连不在本批交付。

Final: fixed 独立 reviewer Important 1：原生 open 早于显示器独占检查 — `refuses a second physical display open before any native side effect` RED→GREEN；现在同一 driver mutex 内先查原资源权威，隔离/不确定资源也不被新打开覆盖。
Final: fixed 独立 reviewer Important 2：有效安装重新依赖发布目录 — `keeps the installed version usable after publication withdrawal and host recreation` RED→GREEN；先读原安装有效 revision/plan 的固定版本，仅首次准备初始化描述；另测安全撤销依然拒绝。
Final: fixed 独立 reviewer Important 3：暂停永久关闭 — `revalidates after suspension and requires a new explicit operation on resume` RED→GREEN；区分 suspend/resume/close，无动作自动重放。
独立审查无 Critical / Minor；其最初“生命周期关闭未 drain”候选在核实 trusted-engine-core 先 barrier 排空后撤回，不列为漏洞。未请求第二次审查。

验收的边界：本批测试设施是协议 fixture，不是 Shizuku/模型。第一步的软件项可独立验收，但 A 组实机测量和预算冻结仍缺，步骤 1 的实机放行条件不因软件测试通过而取消；不宣称跨应用控制、全天后台、耗电/延迟或实际停止已通过。无 Shizuku SDK 接入、产品 UI、日常库写入、发布或 Git 提交。

### 续作最终验收（2026-11-02）

软件状态：第一步可在本机验证的软件项已补齐；第一步实机基线门禁仍未放行。

- `npm run build:test`：退出 0；`tsc -b apps/mobile`：退出 0。
- 完整 `build:trusted`：通过，1044 个模块，无 Node builtins / pg / 动态模块加载器；iOS `TrustedCarrier/build-carrier.mjs`：通过，1111 个模块，同样保留禁入检查。
- 最终 21 个定向 Vitest 文件 **243/243 通过**，覆盖原应用声明、商店安装/来源/策略、桌面 CUA 装配与人的控制、移动旧桥/会话，以及本批设备基线、权限、协议和人的直接路径。结果见 `.local/android-device-execution/continuation-final-tests.log`。所有数据库使用测试独立临时目录并清理，没有模型调用。
- 新增代码定向 ESLint 和相关文件 `git diff --check` 通过。全量 `tsconfig.tools.json` 后续被同时修改的 `tests/app-store-maintenance-copy-depth.test.ts:253` 对 readonly sections 调 `.push` 阻塞（TS2339）；该文件不属于本任务，未修改、未掩盖原检查。排除此一个文件的检查单独记录为 scoped，不等价于全量通过。
- Android SDK 起初缺失，已从 Google 官方 repository 元数据下载并校验 CLI 包 SHA-1 `112cf9618794a997ff273537d55bee02c22abffe`，在 `.local/android-device-execution/toolchain/sdk` 配齐 SDK 36/build-tools/platform-tools；通过已忽略的 `apps/mobile/android/local.properties` 指向它，不修改系统环境或日常服务。
- Android `:app:compileAcceptanceKotlin`、`:app:assembleAcceptance`、`:app:assembleAcceptanceAndroidTest` **通过**；Gradle 同时从当前工作区构建并复制移动 UI/可信包。独立包名 `ac.cn.tlaic.keeco.acceptance`，未安装/运行。主 APK 46,994,503 bytes，SHA-256 `ebf422ef9261b2a4e57ae913a7c02e3d5ffd81b4caa13cbec4f70031f4371823`。测试 APK 打包通过不是 instrumentation 已运行。
- APK 内 `assets/keeco/trusted-identity.js` 与当前 `dist-trusted` 和包内 manifest 的 SHA-256 一致；可信脚本 7,659,194 bytes，SHA-256 `197cabbbe696a5c4e8101fd4e0be609988ea1f933c0afbece44db926c32d08a6`。这是本机构建大小，不是设备内存或启动性能。证据：`continuation-package-verification.json`。
- 共享移动桥增加五个 `device.execution.*` intent schema，并接通 Android 白名单/可信入口映射与 iOS carrier（无设施时不可用，不引入 iOS Shizuku）。`admits direct device intent through the shared mobile bridge contract but rejects forged authority` RED→GREEN。产品 UI 仍未开放。
- 原生 open 证据无效的隔离返回不再泄露内部 resource/BigInt；`returns a transport-safe quarantine result when native open evidence is invalid` RED→GREEN。真实资源仍保留原隔离状态。
- 基线脚本退出 2，报告 `blocked / unmeasured`，原因 `isolated_device_manifest_required`，samples 仍空；预算未冻结。证据 `.local/android-device-execution/continuation-baseline/baseline.json`。

未验证/未交付：真实 Shizuku Binder/UserService/执行 UID、跨应用输入及真实效果、前台包/OS 用户和锁屏竞态、后台窗口、原生停止确认/恢复、两类 ROM、PSS/耗电/延迟预算、iOS 整包/TestFlight、Android 安装及 instrumentation、真实模型和用户 UI。SDK/编译、接口测试和 iOS carrier 构建均不能替代这些项目。

后续技术收益按真实边界推进：现有领域 API 继续承载结构化数据操作；Shizuku 的 shell 身份原生调用用于普通应用沙箱的系统查询/设备操作缺口。宿主仍负责真实当前应用/显示器验证、受限动作、原生有界截图与回执，不向 Node 核心或模型暴露任意 shell。Shizuku 仅适用 Android，iOS 沿其正式系统 API，不具备这一执行后端。后台常驻和任意应用私有数据不属于它自动提供的保证。

最终补记：`tsc -p .local/android-device-execution/tsconfig.continuation.json --noEmit` 退出 0（仅排除上述同期 readonly 测试文件）；移动 `tsc -b` 和定向 ESLint 均退出 0。全量 tools 类型检查仍为失败，不将 scoped 结果写作全量通过。最终 APK/可信包摘要再次比对一致。SDK 下载压缩包已删除，保留可复用的隔离 SDK、构建产物及本机证据；无实机安装。

## 2026-11-02 第二步：真实只读原生接入

用户原话：

> 那继续推进第二步，接入真实 Shizuku Binder/UserService，先完成只读系统查询和授权、撤权、失联处理，保持 Cordis 和统一授权不变。当前环境能验收的先验收，实机、性能和后台停止仍单独记录，不要把构建或接口测试当成实机通过。
> 范围：固定 Shizuku SDK、真实 Binder/UserService 与异步桥；只读系统/指定包查询、显式 OS 授权及撤权/失联拒绝。设计图无。不做截图/输入、任意 shell、root、后台执行、发布或日常数据操作。
> 验收：本机编译、协议/授权状态机及原功能回归；Binder 实机、OS 对话框/ROM、性能和后台停止单列。
> Ruling: 用户明确授权在实机基线未测时继续第二步软件实现；保留实机门禁，不视为性能/设备放行。共享工作区原地增量保留其他改动，不批量提交或回退。
> 进度：核对官方 API 与宿主。

### 第二步软件落点（待最终回归/审查）

- 固定官方 `dev.rikka.shizuku:api/provider:13.1.5`；MIT 许可证随 Android 源码保留。受保护 Provider、shell UID 2000 / user 0 / API >= 13、非 daemon 私有 UserService；不接受 root/Sui，不执行 shell。
- 真实 AIDL 绑定、调用 UID + 256-bit 会话 nonce + 单调序号/期限检查；仅 `system-info` 和最多 16 个指定包元数据。上下文/ROM API 失败直接拒绝，无命令回退。实际包可见性仍待实机核验。
- QuickJS 单独有界事件通道，Binder IPC 在有限工作线程；OS 权限通过官方服务 AIDL 每次查询前后重查（SDK 自身会缓存授权）。失联、撤权、退后台抑制旧结果；取消/断开不是物理停止证明。关闭宿主时线程未释放则保留原 unknown/cleanup 门禁。
- `computer.query` 复用原应用声明/安装/权限存储；新增不可变修订 `2026.11.02.2`，保留 `.1` 原摘要，不扩展旧安装权限。人的公开入口 status / permission.request / query / disconnect 不造 Run，查询派发/发布复核 owner、安装修订及应用策略；无新增 Agent 工具、Cordis 内核或 iOS 原生能力。
- 已完成契约 RED→GREEN；首轮 Android Kotlin/AIDL 与 JVM 会话守卫通过。JDK 25 触发 Gradle 编译脚本兼容错误，验证改用机器已有 `/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home`，无全局配置变更。最终构建及更多回归继续。
- Ruling: 第二步先限定系统版本和指定包的元数据，不包含启动入口/启动动作；包入口能力须随后续动作范围单独验收，避免把只读查询扩大为执行权限。若需求理解有误，代价为下一步补充入口元数据契约，不影响现有操作。

### 第二步验收入口与实机待办

- 软件入口：`device.execution.status`（只读缓存状态并异步刷新）、`device.execution.permission.request`（明确人的 OS 授权/连接意图）、`device.execution.query`（`system-info` 或 `package-info` + 去重包名列表）、`device.execution.disconnect`。这些是共享原生桥意图入口，尚无新产品页面或 Agent 工具。OS 授权不修改 KeeCo 应用权限记录。
- 查询上限：单批 16 个包、8 个在途/待消费结果、5 秒逻辑期限、请求 8 KiB/原生结果 32 KiB；这些是实现限制，不是实测延迟或性能预算。包信息 `found:false` 只表示该查询未找到，不承诺所有 ROM 的包可见性。
- 实机步骤：在专用 Android 设备安装独立 `ac.cn.tlaic.keeco.acceptance` APK 与测试 APK；启动 shell 模式 Shizuku，手动授权该独立包；通过 `ShizukuBindingInstrumentedTest` 检查实际系统/包查询与逻辑断开。测试前置条件不满足会 skip，skip 不记通过；测试无需模型调用，不操作日常包数据。
- 额外人工场景：未安装/未启动/拒绝/再次授权；授权弹窗导致暂停后恢复；待处理/已完成未消费时撤权；Shizuku daemon/UserService 死亡及重新启动；主动断开后迟到回调；切后台/返回；工作资料用户与 root 服务拒绝；旧安装声明缺少查询权限。OS 对话框、版本和 ROM 行为必须记录设备与实际结果。
- 物理停止、线程/Binder 卡住、服务残留、PSS/CPU/耗电/延迟和两类 ROM 兼容均待专用设备验收。`stopConfirmed:false` 不得改写为后台停止成功；前台只读不等于后续有限后台或取消恢复已交付。
- 当前 `adb devices -l` 为空。基线采集仍返回 `blocked` / `unmeasured`，未生成伪测量或放行预算。

### 第二步独立审查与一次修复

- Final review: fresh `gpt-6-astra` / high，只读审查，无再次委派复审；初始 Critical 0 / Important 3 / Minor 1。
- Final: fixed 授权弹窗暂停时丢失成功结果 — 提取原许可事件顺序为 `ShizukuAccessState`，`grantArrivingDuringPermissionDialogContinuesOnlyOnResume` RED→GREEN；暂停保留未完成的显式 OS 请求，不恢复查询；回到前台重新核验后绑定。
- Final: fixed disconnect 被迟到回调/排队任务重新绑定 — `disconnectInvalidatesQueuedRequestLateGrantAndAnOlderCallback` RED→GREEN；进程内单调 request code，发起/回调/绑定前均校验当前请求；主动断开撤销请求，宿主暂停使用内部 suspend 分支。
- Final: fixed 解绑异常/队列拒绝丢失清理权威 — `failedAndRejectedReleaseRemainOwnedAndRetryable` RED→GREEN；有限 release ledger 持有原 args/connection，成功解绑前不删除；close 重试同一服务，待清理时不能新绑定，线程退出也不等于 ledger 清空，仍沿用宿主 unknown/cleanup 门禁。
- Final: Ruling: 将审查标作 Minor 的 Android 11 以下平台门禁提升为 Important：它会把明确 unsupported 的平台纳入高权限适配，属于实际范围错误。`platformAdmissionExcludesOlderAndroidRootAndOtherUsers` RED→GREEN，统一准入 SDK >= 30、Shizuku API >= 13、shell UID 2000、user 0；代价是旧 Android 仅保留原系统能力，符合设计。
- 四项提取状态逻辑的回归先实测 4/4 失败，再修复为 4/4 通过；连同原 UID/nonce/replay 守卫为 5 项 JVM Shizuku 测试通过。这不证明 Android 生命周期或真实 Binder 行为，仍需 instrumentation/实机。
- Final: Ruling（审查未判定项）: 真实 Binder/UID/包可见性/ROM Context、OS 授权撤销、进程停止/后台/性能耗电/机型、Android instrumentation、iOS 整包与真实模型效果仍未验收；不从源码推导为通过。构建和测试由主执行者实际运行，审查者未独立重跑。代价是这些能力不得对外承诺，须专用设备补验。
- Final: minor (deferred): 无；唯一初标 Minor 已按实际影响提升并修复。

### 第二步最终软件验收（2026-11-02）

- **通过**：23 个 Vitest 文件、256 项定向回归，覆盖新增只读查询、原统一权限/声明/安装、原交互资源/人类操作及移动会话/系统能力边界。采用隔离临时数据；确定性 native 协议设施不代表真实 Binder。首次完整回归的旧 computer 域列表断言因新增 query 失败，更新预期并额外确认 undeclared query 仍拒绝后，最终全绿。
- **通过**：Android JVM 42 项（其中 Shizuku 守卫/生命周期 5 项）、Android AIDL/Kotlin/Java 编译、acceptance APK 与 acceptanceAndroidTest APK 完整构建；Gradle 从当前工作区重建 UI 和可信包。**未安装、未执行 instrumentation**。
- **通过**：`npm run build:test`、`tsc -b apps/mobile`、完整 `tsc -p tsconfig.tools.json --noEmit`、本次 TS/测试文件定向 ESLint；Android 可信包 1045 模块及 iOS carrier 1112 模块仍拒绝 Node builtins / pg / 动态 Node loader。未修改 Cordis 内核、Node 运行方式、原模型网关或授权表。
- APK：`apps/mobile/android/app/build/outputs/apk/acceptance/app-acceptance.apk`，47,625,144 bytes，SHA-256 `b0e19840d2578c0df399aa37c237404df1df0d063662e2e3d07ee853dc4c1033`；测试 APK 1,037,033 bytes，SHA-256 `abc3968f02ec33a444f6ae57d5d52424c89bbed3f31b79de6f82cb7dcbb9413e`。未发布；包内保留 Shizuku MIT 许可。
- 证据：`.local/android-device-execution/step2/validation.json`、`final-tests.log`、`review-red.log` / `review-green.log`、`android-final.log`、`*-types-final.log`、`lint-final.log`、`ios-carrier-final.log` 和 `baseline.json`。
- **尚未通过/未执行**：真实 Android 安装、Binder/UserService 启动/UID/包可见性、OS 首次授权/拒绝/撤权/失联/重连、后台物理停止/清理卡住、性能/耗电/内存预算、ROM 兼容、iOS 整包及 TestFlight、真实模型行为。无设备，基线仍 blocked/unmeasured；不把逻辑测试、JVM 测试或构建成功当作这些项目通过。
- 本轮交付为宿主只读能力与生命周期实现，没有新增产品页面、Agent 工具、屏幕观察/输入/启动动作或有限后台执行。第二步软件项完成，实机验收待补；步骤 3–6 没有因此放行。

## 2026-11-02 接入专用 Android 实机

用户原话："我已经接了安卓设备了"；随后明确："专用测试机，可继续采集性能基线"。
范围：安装独立 Shizuku 验收包，真实 Binder/只读查询与授权路径，按真实结果记录基线；不操作日常业务数据、截图/输入/第三方私有数据，不把运行存活当成停止或性能通过。
初始只读检查：WLZ-AN00，API 31 / Android 12，HarmonyOS 4.2.0，ROM WLZ-AN00 4.2.0.121(C00E121R4P3)，user 0，USB ADB 已授权。Shizuku 尚未安装；已有 ac.cn.tlaic.keeco.acceptance 及测试包（设备时钟显示 10-28 安装，不能当作本机当前构建）。为保留已有验收数据，新增独立 acceptanceShizuku 变体，包名 ac.cn.tlaic.keeco.acceptance.shizuku；不覆盖原验收包。

### 专用实机首批结果

- 从 Shizuku 官方下载页指向的 GitHub Release 安装 `13.6.0.r1086.2650830c`，APK SHA-256 `6e273ab0e991c4e79bc8b1bbb9b9dd739ccac1a8712a541a214078886b7b790f`，apksigner 验签通过（签名证书 CN=Rikka，SHA-256 `268b5590e868fb08bae7e0ac413564cd1ff88f5ccff74af9dbd0dc918e30db30`）。用户在手机确认安装；按该固定版本官方 Starter 源码启动原生 starter，`ps` 实测共享服务 USER=shell。
- 独立 `acceptanceShizuku` 包带 TEST_ONLY + DEBUGGABLE，label 为 KeeCo Shizuku 验收；原 ac.cn.tlaic.keeco.acceptance 及数据保留。应用 SDK 仍固定 13.1.5，未因管理器版本改变而升级。
- **真实通过** `ShizukuHostInstrumentedTest#authorizesAndQueriesThroughOriginalHost`：非 skip，1 test / 21.568 s。用户在真正的 Shizuku 授权 Activity 确认允许；真实可信宿主及原 owner/应用声明/权限链执行系统信息和自身包信息查询，逻辑断开后 owner 不变。此项包含首次授权弹窗往返，但不等于所有 ROM/竞态已验证。
- **真实通过** `ShizukuBindingInstrumentedTest#readsThroughRealShellUserServiceAndDisconnectsLogically`：非 skip，1 test / 1.260 s。执行真实 AIDL/UserService，系统和指定包查询成功；服务构造/caller/nonce/序号检查实际参与，非法 UID 攻击路径仍仅有软件守卫测试。
- 实际端到端 system-info 耗时（ms）：406.886、219.582、191.624、195.134、169.031、213.559、234.127、225.016、147.320、198.098。包含 KeeCo 权限/安装/SQLite/桥及 Binder 开销，首项含首次准备；不是独立 Binder 延迟或稳定 p95。没有冻结预算/四组对照/足够采样，性能状态仍 unmeasured。
- 基线入口新增严格限定的 `private-test-package` 模式，只接受上述独立 test-only 包及实际 `files/trusted` / `files/trusted/keeco-identity.sqlite.attachments` 路径；由 instrumentation 从真实宿主路径写 marker，不伪造未使用的 case 目录。隔离校验测试 RED→GREEN（3 项通过）。设备环境基线已采集，但性能门禁仍未通过。
- 证据保存在 `.local/android-device-execution/device-2026-11-02/`：官方 release 元数据/安装包、host 与 binder instrumentation 原始日志、host-result.json、isolation.json、baseline.json。设备序列号只在本机私有证据中用于 ADB 关联，不作为 KeeCo 实体身份。
- 后续继续：本验收包自有 UserService 死亡及显式重连、手动撤销 OS 授权；后台物理停止和整体性能尚不宣称通过。

实机进度补记：隔离校验和只读契约/客户端回归 3 文件 10 项通过，修改的脚本/测试 ESLint 通过。真实失联/撤权新增 instrumentation 已编译；更新独立测试 APK 正等待华为安装器“风险提示 → 继续安装”，不是 Shizuku 查询失败。用户确认前不将这些后续项目记为通过。原始安装器信息仅存本机证据，不自动确认系统风险提示。

### 真实失联与恢复

- **真实通过** `ShizukuHostInstrumentedTest#serviceDeathRejectsOldQueriesAndExplicitReconnectRecovers`：非 skip，1 test / 26.391 s。协调器先按完整进程名和 USER=shell 核验，再只对 `ac.cn.tlaic.keeco.acceptance.shizuku:keeco_readonly` 发 TERM；原共享 Shizuku 进程保持原 PID。失联后原宿主查询拒绝、owner 仍可用，清理完成后显式 permission.request 重连，真实查询恢复。
- 这证明本次 UserService 进程死亡路径和显式恢复，不代表 Shizuku daemon 自身死亡、所有在途撤权竞态、任意 ROM 或后台停止已验收。
- 安装 APK 与本机构建产物 SHA-256 实测一致：主包 `68eca9a4f6dc0edd4e8f0b13f2600176c406cd2a4b47e4527716a712e8dfd88a`，当前测试包 `117a4310a0b627b187d664db4b46942f4d59f5c78ea365e94dd0d5df30394f94`；证明见 `installed-apk-proof.json`。后续修改源码须重建重装再验，不能沿用该摘要。
- 手动撤权测试等待用户在 Shizuku 应用管理中关闭仅此独立验收包的授权。已有真实通过项目不因等待被覆盖；撤权尚未记通过。

### 本轮专用实机最终结果

- **真实通过** `ShizukuHostInstrumentedTest#revokedOsGrantRefusesQueriesButKeepsOriginalOwnerAvailable`：非 skip，1 test / 4.672 s。用户手动关闭独立验收包的 Shizuku 授权；官方服务 AIDL 实时检查确认为拒绝，宿主状态 permission-required、查询失败，原 owner 仍可读取。不是模拟撤权，也未用 pm grant 代替人的授权。该项验证撤权后的新查询，不覆盖所有在途发布竞态。
- 本轮累计 **4 项真实 instrumentation 通过、0 skip**：首次授权及原宿主查询、直接 Binder 查询、仅自有 UserService 进程死亡后的拒绝/显式重连、手动 OS 撤权后的拒绝与 owner 可用。ROM 范围仅本机 WLZ-AN00 / API 31；不宣称全部 Android 已验收。
- 当前工作区独立 APK/测试 APK 构建通过；隔离路径/查询契约回归 **3 文件 10 项通过**，相关 ESLint、完整 tools TypeScript 检查通过。本轮无业务 runtime/Cordis/统一授权修改，无模型调用。
- 已保存全部原始日志和 JSON 结果至 `.local/android-device-execution/device-2026-11-02/`，汇总 `report.json`；包摘要核验结果、实际 marker、官方 Shizuku 版本与安装签名、进程故障注入目标均可追溯。系统/包元数据查询成功，不能推导为所有应用私有内容可访问。
- **隔离清理通过**：卸载本轮新建的 `.acceptance.shizuku` 及 `.acceptance.shizuku.test`，清除其新建 owner/SQLite/附件/Keystore 与测试结果数据；结果已先取回本机。原 `.acceptance` 及测试包仍在，Shizuku 应用与共享 shell 服务保留。测试用系统临时 XML 已删除。
- **仍未验收**：Shizuku daemon 自身死亡、完整在途撤权/取消/多种生命周期竞态、独立的后台物理停止与残留恢复、跨 ROM/多机型、四组性能对照和冻结预算、持续功耗/内存/时延、iOS 整包或真实模型。10 次查询仅是诊断采样（端到端中位约 205.829 ms，范围 147.320–406.886 ms），性能门禁仍 unmeasured；后续步骤不因本次四项通过自动放行。

## 2026-11-02 继续实机调试

用户原话：“接下来调试一下看看”。本轮针对未覆盖的前后台切换、真实 Binder 等待下超时/取消及恢复，继续使用专用机和独立 `.acceptance.shizuku` 包。保留 Cordis 核心、原授权和日常数据；不扩展屏幕/输入/后台执行能力，不停止共享 Shizuku daemon。
验收：使用真实 Activity 生命周期与真实 UserService；故障注入只允许经完整名称及 shell UID 核验的自有进程，短暂 STOP 后必须 CONT；记录查询拒绝、旧结果抑制、owner 可用、实际进程退出与显式恢复。软件测试、实机个例、性能门禁分别记录，任何失败先保存证据再修复。本轮证据独立存于 `.local/android-device-execution/debug-2026-11-02/`，不覆盖首批结果。

调试准备：新增 `ShizukuLifecycleInstrumentedTest` 三项真实设备用例（前后台释放/显式恢复、真实阻塞调用取消后不发布、过期调用不误报撤权），已完整构建独立主包和测试包；现有 Shizuku JVM 守卫/状态 5 项通过、0 skip。主包安装已成功；华为系统仍等待第二个测试组件安装确认。此时尚未运行这三项实机用例，不把构建/JVM 结果记作实机通过。故障注入与恢复步骤已补入验收 README。

### 实机复现：过期请求被误报为撤权

- 当前主/测试包安装摘要均与构建产物一致（`installed-apk-red.json`）。原宿主授权/查询复验真实通过 1 项、0 skip（15.3 s）。
- 新增三项真实 instrumentation 实测 **2 通过、1 失败、0 skip**（12.434 s）：取消真实等待中的 Binder 调用后不发布旧结果，后续查询可用；真实 Activity 退后台后自有进程在应用仍存活时消失（单次 224.289 ms），返回不自动恢复查询，显式请求后恢复，owner 不变。
- 失败项 `expiredBlockedBinderDoesNotBecomePermissionRevocation`：暂停仅自有 shell UserService，并通过线程栈确认调用已进入 AIDL Proxy；逻辑超时 1253.424 ms 后恢复进程，官方实时 OS 授权仍为 true，但客户端变为 revoked，后续查询收到 revoked。原 owner 查询仍可响应。共享 Shizuku daemon PID 未变，无残留暂停进程。
- 根因：`ShizukuSessionGuard.check` 将时间窗过期与 UID/nonce/重放一起抛 `SecurityException`，真实 Binder 将它传回客户端后触发撤权清理。修复限定在私有协议错误分类：身份/nonce/序号继续安全拒绝，时间窗失败使用请求异常；不改变统一授权、不扩大权限、不放行过期请求。
- 保留修复前 APK、日志和三份实际 JSON（`*-red.*`），随后先验证守卫回归为红，再修复并重建实机复验。上述单次释放观测不升级为通用后台停止或性能门禁通过。

修复进度：新增守卫回归先真实失败（期望 IllegalArgumentException、实得 SecurityException），仅将已通过身份/nonce/序号校验后的时间窗失败拆为请求异常。随后 Android JVM 完整 43 项通过、0 失败、0 skip，独立 APK 重建成功。修复主包 SHA-256 `e2957d18d974365791a7a1cfa79337a25574d3119ef36f143a85005f2e596e81`；实机测试 APK 与复现版完全相同（`30ea53a0ccf1be515d0ca1046018e06eb95c0dc369da74352edfe0629121ca15`），不通过修改实机断言掩盖失败。当前修复主包等待华为安装确认，实机修复尚未宣称通过。

### 本轮调试完成结果

- **实机 RED→GREEN**：安装修复版后重新核对主/测试 APK 摘要，使用完全相同的实机测试 APK，`ShizukuLifecycleInstrumentedTest` 三项全部通过、0 skip（12.716 s）。原失败场景的真实 Binder 等待在 1100.623 ms 逻辑超时，恢复自有进程后实时 OS 授权仍为 true、状态保持 ready、下一条真实查询成功。取消场景仅返回后续查询结果，未发布被取消调用；阻塞期间 owner 查询可响应。
- **后台个例观测**：本次 Activity 退后台后，自有 UserService 在应用进程仍存活时退出（单次 269.013 ms）；前台恢复未自动启用查询，显式请求恢复成功，owner 保持。生产 `stopConfirmed=false` 保持；未验证“服务已卡住时再退后台”的物理清理、持续后台存活或任意 ROM 停止保证。
- **正常路径回归**：修复版原宿主完整只读查询与直接 Binder 查询 2 项真实通过、0 skip（9.176 s）。本轮修复后总计 **5 项真实 instrumentation 通过、0 skip**；Android JVM 完整 **43 项通过、0 skip**，APK 构建通过。未修改 Cordis 内核、Node 核心或统一授权权威，无模型调用。
- 本轮生产修复仅为 `ShizukuSessionGuard.kt` 的时间窗错误分类；保留身份/nonce/重放拒绝和过期拒绝。新增 JVM 回归及真实生命周期/阻塞用例；故障注入代码只在 androidTest，不加入产品 shell 功能。实机复现日志、修复前后 JSON/APK、安装摘要和汇总 `report.json` 在 `.local/android-device-execution/debug-2026-11-02/`。
- **清理通过**：先取回证据，核验无自有 UserService 残留且共享 Shizuku daemon 保持原 PID，再卸载本轮 `.acceptance.shizuku` 和 `.test` 独立包；原 `.acceptance`、原测试包及 Shizuku 管理器/共享服务保留。未操作日常数据。
- **仍未验收**：共享 daemon 死亡、完整在途 OS 撤权竞态、物理取消、卡住服务的后台清理、跨 ROM/机型、四组性能对照与预算、持续功耗/内存/时延、iOS 整包/真实模型。此次 1 s 超时和后台退出耗时均为诊断个例，不是性能门禁通过。

## 2026-11-02 开始实际 App 操作闭环

用户原话：“所以，现在KeeCo能够实际操作App了吗”；在说明目前仅只读查询、下一步为“打开指定 App → 识别页面 → 点击目标 → 核验结果”后，用户要求：“开始吧”。
目标：继续步骤 3→4→5，形成专用 Android 设备上独立测试应用的打开、单帧观察、受限点击、结果核验闭环。保持 Cordis、原 owner/应用声明/权限/租约/回执权威，保留其他端正常功能。真实能力通过真实 UserService，不能用 instrumentation 注入代替产品执行；实机和确定性协议测试分别记录。无设计图。新增用户路径遵循 product-first-frontend。
不做：任意 shell、root、改日常应用数据、付款/发送等真实外部副作用、自动批准 OS 权限、无限后台、未经验证中文输入/控件树、模型能力模拟、发布。模型自主操作与性能全量门禁另列未验证。
Ruling：继续当前用户指定工作区及已有未提交实现，不创建丢失前两步代码的新 checkout，也不自动提交混杂改动；沿用本过程记录作为任务 ledger。既有设计和用户“开始吧”已授权实施，无需再次询问是否开始。最终按技能执行一次独立代码审查。
Ruling：首个闭环优先图像观察和受限点击，结构化控件树不成为首期前置；步骤 4 的后台/停止门闩完成前，产品输入能力保持不可用。截图沿用共享更严格的 786432 字节上限（设计中的 4 MiB 仅为传输外层硬限），64 KiB 分块及源像素限制均保留；单机通过不等于性能/跨 ROM 放行。
验收块：①图像/旧读取线性复制与异步隔离；②前台明确启动的有期限通知窗口、暂停/停止/失联及未知状态；③原授权链下独立目标 App 打开/观察/点击/再观察，拒绝过期目标及重复输入；④记录实机、平台构建与未覆盖项，清理独立数据。每块追加实际证据，不把任一部分通过记为整套上线。

步骤 3 进度：新增有上限原生分块缓冲，旧文件 read 改为只复制请求块；1/4/16 MiB 完整性、偏移越界/容量/释放测试 2 项通过。新增流式截图字节适配，逐块重验授权、64 KiB 背压、精确长度/canonical base64/摘要校验及 finally 释放，3 项 Vitest 通过；这些尚未接入真实截图，不宣称截图实机通过。真实截图测试已编译，等待独立验收包安装以记录未实现路径与后续实机结果。

### 2026-11-03 跨日继续（仍为本轮闭环任务）

已加入单帧原生适配和受限 FD 传输，当前严格限独立 TEST_ONLY 验收包/API 31，普通端能力未开放。真实初次观察复验失败：账本实际为 `provider-open-failed:device_execution_unavailable` 的 quarantined，并非打开成功；已纠正测试对 `opened.binding` 的就绪断言，当前无截图实机通过。新增仅验收包可达的原生错误诊断，继续定位平台失败，不放宽权限或伪造画面。上述一次口头“打开观察资源”只指创建资源记录，准确完成状态以本段为准。
流式图像/原授权/查询相关 Vitest 4 文件 39 项通过；有期限原生租约 2 项 JVM 用例通过，最大 120 s、15 s 续期、旧 fence/过期不可续；设备专用后台准入核心新增失败→通过 2 用例及原结果传输回归共 8 项。后台核心扩展暂未装入原生服务，不能宣称后台执行通过。后续仍需真实 FGS/停止/恢复与输入闭环。

### 2026-11-03 原生打开诊断复验

- 用户确认诊断主包“已更新”；ADB 安装日志 Success。保存前次隔离数据库证据后，仅清空 `.acceptance.shizuku` 新建验收数据，未清理原验收包或日常数据。再次运行已安装的同一截图 instrumentation，真实失败 1 项、0 skip（6.551 s）。日志 `native-open-red.log` 明确为 `ShizukuScreen.requireTarget: target_unavailable`；Binder 已进入原生屏幕适配，尚无附件或真实截图成功。
- 当前修复假设：UiAutomation 连接完成早于首个活动窗口可用。仅在 open 内对空窗口等待，最长 2 s 且不超过原请求期限；目标包变化立即拒绝，observe 不新增等待或放宽校验。该修复已构建，**尚待实机验证，不能据此宣布根因已消除**。
- 软件回归：6 个 Vitest 文件 47 项通过；Android JVM 全量 47 项通过、0 skip，独立主/测试 APK 构建通过。补充截图测试通过原附件读取入口取回字节、校验长度并真实 JPEG 解码核对尺寸，测试 APK 已构建，尚未安装执行；不把附件 ID 当作图像证据。
- 证据位于 `.local/android-device-execution/actions-2026-11-02/`：`device-media-diagnostic.log`、`native-open-red.log`、`media-ready-build.log`、`media-ready-regression.log`、`media-readback-test-build.log`。修复主包已提交安装，手机停留在华为 InstallStaging，等待人的系统确认；不自动操作安装确认。主包确认后先复验已装测试，再更新增强的读回测试组件。
- 当前能力边界仍为隔离 TEST_ONLY / API 31 的图像试验，输入 actions 为空。有限后台 Service 源码已编译但未声明到 manifest、未接入宿主或续期；租约/核心准入测试不代表通知、后台停止或 App 操作闭环通过。Cordis 内核、Node 运行方式及统一授权权威未改。

### 真实单帧截图及附件读回通过

- 用户确认等待修复版安装后，实际安装 APK 与工作区构建摘要一致：`70b45d0d40ee96663909f3739ed8fe975bfedbda5606d2e97483a18da8cb2723`。同一旧测试 APK 复验 **1 项通过、0 skip（8.220 s）**，原生打开、UserService 截图、FD 回传和原附件入库成功；观察结果为 360×800 JPEG，18,113 bytes，源尺寸 1080×2400，rotation 0。此为先前 target_unavailable 路径的实机失败→通过，仍限定这一机型和本次条件。
- 用户确认增强测试组件后，**1 项真实通过、0 skip（8.061 s）**：通过原 `attachment.read.open/read/close` 取回实际图像字节，JPEG 解码及尺寸检查成功，owner 保持。已取回并查看 `device-media-frame.jpg`，内容是独立 KeeCo 验收包的实际欢迎界面，不是占位图或 instrumentation 代拍。
- 证据：`media-ready-installed.json`、`device-media-ready.log` / `*-result.json`、`device-media-readback.log` / `*-result.json`、`device-media-frame.jpg`，均在本轮私有 evidence 目录；图片不提交到源码。两次分别验证旧用例修复与加强读回，不表示两个机型或两类 ROM。
- 继续检查发现：在阻塞 FD read 前检查期限，不能限制写端一直存活却不写入的等待。已抽出有界 poll 读取，逐次核对取消/期限和精确长度，清理过期单帧缓存；新增真实 Android pipe 的空写端超时、取消和截断/超量拒绝用例，先编译缺失实现失败，再实现并构建成功。真实 pipe 与 FLAG_SECURE 新用例**尚待安装执行**，不将编译通过记为中断/安全窗口已通过。
- 当前提交下一组独立主包与测试包安装，需系统分别确认；未接入点击、有限后台或新权限权威。剩余步骤 3 压力/旋转、安全边界及步骤 4–6 仍未完成。

### 单帧边界与有限后台接入进度

- 安装校验注意事项：用户第一次确认后实际仅主包成功，第二个系统提示仍在等待。过早启动了一次旧测试 APK，新增 pipe 类未找到（`device-media-boundary.log`），此轮不计通过；后续以主/测试 APK 双摘要核对作为测试前置，不以口头确认替代实际安装检查。
- 用户随后确认测试组件，双 APK 摘要与当前构建一致后，真实执行 **5 项通过、0 skip（11.509 s）**：三项 Android pipe 用例（空写端到期退出、写端仍存活时取消退出、精确字节/摘要及截断/超量拒绝），两项真实原宿主截图用例（附件读回解码、安全窗口拒绝且 owner 保持）。原始证据 `media-boundary-installed.json`、`device-media-boundary-verified.log` 和 `device-media-secure-result.json`。
- 为核对安全窗口拒绝原因，额外实时捕获日志并复验该项：**1 项通过、0 skip（8.467 s）**。`media-secure-live.log` 明确为设置 FLAG_SECURE 后原生 UiAutomation.takeScreenshot 返回 null / `capture_unavailable`；前置普通截图成功，未以黑图作为成功。仅证明该设备/窗口场景，不概括所有安全界面或 ROM。日志读取进程已关闭。
- 有限后台继续接入：原资源/控制租约及应用权限复查后的 5 s 续期，宿主与 UserService 各自 15 s 单调时限且不能超过 120 s；不会续签原业务租约。原生通知/停止仅声明在独立 TEST_ONLY 变体，普通 APK 未增加前台服务声明。UI 退后台关闭普通准入，仅允许绑定设备的 status/observe/act/close；恢复复查原 owner。旧通知携带 activation 绑定，旧停止不影响新窗口。输入 actions 仍为空。
- 新增续期 3 项失败→通过逻辑测试，连同设备授权/媒体/核心门闩等 **7 文件 50 项通过**；Android Kotlin/AIDL/JVM 与独立 APK 构建通过。真实窗口续期/通知停止新用例已编译，**尚未安装执行**。未知停止及原 quarantined 资源的恢复路径尚需继续，不宣称步骤 4 完成。
- 当前完整 `tsc -b apps/mobile` 被并行工作区 `packages/plugins/src/builtin/connections/service/src/registry.ts:617` 的 `ConnectorCallAuthority` / `SealedCallAuthority` 类型冲突阻塞（ApplicationReadAuthority.runId 为 null），已记录 `window-types.log`；没有改动或覆盖该不属于本任务的文件，Android 可信 bundle 构建仍通过。不据此声称全量 TypeScript 已通过。

### 有限后台实机复验与恢复诊断（尚未通过）

- 首轮真实窗口测试因通知禁用失败（`device-window-first.log`）；用户开启后，下一轮走过 17 秒后台续期、普通 UI/查询拒绝、旧通知不影响新窗口、通知动作停止与自有 Binder 消失，但整体在 ActivityScenario 恢复前台处失败（`device-window-notification-allowed.log`）。不能记整项通过，也未声称人的手指点击已验收。
- 恢复改为外部验收协调器显式打开独立包 MainActivity，不让产品自己抢前台。原 provider 增加原 incarnation 的精确 Binder 消失清理证据；只有匹配原 binding 且原 Binder 已死亡才产生清理回执，继续走原资源权威。两项新回归先失败后通过；相关 7 文件 52 项逻辑测试通过（`window-cleanup-regression.log`），Android JVM 47 项及构建通过。持久化崩溃恢复和未知停止仍未验收。
- 旧失败资源留证后曾清理该独立包测试数据，Huawei 同时重置通知开关；用户再次允许，已实际核验 `POST_NOTIFICATION: allow`。之后保留当前数据，不继续清空。
- 当前已装主/测试包摘要匹配（`window-recovery-installed.json`）；最新实机仍在首个 `device.execution.open` 提前失败，1 失败、0 skip，5.598 秒（`device-window-recovery-allowed.log`），没有进入有限后台，不能把权限允许推断为测试通过。当前补充 androidTest 专用的 OS 通知、原生能力及原应用 describe 证据，定位失败边界；不放宽统一授权。
