# KeeCo Browser-use + Computer-use 插件化体系开发方案

日期：2026-10-14。状态：供开发评审和任务拆分的设计提案；不是已实现能力、平台认证或性能成绩。本文没有启动实现、安装驱动或部署服务。

**目标：** 构建与客户端形态无关的 Browser-use / Computer-use 工具体系。在同一 KeeCo Session 中完成可观察、可接管、可恢复、有结果证据的任务；桌面端、Web 端、移动端都能调用、观察和控制适用能力，执行位置可在本机、其他个人设备或服务器。

**架构：** 复用 KeeCo 的统一账号、Session、Run、模型网关、授权、附件、插件安装绑定和审计。Cordis 装配能力服务与可替换 provider；受信执行节点拥有实际资源；桌面/Web/移动客户端经统一 ClientPort 交互，原生 HostPort 提供本机能力。客户端形态、任务权威、执行位置、被操作目标四者独立。

**主要选型：** TypeScript / Node 24、仓库本地 `@keeco/cordis`、Playwright SDK + Chromium、可选 Playwright MCP 适配、Cua Driver 独立子进程、macOS 签名原生 Helper、HTTPS/WSS、现有存储和附件端口。所有发行依赖锁定精确版本和摘要，禁止运行时拉取 `latest`。

阅读方式：§1—5 决定产品和架构，其中 §3.1—3.4 明确跨形态统一；§6—17 指导接口、状态与实现；§18—22 指导工程拆分、验收和交付；§23—24 为决策与证据。配套任务清单见 [开发工作包](2026-10-14-browser-computer-use-development-work-packages.md)。

## 1. 目标、范围与非目标

### 1.1 三类产品闭环

| 场景           | 必须能完成的过程                                              | 最终交付                                       |
| -------------- | ------------------------------------------------------------- | ---------------------------------------------- |
| 日常跨应用办事 | 读网页/附件 → 填表或整理 → 必要时打开桌面应用 → 核验          | 文件、来源、回执、未完成事项                   |
| 开发与验证     | 浏览器复现 → 关联项目代码执行能力 → 修改 → 重跑相同流程       | 代码差异、复现与修复后证据、测试结果           |
| 长期个人助理   | 经授权保存流程 → 按目标/期限/预算执行 → 中断恢复 → 按事件通知 | 有状态的任务、可追溯产物、用户可纠正的流程版本 |

Browser-use 和 Computer-use 是操作能力；代码修改、连接器、Office、记忆、调度仍归各自领域。不能为了“完整闭环”在浏览器插件中另建 Agent、模型密钥库或长期任务调度器。

### 1.2 用户级目标

- 单机安装后打开 Web 即可开始个人使用；受信后端创建展示名 `default` 的本地账号，权威标识仍为 `accountId`。无需先注册、设备登记或加入企业。
- 浏览器任务跨轮保留上下文；用户可暂停、补充目标、接管登录、交还并继续。
- 任何时刻可以知道正在操作哪台设备、哪个浏览器/窗口，当前等待什么。
- 区分“动作已发送”“界面已响应”“任务已验证完成”，不给虚假的成功结论。
- 本机桌面操作需要系统授权，但不要求安装完整 Electron 聊天客户端。
- 远程能力是可选扩展；本地运行不依赖云端控制平面在线。
- 用户关闭网页不隐式取消后端任务；显式停止会阻止后续动作。本机睡眠不能承诺继续操作本机。

### 1.3 首版不承诺

不承诺所有网站、验证码自动破解、所有原生应用、移动系统任意操控、Windows 安全桌面、Wayland 全功能、真实桌面多 Agent 同时操作。首版不开放模型任意 JS/脚本 REPL、任意 CDP 命令或 OS Shell；已有代码/沙箱工具按独立授权使用。

“超过 Codex”是后续对照评测结果，不是设计前提；以特定任务集的成功率、介入次数、时间、费用和恢复能力评估。

## 2. 当前代码基线与缺口

2026-10-14 核对工作区 HEAD `2bc62f36867e55a2867a50820815a5d59daa8daa` 及当前未提交文件；其他工作正在进行，后续开发必须重新核验相关接口。以下是定向检查，不是全库审计。

| 代码位置                                                                                          | 已有事实                                                      | 本方案处理                                         |
| ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- | -------------------------------------------------- |
| `packages/plugins/src/mount.ts`                                                                   | 受信 Cordis Loader、依赖与 scope 生命周期、配置禁止执行表达式 | 复用，不导入第二份 DSH 宿主                        |
| `packages/protocol-mcp/src/plugin.ts`                                                             | MCP Cordis Service 及统一清理                                 | 保留通用按次调用，新增显式资源租约适配             |
| `packages/protocol-mcp/src/service.ts`                                                            | call 内 open，finally `session?.close()`                      | 不能直接用作跨轮浏览器进程 owner                   |
| `packages/protocol-mcp/src/types.ts`                                                              | 默认 frame/result 各 1 MiB                                    | 图像有界转换；不全局取消限制                       |
| `packages/execution-plane/src/harness/mcp-sync.ts`                                                | 动态 MCP 输出 render 当前只调用 `safeText`                    | 转换为受权附件和 owned media                       |
| `packages/execution-plane/src/harness/tool-media.ts`、`packages/agent-protocol/src/tool-media.ts` | 已有 `modelContentParts` 和附件输出契约                       | 复用模型媒体链，不发 Base64 文本给模型             |
| `packages/session/src/service.ts`                                                                 | 有运行中 steer；附件/执行选项 steering 明确拒绝               | 分阶段扩展，不能声称已支持截图纠偏                 |
| `packages/identity`、IAM 设计                                                                     | 统一账号和本地 default 主线；其他协议分阶段推进               | 通过授权端口使用，不复制身份系统                   |
| `packages/execution-plane/src/project-sandbox.ts`、`sandbox-plugin.ts`                            | 有项目沙箱接入位置                                            | 评估复用隔离部署能力，不把代码容器直接当安全浏览器 |
| 设备互联设计和复审                                                                                | 已有设备、会话权威与委派设计；文档不等于运行能力              | 统一节点契约，远程阶段另行验收                     |

前置研究：[Cordis 接入评估](../research/2026-10-11-browser-computer-use-cordis.md)、[体验提升评估](../research/2026-10-11-agent-experience-opportunities.md)。本方案修订此前“Playwright MCP 优先”的建议：**产品主路径采用 Playwright SDK，MCP 作为兼容 provider 与验证参照**。原因是 Web 接管、实时画面和调试事件需要同一个受控实例，SDK 更容易集中管理；不是认定 MCP 不能实现浏览器操作。

## 3. 部署形态与能力矩阵

| 形态             | 执行位置                 | 安装/身份                        | 可用能力与边界                                      |
| ---------------- | ------------------------ | -------------------------------- | --------------------------------------------------- |
| 单机 Web         | 本机 KeeCo 后端和 runner | 默认本地账号；安装器准备受信组件 | 本机隔离浏览器；授权后本机桌面；不需要自配对        |
| 托管/私有 Web    | 服务端 runner            | 远程访问按现有认证               | 独立浏览器；可选云端图形桌面；不是访问者电脑        |
| Web + 本地助手   | 用户电脑                 | 本地助手与远程账号显式绑定       | 本机网页、文件、桌面；按具体资源授权                |
| 已登录浏览器连接 | 指定本机 profile/tab     | 扩展或受信调试连接授权           | 不自动读取所有标签页，不复制整个 profile 到服务端   |
| 手机 Web         | 电脑/服务器节点          | 对目标节点的授权                 | 提交、观察、审批、接管；不声称操控手机系统          |
| 长期远程任务     | 常在线个人/受权服务器    | 限定委托、期限、预算             | 关闭 UI 可继续；节点离线时等待/报告，不能偷偷换设备 |

上表是部署组合示例，不是以 Web 为中心的产品层级。独立本地助手可以是完整单机 KeeCo 的组件，也可作为任一远程客户端的轻量执行宿主。两者共享 runner 协议，但轻量助手不另建账号业务库或聊天产品。

### 3.1 四个独立维度

| 维度                       | 示例                                         | 决定什么                                     |
| -------------------------- | -------------------------------------------- | -------------------------------------------- |
| 交互客户端 Client          | 桌面应用、浏览器页面、Android/iOS、CLI       | 如何展示、选择目标、接收输入和反馈           |
| 任务权威 Runtime Authority | 单机 KeeCo、个人服务器、已授权服务端         | 谁接纳 Session/Run、保存台账、核验策略和预算 |
| 执行节点 ExecutionNode     | 同机宿主、远程电脑、容器、VM、受支持移动宿主 | 在哪里实际执行、拥有哪些 OS 能力             |
| 被操作界面 Surface         | 浏览器 tab、桌面窗口、手机 App/屏幕          | 观察/动作模型、权限和引用生命周期            |

不能用 `isWeb/isDesktop/isMobile` 决定工具授权；应使用节点和目标的 capability。Browser-use 指对浏览器/网页目标的能力，不表示工具运行在 Web 客户端；Computer-use 表示原生图形界面操作端口，可由桌面或受支持的移动设备 provider 实现。

有效路径举例：桌面端 → 本机 browser；桌面端 → 云 browser；手机 → 家中电脑 App；Web → 同机 Helper；手机 → 受支持的本机能力。相同调用使用同一个工具语义、授权链和回执格式。移动端调用完整远程工具集，不等于移动 OS 允许本地执行全部工具。

### 3.2 四个稳定端口

| 端口          | 契约                                                             | 适配器                                          |
| ------------- | ---------------------------------------------------------------- | ----------------------------------------------- |
| ToolPort      | discover/observe/act/wait/release；模型工具与人工动作共享准入    | Agent 工具桥、人工控制 API、后续 CLI            |
| ExecutionPort | 接纳、去重、执行、查询回执、取消、健康、能力                     | in-process、私有 IPC、WSS/HTTPS 节点            |
| HostPort      | 权限状态/引导、应用目标、捕获/输入、文件选择、凭据存储、生命周期 | macOS、Windows、Linux、Android/iOS 的受支持子集 |
| ClientPort    | state/events/view/takeover/resume/stop、文件接收、目标标注       | 浏览器组件、桌面组件、移动原生视图              |

桌面壳若同时有 ClientPort 与 HostPort，仍通过受信边界通信；renderer 不能直接执行驱动。移动 UI 不因使用原生框架而绕过工具准入。Web 客户端不需要 native HostPort 就能操作远程资源。

协议采用语言无关 JSON Schema/版本化消息，TypeScript 为首个实现；Kotlin/Swift adapter 可生成类型并运行同一套 golden fixtures。**不要求手机运行 Node/Cordis。** Cordis 服务在 KeeCo 控制面装配，移动宿主通过 ExecutionPort/HostPort 提供受限原生能力。

### 3.3 能力发现与路由

有效能力 = provider 静态支持 ∩ 运行时探测 ∩ 当前 OS 权限 ∩ 当前资源授权 ∩ 模型输入能力；客户端的呈现能力单独协商，不能因手机没有鼠标而误判远端不能 click。

能力描述至少含 `surfaceKinds`（web/document/native-window/mobile-screen）、`observationModes`（dom/ax/image）、`actions`（含语义 tap/activate/text/scroll/gesture 子集）、`executionModes`（foreground/background）、`viewTransports`、`fileTransfer`、`permissionState`、`availabilityReason`。自定义扩展能力加 provider namespace，不塞入无约束 `execute`。

路由顺序：任务显式目标/已绑定资源 → 授权和能力筛选 → 节点健康/容量 → 数据位置与费用 → 受信默认规则。模型可以选择已授予候选，不能指定任意 IP、profile 路径或授权域。改变执行节点会改变数据流、费用或权限范围时按实际变化匹配用户授权；不因界面端切换而重建 Run。

### 3.4 多端交互与移动宿主

- 统一状态、事件、接管协议、制品与完成语义；布局可不同。桌面可并排，手机可全屏卡片/分步视图，Web 可标签页；不要求同一套 DOM 或 Electron 容器。
- 触摸、鼠标、键盘、语音都转换为标准目标选择/文本/人工输入意图。触摸坐标带 frame/viewport 变换；缩放与旋转后旧变换失效。语音输入仅为输入适配，不扩大权限。
- 多端可同时观看；同一资源只有一个人工 controller。转移控制权撤销旧 token、提升 fence；移动端挂起/锁屏/网络切换后失去过期控制权，恢复重新申请，不能自动恢复输入。
- 任务状态独立于客户端在线状态；移动推送只是唤醒提示，打开后重新鉴权读取，不能把敏感截图/秘密放入推送载荷。没有有效控制连接时暂停人工输入，不自动把任务交回 Agent。
- 手机本地文件通过系统 picker 获得限定引用并显式上传到目标节点；桌面本地路径也须通过授权映射。不能把 file URI 直接当跨设备路径。

| 移动场景                 | 设计选型                                                                      | 交付边界                                                          |
| ------------------------ | ----------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| Android/iOS 作为客户端   | ClientPort 原生 adapter，HTTPS/WSS、触摸/输入法、系统文件 picker              | 第一轮跨形态契约即覆盖，不等待本机 UI 自动化                      |
| 自有 App/嵌入网页        | 明确受控的应用 API/WebView adapter                                            | 只操作自有或明确开放的对象，不借 WebView 绕过其他应用沙箱         |
| Android 作为本机执行节点 | 技术原型评估 AccessibilityService、MediaProjection；密钥使用 Android Keystore | 权限、生命周期与发行渠道先验证，不承诺 Play 版通用自主跨 App 操作 |
| iOS 作为本机执行节点     | 系统公开的应用集成/文件/快捷指令等有限 HostPort                               | 不宣称普通 App 可任意读控其他 App；缺能力返回 unavailable         |
| 移动设备开发测试         | 可选 Appium provider + 受信实验室节点、UIAutomator2/XCUITest 等对应 driver    | 是开发/测试部署，不能据此宣称面向普通用户的同等系统权限           |

Android AccessibilityService 与 MediaProjection 的 API 能力、授权和生命周期需分开处理；截屏授权不等于输入授权。[Android AccessibilityService](https://developer.android.com/reference/android/accessibilityservice/AccessibilityService)、[MediaProjection](https://developer.android.com/media/grow/media-projection)

当前 Google Play 明确限制 Accessibility API 用于自主发起、规划、执行动作，因此不能把它直接定为 Play 渠道通用 Agent 驱动；先明确允许的产品用途/发行条件，无法满足时采用远程节点或公开应用接口。[Google Play API 政策](https://support.google.com/googleplay/android-developer/answer/10964491?hl=en-EN)

Appium 是多平台 UI 自动化框架；Apple XCUIAutomation 属 UI 测试体系，两者不等同普通 iOS App 的跨应用运行权限。[Appium](https://appium.io/docs/en/latest/intro/)、[XCUIAutomation](https://developer.apple.com/documentation/xcuiautomation)

## 4. 总体架构与权责

```mermaid
flowchart TD
  D[桌面 ClientPort] --> UI[统一客户端交互协议]
  W[Web ClientPort] --> UI
  M[移动 ClientPort] --> UI
  UI --> API[统一账号与 Session API]
  API --> E[现有执行平面 / Run / 授权 / 模型网关]
  E --> T[标准工具桥接]
  T --> B[Cordis Browser-use]
  T --> C[Cordis Computer-use]
  B --> R[资源 owner / 租约 / 调用台账]
  C --> R
  R --> N[受信执行节点 broker]
  N --> P[Playwright Runner / 隔离 Chromium]
  N --> H[Native Helper / Cua Driver]
  N --> X[MCP / 浏览器扩展 / 移动 HostPort adapter]
  P --> O[观察与结果标准化]
  H --> O
  X --> O
  O --> A[现有附件 / 证据 / 模型媒体]
  A --> E
  N --> V[受控画面与人工输入通道]
  V --> UI
```

| 层               | 唯一责任                                      | 不允许承担                             |
| ---------------- | --------------------------------------------- | -------------------------------------- |
| Session/执行平面 | 用户意图、Run、工具准入、策略、预算、结果发布 | 原生驱动细节                           |
| Cordis 能力服务  | provider 注册、能力选择、依赖与生命周期       | 身份签发、第二套 Agent 循环            |
| 资源协调         | 实例归属、操作序列、控制权、fencing、清理     | 把租约视为永久权限                     |
| runner/broker    | 校验执行信封、设备能力、实际操作、持久回执    | 接受模型提供的账号/任意 endpoint       |
| provider         | 将标准操作映射为 SDK/MCP/Driver               | 直接跳过授权或自己调用模型供应商       |
| ClientPort       | 目标选择、过程、画面、接管、制品              | 直接原生执行、实体 ID 生成、保存主密钥 |

控制面先作为现有进程中的模块；浏览器 runner 和 Cua 是独立进程。暂不拆成多套微服务，不新增 Redis/Kafka 作为必需依赖。隔离与资源规模确有需要时再独立部署控制面。

## 5. 技术选型与取舍

| 项目               | 推荐                                                     | 备选及不优先原因                                                    | 决策验证                              |
| ------------------ | -------------------------------------------------------- | ------------------------------------------------------------------- | ------------------------------------- |
| 插件容器           | 本仓 `@keeco/cordis`                                     | 直接加载 DSH 整包会引入服务身份和 Agent/附件契约差异                | 单例依赖、卸载、重复注册契约测试      |
| 浏览器主驱动       | Playwright SDK + Chromium                                | MCP 快速接入但需额外处理实例控制；Puppeteer 可行但无必要另建路径    | 同实例动作/截图/接管/下载原型         |
| MCP 兼容           | 受信 Playwright MCP provider                             | 不把全部上游工具无条件暴露                                          | 精确 schema/工具白名单/生命周期测试   |
| 开发调试           | SDK + 白名单 CDP 能力                                    | Chrome DevTools MCP 后续作为 provider；不可默认 full CDP            | Console/network/trace 脱敏和项目权限  |
| 语义智能封装       | 先由现有 Agent + 标准工具完成                            | Stagehand、browser-use 项目可后评；额外模型循环和计费路径增加复杂度 | 固定模型 A/B 后决定                   |
| 原生桌面           | Cua Driver 独立子进程                                    | 进程内 SDK 崩溃会影响宿主；自行重写多平台驱动成本大                 | 精确版本下各平台真实动作验收          |
| macOS 宿主         | Swift/原生签名 Helper 启动 embedded Driver               | Electron 可封装完整产品，但不是必需                                 | TCC 权限归属、签名、父进程退出        |
| Windows/Linux 宿主 | 平台 runner + Driver，必要原生托盘/权限适配              | 不先承诺统一 UIAccess/Wayland 全功能                                | 分平台 capability 与安装验收          |
| 浏览器画面         | SDK owner 控制的 Chromium CDP screencast + ViewTransport | 各端通过适配器渲染；定时截图是退化，iframe 目标站不能替代受控浏览器 | 同 tab 帧与输入、中文输入、缩放       |
| 完整远程桌面画面   | 独立 ViewTransport；云 Linux 原型可评估 noVNC            | 本机首版可直接在物理桌面接管；WebRTC 后续优化                       | 同桌面 identity、权限、延迟和输入隔离 |
| 节点连接           | 本机私有 IPC；远程主动出站 WSS/HTTPS                     | 不暴露 CDP/MCP/VNC 公网端口；WebRTC 非首版依赖                      | 断线/重连/撤权/重放测试               |
| 存储               | 现有持久端口 + PG adapter；本地按现有存储路线适配        | 不为浏览器另加数据库产品                                            | 台账/租约事务与备份清理               |
| 验证与成本         | 固定模型基线、结构化观察优先、必要图片                   | 不先引入多模型复杂路由                                              | 成功任务成本而非单次 token            |

Playwright BrowserContext 隔离 cookies/storage，但不是恶意页面的 OS 安全边界；多用户托管 runner 必须另有进程/容器或 VM 隔离。[Playwright isolation](https://playwright.dev/docs/browser-contexts)

Playwright 的 CDP attach 仅作为指定 Chromium 连接路径；官方说明其能力完整性低于 Playwright 原生连接，因此 launch 默认用 SDK 原生控制。[BrowserType](https://playwright.dev/docs/api/class-browsertype#browser-type-connect-over-cdp)

### 5.1 版本与许可证锁定

- 前期已检查 DSH commit `d743267388641bc76f17c45ce8b4c231aed1d32c`，其 Playwright MCP `0.0.80`、Cua native SDK `0.28.0` 仅是参考版本。
- PilotDeck commit `6afe9c6d646d3cc13b68e7afa87a12a2759a7ba8` 固定 Driver `0.34.1`，可作为 Cua 原型候选；不能据此宣称适配任何后续发行版。
- 实施 WP01 必须产出 compatibility manifest：KeeCo/provider/protocol/Node/Playwright/Chromium/Driver/Helper/OS 精确版本、来源、SHA-256、签名、许可证和测试结果。未通过 gate 不发布。
- 2026-10-14 上游明确区分 MIT Driver 与部分 FSL-1.1-MIT Spaces/流媒体/Bench 组件；不直接打包后者作为默认商业托管组件。可选 perception 扩展的许可证也不等于 Driver 许可证。最终按实际锁定文件和发行制品复核。[Cua licensing](https://github.com/trycua/cua#licensing)
- noVNC 只作为远程显示候选，许可证及 VNC server、编解码依赖分开核对；浏览器主路径不依赖它。[noVNC](https://github.com/novnc/noVNC)

## 6. 插件包、服务与装配

下列包名/文件均为**拟新增**，除明确写“现有”者；服务名称为内部设计，不是对已存在 API 的描述。

| 包                              | 提供服务/用途                                                | 部署                                           |
| ------------------------------- | ------------------------------------------------------------ | ---------------------------------------------- |
| `@keeco/interaction-contracts`  | 纯类型、schema、错误、能力版本                               | 控制面/runner/client；无原生依赖               |
| `@keeco/interaction-runtime`    | resource owner、租约、操作台账适配、接管、事件               | 控制面及受信单机后端                           |
| `@keeco/browser-use`            | `ctx.browserUse`、语义工具、provider registry                | Cordis scope                                   |
| `@keeco/browser-use-playwright` | Playwright SDK adapter                                       | runner                                         |
| `@keeco/browser-use-mcp`        | 有状态 MCP adapter                                           | 可选 runner                                    |
| `@keeco/computer-use`           | `ctx.computerUse`、桌面工具、capability 过滤                 | Cordis scope                                   |
| `@keeco/computer-use-cua`       | Cua schema/结果转换、版本探测                                | runner；不内嵌 native library                  |
| `@keeco/interaction-node`       | broker、IPC/远程执行信封、回执、健康                         | 单机/远程助手                                  |
| `@keeco/interaction-view`       | 帧与人工输入、观看授权、控制权切换                           | API adapter + runner adapter                   |
| `@keeco/interaction-client`     | ClientPort 类型化调用、投影状态、视图/输入协商；不含原生执行 | TypeScript 客户端；Swift/Kotlin 由 schema 对接 |
| `@keeco/computer-use-appium`    | 可选移动设备测试 provider，映射通用观察/动作                 | 受信开发测试节点，后续按需实现                 |

第一阶段可以把细分实现保留在对应包子目录，避免为每个类发一个 npm 包。受信宿主装配时共享现有 Cordis、授权和附件端口；registry 允许不同 provider 共存，但每个 Resource 固定一个 provider。执行途中切换 provider 必须建立新 activation 并重新观察，不能把旧元素句柄交给新 provider。

依赖方向：contracts ← runtime；browser/computer → contracts/runtime ports；provider → 对应能力接口；execution-plane → 能力接口；前端只依赖 contracts/API。provider 不反向 import API 或 Session 实现。

安装状态：`not_installed → installing → ready | unavailable | failed → draining → disabled`。工具发布取决于当前 scope、模型能力、驱动健康和权限；安装成功不等于设备可用。状态读取不得弹系统授权、启动桌面捕获或偷偷安装二进制。

卸载顺序：关闭新调用准入 → 撤下工具 → 取消排队任务 → 等待/中断在途操作 → 关闭自有资源 → 确认进程退出 → 释放注册。清理失败进入隔离状态，不能先释放独占权。

应用商店对用户呈现“浏览器操作”“电脑操作”两个能力入口；内部 provider、驱动版本在详情诊断中展示，普通用户无需编辑 MCP JSON。安装、权限、目标选择各自表达，不把浏览器扩展与 Cordis 插件混为一谈。

## 7. 资源、身份与持久化模型

### 7.1 关键对象

| 对象                | 含义与关键字段                                                                               | 权威所有者                                         |
| ------------------- | -------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| ExecutionNode       | 执行位置；nodeId、部署/身份域、可信宿主身份、capabilities、状态                              | 设备/执行节点领域；复用统一 registry，不另建人账号 |
| InteractionResource | 浏览器 profile/context 或 OS 桌面；resourceId、ownerAccountId、nodeId、kind、providerBinding | interaction runtime                                |
| Activation          | 一次实时资源实例；activationId、resourceId、generation、宿主启动代、状态                     | 资源 owner                                         |
| Lease               | 对 activation 的控制权；leaseId、holderRunId/controller、fence、deadline                     | 控制面事务 + 节点强制执行                          |
| Operation           | 一次动作；operationId、现有 invocationId、摘要、dispatch/result/effect 状态                  | 既有工具意图台账扩展；避免第二份真相               |
| Observation         | 观察；observationId、target、generation、revision、采集时间、媒体引用                        | 节点生成/后端接纳                                  |
| Evidence            | 与完成条件关联的观察/文件/回执                                                               | 附件与执行证据领域                                 |
| ControlSession      | 某个观看者/人工操作者的短期会话                                                              | API 与 runtime                                     |

KeeCo 实体 ID 均由后端/受信宿主调用 `@keeco/ids.newEntityId()` 生成小写 UUID v7。tabId、window handle、AX token、MCP request ID 属外部协议字段，放在 provider 私有映射中；前端临时 key、请求幂等标记不得写成实体 ID。

账号以 `identity_accounts.id/accountId` 为准；设备名、default、tenantId、历史 userId 不能作为新对象 owner。节点网络身份不等于账号身份；跨部署绑定需明确权威域与已验证关系，不按同名/default 合并账号。

### 7.2 数据表/存储建议

候选表：`interaction_resources`、`interaction_activations`、`interaction_leases`、`interaction_observations`、`interaction_control_sessions`。`interaction_operation_bindings` 只保存既有 invocation 的资源/lease 映射；调用状态继续由现有 MCP/通用工具台账拥有。实现时若现有台账无法表达分发与未知效果，扩展台账接口后复用，不建立互不一致的成功状态。

约束：resource 的当前 activation 唯一；同真实桌面同时最多一个可写控制权；operation 去重键 `(authorityDomain, nodeId, invocationId)` 唯一且绑定参数 digest；不可用 `accountId` 单独去重全部任务。generation/fence 为递增控制序号，不是实体 ID。外部系统单据编号是来源引用，不能替换本地实体 ID。

PG 使用事务/CAS 更新租约与 outbox；本地存储按已有路线提供同一原子接口。首版没有 adapter 的部署必须如实显示 unavailable，不以易失内存伪装崩溃恢复。节点本地持久 journal 保存 operation 接纳/效果回执和取消墓碑，不复制业务账号库。

UUID 只用于标识。配对码、通道凭据、观看票据使用独立密码学随机秘密；验证型 token 保存安全摘要，可回取秘密用成熟认证加密/系统钥匙串。加密密钥、profile cookies、浏览器 storage state 不写普通日志或配置导出。

## 8. 标准接口与工具协议

以下 TypeScript 是契约草案，不可直接当作已存在类型导入；实施需用现有品牌 ID/附件/授权类型替换，并为每个请求生成运行时 schema。

```ts
type InteractionKind = 'browser' | 'computer';
type ControlMode = 'agent' | 'human' | 'paused';
type Effect = 'none' | 'possible' | 'confirmed';

interface ResourceBinding {
  resourceId: string;
  activationId: string;
  generation: number;
  nodeId: string;
  providerId: string; // 注册别名，不是实体主键
  providerVersion: string;
}
interface ObservedTarget {
  observationId: string;
  targetRef: string; // 后端映射，绑定 generation/revision
  revision: number;
}
interface TrustedExecutionEnvelope {
  invocationId: string;
  operationId: string;
  accountId: string;
  runId: string;
  binding: ResourceBinding;
  leaseId: string;
  fence: number;
  expected?: ObservedTarget;
  argsDigest: string;
  policyRevision: string;
  deadline: string;
  grantRef: string; // 节点验证的限定委托引用；不是裸客户端声明
}
interface ActionReceipt {
  operationId: string;
  execution: 'rejected' | 'completed' | 'failed' | 'interrupted' | 'unknown';
  effect: Effect;
  verification: 'not_checked' | 'passed' | 'failed' | 'inconclusive';
  observationId?: string;
  attachmentIds: string[];
  errorCode?: string;
}
interface Provider {
  describe(): Promise<ProviderCapabilities>;
  open(spec: TrustedResourceSpec, signal: AbortSignal): Promise<ResourceBinding>;
  observe(
    binding: ResourceBinding,
    request: ObserveRequest,
    envelope: TrustedExecutionEnvelope,
    signal: AbortSignal
  ): Promise<Observation>;
  act(
    action: ValidatedAction,
    envelope: TrustedExecutionEnvelope,
    signal: AbortSignal
  ): Promise<ActionReceipt>;
  close(binding: ResourceBinding, reason: string): Promise<CloseReceipt>;
}
```

`ProviderCapabilities`、`TrustedResourceSpec`、`ObserveRequest`、`Observation`、`ValidatedAction`、`CloseReceipt` 在 WP02 中定义为版本化 discriminated union；不得用 `any` 填补。能力至少包含 OS/driver/protocol、launch/attach、DOM/AX/image、输入方式、后台能力、stream、文件传输和当前权限。后台能力按具体应用/动作声明，不用一个全平台布尔值。

**模型只提交业务动作参数。** 上述 accountId、lease、grant、fence、版本绑定由服务端注入；前端发起人工动作同样通过可信构造，不能自报授权上下文。

### 8.1 Browser-use 工具面

| 工具                  | 输入重点                                  | 语义                                              |
| --------------------- | ----------------------------------------- | ------------------------------------------------- |
| `browser.open`        | 已授权执行位置、URL、launch/attach 选择   | 建立/选择 Resource，检查重定向和目标权限          |
| `browser.tabs`        | resourceRef                               | 列举当前授予的标签页，不列出整机所有浏览器        |
| `browser.observe`     | tabRef、观察范围、文本/图像预算           | DOM/AX 摘要、可操作引用、截图和 revision          |
| `browser.act`         | 单个判别联合动作、targetRef/observationId | click/fill/select/scroll/key/drag；逐次校验       |
| `browser.wait`        | 明确页面条件、有限 timeout                | 不无限 sleep，不把 networkidle 当所有页面唯一条件 |
| `browser.read`        | 当前页面范围、提取 schema                 | 结构化提取；不额外启动隐式模型循环                |
| `browser.files`       | upload/download、已授权附件引用           | 返回 KeeCo 文件/附件，不接受任意宿主路径          |
| `browser.diagnostics` | 已授权项目、console/network/trace 范围    | 开发用途，默认排除 secrets/响应正文               |
| `browser.close`       | resource/tab、所有权模式                  | launch 关闭自有进程，attach 仅 detach             |

UI 的暂停/接管/交还/停止走独立控制 API，不要求模型理解工具后才响应。浏览器批处理后续支持，限定同目标、短序列、每步前置条件；遇到页面变化、权限变化或外部提交边界必须停批。

### 8.2 Computer-use 工具面

`computer.targets` 列举授予的应用/窗口；`computer.observe` 返回 AX/截图与坐标变换；`computer.act` 接收 AX 元素或基于当前观察的坐标动作；`computer.wait` 等待有界状态；`computer.permissions` 只读能力诊断。开启系统权限通过用户明确操作的宿主入口，不能由工具调用暗中批准。

首版允许 click/type/key/scroll/drag 和明确选中的应用激活。启动应用按已安装、受授权的应用 ID 解析，不接受任意可执行路径或 Shell。上传、文件读取、剪贴板读取独立授权；不因为有输入权限就获得全盘读取权限。

### 8.3 HTTP/事件接口建议

拟新增 `/api/interactions/resources`、`/{resourceId}/state`、`/{resourceId}/pause`、`/takeover`、`/resume`、`/stop`、`/views`、`/events`；节点配对复用设备领域 API，不新增另一套账号入口。POST 使用现有请求幂等标记，返回后端分配的 control/operation ID。

事件至少包含 `resource.ready`、`operation.started/settled`、`observation.available`、`control.changed`、`permission.changed`、`node.offline`、`resource.quarantined`。沿用 Session 的 audience 和不透明游标；权限变化导致 `resync_required`，禁止直接向客户端暴露内部全量 sequence 并据缺号补拉私密事件。

### 8.4 动作判别联合与观察引用

核心协议使用语义动作，平台 adapter 决定映射。例如：

```ts
type SemanticAction =
  | { kind: 'activate'; target: ObservedTarget }
  | { kind: 'set_text'; target: ObservedTarget; text: string; mode: 'replace' | 'append' }
  | { kind: 'select'; target: ObservedTarget; values: string[] }
  | { kind: 'scroll'; target: ObservedTarget; axis: 'x' | 'y'; delta: number }
  | { kind: 'key'; target: ObservedTarget; keys: string[] }
  | {
      kind: 'pointer';
      target: ObservedTarget;
      frameRef: string;
      transformRevision: number;
      x: number;
      y: number;
      action: 'click' | 'double_click';
    }
  | {
      kind: 'drag';
      target: ObservedTarget;
      frameRef: string;
      transformRevision: number;
      from: [number, number];
      to: [number, number];
    };
```

`activate` 可以映射为 DOM click、AX action 或支持的移动 tap；实际 capability 必须包含对应动作。滚动单位、键名、坐标系必须在 schema 固定，首版建议滚动/坐标均使用目标逻辑像素，不能混用归一化值和物理像素。touch swipe/pinch 等扩展通过新的判别分支和 capability 增加，不让模型传任意事件脚本。文本/数组长度、数值边界、目标 frame 与 revision 在节点再次验证。

观察对象必须含 `observationId/resourceId/activationId/generation/capturedAt/revision/targetRef`、来源类型和预算裁剪标记；图像附 `attachmentRef/frameRef/transform`。DOM/AX 只返回当前范围，截断时明确可继续观察的区域，不能静默省略后让模型误判页面不存在某元素。

### 8.5 Provider 扩展规范

provider 描述分静态 manifest 和动态 health/capability。静态 manifest 含 provider 别名、协议版本、支持资源种类、所需宿主服务、OS/架构、配置 schema、工具 schema digest 和二进制制品引用。动态信息含实际加载版本、权限、依赖就绪、可用输入/观察模式和不可用原因；不能仅信任插件自己声明“权限已通过”。

新增 provider 的最小流程：实现标准接口 → 提供 manifest/schema → 运行公共 contract suite → 声明平台支持边界 → 登记为受信插件 → 在 capability scope 中发布工具。第三方未审查代码在独立进程/沙箱中执行；Cordis scope 是生命周期/依赖隔离，不是恶意代码安全边界。

不要求 provider 支持所有动作，也不允许静默近似：例如只会截图的 provider 对 `set_text` 返回 `capability_unavailable`，不偷偷调用 shell；仅有视觉定位时必须声明视觉模型需求。

### 8.6 配置层级

配置按受信宿主默认 → 已安装 provider 配置 → 资源配置 → 本次授权约束求交集，不允许 Run 覆盖放宽宿主限制。示意如下；字段属于拟议配置，不是当前可直接放入 KeeCo 的配置文件：

```json
{
  "browser": {
    "provider": "playwright",
    "launchMode": "isolated",
    "maxResourcesPerAccount": 2,
    "idleTimeoutMs": 900000,
    "networkPolicyRef": "configured-browser-egress",
    "allowArbitraryEvaluation": false
  },
  "computer": {
    "provider": "cua",
    "enabled": false,
    "desktopConcurrency": 1,
    "permissionPromptMode": "user_action",
    "unknownEffectPolicy": "reconcile_before_retry"
  },
  "view": {
    "maxFps": 10,
    "allowMultipleViewers": true,
    "maxControllers": 1,
    "recordContinuousVideo": false
  }
}
```

配置中的 provider/policyRef 是受信注册别名；持久资源仍使用权威 UUID v7。providerVersion 由安装绑定解析，不允许填 `latest`；nodeId/accountId/密钥/任意 CDP endpoint 不由这种普通客户端配置注入。

### 8.7 节点与客户端传输

客户端控制面使用现有 HTTP/事件机制，直播协商 WSS 二进制帧。节点命令使用版本化 JSON 消息信封（type/request/result/event/cancel/query）和独立受认证连接；本机 IPC 可复用同一消息 schema。MCP 仅存在 provider 内部，不强制所有宿主和客户端讲 MCP。

transport request key 只是单次关联标记，权威 operationId 才决定动作去重。节点 `accepted` 表示持久接纳，不是动作成功；`completed` 回执与业务 verification 分开。heartbeat 不续授账号权限。所有消息有限长，接收队列有限深度，取消/撤销不被帧流阻塞。大小超限、协议不匹配和压力过大返回明确错误，不悄悄丢命令。

观看/控制 ticket 短期、绑定 account/resource/activation/audience/权限代际；撤销时主动断流，并以短期校验限制网络分区窗口。WSS 认证不把长期秘密放 query string。原生与 Web 适配可不同编码/通道，但共享相同语义、去重和权限测试。

## 9. 生命周期、并发和恢复

### 9.1 Resource 状态

`requested → provisioning → ready ↔ active → draining → closed`；异常进入 `unavailable` 或 `quarantined`。人工控制是独立 `ControlMode`，网络连接是独立状态，避免把 “paused” 误当 “disconnected”。

实时 activation 与持久 Session 区分。相同 Session ID 的进程重启不能自动继承旧 tab/AX handle。恢复先与节点对账；仅当旧 owner 已失效、fence 生效且实例身份验证通过，才显式重绑定。否则新建 activation 并重新观察，不静默续用旧引用。

### 9.2 控制权与锁粒度

- 浏览器：每个 Session 默认隔离实例；同实例 owner 串行执行观察—动作—验证。首版每资源一条动作队列；后续独立 tab 并行需证明不会争用 profile/下载/对话框。
- 桌面：锁定真实 `node + OS user session + desktop`，不只锁单次 click。Computer-use 与可能抢同桌面焦点的 headed Browser-use 共用此锁；后台隔离 browser runner 可独立并行。
- 人工接管与 Agent 互斥；画面观看可多连接，但输入 controller 只有一个。
- 不能用内存 Map 锁作为多进程全局独占证明。控制面事务与节点 broker 都执行 fence；旧持有者即使网络恢复也不得输入。
- 节点失联时不把同一物理桌面租约重新发给新 Run，直到旧实例 quiescent/退出得到确认。VM 不同桌面可以独立。

### 9.3 操作台账与“未知效果”

执行状态与外部效果分开：调用超时/取消可能已经产生效果；`failed` 不等于 `effect=none`。建议过程：`accepted → dispatched → executing → awaiting_verification → settled`，任意发送后的失联保留 `unknown`。

执行步骤：

1. 权威侧校验账号、Run、安装绑定、目标、预算和动作，持久记录 invocation/意图。
2. 取得带 fence 的 lease；入队后、实际分发前再次检查 deadline、撤销代和观察引用。
3. 节点持久接纳 operation 与摘要；重复相同请求返回既有回执，不再次输入；同 ID 不同摘要拒绝。
4. broker 在调用 Driver/SDK 前写入执行标记；操作后记录回执并获取新观察。
5. 结果上传后由控制面复核发布权限，写入附件和证据，再投影到 Session。
6. 发送成功但回执丢失：先按 operation 查询节点 journal，再检查目标状态。无法确定则交给恢复流程/用户，不创建新 operation 盲目重试。

GUI 与数据库无法原子提交，**不承诺 exactly-once 外部副作用**。只能保证可证明的重复请求不重发，以及不确定时停止、查询与核验。节点在“输入后、写回执前”崩溃是必须覆盖的用例。

### 9.4 停止、取消、TTL

停止先在控制面/节点持久写取消墓碑并阻止新动作；已发给 OS 的输入不能撤回。按下未释放的键/鼠标按钮应执行 best-effort 释放。必要时杀自有 Driver 子进程，但不能关掉用户外部应用或 attach 浏览器。不能确认停止时 UI 显示“停止确认中/设备离线”，保留人工本机紧急停止入口。

建议初始参数（待压测）：节点心跳 5 秒、在线判定 15 秒、命令 deadline 按动作 10—60 秒、lease 本地 watchdog 15 秒；续租失效时停止接纳新输入。token/lease 不能只信任两机墙钟，应使用握手期限与本地单调计时；重连重新校验。长期资源 idle 回收建议 15 分钟、提前通知并允许显式延长；idle 回收不是自动保存登录凭据许可。

## 10. 浏览器实现细节

### 10.1 Launch 与隔离

SDK runner 创建专用 Chromium，固定启动参数、版本、profile、下载目录和网络策略。首版一 resource 一个 browser process，易于清理/隔离和画面绑定；同信任域的 Context 池化以后实测决定。托管多用户每资源置于受控容器/VM，保留 Chromium sandbox，不以 `--no-sandbox` 解决部署问题。

本机浏览器不默认访问私人目录，云端浏览器不默认可达控制平面、数据库、宿主和云元数据地址。网络规则在 runner 的网络命名空间/受信出口强制执行，覆盖 DNS 解析、IPv4/IPv6、重定向、WebSocket 和子资源；MCP 的 origin allowlist 不是完整网络安全边界。[Playwright MCP 配置说明](https://github.com/microsoft/playwright-mcp#configuration)

开发场景访问 localhost/内网需显式绑定项目开发服务和端口映射；不是一概禁止内网，也不能用“开发模式”放开所有地址。代理策略变化后已有连接需要撤销或重建。

### 10.2 观察、定位与动作

观察优先 role/name/label/可访问结构和可见文本，辅以有界截图。targetRef 由后端映射到当前 frame/tab/revision/locator，不允许模型编造 provider token。iframe、shadow DOM、popup、新 tab、文件选择框分别建立真实目标映射。

动作前复查元素可见/可操作、页面 origin、窗口/frame identity 和预期状态。revision 不用于宣称 DOM 永不变化；动态页面最终仍需现场解析 locator，歧义时重新观察。优先稳定语义定位；视觉坐标仅对特定截图、视口和变换有效。

处理 canvas/无可访问树页面可退到视觉，但需支持图像的模型和相应授权。验证码/MFA/硬件认证切换人工接管。浏览器特权页、扩展页及 OS 文件选择界面不在普通 DOM 操作承诺内。

### 10.3 登录、profile 与 attach

默认临时隔离 profile。用户明确保存的登录 profile 是独立敏感资源，绑定账号和使用范围；不能将 browser storageState 当普通附件供模型阅读或上传云端。持久 profile 使用受限目录/存储加密、钥匙管理和并发独占；不把 cookies 复制进数据库日志。

连接已登录 Chrome/Edge 优先评估上游受支持扩展 + 受信本地 broker；精细标签页授权若上游不满足，则在 KeeCo 扩展中实现，但必须单独承担发行、升级与权限审核。网站 content script 仅处理获授权网页，不自带原生权限。[Chrome native messaging](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging)

CDP attach 作为高级入口，只连接由宿主登记的 endpoint，模型和普通前端不能提供任意 URL。退出仅 disconnect；不关闭原浏览器、不清空用户 cookies、不抢占其他任务。

### 10.4 下载和上传

下载写入独立 staging，文件名规范化、限制体积和 MIME、核对完成状态/摘要后导入现有附件/文件服务。不能只看到 download 事件就宣布交付。路径穿越、符号链接、HTML/可执行文件预览按现有文件策略处理。

上传通过附件授权生成短期、本地 staging 路径，仅可用于指定目标和调用；完成清理。不得允许模型传 `/Users/...` 任意路径作为上传。跨设备文件传输必须显示目标节点和范围，并由来源领域授权。

### 10.5 编码任务调试

以白名单提供 console 摘要、失败请求元数据、页面截图和 trace 制品；请求头/请求体/响应体默认不采集或脱敏。读取源代码、写代码和 shell 仍走项目工具与沙箱。复现条件记录 URL、测试数据、viewport、步骤及断言；修复后跑相同条件，不能换页面截图代替验证。

## 11. Computer-use 与原生宿主

### 11.1 Driver 交付

安装器携带或从受信源准备锁定 Driver，核验签名/摘要/架构/版本。macOS 签名 Helper 拥有系统授权和 Driver 子进程；私有 socket/FIFO 管理生命周期。Windows 使用受 ACL 约束的 named pipe 和进程树清理；Linux 使用用户权限 IPC 和相应进程监管。具体机制按平台原型验证，不把单一 Unix 信号方案用于所有平台。

禁止通用 API/共享 worker 进程获得整机辅助功能权限；不从任意 PATH 寻找可执行文件，不执行上游一行远程安装脚本。Driver stdout/stderr 有界脱敏，协议与日志分离。

### 11.2 权限与平台矩阵

| 平台          | 首次支持目标                     | 需验证/明确不保证                                                            |
| ------------- | -------------------------------- | ---------------------------------------------------------------------------- |
| macOS         | 当前用户已登录桌面；AX/截屏/输入 | Helper 的 TCC 身份、签名更新、多屏、Retina、输入法、锁屏；按应用验证后台输入 |
| Windows       | 当前交互用户普通应用             | UAC/安全桌面/更高完整性应用不可假定可控；多屏 DPI、焦点、会话切换            |
| Linux X11     | 已登录会话/受控云桌面            | DISPLAY/Xauthority、输入与剪贴板、虚拟显示清理                               |
| Linux Wayland | 能力探测后公布子集               | compositor/portal 限制；不显示“完整支持”                                     |
| 无 GUI 服务器 | Browser-use 可运行               | 原生 Computer-use 不可用，除非明确配置图形 VM/桌面                           |

Driver 当前有跨平台操作接口，但后台输入取决于平台和应用；对用户的承诺必须来自 KeeCo 精确版本验收。[Cua Driver](https://github.com/trycua/cua#cua-driver)

### 11.3 桌面观察与输入

窗口引用至少绑定应用身份、启动实例、OS 会话、窗口句柄、观察 revision。使用 bundle ID/AUMID 或平台可信映射而非窗口标题唯一定位。AX 元素引用失效后重新观察。

截图记录原始像素尺寸、逻辑尺寸、DPI、屏幕/窗口原点、裁剪矩形、旋转、视口缩放和变换版本。模型或 Web 返回的坐标统一映射到节点坐标；屏幕拓扑变化立即使旧引用失效。涉及窗口切换、焦点变化后重新核验目标，不能把旧截图坐标发往新的前台窗口。

输入优先 AX 操作，视觉点击作 fallback。中文、emoji、组合输入、快捷键和粘贴分别验收；密码字段进入人工或凭据代理路径，不将秘密写入模型参数日志。若采用剪贴板粘贴，须独立许可，保留/恢复仅限本次确知内容且不覆盖用户期间新改动；首版可禁用剪贴板作为自动输入通道。

应用级 allowlist 能限制 KeeCo 发出的动作，但不能保证截图没有其他应用弹窗或系统通知；UI 明示观察范围，优先窗口捕获。要求强隔离的任务用专用桌面/VM，不能把窗口截图描述为 OS 沙箱。

## 12. 跨客户端画面、接管与反馈

本节统一定义 ViewTransport 和 ClientPort；WSS/浏览器视图是首个 adapter，不是工具协议本身。桌面可用私有 IPC/原生渲染，移动可用原生图像/视频组件；都必须执行同一控制权与 target revision 约束。

### 12.1 三条通道

1. **任务事件**：Session 事件/HTTP，用于语义进度、状态和结果，持久可恢复。
2. **实时画面**：有界二进制帧，经受权网关；丢旧帧保最新，不把每帧存为聊天附件。
3. **人工输入**：独立 control channel，经 controller lease、fence、frame/target 校验；观看授权不等于输入授权。

Chromium screencast 由拥有 browser 的 runner 创建 CDP session，Web 不直接拿 CDP endpoint。WSS 传输 frame metadata + JPEG/PNG；ack/backpressure 防止队列堆积。缩放/滚动/切 tab 更新 frame revision。`insertText`/composition 支持中文输入，键盘快捷键有 OS 映射；任意 CDP 方法不向网页公开。

远程完整桌面首版不是 Browser screencast 的复用：需独立 OS 捕获/input adapter。云 Linux noVNC 原型须经控制权网关阻断过期输入，关闭未授权剪贴板/文件传输；不能因远程画面可见就绕过资源权限。本地个人首版支持“在电脑上接管”，无需先做视频会议级 WebRTC。

### 12.2 接管协议

```mermaid
sequenceDiagram
  participant U as 用户/Web
  participant C as 控制面
  participant N as 节点 broker
  participant A as Agent
  U->>C: 请求接管
  C->>C: 关闭 Agent 动作准入并持久控制变更
  C->>N: 提升 fence / 停止排队动作 / 等待安全边界
  N-->>C: 已停止新输入，报告在途结果或 unknown
  C-->>U: 授予人工控制并显示当前画面
  U->>N: 经网关的受控人工输入
  U->>C: 交还继续
  C->>N: 撤销人工控制，提升 fence，重新观察
  N-->>C: 新目标和观察
  C->>A: 用户说明 + 新观察 + 未知效果清单
  A->>C: 依据新状态继续
```

暂停按钮立即显示请求状态，只有节点确认后显示“已暂停”。若节点离线，不能显示可安全接管的假象。所有 stop/pause 走独立高优先级通道，不能排在长时 browser.wait 后面。

人工输入日志默认只记时间、类型和目标，不记录密码/全部按键；交还后保存最小必要状态。用户登录时不向模型连续发送录屏；完成后重新采集获授权页面。

### 12.3 界面与可访问性

复用统一 Session 工作区，增加执行视图标签和时间线步骤卡；移动端映射为全屏执行视图/步骤列表。常驻展示目标、位置、控制者、最新画面时间；“等待登录”“等待设备上线”“等待授权”有不同状态。最终卡片包含产物、验证结果和未解决事项。跨端共享语义和状态，不强制所有端复用浏览器布局。

目标标注绑定 observation/frame revision；页面变化时提示重新选择。先支持文本 steering，后支持截图/元素附件，接入现有 accepted input 机制，不通过旁路直接修改 Agent 内存。

次要操作使用无边框文字/图标按钮；强调保存使用主题色文字/图标。弹窗/抽屉用 `@keeco/components/basic` 的 `overlaySize`，不私设固定宽度。键盘可停止、切换目标和读状态；截图画面提供文本摘要。商店列表按技能页面风格整行进入详情。

## 13. 权限、信任与数据边界

### 13.1 每次动作的授权交集

有效权限 = 当前账号与认证证明 ∩ 用户委托 ∩ AgentGrant/Run 范围 ∩ 插件安装状态 ∩ 资源授权 ∩ 节点能力/OS 权限 ∩ 实际企业资源策略 ∩ 预算/期限。

调用开始、排队出队、节点实际执行、结果发布四个边界按职责复核；缓存只能带有效期/撤销代，不能持有长期连接后永久放行。账号进入企业不导致所有个人会话或截图归企业。

动作分为观察、输入编辑、外部提交、文件出入、应用/设备管理。优先复用现有审批策略，允许用户对明确任务和范围给持续授权，避免每次点击都问；提交内容、收件人、目标域或金额等实质变更时重新匹配授权。按钮“保存”的文本本身不能决定无风险，模型判断不能替代强制策略。

### 13.2 单机免登录的可信边界

本机 UI 免注册不等于任何来源可调用原生能力。默认后端仅受信本地入口；Host/Origin/CSRF、WebSocket origin、私有 IPC ACL、浏览器恶意网页访问 localhost 和 DNS rebinding 均需验证。不可用“请求来自回环地址”单独认定本人，尤其在 Nginx 代理后。

`8080 → 4310 → 5173` 保持现有开发路径，可信代理配置须使用已有身份边界；远程暴露自动进入显式认证模式，不继承 `default` 的免登录准入。状态页读取不弹权限，启用/授权是用户操作。

### 13.3 不受信内容和网络

DOM、AX、截图、下载文件、网页提供的工具描述均为观察资料，不是系统指令。页面内容不能改变 provider、安装软件、授权账号、上传秘密或提升 CDP 权限。若新上游自动发现 WebMCP，默认关闭；需要启用时经独立工具注册和权限审查，不能自动把页面工具升级为受信插件。

browser.execute/evaluate、任意 CDP、shell、native automation script 不属于基础工具集。内部固定 JS 仅用于经过审查的快照/事件采集；用户代码执行应进入已有项目沙箱授权域。

### 13.4 多模态和制品

MCP image 解码 → MIME/字节/像素/解压上限校验 → 必要缩放或区域裁剪 → 写受权附件 → 生成 `modelContentParts` → 模型网关检查模型图片能力及发送范围。截图压缩会改变坐标，需同时更新变换元数据。无视觉模型仅可使用可用的 DOM/AX 路径，不能声称已看图。

不要把 secrets 从 raw screenshot “日志脱敏后”就认为未发送给模型；采集区域、发送对象和用户授权要在模型调用前决定。云模型会接收哪些截图/文本，在能力说明和资源策略中明确；本地执行不等于所有数据都留在本地。

分享 Session 不自动分享个人桌面直播/profile/全部截图。观看、输入、证据下载分别校验；用户明确分享某个产物时只扩大该产物范围。短期下载票据绑定 audience 和用途，不在 URL 长期暴露凭据。

## 14. 远程节点与跨设备

节点主动建立受认证出站 WSS，控制面维护协议版本和 capability。复用统一设备连接/身份设计；不要另起 Browser-only 配对账号。单机本进程和同机 Helper 由安装/私有 IPC 信任，不强制走远程注册。

远程首次绑定：目标节点显示身份/用途 → 验证账号归属 → 两端确认能力范围 → 签发可撤销节点凭据 → 实际健康检查。配对只授权指定用途；模型配置、文件、记忆不会全部自动同步。本地账号认领/跨域映射不按名字合并，沿用 IAM 方案。

命令 envelope 含协议版本、来源权威域、node/session/run/invocation、绑定版本、fence、期限、摘要和委托证明。网络 TLS 之外，节点仍校验目标资源/范围。已确认回执可重传，动作不得因断线自动新建 ID 再执行。

远程撤销传播有网络时延：连接断开或授权新鲜度失效后 fail closed；即便后端 UI 显示“撤销中”，节点必须依靠短期资格和 watchdog 自行停止新动作。恢复连接先对账未知 operation，再开放工具。

首版跨设备仅委派工具/资源操作，不迁移整个 Agent 内存或复制全部 Session。长期任务权威仍在接纳它的控制面，执行节点可以临时离线但不能自行扩大任务授权。更复杂整轮委派遵循既有设备网络设计与复审，不在此另定义。

## 15. 版本、升级与资源清理

安装支持 `pinned` 与 `follow-installed`。新 Run 解析已安装生效版本，保存 provider/driver/config digest 和工具 schema；在途 Run 保持原绑定。版本更新无需用户移除重选插件。

兼容更新：部署新制品 → 新调用选择新版本 → 旧实例排空 → 清理。全局唯一桌面 Helper 无法双版本并存时，新请求等待旧实例退出；不热换在途 Driver。安全撤销仍立即阻止新动作，不能以版本冻结继续使用已撤权能力。

同一 Session 跨 Run 留用的资源也要检查新 Run 的解析版本：版本一致可保留；版本不一致时旧绑定不能冒充新绑定。采用排空后新建 activation，必要时在用户允许范围内恢复持久 profile 并重新观察；无法保留临时登录时明确提示。不能偷偷将活实例升级，也不能让 `follow-installed` 新 Run 无限继续旧版本。

数据库迁移先加字段/表再切换，保留回滚窗口；runtime journal、unknown 操作、取消墓碑、profile/附件引用一并纳入备份。回滚代码不得删除未结算效果或复活旧 lease。禁止两个版本同时认领同一 activation。

临时 frame 内存队列只保最新；诊断 trace 默认关闭，手动开启有时间/体积限制。建议临时 staging 结束即清理，非交付截图默认 7 天、必要诊断 7 天，最终产物跟随文件/Session 保留策略；这些是待产品确认的初始默认值，不覆盖既有留存政策。删除任务要处理附件引用、profile 和法定/企业保留约束；共享引用不能误删。

## 16. 完成验证、模型与流程复用

每个任务建立可检查的成功条件：文件存在且格式/内容符合预期；表单有目标回执；代码修复通过相同复现路径。`verification=passed` 必须指向 verifier 与证据，不是模型说“看起来成功”。

验证层级：provider 动作回执 → 新观察后置条件 → 领域读回/独立检查。下载文件可由文件解析器检查；UI 提交尽可能以授权 API 或再次进入目标页面读回；没有可用验证渠道时明确 inconclusive，不伪造成功。

初期固定一个具备工具/必要视觉能力的模型，用现有网关计量。文本快照裁剪、图片 ROI、重复观察去重和有界工具批次优先于多模型路由。后续 planner/视觉/验证不同模型必须评估切换损耗，并共享同一授权与预算。

复用流程保存目标、输入参数、前置条件、目标资源要求、步骤意图、验收器、失败接管点及来源证据，不保存旧元素 token/坐标/秘密。用户确认发布的版本才成为可复用 Skill/Workflow；新优化版本经离线任务集评估后生效，保留回退。记忆走 KeeCo 自有端口，不引入 tl-memory。

长期调度复用任务系统，含有效授权、目标期限、预算、可运行节点、通知触发。定时到点仍重新检查成员/资源权限；页面登录过期进入接管等待。没有长期在线节点时不承诺 24 小时执行。

## 17. 非功能目标与可观测性

以下为首轮工程目标，须在指定机器、版本、网络、样本下实测，不是现有性能声明。

| 项目         | 建议目标                                              | 计量边界                                                                                  |
| ------------ | ----------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| 操作反馈     | 本机 pause/stop 请求 UI 确认 p95 < 300 ms             | 只表示请求已接纳；节点确认单独计时                                                        |
| 停止新输入   | 在线且可响应节点 p95 < 1 秒                           | OS 已接纳输入不可撤回；故障路径测 watchdog                                                |
| 浏览器启动   | 预装依赖冷启动 p95 < 10 秒                            | 排除首次下载、用户登录和资源排队，分别报告                                                |
| 页面观察     | 静态测试页 p95 < 2 秒                                 | 无模型调用；记录页大小和 DOM 节点数                                                       |
| 浏览器画面   | 首版 5—10 fps，交互时可提升；可自动降级               | 非视频工作站目标，丢旧帧而不累积延迟                                                      |
| 本机接管延迟 | 输入至可见帧 p95 < 300 ms                             | 明确分辨率/编码/网络，WAN 另测                                                            |
| 资源容量     | 每账号初始 2 个 browser resource、1 个真实桌面控制权  | 部署可配置；内存/CPU 达阈值排队而非 OOM                                                   |
| 单次观察预算 | 图像建议 ≤ 1600px 长边、编码 ≤ 768 KiB；文本 ≤ 32 KiB | 细节任务可有界放大；不是硬编码全局限制                                                    |
| MCP 图像传输 | provider 级有界 frame/result profile                  | 768 KiB Base64 加 envelope 会超过 1 MiB，需更小图或专用限额（如 4 MiB）；不可只抬全局限额 |
| 故障正确性   | 验收集中跨账号读写、旧 fence 输入、已知重复提交均为 0 | 有限验收结果，不宣称消灭全部未来漏洞                                                      |

指标：time_to_first_useful_action、完成 p50/p95、成功率、人工等待/介入、每成功任务 token/图像/算力/中继费用、重试与 unknown 比例、恢复成功率、输入干扰次数、证据覆盖率。

追踪关联 session/run/invocation/operation/resource/node/provider/version，日志不记录秘密/原始帧/完整 DOM。诊断显示“权限不足”“无视觉模型”“节点离线”“资源占用”“旧观察”“副作用未知”等具体错误，而不是统一 tool failed。

建议错误码：`capability_unavailable`、`model_vision_required`、`permission_required`、`authorization_revoked`、`resource_busy`、`observation_stale`、`target_changed`、`node_offline`、`lease_expired`、`fence_rejected`、`operation_unknown`、`result_too_large`、`cleanup_failed`。每个错误映射 retry/reobserve/takeover/reconfigure/stop 之一；不让模型无限重复同一失败操作。

## 18. 开发落点与依赖

新增包按 §6；先 contracts/runtime/browser/provider，后 native/node/view 高级能力。已有文件修改点：

| 位置                                                                  | 改动目的                                                    |
| --------------------------------------------------------------------- | ----------------------------------------------------------- |
| `packages/protocol-mcp/src/service.ts`、`types.ts`、`process-host.ts` | 显式有状态 owner/租约接口，保留默认按次模式；取消与结果上限 |
| `packages/execution-plane/src/harness/mcp-sync.ts`                    | 受信 MCP 图片转 owned media、工具 schema/授权过滤           |
| `packages/execution-plane/src/harness/tool-media.ts`、`models.ts`     | 复用/补充媒体预算、能力和权限校验                           |
| `packages/plugins/src/mount.ts`、`packages/harness/src/packages.ts`   | 实际需要时接入新服务；不破坏官方 scope/Loader               |
| `packages/session/src/service.ts`                                     | 接管事件与后续附图 steering；保持 accepted input 权威       |
| `apps/api/src/interaction-routes.ts`（新）                            | resource/control/view API，复用认证与 Session 授权          |
| `src/client/app/session/InteractionView.tsx`（新）                    | 浏览器/桌面视图、接管、状态                                 |
| `src/client/shared/api/interactions.ts`（新）                         | 类型化 API；不生成实体 ID                                   |
| `packages/interaction-client/src/port.ts`、`state.ts`（新）           | 与 UI 框架无关的客户端端口和状态投影；桌面/Web 复用         |
| `packages/interaction-contracts/schemas/`、`fixtures/`（新）          | 跨语言协议、Swift/Kotlin 对接样本、版本兼容与拒绝用例       |
| `src/client/app/session/SessionPage.tsx`、`SessionTimeline.tsx`       | 接入统一工作区和语义步骤卡，协调已有改动                    |
| `scripts/acceptance/browser-computer-use.mjs`（新）                   | 隔离验收和资源清理                                          |
| `scripts/interaction/driver-manifest.json`（新）                      | 驱动发行锁定与校验；不是执行配置入口                        |

迁移序号由实施时现有 migration 排队机制确定，不在设计中抢占固定编号。Web 表单只提交引用和参数，后端解析 node/account/provider binding。新增 workspace/tsconfig 按现有构建规则注册。

## 19. 实施阶段与交付门槛

| 阶段                     | 内容                                                                                       | 必须通过才进入下一阶段                                            |
| ------------------------ | ------------------------------------------------------------------------------------------ | ----------------------------------------------------------------- |
| P0 可行性和契约          | 四端口和跨语言 schema；SDK/画面/接管同实例原型，Cua macOS 原型，锁定依赖                   | 无第二套 Agent；版本/许可证清楚；桌面/Web/移动调用相同契约        |
| P1 Browser-use 个人闭环  | 本地 default、隔离 browser、资源生命周期、媒体、统一 ClientPort 观察/接管、文件、停止/验证 | 两会话隔离，跨轮连续，跨客户端切换不重建 Run，崩溃 unknown 不重发 |
| P2 Computer-use 个人闭环 | macOS Helper、权限引导、桌面 lease、AX/图像、实际输入、本机接管                            | 真实应用验收、紧急停止、混合 Browser/Computer 争用防护            |
| P3 已登录与开发体验      | attach/扩展、项目调试、截图/元素 steering、端到端修复验证                                  | 不误关用户浏览器，不泄露其他 tab，修复有证据                      |
| P4 远程与多平台          | 统一节点绑定、远程 journal、Windows/Linux、受控云桌面                                      | 断网/重连/撤销/睡眠、平台矩阵真实验收                             |
| P5 长期与优化            | 流程复用、任务调度、预算、成本路由、非干扰并发                                             | 授权到期/失效处理；固定任务集优于基线且无正确性回退               |

每阶段先验收无企业个人闭环，再增加企业资源限制和退出企业行为。远程节点/Windows/Linux 可按资源投入推进，但不能为了并行交付跳过共享契约。建议角色：runtime/backend owner、browser/view owner、native owner、测试/产品验收 owner；这是工作分工，不表示本轮已经启动多代理或分派人员。

不在未验证原型前给固定上线日期。先以 P0 结果估算签名、平台权限、视频与模型任务质量成本，再做排期。

## 20. 测试与验收矩阵

| 编号 | 类型         | 操作/故障                                               | 通过条件                                         |
| ---- | ------------ | ------------------------------------------------------- | ------------------------------------------------ |
| A01  | 本地首次     | 无企业、无已登录账号启动                                | default 权威账号可用，无设备登记前置             |
| A02  | 身份         | 恶意 Origin/代理伪造/跨账号引用                         | 不取得本地或他人能力                             |
| A03  | 浏览器连续性 | 两轮打开/填表/查询                                      | 同一活 activation 保持状态                       |
| A04  | 隔离         | 两账号/两个 Session 的 cookies、文件                    | 不串 profile/下载/观察                           |
| A05  | 并发         | 两 Run 竞争桌面，含 headed browser                      | 同真实桌面最多一个输入 owner                     |
| A06  | 旧引用       | 导航、iframe 替换、窗口变化、多屏 DPI 改变              | 拒绝过期 target，重新观察后才操作                |
| A07  | 接管         | 登录、中文输入、交还、期间模型排队动作                  | 无交错输入，交还后新观察                         |
| A08  | 停止         | 长 wait、按键按下、Driver 无响应                        | 新动作被阻止；如实报告在途/停止未确认            |
| A09  | 崩溃         | 点击提交后回执前杀进程                                  | 保留 unknown，不再次提交                         |
| A10  | 去重         | 重复请求/回执、相同 ID 不同参数                         | 相同动作不重发，摘要冲突拒绝                     |
| A11  | 撤权         | 排队中/执行前/结果发布前撤销                            | 各边界按权限处理，不发布越权结果                 |
| A12  | 媒体         | MCP 图片、超大图、伪 MIME、无视觉模型                   | 有界接纳与明确错误，图片真正进入模型链           |
| A13  | 文件         | 未完成下载、路径穿越、越权上传、传输中断                | 不误报产物；不越目录/账号                        |
| A14  | 网络         | 重定向、DNS/IPv6、元数据、内网开发例外                  | 出口边界可验证，授权项目例外有效                 |
| A15  | 升级         | follow/pin、旧 Run、停用、Helper 排空                   | 新旧绑定正确，撤销优先，无重新选择要求           |
| A16  | attach       | 断开/卸载/另一个任务抢用                                | 不关闭用户浏览器，不复用旧句柄                   |
| A17  | 原生         | OS 权限撤回/锁屏/崩溃/睡眠                              | capability 降级，工具停止并有明确恢复路径        |
| A18  | 远程         | ACK 丢失、网络分区、过期 fence、恢复                    | 查询对账，不自动接管不明资源                     |
| A19  | 可见性       | 分享聊天但未授权桌面、旧 cursor 恢复                    | 不能看私密流/证据，重建正确投影                  |
| A20  | 生命周期     | 插件关闭、父进程退出、清理失败                          | 无可用遗留控制端口；失败资源保持隔离             |
| A21  | 平台         | macOS/Windows/X11/Wayland 对应安装包                    | 按 capability 表验收，不以编译代替实机           |
| A22  | 开发闭环     | 固定 bug 页面→代码修复→重测                             | 相同条件验证，差异与证据关联                     |
| A23  | 企业扩展     | 个人加入/退出企业，撤销企业 profile                     | 个人资源保留，企业资源即时按策略失效             |
| A24  | 长期任务     | 登录/授权过期、节点不在线、预算耗尽                     | 不越权续跑，不伪报后台执行                       |
| A25  | 跨形态       | 桌面/Web/移动对同一资源 observe/act/stop                | 相同协议/回执/权限语义，不靠 isMobile 放行或拒绝 |
| A26  | 跨端控制     | A 端接管→B 端接管；A 旧消息迟到                         | 唯一 controller，旧 token/fence 输入被拒绝       |
| A27  | 移动生命周期 | 挂起、锁屏、旋转、网络切换、恢复                        | 状态重新同步、旧坐标/控制权失效，不自动重放      |
| A28  | 本地能力差异 | 无原生宿主的浏览器、有限 iOS HostPort、Android 权限拒绝 | 返回精确缺失能力；已授权远程能力仍可用           |

测试层次：纯契约/状态机 → deterministic provider 替身 → 真实 SDK/Driver → 真实模型完整任务 → 用户体验对照。替身通过不代表 GUI 或模型质量通过。桌面真实测试只用指定测试应用/桌面和合成文件，不操作日常业务应用中的真实记录。

所有数据库/浏览器验收遵循 `scripts/acceptance/README.md`：独立 TEST 数据库临时 schema、附件目录、cookie、profile、下载目录与测试端口，成功/失败/信号退出都清理；强杀后有孤儿回收记录。禁止往日常共享库插入 probe/fixture/batch 实体或改模型/品牌/登录配置。

对照评测建议初始 24 个端到端任务，每任务 5 次，覆盖三类用户场景；固定产品版本、OS、模型可见配置、登录初态、授权、输入和预算。报告支持/不支持范围、原始证据和失败原因；不要只筛成功任务。产品整体对照与 KeeCo 固定模型 provider A/B 分开，不能把模型差异算作驱动收益。

## 21. 运维、发布和回滚

运行诊断页列出节点、权限归属、provider/Driver/Helper 精确版本、资源占用、最后心跳、最后错误、可执行恢复操作；不暴露 secrets、私有 socket 凭据和完整调试地址。

故障手册至少覆盖：浏览器进程残留、profile 锁、TCC 权限失效、帧卡住、授权撤销、unknown 提交、节点 journal 损坏、Driver 升级失败。journal 无法读取时阻止旧任务恢复；隔离资源并保留可审计证据，不当成“没有历史操作”。

本地继续运行当前工作区与未提交代码，由 `scripts/dev.ts` 管理；修改运行配置后检查进程 cwd、8080 页面源码和实际 API。不得切到发布快照来冒充本地更新。

按用户发布流程：测试环境验收通过 → `test` 合并 `master` 并推送 → 生产拉取远端 `master` → 在生产构建部署。驱动制品也要锁定并在生产构建/安装时校验；不传测试镜像或本地源码快照替代此流程。本文仅规定后续流程，不授权现在发布。

## 22. Definition of Done

一个 provider 只有同时满足以下条件才标记可用：

1. 固定版本、schema、许可证、安装来源和平台清单可查。
2. 走统一账号/安装/Run/资源授权和现有模型媒体链；不能旁路。
3. 生命周期、停止、接管、去重、unknown 与清理失败有通过证据。
4. 真实 SDK/Driver 验证至少一个完整个人任务，交付可验证产物。
5. UI 能解释不可用和等待原因，并允许用户停止；必要系统权限可完成引导。
6. 隔离测试资源已清理，日志/截图/trace 无未授权业务数据。
7. 对外支持范围只覆盖实测平台与功能；未实现项保持明确标记。

P0 需要解决的开放项：Playwright/Chromium 精确发行组合；Cua 候选版在目标 macOS 的真实权限身份；目标 Linux 托管隔离运行时；截图/直播默认保留范围；Windows/Linux 优先级；是否要求 P1 支持云端完整 OS 弹窗接管。默认 P1 只承诺浏览器内容接管，超出时显示人工处理限制；扩大承诺须增加图形桌面与远程显示验收。

## 23. ADR 摘要

| 决策                            | 采用理由                                                    | 代价与回退条件                                                                       |
| ------------------------------- | ----------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| ADR-01 共用 KeeCo 执行平面      | 保持 Session/授权/预算/证据一致                             | 需扩展有状态资源，不直接复用上游完整 Agent                                           |
| ADR-02 SDK 主路径、MCP 兼容     | 同实例管理画面、接管、事件和文件                            | SDK adapter 需自己维护工具 schema；原型不通过则评估 MCP+受控实例桥，不并行两套 owner |
| ADR-03 资源与调用生命周期分离   | 跨轮状态与取消语义正确                                      | 增加 lease/generation/清理逻辑，不能只改 finally                                     |
| ADR-04 Cua 子进程与签名 Helper  | 隔离崩溃、明确 OS 权限归属                                  | 平台安装/签名成本；不支持时保留 Browser-use                                          |
| ADR-05 工具协议独立于客户端形态 | 桌面/Web/移动是同等入口；Client/Authority/Node/Surface 分离 | 增加 HostPort/ClientPort adapter；统一协议不能创造 OS 不提供的权限                   |
| ADR-06 真实桌面串行             | 避免过期观察和输入争用                                      | 并发较低；以后用 VM/已验证后台能力扩展                                               |
| ADR-07 未知效果显式恢复         | 避免重复发送与虚假成功                                      | 有时需要人工判断，不能全自动无感重试                                                 |
| ADR-08 Driver 与流媒体独立      | 控制许可证、平台和性能依赖                                  | 多一个 ViewTransport adapter；不整体复制 Cua Spaces                                  |
| ADR-09 个人账号与资源授权       | 满足本地 default、退出企业资源保留                          | 兼容旧 userId 需权威解析，不能按租户切空间                                           |
| ADR-10 先实测基线再优化         | 质量/费用/体验可比较                                        | 首期不追求最大工具数量或复杂多模型路由                                               |

上述为建议决策，待开发评审确认；不声称已获得最终架构批准。

## 24. 参考与证据范围

- DSH [SessionResources 源码](https://github.com/deepseek-ai/deepseek-harness/blob/d743267388641bc76f17c45ce8b4c231aed1d32c/packages/experimental/browser-use-runtime/src/index.ts)：借鉴实时实例归属、串行与清理机制；本文新增分布式 fencing/台账，不声称上游已提供。
- DSH [Browser-use 文档](https://github.com/deepseek-ai/deepseek-harness/blob/d743267388641bc76f17c45ce8b4c231aed1d32c/docs/subsystems/browser-use.zh.md)、[Computer-use 文档](https://github.com/deepseek-ai/deepseek-harness/blob/d743267388641bc76f17c45ce8b4c231aed1d32c/docs/subsystems/computer-use.zh.md)。
- PilotDeck [固定驱动](https://github.com/OpenBMB/PilotDeck/blob/6afe9c6d646d3cc13b68e7afa87a12a2759a7ba8/scripts/computer-use/cua-driver.json)、[宿主与权限](https://github.com/OpenBMB/PilotDeck/blob/6afe9c6d646d3cc13b68e7afa87a12a2759a7ba8/docs/cua-driver-mcp.zh.md)：作为固定版本交付参考，上游验收不等于 KeeCo 验收。
- KeeCo [IAM](2026-10-13-iam-federation-agent-authorization-design.md)、[统一账号](2026-10-13-unified-account-identity.md)、[设备插件设计](2026-09-23-cordis-device-network-design.md)、[设备设计复审](../verification/2026-10-01-multi-device-design-review.md)。旧专题与最新 AGENTS 冲突时，以账号/本地直接使用等最新约束为准。
- 官方资料在 2026-10-14 查阅；动态主页不等于发行版锁定证据。Codex/ZCode 对照边界见前置研究，未把其闭源/占位实现列为可直接复用驱动。
