# Android 应用实施与验收记录

日期：2026-10-22。状态：实施中，Goal active；不是完成回执。

## 隔离与执行证据

- 基线：`99332e22382bb23b65bed205e0c2988d92ba0216`。
- 专用分支：`codex/android-app-goal`；独立 managed worktree：`/Users/zhpeng/.codex/worktrees/keeco-android-app/KeeCo`。
- 仅复制三份任务交接文件及主工作区最新统一平台蓝图；上下文提交 `82bd0fd6`。日常分支、未提交业务代码、配置、数据库与 8080/4310/5173 服务未修改。
- 实现由 Claude Code 2.1.302 完成；调用明确指定 `zai/glm-5.3`，使用正常 `acceptEdits` 与 safe mode，显式读取仓库约定。
- 可恢复 Claude session：`157ebdf8-6318-489b-8f58-220439ef0276`。首轮结果 `is_error=false`，`modelUsage` 唯一键为 `zai/glm-5.3`。该字段证明网关返回的模型使用记录，不冒充供应商内部路由审计。
- 原始提示及日志保存在工作树忽略目录 `.local/mobile-claude/`，不提交原始模型日志。
- 首轮外部协调文件读取和包导出检查脚本遇到权限拒绝。主管通过已授权协调路径读取需求并在后续提示中提供；不使用 bypassPermissions。执行器被再次要求不得用替代命令规避拒绝。

## 当前实现切片

共享桥接协议、客户端适配器、受信分发入口及测试已冻结为 native-bridge/1.0；共享专用提交 `a9f9e3a8ec878a4ff20acb3fbc0c0ab80e939b6c` 可供 iOS 明确采用。仅有宿主描述/事件协议，不具备真实本地身份、SQLite、密钥、模型或系统工具装配。共享基础和 Android 原生实现将分开提交。

iOS 提出的同步 SQLite、受信独立 JS 入口、生命周期准入、秘密不进入 UI、原生 frame/origin 与本地文件路由限制已纳入修复与后续装配要求。业务内核、身份和任务账本保持原领域所有权。

## 第一轮统一验证

开发与静态交接完成后才运行；该切片测试没有连接业务数据库或真实设备。

| 检查 | 实际结果 |
| --- | --- |
| `npx vitest run tests/mobile-native-bridge.test.ts` | 23 例：17 通过、6 失败；2 个未处理异常。主要失败为 `onEvent` 丢失方法接收者。未通过。 |
| 针对两个新增源码文件的 strict TypeScript 检查 | 1 处 TS2339：不可达联合类型分支调用 `.slice`。未通过。 |
| `node scripts/check-boundaries.mjs` | 29 项违规，涉及 26 个文件；这些文件相对基线均未修改，无新桥接文件报错。不能据此宣称全仓通过。 |
| 静态审查 | 还需修复同步回调清理、取消异常、超时、入站大小限制、原生错误泄露、严格载荷及事件绑定等；已交同一模型修复。 |

日志：`.local/mobile-claude/phase1-tests.log`、`phase1-typecheck.log`、`phase1-boundaries.log`。修复后重新统一验证，保留失败证据。

## 后续修复验证

- 第二次统一验证：桥接、移动入口、PWA 三文件共 71 例，69 通过、2 失败；严格类型检查 4 处错误。
- 第三次统一验证：三文件共 74 例，73 通过、1 失败；严格类型检查通过。剩余失败为循环响应测试同时缺少 result 字段，先触发结构校验；应修正测试输入以真正覆盖序列化失败。ESLint 发现 1 处测试中的空对象类型。
- 主管另行复现通道分配器抛异常导致 handle 拒绝而非返回结构化失败，已交原 Claude 会话修复并添加回归测试。
- 已实现订阅确认前零交付、单条/累计字节限制、事件去重窗口、宿主分配通道与处理函数上下文。仍需最终通过验证才冻结共享接口。日志在 `.local/mobile-claude/phase1-final-*` 和 `phase1-verified-*`。

## 最小桥接最终验证

- 75/75 行为测试通过（新桥接 45 例，加既有移动入口与 PWA 30 例）。
- 两个新源码模块的 strict TypeScript 检查通过，新增源码与测试的 ESLint 通过，diff whitespace 检查通过。
- 抛异常的通道分配器已返回固定、脱敏的结构化失败，并验证处理函数不会运行。循环响应测试修正了输入，其序列化失败断言保留。
- 日志为 `.local/mobile-claude/phase1-pass-tests.log`、`phase1-pass-typecheck.log`、`phase1-pass-eslint.log`。所有执行均在模型静态交接后开展，不使用业务库。
- 仅代表该传输切片及既有移动入口/PWA 行为通过；没有 Web/Electron 完整端到端回归，也不代表 Android 或 iOS 原生实现完成。

## 工具链与真实缺口

- Node 24.18.0；npm 从同一安装目录使用。独立工作树执行 `npm ci --ignore-scripts --no-audit --no-fund`，不共享主工作区的 node_modules 链接。
- Homebrew OpenJDK 21.0.12。
- Android 命令行工具从官方页面下载到工作树忽略目录；ARM64 压缩包 SHA-256：`835b62a26162b229b441d1f6d4680383815a270809eb33522c0d480fa5002c4e`，与官方页面一致。
- 任务独立 SDK：`.local/android-toolchain/sdk`。已安装 Android API 36 revision 2、Build Tools 36.0.0、Platform Tools 37.0.1。
- 未发现连接的 Android 真机。已安装 Emulator 37.2.12 与 API 36 Google APIs ARM64 系统镜像 revision 7，创建任务独立 AVD `keeco_isolated_api36`。硬件加速检查通过；以 `emulator-5580` 启动，`sys.boot_completed=1`、SDK 36、arm64-v8a，日志启动耗时 24745 ms，环境检查后正常关闭。尚未安装 KeeCo APK；模拟器启动不代表应用验收通过。工具提示镜像缺少 devices.xml，但内置 Pixel 8 配置生成、枚举和启动均成功。
- Capacitor core/cli/android/ios 均已精确固定为 `8.5.3` 并写入根锁文件，`npm ci` 与 `npm ls` 已核验；esbuild `0.28.2` 为移动工作区直接开发依赖。
- 尚无 Android 原生工程、APK、发布签名、安装/重启/权限/性能验收；Web/桌面回归尚未执行。不将 SDK 安装、Node 测试或模型返回作为应用完成。

## 共享身份可移植性切片

- 独立共享提交：`2c2bb5917c464f81263f5a3ae1eac7f115197367` 修正桥接测试类型；`d8f55a413d6b7790c4b3b8080832d664bf89666a` 提供 `@keeco/identity/portable`、原有 SQLite 账号存储的密码学注入、错误类同一对象重导出，以及精确 Capacitor 依赖。
- 修复 `localDefault` 在协调锁内递归重试导致的死锁路径。测试通过真实存储创建 UUID v7 胜出账号，再模拟一次落后的单例读取，实际执行失败事务与回滚；不手工拼装账号数据。
- `npm run build:test` 通过；19 个移动及个人本地身份测试文件共 241 例全部通过；同范围 strict 工具类型检查及修改文件 ESLint 通过。
- 真实 esbuild 图检查通过：34 模块，无 Node 内建、pg 或 Cordis，使用共享 uuid 的 getRandomValues 路径。检查器在解析前拒绝 Node 内建导入。此项仅为源码依赖验证，不是原生执行验收。
- 全仓工具类型检查仍报告未修改的前端图片声明及 local-project-folders 测试问题；边界检查与首轮日志完全相同，仍有 29 项，不宣称全仓通过。
- 原生宿主仍须提供安全随机数、IdentityCryptoPort、同步 SQLite 绑定及正确 Promise 执行。完整 local-host/execution 尚有 Node 依赖；共享受信引擎 ABI、UI transport 与原生装配尚未完成。
- 验证日志：`.local/mobile-claude/phase2-build.log`、`phase2-pass-tests.log`、`phase2-pass-focused-types.log`、`phase2-final-closure.log`、`phase2-eslint.log`、`phase2-final-tools-types.log`。锁文件更新由主管按授权执行原始 ignore-scripts 命令；没有自动修复全仓依赖审计结果。

## 后续顺序

1. 已发布最小桥接与身份可移植入口；iOS 按协调记录中的明确 SHA 采用。
2. 定义实际受信执行域的异步初始化、调用、取消、排空与恢复 ABI，继续解除运行核心所需 Node 依赖。
3. 固定统一 Capacitor 依赖、构建共享 UI、接入真实 Android 受信运行域与原生端口；iOS 采用共享 SHA。
4. 分阶段执行隔离行为验证、真实构建/安装、设备生命周期与性能检查，保持未通过项和硬件缺口明确。

目标仍包含完整个人本地应用闭环及交接规定的验收；以上切片不替代整个目标。

## 共享受信引擎候选验证（阶段 3，尚未通过）

新增源码由同一 Claude Code `zai/glm-5.3` 会话实现，包含闭合受信 bundle、原生设施 ABI、生命周期及本地共享 UI 构建。当前仍是候选，不能供平台按稳定接口验收。

- `build:trusted` 成功生成 40 模块闭包，未引入 Node、pg 或 Cordis；实际 VM 验证发现导出全局仍是模块命名空间，因此构建成功不代表 ABI 可用。
- 新增受信引擎用例 19 项，4 通过、15 失败；导出结构、即时暂停准入、调用关联及测试中的 deferred 使用仍需修复。后端构建和针对性严格类型检查亦发现新增错误。同一模型继续修复。
- 原有 19 文件 241 项移动端与身份相关测试全部通过。
- 本地移动 UI 构建通过（约 64 MiB）；默认 Web 前端 TypeScript 与 Vite 构建通过。仍未将认证、会话和任务接入本机受信宿主，不能宣称完整移动使用闭环。
- Capacitor 8.5.3 CLI 已生成标准 `apps/mobile/android` 工程并复制本地 UI 资产；未生成 APK、未安装、未进行原生能力验收。
- 新构建输出尚需加入精确忽略规则；边界扫描新增命中生成文件，其余为已记录的 29 项基线问题，不作豁免。

日志位于工作树 `.local/mobile-claude/phase3-*`，源码修复进行中，当前未提交本阶段候选。

### 阶段 3 第三轮验证进展

实际 bundle 的全局入口、裸环境身份初始化、UTF-8、跨上下文对象与数组、即时暂停／关闭、取消和宿主超时用例已继续修复。第三轮统一验证中，`build:trusted`、`build:test`、针对性严格 TypeScript 和 ESLint 均通过；32 项新增用例通过 31 项，无未处理异常。剩余一项为测试尚未等待首个调用真正开始便推进计时器，正在修正，未改为宽松断言。

进一步审阅真实 `MobileSqliteDriver` 发现其原生关闭失败被吞掉，不能支撑新 ABI 的失败关闭重试保证。已交由同一指定模型修复底层驱动并增加实际 bundle 验证；当前仍不冻结接口，也不宣称原生或安装验收通过。证据：`.local/mobile-claude/phase3-r3-*.log`；下一修复输入：`phase3-r4-prompt.txt`。


## 2026-10-22 shared trusted engine acceptance

Shared commit `73d7a349985fcd15b92bc5cfc95936ab3894e895` contains the closed trusted identity bundle and Promise lifecycle ABI, local shared UI packaging, and SQLite close failure/retry corrections. Supervisor verification: 279/279 tests across20files passed (real bundle evaluated in bare Node VM with isolated SQLite), backend `build:test` passed, focused strict TypeScript and scoped ESLint passed. Final lint-only redundant initializer correction passed focused types/lint; behavioral check was immediately prior. Boundary output remains byte-identical to phase2 baseline29 violations. Mobile/default Web UI builds from same unchanged UI source remain passed. Logs `.local/mobile-claude/phase3-r4-*`, `phase3-r5-*`, `phase3-r6-output.jsonl`. ModelUsage of all repair runs contains only `zai/glm-5.3`.

This is shared-source qualification, not native engine or fullapp acceptance. Fresh same-model Claude phase4 now implements actual Android QuickJS, native SQLite/Keystore, hardened Capacitor local container and instrumentation. No APK/install/chat proof yet. Goal tool still reports historical blocked status although user explicitly resumed; no resume API exists. Work continues.


## 2026-10-22 actual native first verification

Claude authored the Android Kotlin/Java host, SQLite/Keystore/QuickJS adapters, WebView boundary and JVM/instrumentation tests; modelUsage only `zai/glm-5.3`. Source remains uncommitted and unaccepted. Supervisor applied the exact Claude-provided official Gradle wrapper checksum after its permission denial, rebuilt the trusted bundle, synchronized private assets (SHA256 `da5c06bce2e89ae6ea80c3026702b4dc59c76968032536bc32fea8c987ff4a0a`) and ran Capacitor sync successfully.

Normal `assembleDebug testDebugUnitTest` failed at `verifyTrustedBundle`: wrong rootProject-relative path. A compiler-only diagnostic excluding that known broken path task then reached actual Kotlin and found AndroidX signature/constant issues, an unclosed KDoc comment, ConcurrentHashMap contains semantics and nullable Void errors. This diagnostic did not assemble or validate an APK; the normal unexcluded build remains required. Logs `.local/mobile-claude/phase4-native-build.log` and `phase4-compile-diagnostic.log`. AGP installed Build-Tools35 in the isolated SDK.

Static review also identified native lifecycle admission/cleanup gaps, secret replacement losing old ciphertext on failure, protocol mismatch/errorcodes, premature execution capability claims, and WebView instrumentation main-thread deadlock. Same-model repair is live with exact findings in `.local/mobile-claude/phase4-repair-prompt.txt`. No APK/install/chat claim. Shared frontend auth/session/model paths still need actual domain wiring after native verification.

## 2026-10-23 Android 实际构建推进

首轮修复后，正常、未排除任何任务的 `assembleDebug testDebugUnitTest assembleDebugAndroidTest` 已通过受信资产校验，但 Kotlin 编译暴露缺失 Plugin 导入与不存在的 ServiceWorkerCompat 类；第二轮指定模型修复后 Kotlin 主源码编译通过，Java Activity 编译又暴露覆盖方法可见性与 Kotlin object 静态调用错误。日志：`.local/mobile-claude/phase4-repair-build.log`、`phase4-r2-build.log`。尚未产生 APK，JVM 和设备测试尚未执行，不能宣称安装或聊天闭环通过。

已实际核对 SDK 的 `WebResourceRequest.hasGesture()`，修复外链打开必须由主框架、真实手势、非重定向触发。构建输入范围已扩大至真实依赖源码；生成 bundle 和所有签名密钥被精确忽略。当前同一 Claude 会话继续修复 Activity 调用与生命周期：避免主线程同步等待、保证关闭／重新打开及早期前后台切换后的真实宿主可恢复。后续仍须接通共享页面的认证、会话、Run、模型流式响应及重启持久化；原生底座验收不能作为最终交付。

### 首个 APK 的真实安装结果（尚不可用）

R3 已生成约 38 MiB 的调试 APK，`apksigner verify` 通过，签名用途为 Android Debug；SHA256 `5c8a89e9a9585fe99e066c719d6da2484aa2393fb87d2c387d624393a5949ce0`。仅在任务专用、无个人数据的 `emulator-5580` 安装，ADB 返回 Success，冷启动 Activity 返回 Status ok、TotalTime 1183 ms。这不是产品性能达标值或真机验收。

实际页面仍白屏，日志显示共享 UI 请求尚无原生实现的 HTTP 认证／模型接口。原生启动也暴露首次 onResume 对已就绪引擎调用 resume，以及 account.current 的空结果被错误当作已就绪，正在同一指定模型 R4 修复。JVM 25 项中 24 项通过，JSON 控制字符序列化用例失败；AndroidTest 编译失败于不存在的 ActivityScenario 方法。证据 `.local/mobile-claude/phase4-r3-build.log`、`phase4-r3-startup.log`、`phase4-r3-startup-late.png`。APK 可安装不等于可用或聊天闭环完成。

## 原生检查点验收（2026-10-23，完整应用尚未完成）

提交 `18c3f1d35ac995a65e124e23d21bd5ad81b7166e` 保存 Android 原生宿主与构建配置。最终 R8 验证：未跳过任务的 `:app:assembleDebug :app:testDebugUnitTest :app:assembleDebugAndroidTest` 成功，JVM 26/26 通过；专用 API36 arm64 模拟器 `emulator-5580` 安装主包与测试包后，真实 Android instrumentation 33/33 通过、0 跳过（14.053 秒）。覆盖 QuickJS 执行真实共享身份 bundle、SQLite、Keystore、WebView 与生命周期；前后台竞争及测试探针重载竞争已修复，状态查询与业务调用在同一队列执行。

调试 APK 保存于工作树 `.local/mobile-artifacts/phase4/keeco-native-debug.apk`，SHA256 `05f28f0da75e3c688ac50c0d16a7da40c41097066f48e5241823e2a29437b976`。签名验证与 `zipalign -c -P 16 4` 通过；这是调试签名与包布局验证，不是真机、16 KiB 设备运行或商店发布验收。验收结束已从专用模拟器卸载应用及测试包，清理私有数据库、附件和 Keystore；日常服务和数据未参与。最终日志 `.local/mobile-claude/phase4-r8-build.log`、`phase4-r8-instrumentation.log`。

未限定模块的 `assembleDebugAndroidTest` 会构建生成的空 Cordova 库自己的测试 APK，其过时 Kotlin 依赖存在重复类冲突；应用专属目标通过，未声称全模块构建通过。标准生成的 Windows wrapper 保持 CRLF；生成 build.gradle 有一行尾随空格，不影响上述验证。

原生检查点不等于完整应用：共享页面依旧缺少本地业务传输接入，聊天未验收。现已启动下一轮 Claude `zai/glm-5.3` 实际实现，将共享 UI 接入同一身份、Session、Run 和模型网关，要求真实流式回复与重启持久化；继续推进，不以底座测试通过结束目标。

## 2026-10-23：共享账号页面实际安装验证，聊天仍未完成

共享提交 `588fbec3311dccd30008f6f1968cca5894cb8a7d` 将既有桥协议和客户端移入 `@keeco/contracts/mobile-native-bridge`，保留移动入口重导出；共享 UI 的本地认证经原生受信账号权威取得 accountId 和真实 owner 投影。Android 提交 `6c5cfa50be7e61f1ff89e047610a60e3e10a0d7e` 将这些有限操作接入实际 QuickJS 宿主。实现仍由 Claude Code `zai/glm-5.3` 完成。Web 默认 fetch 路径保持通过针对性回归。

实际验证：客户端 136/136、受信与共享逻辑 286/286，客户端与聚焦工具类型检查、改动范围 lint 通过；Web 与移动 UI 构建通过。最新 UI 经 Capacitor sync 打入 APK，正常 app 范围 Gradle 构建通过，JVM 29/29、隔离 Android 模拟器 33/33（18.747 秒）。没有排除构建任务。安装后清空隔离应用数据冷启动，成功自动进入共享会话页面，Activity 启动 541ms 仅为单次诊断值，不是性能验收。截图 `.local/mobile-claude/phase5a-r3-screen.png`，相关日志 `phase5a-r3-*`。

APK：`.local/mobile-artifacts/phase5a/keeco-account-debug.apk`，SHA-256 `5fae2732b6ec91c7b2667d1ec894148fc62ba264b382c6d71221ff165d880072`，仅 Android Debug 签名用途。当前页面明确显示“智能体目录加载失败”；尚无会话/Run/模型配置及执行流。安全区注入存在 document 尚未可用的报错，窄屏有布局裁切，后续继续修复。以上不构成可用聊天应用或完整目标验收。正在继续同一模型的会话、模型配置与执行实现。

### 后续会话候选未通过，继续修复

Phase5b 静态交接新增会话/Run/模型存储装配、桥 v1.2 和部分 UI 映射，但未提供可用模型供应商配置或聊天执行。实际后端类型构建失败 4 处；新依赖编译后受信包仍因 2 个 Node 内置模块依赖拒绝构建；客户端测试 140/140 通过，但类型检查仍有 2 处错误，范围 lint 失败。Node 本地回归 75 文件、633 项中 622 通过、4 失败、7 跳过；其中 3 项是新平台能力默认初始化破坏直接模块引用，另 1 项是未修改的本地插件清单断言不匹配。日志 `.local/mobile-claude/phase5b-*`，详细审查 `.local/mobile-claude/phase5b-in-progress-review.md`。

候选代码未提交或发布给 iOS，也未拿旧受信包/旧 APK 充当新版本验证。相同 Claude 模型正在修复。另已收到用户移动导航调整授权，设计存于 `docs/plans/2026-10-23-mobile-navigation-design.md`，纳入下一轮 Claude 提示；计划在受信核心可评审检查点后以独立共享 UI 提交实施，继续保留完整聊天闭环目标。

### 会话与模型目录检查点通过（2026-10-23，聊天执行尚未实现）

共享提交 `3243f6c522b153e084880edec22328e087f6f941` 复用既有 SqliteSessionStore、SqliteRunStore、ModelCatalogService 与模型授权规则，增加中立平台端口和桥 1.2 有限操作。新增模型供应商/模型/默认值读写由真实目录服务处理；API Key 由 Android Keystore AES-GCM 封装为密文，随目录事务保存，避免事务失败留下独立秘密文件。Node 的平台默认实现与移动受限实现分别装配；移动比较器明确拒绝其不支持的非 JSON 类型，不宣称完整 Node 对象语义。手机库迁入旧数据尚未验收。

修复后后端构建、受信闭包构建、前端与聚焦类型、parity 严格类型及范围 lint 通过。新增 bare-VM 7 项、哈希/比较/UTF-8 parity 10 项、桥协议 50 项通过；受影响前端传输与认证 70 项通过。Node 针对性回归原 183 项中仅 3 个旧协议断言失败，随后桥套件全部通过，已有 RunStore/RunBinding 与模型/会话用例通过。曾启动全量前端套件后主动中止，**不记为全量通过**；此前未修改的组合配置断言差异及 PostgreSQL 未验收范围仍保留。

原生构建通过，JVM 29/29；R2 新原生代码安装到独立 API36 模拟器后 instrumentation 38/38，0 跳过，20.792 秒，包括真实 Keystore 封装、随机 nonce、密文篡改拒绝及旧 slot 读取。最终 TypeScript 修正与最新共享 UI 再经 Capacitor sync 和正常 app Gradle 打包、安装、冷启动成功；单次 Activity 726ms 仅是诊断。截图 `.local/mobile-claude/phase5b-final-screen-late.png` 仍显示桌面左栏占宽、输入区裁切，尚无发送/流式回复闭环。原生新提交见 Git 中 `feat(android): forward catalog operations with keystore sealed credentials`。

最终调试 APK `.local/mobile-artifacts/phase5b/keeco-catalog-debug.apk`，SHA-256 `5bf72227a147d326a25d40c48c5f913c03bd5af72ce5dcec4dab0ac8a38c27b3`；签名和 zipalign 16 KiB 对齐检查通过，仍仅 Android Debug 签名，不是真机或商店发布验收。应用/测试包已卸载，ADB 调试端口已移除，隔离数据已清理。

下一轮同一 Claude `zai/glm-5.3` 已开始用户授权的共享手机导航，作为独立共享 UI 里程碑；随后继续真实模型配置界面、Session 输入与 Run 执行、流式事件、取消/恢复及系统能力。上述阶段提交和 APK 均不构成完整目标完成。

### 共享导航与原生返回检查点通过（聊天执行仍未实现）

共享提交 `a63975ca41c098f570ea589417b43467a426ece0` 提供同一会话系统的手机底部导航、项目/会话抽屉和对话/工作区切换；协议 1.4 增加有限原生返回与键盘可见性事件。原生提交 `3f62f213aabac450825169af1a83ef0e6bbd762b` 接入真实主框架通道、时限与生命周期。弹窗返回保留原有取消及 await 确认结果，独立回归已验证不会提前确认或取消下层弹窗。应用实现仍全部由 Claude Code `zai/glm-5.3` 完成。

R5E 最终原生 instrumentation 49/49 通过（39.598 秒）；客户端导航 120/120、紧凑视口/键盘 12/12、样式 5/5、桥 71/71，后端、客户端类型、受信闭包及正常 app Gradle 构建通过。监督方另行验证改动范围 lint、默认 Web 构建通过。这些不是全量客户端或真机验收。R5E 有一次超出授权范围的 Bash grep 被拒绝；最终实际模型仅 zai/glm-5.3，未扩大命令权限。

监督方补强 UI 脚本的初始竖屏断言后，再次从最新源构建并安装到专用 emulator-5580，实际 UI 全流程通过：竖屏键盘视口 412×528，输入框/发送按钮底部 502.67/506.67；横屏键盘视口 864×122，底部 104.95/108.95。BACK 收起键盘恢复导航，个人中心/全部应用抽屉 BACK 关闭并保持应用前台。日志 `.local/mobile-claude/phase5c-final-ui.log`，图片与几何证据 `.local/mobile-claude/navigation-ui/`。这只是首页与导航验收，发送仍因未接入执行而禁用；实际会话附加控件布局、聊天、真机、大字体与预测返回仍须验证。

调试 APK `.local/mobile-artifacts/phase5c/keeco-navigation-debug.apk`，SHA-256 `fe0d25c1ba9b67152a54db9c474ef540c9da225e6246ccfcc3e8f26f3dbaf970`；签名及 zipalign 检查通过。应用/测试包已清理，IME/旋转设置恢复，未访问日常库。下一阶段立即推进真实 Session admission → Run → 模型网关 → 原生流式 HTTP → 共享 UI → 取消/重启恢复，不以导航结果结束目标。

### 真实聊天执行推进中（2026-10-23，尚不可交付）

应用实现继续只由 Claude Code `zai/glm-5.3` 完成。候选已接入共享 SessionService、会话账本校验、AgentRunService、模型目标和消息投影；R4 的五个隔离用例通过后，监督方独立后端构建通过。但这些测试使用 Node VM 中的脚本化原生设施，不能代表 Android 网络、共享 UI 或真实企业模型验收。后续审查发现复制函数、文本解码、预览分页和关闭时序问题；R5 最新包的扩展测试曾出现 8/10 失败，R6 正继续修复，所有 phase5d 代码仍未验收或提交。不得将旧导航 APK 作为聊天版交付。

用户明确真实模型验收使用测试服务企业已有资源，接入应复用账号／设备授权与 LocalConnectedModels，不再要求另配供应商密钥，也不复制日常／服务器／Claude 凭据。测试服务 `/health/live` 的 HTTPS 请求返回200，只证明服务可达；Android 授权、实际模型目录及真实调用仍未验证。

监督方另建已接受提交 `e0bd5490b87b92d8917c93d41ab8ac6dec4e0b33` 的隔离基线，独立编译成功并确认模块解析到该检出自己的产物；`agent-runtime-service.test.ts` 为29通过、2失败，与当前候选的两处失败完全相同（原373、464行）。因此这两项记录为已复现的基线问题，保留原断言与安全策略，不把它们归因为已证实的迁移回归。基线检出已归档，日志保存在 `.local/mobile-claude/phase5d-baseline-build.log` 和 `phase5d-baseline-agent-runtime.log`。

R7/R8 诊断进一步确认：重新打开时调度早于本地账号恢复，会把 `missing_service` 写成 `run.authorization_revoked` 并取消未完成 Run。候选已将调度启动移到账号就绪之后，关闭时保留身份与执行所有权直至排空。监督方拒绝把恢复预期改成 canceled 或用新会话绕过；测试现以只读轮询恢复原输入，再在同一会话继续发送，并独立收集暂停／恢复用例。Claude R8 的聚焦测试11/11、六文件83/83通过（35.32秒／38.53秒）；证据在 `.local/mobile-claude/phase5d-r8-output.jsonl`。这些仍是 Node VM／脚本原生设施证据，尚无本阶段 Android HTTP、共享 UI、真实企业授权和模型调用验收，代码与产物未作为聊天版交付。

### Phase5d 原生设备检查（未验收）
R9 在独立 emulator-5580 安装最新构建并运行62项 instrumentation：首轮因调度器包装类型强转导致23项失败；改为实际调度器构造后，第二轮59通过、3失败（46.805秒）。剩余涉及测试事件记录/定时器句柄管理，以及内部HTTP请求错误复用256KiB界面报文限制。阻塞取消、清理所有权和宿主异常通知仍在修复。测试结束已卸载隔离应用并恢复IME；原始失败日志保存在 .local/mobile-claude/phase5d-r9-first-navigation-device-check.log 与 phase5d-r9-second-navigation-device-check.log。该结果不证明共享聊天界面或真实企业模型闭环；R10继续使用同一Claude Code会话和zai/glm-5.3。

R10 原生设备检查为62/63通过（74.502秒）；唯一失败为异步事件接收器异常没有触发宿主失败通知。根因是固定分发脚本在取出事件后吞掉接收器异常。将此测试替换为队列溢出测试的做法已被拒绝，R11正按要求恢复原失败场景、修复实际分发路径，并继续修复清理队列、内存预算和关闭重试问题；尚未完成复验。该批原始日志为 .local/mobile-claude/phase5d-r10-first-navigation-device-check.log。只读检查确认该轮 app-debug.apk 未含 keeco_test_tls 资源；证书及测试私钥仅在 androidTest APK 中。测试模拟器 dalvik.vm.heapgrowthlimit 为192m。

R12 第二轮设备检查64/64通过（49.067秒），原先失败的接收器异常通知测试已恢复并通过，队列溢出测试独立保留；真实TLS握手/响应头/请求写入/响应读取取消场景通过。日志为 .local/mobile-claude/phase5d-r12-second-navigation-device-check.log。该结果仅为原生阶段候选检查点，仍需关闭时等待HTTP执行线程结束及阻塞清理/关闭重试的专项证据。共享会话UI和真实企业模型闭环仍未验收，不能将该APK当作完整聊天应用交付。

R12e 完成原生阶段复验：65/65通过（53.078秒），证据 .local/mobile-claude/phase5d-r12-final-navigation-device-check.log。新增受控阻塞清理验证：首次关闭返回明确未确认状态、保留工作所有权、拒绝普通调用，解除阻塞后再次关闭成功，TLS对端观察到连接释放。关闭成功还要求HTTP执行线程真正结束。定时器测试恢复原始通知观测并采用两个有序边界，取消了复制生产回调过滤器的测试做法。测试APK及隔离数据已清理。该结果完成原生阶段检查，尚不证明实际共享会话界面和真实企业模型闭环；阶段5d仍未提交或整体验收。

### R13：共享会话界面接入中，真实企业聊天尚未验收

继续由 Claude Code `zai/glm-5.3` 实现，使用新的聚焦会话 `4335085a-36c0-47af-84bc-ff15fd969b4d`；原生65/65检查点保留。候选增加桥1.5的发送、详情、历史、控制和事件操作，并将共享 SessionPage 使用的事件读取适配到受信宿主。监督审查要求删除重复业务校验，现已复用 canonical sessionSubmissionRequestSchema，Android仅保留传输约束；流式适配补充了自身取消、单个轮询计时器和有界缓冲。

本轮新客户端测试曾为131通过、2失败，暴露 shared apiResponse 未将查询参数传给原生适配层的真实缺陷；修复后133/133通过，导航相关125/125，桥73/73，脚本设施下的聊天核心83/83。后端构建、客户端类型、受信闭包构建和正常app Gradle构建通过，日志在 `.local/mobile-claude/phase5d-r13-output.jsonl`。这些结果尚未覆盖监督方随后发现的首次历史页 Number.MAX_SAFE_INTEGER 边界拒绝、宿主不存在会话错误映射，以及真正的模型可用性判定；修复仍在继续，不能作为阶段验收。

专用 emulator-5580 已由无窗口模式重启为可见窗口，保持同一隔离AVD，启动完成18245ms。尚未安装本轮聊天候选、未创建真实企业设备授权、未调用真实企业模型。真实验收使用用户确认的测试企业模型，通过正常账号/设备授权接入；授权撤销确认前禁止自动卸载或清除该测试应用数据。监督方已准备真实UI验收清单及拒绝捕获授权码/密码界面的证据脚本。

R13后续已修正首次历史页安全整数游标、真实宿主404/403领域结果、共享读取器仅对404+session_not_found终止重连，以及空闲/在途流取消。可见检查点为桥74、核心83、客户端135、导航127项通过，随后加入URL设施与额外404回归；URL采用固定core-js3.50.0，仅在受信初始化时加载，bare-VM批次84项通过。监督方按已声明依赖正常生成锁文件，未改变注册源或运行安装脚本。后续部分编译命令被Claude接上tail，管道退出码不作为编译成功证据；最终稳定源码仍须无管道重验。

R14b继续同一Claude会话及zai/glm-5.3，企业设备授权核心迁入共享execution-plane包，桌面注册器改为调用共享核心。Android新增AAD密文实现正在修复并接入账号连接、出站设备凭据与企业模型；新增Keystore测试尚未执行。监督审查已修正方向：当前密钥检查必须验证tag/AAD而非只比较信封头，损坏信封先做完整边界检查，测试别名不得落入生产密钥。当前仅有版本化信封与槽位来源，尚无实际密钥轮换验收，不宣称完成。

测试服务只读预检：health/live存活；浏览器Accept:text/html请求/device/authorize返回200 KeeCo页面。这不证明登录、设备授权或模型可用。真实设备授权和模型调用仍为零，聊天候选仍未安装验收。R13因重复被拒的测试命令变体由监督方停止，R14b以明确实现范围继续；无权限绕过、无服务发布、无日常数据改动。

R14b冻结源码后，监督方独立执行无管道检查：build:test退出0；客户端client/mobileNativeTransport/LocalDeviceAuthorization/ProfileUnifiedConnection四文件76/76通过；新增共享授权流程与connected-models/device-model-stream三文件共43通过、4失败，失败全在新增授权流程测试，包含FOREIGN KEY约束失败及预期连接行缺失（测试虚构live account，尚未在真实SQLite账号所有者中建立该账号，待修复核验，禁止禁用外键）。完整tools类型检查失败：URL依赖声明覆盖、聊天PollResult字段类型以及尚未分类的资产声明/ProjectFileRead.text错误；不计作全类型通过。日志为 `.local/mobile-claude/phase5d-r14b-supervisor-{build,root,client,types}.log`。

监督方另建私有临时PostgreSQL17.10实例（仅loopback55483、独立数据/附件/schema/cookie），account-device-connection.pg.test.ts **11/11通过、11.55秒、退出0**，结束确认临时测试schema剩余0。它使用本地脚本服务，不能算测试企业的真实授权/模型验收；实例仍保留供后续检查，任务结束须清理，状态路径为 `.local/mobile-claude/isolated-pg-state.json`。未连接日常库或企业业务库。

R15使用新的顺序Claude上下文 `0692c5bd-598c-4db3-bb54-d34bfe655446` 继续同一工作树，模型仍为zai/glm-5.3；前一进程已停止，无并发实现者。当前要求先修复上述失败，再把已抽取的LocalConnectedModels真正接入Android模型目录、默认值和会话执行。真实企业授权/模型调用仍为零，尚无经过聊天闭环验收的新APK。

### R19：密钥供应生命周期修复（等待监督方受影响原生复验）

R18冻结源在隔离 emulator-5580 的72项instrumentation为9失败：8项BackNavigation失败由展开的通知栏造成，监督方收起后用同一APK重跑BackNavigation 11/11通过，未改返回代码；唯一真实失败是 KeecoSecretBoxInstrumentedTest.activeKeyIdReportsReadinessNotMereAliasMetadata——删除密钥条目后 activeKeyId() 仍报告成功，因为 obtainKey(create=true) 重新铸造同名密钥并返回同一别名派生槽位ID，掩盖旧密文不可逆丢失。

修复采用持久非机密属主记录：在既有 secure-storage/<alias> 目录内新增 keyring.provisioned 标记文件（tmp+fsync+rename 原子写入，与槽位写同一规范），新增 obtainProvisionedKey() 单一供应门，activeKeyId()、v1 encryptToEnvelope（seal/set 旧路径）与 v2 encryptToEnvelopeV2（sealAad）三条建钥路径全部经过该门，解密路径保持 create=false。语义：有记录+缺钥=INVALIDATED 永不重铸；无记录+缺钥=首次供应（先铸钥后写记录，崩溃落在legacy行而非丢失行）；无记录+有钥=legacy密钥环——保留原钥、回填记录、不迁移不重封；记录不可读=UNAVAILABLE 失败关闭。无轮换支持。测试中 no-secret-file 断言同步收窄为"无 .bin 密文文件"（标记文件是唯一允许的非机密产物），原有意保持不变。

新增两项instrumented用例：丢失密钥环在 readiness/v1封缄/v2封缄/slot写/重开实例全部 INVALIDATED 且 containsAlias 证明未重铸、旧信封 openAad 如实报丢失；legacy密钥环（删标记模拟旧安装）保留同一密钥身份并仍能打开删标记前封缄的信封、记录回填。既有失败用例断言原样保留。正常 Gradle 命令无管道通过（assembleDebug+testDebugUnitTest+assembleDebugAndroidTest，BUILD SUCCESSFUL in 9s，JVM 15/15）。设备端受影响Keystore原生覆盖由监督方在冻结产物上复验；真实企业聊天验收与共享自适应布局（下一检查点独立评审提交）仍未实现，不据此宣称。

### R21：无标记+缺钥不再误判全新安装（历史密文证据，等待监督方设备复验）

R19 的供应门存在缺口：`keyring.provisioned` 标记与密钥条目同时缺失时（如换机/恢复迁移带回应用数据但 AndroidKeyStore 不随行，且旧安装早于 R19 未写过标记），门一律按首次供应重铸，静默孤儿化槽位文件与调用方数据库中的 `ksec1./ksec2.` 信封——旧信封此后在新钥下读出 CORRUPT/tag mismatch，状态却被谎报为健康。

修复仍在 KeecoKeystore 单点：供应门在无标记分支先查历史密文证据，有证据绝不铸钥。证据两类——(1) 本目录内 `*.bin` 槽位密文（密钥库自身直接可见）；(2) 持久非机密 `keyring.envelopes` 证据记录：seal/sealAad 两个信封面在返回 ref 前原子写入（DB 信封存储在调用方 SQLite，密钥库无法扫描，信封面是所有外部信封的唯一出入口；记录写失败则 seal 按类型化 REFUSED 失败，调用方回滚，密文永不脱离证据）。门语义扩展为：无标记+有证据+有钥=legacy 密钥环（保留原钥、回填标记，与 R19 一致）；无标记+有证据+无钥=INVALIDATED"historical ciphertext exists but its keyring is gone"，绝不铸钥；无标记+无证据=首次供应照旧。目录列举失败（listFiles 为 null、路径被文件占据等）与标记/证据记录读失败一律 UNAVAILABLE 失败关闭，绝不把读不到当作"无证据"。原子写抽出共用 writeOwnerRecord()（标记与证据记录同一 tmp+fsync+rename 规范）。诚实边界已写入代码注释：早于证据记录存在的 DB 信封，密钥库视角无从复活未记录的信息，由属主侧类型化 unreadable 路径呈现；slot 文件证据则完全覆盖。

新增三项 instrumented 回归：目录预置 `.bin`（恢复数据+密钥丢失）时 readiness/v1/v2 全 INVALIDATED、containsAlias 证明未重铸、历史密文原样保留；sealAad 成信封后删钥+删标记（模拟前记录安装的丢失态）时 readiness INVALIDATED、未重铸、旧信封 openAad 如实报丢失；存储路径被普通文件占据时 activeKeyId() UNAVAILABLE 失败关闭且未铸钥。既有 no-secret-file 断言在保留"无 .bin 密文"原意上收窄为"目录内只允许 keyring.provisioned / keyring.envelopes 两个非机密属主记录"；R19 两项生命周期用例与全部既有断言原样通过。正常 Gradle 无管道通过（assembleDebug+testDebugUnitTest+assembleDebugAndroidTest，BUILD SUCCESSFUL in 53s，JVM 33/33）；隔离 emulator-5580 受信 instrumentation 77/77、0 失败（1m30s，含新增三项），跑毕模拟器正常关闭。首次构建曾因默认 JDK 25（Unsupported class file major version 69）与缺失 ANDROID_HOME 失败，改用既有 Homebrew OpenJDK 21 与任务独立 SDK `.local/android-toolchain/sdk` 后同一命令通过，非权限拒绝。设备端复验与真实企业聊天验收仍由监督方执行；共享自适应布局仍为下一检查点独立提交，不据此宣称。
