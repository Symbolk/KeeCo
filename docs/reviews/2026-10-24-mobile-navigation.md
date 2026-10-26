# 移动端导航界面验证

本轮修改共享前端的手机首页、内联搜索、推开式侧栏和分组设置；没有对外发布安装包，也没有修改日常本地数据库或运行配置。

## 自动验证

- 聚焦组件回归 95 项通过，修改文件 ESLint 检查通过：SessionLayout、ProjectOrganization、DesktopHome、WorkspaceSearch、WorkspaceMobileNav、DesktopWorkspace、MobileHomeDevices、AppearanceSettings、SettingsPage。
- `node scripts/acceptance/mobile-navigation-ui.mjs`：真实 Chromium 渲染当前工作区 Vite 源码，所有业务 API 请求被隔离响应拦截。验证项目整行展开、内联搜索、搜索前后输入草稿保持、侧栏推动主页面、设置分组、主题修改及刷新恢复、320px 窄屏与 844px 触摸横屏的输入区可达及无横向溢出。没有调用模型或访问业务数据库。截图和逐项结果在 `.local/mobile-navigation-ui/`。
- `node scripts/acceptance/mobile-navigation.mjs`：独立 SQLite、附件目录、cookie 和内存主密钥的真实后端验证入口。此次未能完成启动，依次遇到已有 schema 转换错误及 `@keeco/storage-sqlite` 插件未激活；临时目录已清理。不得将界面拦截模式计为真实后端通过。

## 边界

全量客户端类型检查受工作区其他正在修改的 GenUI/技能本地化类型错误阻塞，具体本轮命令输出在 `.local/mobile-navigation-ui/typecheck.log`。不将这些错误计入本轮通过，也不修改其他任务的实现。

iOS 已按用户要求在连接的 iPhone 15 Plus（iOS 26.5.2）覆盖安装并启动当前工作区 Debug 版本，沿用 `ac.cn.tlaic.keeco`，未卸载或重置数据。先运行 `apps/mobile/ios/App/prepare.mjs` 重新生成共享 UI 与受信运行时，再通过 Xcode 真机签名构建；准备、构建、安装与启动均成功。日志与设备命令结果位于 `.local/mobile-navigation-device/`。此次仅安装启动供用户查看，未在日常手机数据中写入测试实体。

上述初次安装尚未验收原生项目/搜索接口与软键盘，后续真机结果见下文。手机文件仍沿用现有浏览与预览边界。设备栏尚不支持按设备切换远端会话。

## 真机反馈修正与复测

- 手机输入框取消项目选择行；输入选项收进加号菜单；修复外层裁切圆角、重复内边距，保留最多三行增长与内部滚动。搜索输入框使用共享组件实际根类实现圆角。
- 原生侧栏移除当前尚无对应运行能力的资料、记忆、自动化、商店、交心入口；保留会话、最近、置顶、新会话与齿轮设置。原生设置也收起未接通的入口。
- 补齐项目列表、创建、读取、展开会话与标题搜索的原生协议和传输映射，复用同一 SQLite 项目/会话所有者，每次从当前有效账号解析授权。项目 ID 由所有者生成。补齐 iOS 执行分发中遗漏的已有会话、模型和服务连接操作。首页原来的内部“受信宿主”错误不再由项目读取触发。
- 真机发现当前第三方输入法收起后，键盘布局 guide 仍残留 68pt 区域，使内容额外缩短 34pt。原生容器接收 UIKit 的键盘关闭通知，释放该布局限制；再次打开时恢复键盘 guide 跟随。没有用 WebView 高度猜测键盘状态。
- `NativeTests` 使用独立 bundle ID `ac.cn.tlaic.keeco.native-tests`；每次测试均使用临时 SQLite、测试密钥存储、非持久 WebView，并在结束时关闭和清理。没有向日常手机数据库写测试项目或会话，也没有启用 iPhone 镜像。

真机 `testMobileNavigationAndKeyboardInIsolatedWindow` 通过：真实共享 UI → iOS 原生桥接 → 真实 SQLite，验证项目创建与列表、项目展开、搜索返回已存会话、主页面推出、设置分组、输入框没有项目选择、真实软键盘开启/关闭、三行草稿保持、输入框可见且无横向溢出。正常内容高度 839pt，键盘开启后 422pt，关闭后恢复 839pt；单行输入框 56pt，三行时 94pt，底部始终留 12pt。截图只含应用 WebView，系统键盘是否开启由原生系统状态和真实布局断言核验。产物在 `.local/mobile-navigation-device/navigation-final.xcresult`、`screens-final/`，后续 WebKit 原生截图在 `navigation-snapshots.xcresult`。

客户端聚焦回归 177 项通过；本轮修改 ESLint 与移动运行时 TypeScript 检查通过。新增项目持久化/授权拒绝和搜索分页测试 2 项通过。扩大运行的桥接/执行/模型回归共 74 项，73 项通过，1 项因既有模型名称返回字符串、测试期待本地化对象而失败（`host-r3.log`）；未改变该模型测试或数据契约。全量客户端类型检查仍有本轮未修改的 `ReleaseDrawer.tsx`、`WorkflowReleaseDrawer.tsx` 回调隐式 any 错误，未计为通过。

Android 只同步了协议与校验源代码，本机无 Android SDK，未编译或做 Android 真机验收。原生设备目录尚未接通展示，首页不显示设备占位或要求先绑定设备；本地项目和会话可独立使用。此次没有验收远端设备会话、外部智能体或实际模型生成。

14:46 已将最终 Debug 安装包覆盖安装到日常 `ac.cn.tlaic.keeco` 并成功启动，独立测试 App 已移除，日常 App 未卸载。Xcode 设备截图 `installed-final.png` 确认新版本已运行；该账号当前显示可关闭的模型连接引导（右上角关闭按钮），未代填模型凭据或配置。首页/搜索/侧栏/设置的最终原生 WebKit 截图位于 `screens-snapshots/`，对应真机测试全部通过。
