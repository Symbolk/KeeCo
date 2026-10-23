# 平板验收矩阵与原生鸿蒙宿主可行性

日期：2026-10-23。状态：源码与官方文档评估；未构建、安装或验收原生鸿蒙应用。Android 手机／平板共用当前工程；iPhone／iPad 共用苹果工程。原生鸿蒙须另行实施宿主，本评估不创建第三个应用任务。

## 已核验事实与边界

- Android 工作树的共享 UI 构建成功；受信 JS 包构建检查了 536 个模块，排除 Node builtin、pg、Cordis。企业连接、模型目录、默认值、调用和撤销的完整包测试在模拟服务下通过 2 项；这证明当前可移植子集的测试行为，不证明整个服务器、Cordis 插件生态或鸿蒙运行时可用。
- 当前受信运行接口位于 `apps/mobile/src/trusted-abi.ts`，装配位于 `apps/mobile/host/trusted-entries.ts`。`apps/mobile/scripts/build-trusted.mjs` 使用明确的 portable 入口和源代码别名。不能把 Node 版 barrel 或完整后端直接装入新宿主。
- 本次检查的常见 DevEco 应用与 SDK 路径未发现安装，PATH 中未发现 hdc、hvigorw、ohpm。未完成目标 SDK／签名／工具链资格检查，不能承诺现机可立即构建 HAP；这不是全盘安装扫描。
- Capacitor 8 官方支持目标为 Android、iOS 和 Web；官方列表不含 HarmonyOS。当前 Kotlin、Android Keystore 和 Capacitor Android 插件均不是原生鸿蒙实现。[Capacitor 环境说明](https://capacitorjs.com/docs/getting-started/environment-setup)
- 华为文档展示 ArkWeb 加载本地 rawfile 页面，并描述 JavaScriptProxy 交互能力；因此本地共享 Web UI 是有依据的候选。现有 React、编辑器、流式内容、输入法与文件浮层仍须实际运行证明，不能由文档示例推导为 KeeCo 已兼容。[ArkWeb 页面示例](https://developer.huawei.com/consumer/en/doc/harmonyos-guides/web-fit-content)
- ArkTS 有静态类型与动态语言特性限制，包括 globalThis、JSX、动态对象操作等。当前 TS/JS 核心不应通过改扩展名直接当 ArkTS 编译；UI 编译出的 JS 与受信核心 JS 要分别确定运行域。[TypeScript 到 ArkTS 指南](https://developer.huawei.com/consumer/en/doc/harmonyos-guides/typescript-to-arkts-migration-guide)

## 候选装配与端口缺口

候选为 ArkUI／ArkTS 管理窗口和生命周期，ArkWeb 加载签名包内的共享 UI，通过有限命令连接独立受信执行域。以下是工程推断与待验证方案，不是已经选定的第三方容器。

| 层／接口 | 可复用资产 | 必须补齐及证明 |
| --- | --- | --- |
| UI 与导航 | React 会话、输入、工作区、实际窗口布局和有限命令契约 | ArkWeb 本地资源路径、SPA 路由、CSP、外链及子 frame 边界；禁止远程页面继承本地桥权限；键盘／焦点／文件浮层与窗口缩放实测 |
| 受信执行域 | 当前封闭 JS 包和初始化／调用／结算协议 | 在 ArkWeb UI 以外选择受限 JS 执行器。可研究原生库封装的独立引擎，但 Android QuickJS Kotlin 绑定不可直接复用；须证明目标 ABI 构建、许可证、内存／时限、Promise job pump、串行队列与销毁行为。未验证前不定运行库 |
| SQLite 与身份 | MobileSqliteDriver、身份／会话／Run／模型等已纳入 portable 闭包的所有者 | 现有 ABI 的同步 execute、executeScript、exclusive 和可重试 close；事务、外键、多语句、UTF-8、绑定值、迁移与损坏恢复。ArkData RDB 有事务接口，但接口存在不证明语义等价，需与同步桥约束逐项核对，不可在 UI 线程阻塞等待。[ArkData 接口变化](https://developer.huawei.com/consumer/cn/doc/doccenter-release-notes/js-apidiff-arkdata-b123sp18) |
| 密钥与随机数 | 版本化密文信封、AAD 绑定、失败类型、统一 UUID v7 所有者边界 | 系统 CSPRNG、SHA-256、HUKS 密钥保护；AES-256-GCM 的 nonce／TAG／AAD、密钥失效、轮换和旧密文恢复。官方列有 AES/GCM 及 nonce/TAG 要求，尚未证明目标设备密钥硬件属性和全部 KeeCo 约束。[HUKS 算法规格](https://developer.huawei.com/consumer/cn/doc/harmonyos-guides-v5/huks-encryption-decryption-overview-V5) |
| 网络与流 | 有界 http/timers/async 设施及共享 fetch/AbortController 适配 | HTTPS 证书校验、禁止自动重定向、取消真实 I/O、字节／队列上限、超时、后台挂起、恢复再授权；不能仅取消 JS Promise 就声称请求停止 |
| 生命周期与数据所有权 | fence→transport dispose→quiesce→close、持久 Run／回执恢复 | UIAbility 与窗口生命周期映射，进程回收、断网、取消竞态和不重复执行；多 Scene／多窗口必须另验单一数据所有者，不靠多开受信引擎共享同一库 |
| 文件、相机、分享、通知 | 中立能力契约与审批／撤销语义 | 使用目标系统公开权限与 URI／文件授权接口，单独适配权限拒绝、短期授权失效、后台限制；无公开能力时明确不可用，不从 Android 无障碍或品牌名推断支持 |
| 打包与发布 | UI 构建资产、契约及验证清单 | 固定 DevEco／SDK／ABI，建立签名身份与升级路径；调试 HAP 和发行产物分开验收。官方有 HAP 安装流程，仍须真实产物安装与冷启动证明。[HAP 安装说明](https://developer.huawei.com/consumer/cn/doc/harmonyos-guides/ide-emulator-install-upload) |

受信 SQLite、秘密和任意代码执行不得暴露为 UI 通用接口。UI 仅消费后端／受信宿主生成的 UUID v7；企业资源继续使用现有授权权威，不复制远端凭据或业务数据到 UI。

## 可执行原生鸿蒙工作包

1. **工具链资格与最小包**：固定目标系统/API、DevEco、签名与设备；构建最小签名 HAP、安装、冷启动、卸载及升级。产出版本清单、校验和与运行证据。此门未过，不启动全量核心移植。
2. **共享 UI 与桥边界**：加载当前 `dist-ui`，以无权限示例命令验证 request/settlement、错误与容量限制；外链、frame、刷新、未知操作均不得得到受信权限。验证编辑器、输入法和三个窗口区间，记录实际 API 缺口。
3. **执行器可行性**：装入现有受信闭包，运行 bare-realm、初始化、Promise、关闭失败重试、超时与内存上限用例。记录依赖图；任何新增 Node/Cordis 依赖须拆为端口，不能偷偷加载服务器运行时。
4. **存储与密码学端口**：复用契约一致性测试，证明本地 default 账号、事务回滚、ID 引用稳定、AAD、防篡改、轮换恢复与密钥失效行为。未过门不得输入真实企业凭据。
5. **网络和真实聊天**：在隔离数据下先完成流式／取消／恢复故障注入，再走正常企业设备授权、真实首轮与追问、重启恢复、撤销确认；失败与待验必须保留真实状态。
6. **系统能力与平板验收**：逐项验证文件／分享／媒体／通知、分屏和自由窗口、外接键鼠、字号和辅助功能；后台省电与进程回收分别实测，产出具体设备矩阵。没有对应硬件只记待验。

## Android 平板验证矩阵

所有记录填写：设备具体型号、完整系统版本、Android API、WebView 版本、ABI、构建 SHA／APK 校验和、签名、窗口模式和测试数据隔离标识。结果仅适用于该组合。

| 对象 | 当前证据 | 必须验收 |
| --- | --- | --- |
| 任务专用 Android API36 arm64 模拟器 | 历史手机导航／IME 已验收；当前企业聊天候选设备验收进行中 | 最新包安装、个人首开、真实聊天、恢复及撤销；不能覆盖厂商后台行为 |
| Android 平板模拟器 | 独立平板形态待验 | 横竖屏、分屏／自由窗口、连续缩放、字体、键盘／指针、草稿／文档状态及订阅唯一性 |
| 小米／REDMI 实际 Android 平板 | 明确真机目标；尚无指定设备验收证据 | 除共享功能外，测厂商后台／省电、权限、URI、Keystore、WebView 和推送差异；不得推及全系列 |
| 其他 Android 品牌平板 | 按设备取得情况待验 | 同上；按具体系统与型号归档 |
| 可直接运行 APK 的华为型号／系统 | 尚无具体组合实测证据 | 实际 APK 安装／升级及全流程；可选兼容容器不能当作原生支持 |
| 原生 HarmonyOS | 仅本文可行性评估；无 HAP、无原生运行证据 | 按上述工作包单独实施与验收 |

核心本地账号、会话、文件与模型配置不得默认要求 GMS 或厂商云账号。推送等可选能力须有显式适配与不可用状态。窗口布局只决定呈现，不改变资源归属、账号或授权；项目归一只允许相同实际本地文件夹。
