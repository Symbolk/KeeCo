# 本地 TestFlight 发布（2026-10-31）

## 用户要求与范围

用户原话：本地发布到testflights。

从当前 KeeCo 工作区构建，包含未提交改动；iPhone/iPad 发布到既有 App Store Connect / KeeCo Internal。无设计图。本轮不发布 Mac、Android、Web，不提交 Git，不更改日常运行环境、账号、测试员或模型配置。

验收：最新工作区资源重新构建、Release archive、签名与 IPA 导出、Apple 上传确认、处理完成及既有内部测试组可用状态分别核验。真机安装及真实模型业务验证未执行时明确保留未验收状态；所有运行验收使用隔离数据。

## 进度

- 已读取仓库打包流程并核验 Apple Distribution 签名身份。
- 既有后台页面最近显示 0.0.17 (19) 正在测试；切换页面后登录会话过期，最终后台状态待重新验证。
- 本轮目标：0.0.17 (20)，使用 apps/mobile/ios/package-testflight.mjs。
- 构建、签名、原生隔离回归与上传已完成。Apple 处理完成和内部组分发因后台登录失效尚未核验；全量检查未通过，详见下文。

## 构建与签名结果

- Node 24.18.0、Xcode 26.6（17F113）。当前源码构建 1248 个 Web 文件、1039 个 carrier 模块。
- 0.0.17 (20) Release archive / App Store Connect export 均成功。
- IPA：`.local/ios-testflight-0.0.17-20/Export/App.ipa`。
- SHA-256：`ebe7ac19ea39f50185dcbab31a1f31c02aca2f8b86fbe2f375a1fe43f47ca21d`。
- 导出包 `codesign --verify --deep --strict` 通过，Apple Distribution / TW5Z6F3T53，`get-task-allow=false`。
- 构建日志：`.local/ios-testflight-20-build.log`；上传日志：`.local/ios-testflight-20-upload.log`。
- 原生隔离回归与上传最终结果见下文。

## 原生隔离验证

首轮 3 项失败，经代码与实际原生结果定位到测试准备过时：宽屏能力入口已改菜单按钮而采集器只读链接；会话持久化用例仍依赖旧账号字段且未提供设备身份所需的独立钥匙串/vault；本机所有者的手机菜单断言未在 iPad 显式设置紧凑窗口。

仅更新 `KeeNativeBridgeIntegrationTests.swift` 中上述测试：真实点击能力菜单、读取实际目标并 Escape 关闭；持久化用例使用独立钥匙串与 `ownerId`，断言无 `accountId`；手机菜单用例显式采用 390×740 窗口。未改产品代码或 IPA。

第二轮三项均通过，0 失败、0 跳过：

- `testIPadWindowResizingRetainsDraftAndNativeNavigation`：七种真实 UIKit/WKWebView 窗口，草稿、输入可见、无横向溢出、布局与菜单目标保持。
- `testLocalOwnerStartsWithoutAccountAndSurvivesReopen`：本机所有者无需账号，重开保持所有者、设备和会话。
- `testSessionDurableAcrossRuntimeReopenOnSameOwnerDatabase`：实际桥接、独立 SQLite 与钥匙串，关闭重开后身份与会话持久。

证据：`.local/ios-testflight-20-native-r2.xcresult`、`.local/ios-testflight-20-native-r2.log`。独立模拟器 `0D2A3702-BC5A-4A5A-A5CF-B6CBEE81390F` 已关闭并删除。上述测试无模型调用，不代表真实模型或 TestFlight 真机安装验收。

首次上传因 Apple developerservices2 连接中断失败；重试上传成功。

## Apple 上传回执

2026-10-31 10:57:41（Asia/Shanghai），上传重试成功。Xcode 返回 `Uploaded package is processing`、`Upload succeeded`、`Uploaded App`、`EXPORT SUCCEEDED`。Apple 已接收 0.0.17 (20)，进入处理阶段。

上传成功不代表 Apple 处理完成、内部组已分发或真机已安装。App Store Connect 网页跳转登录后未显示可用后台，已请求用户恢复登录；最终处理与测试组状态仍待核验。

## 仓库检查边界

`npm run check` 的 lint（含架构边界、样式令牌）与 typecheck 已通过，存在 5 条既有 lint warning。服务端测试阶段发现工作区另有较早的 `npm run check` / `npm test` 持续运行，且 `.local/test-database.yaml` 存在。为避免两个全量进程并发使用共享测试 PostgreSQL，本次仅对自己启动的 Vitest PID 73696 发 SIGINT，检查退出 130；未终止另一任务。

因此不得声称 `npm run check` 或服务端全量测试通过；没有将输出中未显示失败当作通过。单独运行 `npm run test:client`（不接触共享 PostgreSQL），已观察到下面 8 项失败；确认非全绿后停止本次检查，退出 130，未完成其余全量前端用例。未对日常库、账号或模型配置执行写入；上传后的真机安装、真实模型及整套跨端业务仍未验收。

前端失败用例（本次没有修改对应产品代码，未归因或修复这些工作流/插件界面问题）：

- `shared/authoring/agentWorkflow/canvas/WorkflowCanvas.render.test.tsx`
  - edits a business step name inside the node form and persists it with the workflow
  - shows enterprise and approval requirements at the control that resolves them
  - persists extension mode before selecting a plugin without accepting an unresolved binding
  - renders FlowGram shell without throwing
  - renders materially different forms for representative node families
  - shows only loop settings that the sequential runtime actually honors
- `app/pages/PluginCombinationModal.test.tsx`
  - searches and incrementally loads a unified catalog with inline selection
  - shows a readable category and keeps an unconfigured plugin visible but unselectable

完整过程日志：`.local/ios-testflight-20-check.log`、`.local/ios-testflight-20-client-tests.log`；成功上传日志：`.local/ios-testflight-20-upload-retry.log`。后台最后返回 `authResult=FAILED`，没有将早前缓存的 build 19 分发状态当作 build 20 的证据。

## 追加：直接安装到已连接 iPhone

用户原话：我连接到手机了，帮我发一个版本直接给手机。

2026-10-31 11:07 设备实时查询：iPhone 15 Plus connected，passcodeRequired=false；已安装 ac.cn.tlaic.keeco 0.0.17 (19)。本轮从当前工作区重新 prepare，构建开发签名 0.0.17 (21)，原位升级安装并确认启动。保留手机数据，不运行历史维护/清理包，不创建测试业务数据，不重新上传 TestFlight。设备查询与安装/启动证据记录于本轮独立产物目录。

### iPhone 直装结果

- 当前源码重新 prepare 和 Debug 开发签名构建成功；签名严格校验通过。
- 2026-10-31 11:08:59–11:09:00，iPhone 15 Plus 原位安装成功，设备实际读回 KeeCo `0.0.17 (21)`，`builtByDeveloper=true`。
- `devicectl device process launch` 成功，激活应用，进程 PID 25271。
- 未卸载应用、清除沙盒/钥匙串或种入测试内容。仅确认安装及操作系统启动，不宣称全部业务或真实模型验收通过。
- 证据：`.local/ios-direct-0.0.17-21/` 下 `prepare.log`、`build.log`、`install.json`、`launch.json`、`apps-after.json`、`processes-after.json`。此版本直接通过开发签名安装，TestFlight build 20 的处理状态未因此改变。

## 2026-11-04 授权、听写与会议录音 TestFlight

用户要求“发个新的 TestFlight 版本，我在 iPhone 上试一下授权、语音输入和会议录音”。从当前工作区重新准备资源、归档并上传 iPhone/iPad 0.0.21 (22)，核验 Apple 处理和现有 KeeCo Internal 测试组可用性。真机业务试用由用户进行。

Release archive 归档、导出 IPA 和严格签名验证通过，已核对标识及版本。IPA 位于 `.local/ios-testflight-0.0.21-22/Export/App.ipa`，SHA-256 为 `43c5e2c27682cdeb1ddd1a71ad77d0c43583462f2ca635d61638de94ba27a05e`。北京时间 03:47:16，Xcode 返回 Upload succeeded，Apple 开始处理。

Apple 已处理构建。在 0.0.21 (22) 测试详情中保存了授权、听写和会议录音的简体中文试用说明，并分配至既有 KeeCo Internal。该组 2 名测试员，构建列表实际显示“正在测试，90 天后过期”。后台截图位于 `.local/ios-testflight-0.0.21-22/KeeCo-Internal-22.jpg`。用户本轮尚未确认安装或实际语音转写结果。

## 2026-11-04 会议首屏与文档 · 0.0.22 (23)

根据用户对 build 22 的实际截图继续修复和发版。Release 归档、严格签名、IPA 版本与测试文档未混入验证通过。SHA-256 为 926cc85bd945b2c6d9fb41d3a51f95f48ba2a542d21a1664fd2b76fdbddf95fd。包和导出配置在 .local/ios-testflight-0.0.22-23，iPhone 模拟器会议首屏截图在 .local/mobile-meeting-23-review。

北京时间 04:13:55 Xcode 确认上传成功。Apple 处理完成，已保存简体中文测试说明，并添加到现有 KeeCo Internal。测试组列表显示 0.0.22 (23) 正在测试，2 名测试员可访问。凭证 .local/ios-testflight-0.0.22-23/KeeCo-Internal-23.jpg。本轮最终 iOS 模拟器 3 项通过，另有三类 Office 文件的导出与分享面板通过；物理 iPhone 锁定，实际收音、长会转写及当次真实模型生成仍待真机试用。

08:16 用户解锁 iPhone 后，补充物理 iPhone 15 Plus 三项独立测试，全部通过。测试网页资源与 0.0.22 (23) IPA 的 1202 个文件逐一校验一致。覆盖会议首屏、设备设置返回、听写未配置恢复入口。此前锁屏阻塞已解除，真实收音、长会转写与生成验收仍另待验证。
