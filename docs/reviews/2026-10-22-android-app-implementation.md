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
