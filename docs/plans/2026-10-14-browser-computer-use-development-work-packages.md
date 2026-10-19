# Browser-use + Computer-use 开发工作包与交付清单

日期：2026-10-14。状态：开发指导，尚未执行。前置方案：[插件化体系开发方案](2026-10-14-browser-computer-use-plugin-system-design.md)。

核心边界：桌面/Web/移动是同等客户端，工具协议与 UI 形态分离；同机、远程、容器、移动宿主是执行适配。单机 default 不要求注册或设备配对。本文列出的新增包、测试和命令参数均需实施后才存在，不能将计划清单当成已通过记录。

## 1. 工作包顺序与评审方式

推荐依赖：WP01 → WP02 → WP03/04 → WP05/06 → WP07 → WP08 → WP09 → WP10/11 → WP12 → WP13/14。斜线表示可以协调不同负责人的工作，不授权本轮启动代理或发布。

每个工作包按以下步骤形成可审阅变更：

1. 重新读取实际代码和相关 AGENTS，确认已有未提交改动与接口变化。
2. 固定接口/成功和失败语义，针对有副作用、并发和恢复边界先补契约测试。
3. 实现最小完整路径，保持默认通用 MCP 和现有插件行为不变。
4. 运行该包相关测试，记录替身/真实 SDK/真实 Driver/真实模型的区别。
5. 输出实现说明、测试证据、剩余限制与资源清理记录；未通过的功能不宣称可用。

只修改本工作包所需文件；不覆盖他人的 Office、身份或前端工作区改动。迁移编号实施时按实际最新序号分配。所有路径相对于 KeeCo 仓库根目录。

## 2. WP01：技术验证与依赖锁定

**交付目的：** 在扩大代码前证明浏览器实例控制、画面、接管、驱动授权的关键路径可行；锁定可发布依赖。

**新增候选文件：**

- `scripts/interaction/compatibility-manifest.schema.json`
- `scripts/interaction/driver-manifest.json`
- `scripts/interaction/verify-artifacts.mjs`
- `docs/reviews/YYYY-MM-DD-interaction-spikes.md`

**执行步骤：**

1. 记录 Playwright/Chromium、MCP、Cua/Helper、OS/架构候选组合与许可；固定发行摘要，不执行在线 `latest` 安装。
2. 在隔离测试目录以 SDK 创建一个浏览器；同实例完成定位、输入、截图、下载、CDP 帧、人工输入和再观察。
3. 验证 iframe、弹窗、中文组合输入和 viewport resize；记录浏览器内容接管不能覆盖的 OS/浏览器特权界面。
4. macOS 用 KeeCo 自有签名身份的临时 Helper 验证权限归属、Driver 初始化、测试应用截图/输入、父进程退出。
5. 确认 Cua Driver 与 streaming/Spaces/perception 依赖分离，输出实际构建的依赖和版权声明。
6. 记录 CPU/内存/画面延迟基础样本，决定托管 runner 的隔离方式；不据此宣称端到端模型质量。

**退出条件：** 原型证据可复现，版本清单完整；存在未解决关键技术问题则修订选型，不让后续实现围绕未经验证的接口展开。

## 3. WP02：跨形态契约与 provider SDK

**新增：**

- `packages/interaction-contracts/src/{actions,observations,capabilities,receipts,errors}.ts`
- `packages/interaction-contracts/schemas/{message,action,observation,capability}.json`
- `packages/interaction-contracts/fixtures/`
- `packages/interaction-runtime/src/{provider,ports}.ts`
- `tests/interaction/contracts.test.ts`

**执行步骤：**

1. 定义 ToolPort、ExecutionPort、HostPort、ClientPort 的方法、版本协商和错误码。
2. 明确 Client/Authority/Node/Surface，资源和 operation 的 UUID v7 所有者；外部 target token 与账号/实体 ID 分离。
3. 动作使用 discriminated union，拒绝多余字段、任意 provider endpoint、模型自报授权字段和无界字符串/数组。
4. 固定 DOM/AX/visual observation 和坐标变换格式；receipt 分离 execution/effect/verification。
5. 用 JSON Schema/golden fixtures 验证 TS、后续 Swift/Kotlin 的同一输入输出语义；未知 major 协议拒绝，未知可选能力不可自动启用。
6. 加入无鼠标移动 Client、无 native Host 的 Web Client 和有限移动 Host 的协商样本。

**验收：** schema 通过/拒绝样本覆盖目标、身份、尺寸、过期观察和错误分类；不会因 `clientKind` 而改变授权规则。

## 4. WP03：资源生命周期、租约与台账

**新增：**

- `packages/interaction-runtime/src/{resources,lease,controller,recovery,store,pg}.ts`
- `tests/interaction/{lifecycle,lease,controller,recovery}.test.ts`
- 对应 `migrations/<next>_interaction_resources.sql`

**修改前核对：** 现有 invocation/intent 存储和 execution authority；尽量增量扩展，不新增重复权威。

**执行步骤：**

1. 以确定性 provider 写启动中取消、跨轮保活、并发 open、关闭失败测试。
2. 实现 Session activation owner 和 per-resource 队列；持久 Session ID 不直接获得内存句柄。
3. 实现 lease CAS、generation/fence 和 node enforcement 契约；把同桌面的 browser/computer 路径映射到同一独占资源。
4. 操作绑定既有 invocation；事务记录意图与 outbox，节点 journal 去重参数摘要。
5. 覆盖输入后回执前崩溃、ACK 丢失、重复回执、journal 丢失、同 ID 不同摘要、unknown 恢复。
6. pause/stop 走高优先级控制，写取消墓碑；在途动作不能凭 abort signal 标为未执行。
7. 清理失败保持 quarantined；提供可查询恢复原因，不提前把资源发给另一个 owner。

**验收：** A03/A05/A08/A09/A10/A15/A20；PG 测试必须独立临时 schema。至少两个控制进程/模拟节点竞争以验证非内存锁语义。

## 5. WP04：媒体、权限与执行平面接入

**修改：**

- `packages/execution-plane/src/harness/mcp-sync.ts`
- `packages/execution-plane/src/harness/tool-media.ts`
- `packages/execution-plane/src/harness/models.ts`
- `packages/protocol-mcp/src/{types,service,process-host}.ts`（按需）

**新增：** `packages/interaction-runtime/src/{authority,media-admission}.ts`、`tests/interaction/{authority,media}.test.ts`。

**执行步骤：**

1. 用现有 authority ports 构造可信 envelope；模型/客户端不能提交 accountId、fence、安装版本作为权威。
2. 实现调用/出队/节点执行/结果发布的复核，测试权限在四个阶段撤销。
3. MCP image 写入 owned attachment，提供 `modelContentParts`；将文字 render 与媒体 render 合并，避免截图只存在 raw JSON。
4. 校验大小、MIME、像素、解压、摘要、所有者，限制 provider 级 payload；测试 Base64 膨胀超过默认 1 MiB。
5. 验证视觉模型真实收到了图像内容；无视觉模型仍可执行有 DOM/AX 的适用任务，其他任务返回明确缺能力。
6. 截图/媒体经现有网关授权、计量和数据范围；禁止 provider 直接调用额外模型。

**验收：** A02/A11/A12/A19；旧通用 MCP 按次调用回归无变化，附件跨账号访问拒绝。

## 6. WP05：Browser-use Playwright provider

**新增：**

- `packages/browser-use/src/{plugin,service,tools,registry}.ts`
- `packages/browser-use-playwright/src/{provider,launch,targets,observe,actions,files,diagnostics}.ts`
- `tests/interaction/browser-{provider,targets,files,network}.test.ts`

**执行步骤：**

1. 只发布固定白名单工具；实现 isolated launch、真实能力探测和 ready gate。
2. resource 绑定独立 browser process/profile/下载目录，配置固定版本；通过受信 runner 启动。
3. 建立 tab/frame/target 与 revision 映射；支持 role/label 优先定位，动态页面再次解析。
4. 实现 click/fill/select/scroll/key/drag/wait/read；禁止模型任意 evaluate。
5. 文件 staging 转现有附件/文件服务，上传仅消费授权引用。
6. 网络出口覆盖重定向/DNS/IPv6/WebSocket/内网；项目开发服务按显式端口映射放行。
7. 在资源范围内记录 console/network 元数据和可选 trace，避免正文/凭据默认入日志。

**验收：** A03/A04/A06/A13/A14；真实浏览器在合成站点完成一个读写/下载任务，保留产物和验证证据。

## 7. WP06：跨端 ClientPort、视图与人工控制

**新增：**

- `packages/interaction-client/src/{port,state,view,input}.ts`
- `packages/interaction-view/src/{gateway,frames,control,transport}.ts`
- `apps/api/src/interaction-routes.ts`
- `src/client/shared/api/interactions.ts`
- `src/client/app/session/{InteractionView,InteractionSteps,InteractionTargetPicker}.tsx`
- `tests/interaction/{view-authorization,control-transfer,client-contract}.test.ts`

**修改：** 统一 Session 展示接入点及共享样式，先协调当前 UI 改动。

**执行步骤：**

1. 先定义与 React/浏览器无关的客户端状态与 view/input 协商，再做当前 UI adapter。
2. 浏览器画面由同实例 CDP owner 采集；控制面做观看准入、带背压转发，不公开 CDP。
3. 实现 pause→节点确认→takeover→human input→resume→fresh observe。
4. 实现鼠标/触摸/键盘/中文输入映射；旋转、缩放、多屏变化使旧 transform 失效。
5. 多端 controller CAS；旧端迟到输入必须在节点拒绝，不能只禁用 UI 按钮。
6. 接入 snapshot/cursor 重连与权限改变 resync；移动端挂起只影响 controller，不重建任务。
7. 桌面 Client adapter 和移动 Client 协议测试使用同一资源；原生 UI 容器路径依据实际客户端仓库确定，不假装已有 Android/iOS 工程。
8. UI 使用共享 `overlaySize`、无边框次要按钮、键盘停止入口和文本状态。

**验收：** A07/A08/A19/A25/A26/A27/A28。首版需至少有可复现的桌面/Web/移动交互验证；仅缩小桌面网页不算原生 HostPort 验证，报告区分响应式客户端与原生客户端。

## 8. WP07：Browser-use P1 集成验收

**新增：** `scripts/acceptance/browser-computer-use.mjs`、合成测试站点、结果 manifest schema。

**执行步骤：**

1. 复用隔离验收工具建立 TEST schema、附件、cookie、profile 和测试端口。
2. 验证 default 本地个人使用，不依赖企业/管理员/远程配对。
3. 经真实 API、插件装配、执行平面、模型媒体、browser runner、客户端完成跨轮任务。
4. 确定性模型协议替身用于故障注入；真实模型小样本单独运行，设置明确调用次数/token/时间/费用上限。
5. 加入停止、接管、恢复、文件交付、跨端接续，故障时不只检查 API 200。
6. 正常、异常、信号退出全部清理；强杀后检查孤儿 process/container/profile 和台账。

**退出条件：** P1 DoD 完整满足；剩余不支持项在 UI 与支持矩阵中可见。真实用户登录/MFA在本人接管下进行，自动测试只用合成账号。

## 9. WP08：Cua provider 与 macOS 原生宿主

**新增候选：**

- `packages/computer-use/src/{plugin,service,tools}.ts`
- `packages/computer-use-cua/src/{provider,capabilities,targets,media}.ts`
- `packages/interaction-node/src/{broker,journal,watchdog}.ts`
- `native/interaction-helper/macos/`（新增原生工程位置）
- `tests/interaction/{computer-provider,desktop-lease,helper-lifecycle}.test.ts`

**执行步骤：**

1. 创建签名身份、嵌套 Driver 制品与私有 IPC；不让 Node API 本体取得整机辅助功能权限。
2. 状态查询只读；启用/请求权限/重新检测/关闭为明确动作。
3. 映射 Driver schema 到标准工具，检查真实应用/窗口身份、AX token 和截图变换。
4. 桌面 lease 跨 browser/computer 共享；验证两个 Run 及人工接管争用。
5. 实现 watchdog、父进程消失清理、取消墓碑、按键释放和紧急停止。
6. 在指定测试应用中做读取、输入、保存、读回；测试 TCC 拒绝/撤销、锁屏、睡眠、Driver 崩溃。
7. 记录每种后台能力的应用与版本；不向用户宣称通用“不抢焦点”。

**验收：** A05/A06/A08/A09/A17/A20/A21，实机签名包；mock/编译不能代替 macOS 验收。

## 10. WP09：attach、扩展与开发闭环

**新增：** `packages/browser-use-playwright/src/attach.ts`、可选 `packages/browser-use-mcp/`；浏览器扩展工程仅在上游能力不满足时新增。

**修改：** `packages/session/src/service.ts` 的运行中附件/目标输入；现有项目和执行平面授权接入。

**执行步骤：**

1. SDK 与 MCP provider 用相同 contract suite，MCP 有状态连接由资源 owner 持有，默认通用 MCP 不改成长连接。
2. attach endpoint 来自宿主登记；tab/profile 范围明确；detach 不关闭原浏览器。
3. 切换账号/撤销扩展权限/关闭 tab 后使引用失效；不把整个 profile 导出。
4. accepted input 支持附图/元素标注，保留来源观察和变换版本。
5. 开发工作流串联项目代码工具，记录修复前后同条件验证和文件 diff。

**验收：** A06/A11/A16/A22；两个 provider 的结果格式一致，不改变授权/预算语义。

## 11. WP10：远程节点与断线恢复

**修改：** 节点/设备网络领域实际接入点，实施前按最新代码确认。

**新增：** `packages/interaction-node/src/{remote,handshake,reconcile}.ts`、`tests/interaction/{remote-partition,remote-revoke,remote-dedupe}.test.ts`。

**执行步骤：**

1. 实现主动出站连接、双向身份确认、限定委托和 capability；复用统一账号与设备关系。
2. 配对码与 node credential 分离；默认本地路径不强制远程配对。
3. 节点 journal 落盘，命令/取消/回执去重；记录接纳与效果未知窗口。
4. lease 续期与撤销新鲜度有上限，网络分区 fail closed；禁止控制面只凭 lease 到期把同桌面分给别人。
5. 恢复先查询/对账未知 operation，再发布 ready；未知副作用不得重播。
6. 客户端换端和网络切换不改变 Run 权威；资源转移需显式创建新 binding。

**验收：** A09/A10/A11/A18/A24/A26；网络断开、重排、复制、ACK 丢失、控制面/节点重启组合测试。

## 12. WP11：其他 OS、移动 HostPort 与远程显示

**新增候选：** `native/interaction-helper/windows/`、`linux/`；Android/iOS adapter 在实际宿主工程中落地，`packages/computer-use-appium/` 为可选测试用途。

**执行步骤：**

1. Windows 验证 named pipe ACL、进程树、DPI/多屏、完整性级别、锁屏；X11 验证会话和显示隔离。
2. Wayland 使用 capability 探测，不用编译通过冒充可操作。
3. 原生移动客户端实现 HostPort 可支持子集：权限引导、文件 picker、密钥库、前后台生命周期。
4. 若需要操作移动设备，先确认是普通用户设备还是测试实验室；Android API/发行条件与 iOS 测试权限分别评审。
5. Appium 仅作为开发测试 provider 的候选；其接入不改变普通移动客户端的权限承诺。
6. 远程 desktop ViewTransport 单独原型；控制权网关、剪贴板/文件传输、观看者权限必须与 browser 视图一致。

**验收：** A21/A25/A27/A28，各实际交付平台形成安装和真实操作证据。未通过的平台显示具体限制。

## 13. WP12：企业资源、发行升级与运维

**执行步骤：**

1. 个人用户通过后，覆盖企业提供的 profile、设备、模型、文件和产物权限；加入/退出不改账号 ID 或个人数据。
2. 安装 pinned/follow-installed；新 Run 解析新版本，在途固定；驱动排空升级，不要求重选插件。
3. 停用/撤销/漏洞版本阻断优先于绑定冻结；结果发布重新授权。
4. 验证备份恢复包含 journal、未知操作、取消墓碑、附件引用和 profile；不复活旧 fence。
5. 运维页展示具体权限归属和错误，增加孤儿资源回收、健康与容量限制。
6. 按既有 test→master→生产拉取构建流程交付；原生包/浏览器制品校验并记录版本矩阵。

**验收：** A11/A15/A19/A20/A23；本地日常服务始终保持当前工作区。

## 14. WP13：长期任务、流程复用与费用优化

**执行步骤：**

1. 用现有任务/Workflow/Skill 系统保存参数、前置条件、验证器和失败接管点；不新建浏览器调度器。
2. 运行前校验节点在线、授权期限、登录状态、预算；临时登录失效请求接管。
3. 用户确认后发布流程版本，优化版经离线测试后生效；支持回退，禁止秘密/旧坐标成为流程记忆。
4. 先压缩/裁剪/去重观察，再 A/B 测多模型路由；使用每成功任务总成本。
5. 通知只在完成、失败、授权/接管需求和重要变化时发送；是否发送消息遵循明确用户委托。

**验收：** A24；跨天恢复和过期委托测试，不靠把电脑一直开着来掩盖离线限制。

## 15. WP14：体验对照与发布证据

初始任务集 24 项 × 5 次，覆盖日常、开发、长期任务。每项定义初始状态、输入、权限、成功条件、验证器、最大预算、人工介入分类、清理方式。支持差异明确展示，不把未支持项静默排除。

报告包含：成功率、完成时间 p50/p95、首个有效动作时间、用户接管/冗余询问、恢复正确性、虚假成功、输入打扰、成功任务成本。Codex 产品对照记录平台/版本/可见模型配置；KeeCo provider 的改进用固定模型实验另测。

最终产物：支持矩阵、兼容 manifest、测试报告、任务证据、资源清理证明、已知限制、操作手册。没有这些材料，不宣称“完整支持”或“超过 Codex”。

## 16. 验证命令与环境约定

以下已有命令可以用于实施后的相关检查，范围按实际修改选择；本轮未执行：

```sh
npm run build:server
node node_modules/vitest/vitest.mjs run tests/interaction/contracts.test.ts
node node_modules/vitest/vitest.mjs run tests/interaction/lifecycle.test.ts tests/interaction/lease.test.ts tests/interaction/recovery.test.ts
npm run typecheck -w @keeco/client
```

`tests/interaction/*` 为拟新增；不要在文件未创建时把执行失败归因于现有仓库。完整依赖变更按仓库必需检查扩展构建、lint 和现有回归。原生 Swift/Kotlin/Windows 工程命令在对应工作包创建后由实际工程提供，设计阶段不编造可执行命令。

验收脚本建议参数（待实现）：

```sh
node scripts/acceptance/browser-computer-use.mjs --scenario browser --mode deterministic
node scripts/acceptance/browser-computer-use.mjs --scenario takeover --mode real-provider
node scripts/acceptance/browser-computer-use.mjs --scenario computer --mode real-provider
```

脚本必须主动验证 TEST 数据库身份并创建独立 schema/附件/cookie，缺少隔离配置时拒绝运行。真实模型模式另设明确预算和已授权模型，不能因参数名为 acceptance 就默认无限调用。不能仅靠操作者记住切库。

实现过程中如需验证本地服务，保持工作区 `scripts/dev.ts` 和 `8080 → 4310 → 5173`，检查实际进程与页面；浏览器联调依然走隔离验收入口，不写日常共享库。

## 17. 开始编码前的评审清单

- [ ] 四端口边界及跨端协议已确认，未把 Web/Electron/移动框架写进核心工具接口。
- [ ] 资源和状态的唯一权威、lease/fence 的节点执行位置已确定。
- [ ] 精确发行依赖、许可、平台范围和未支持项已记录。
- [ ] 现有 invocation/附件/账号/插件绑定复用点已逐项核验。
- [ ] 接管、撤销、unknown 和清理失败的测试场景与恢复动作明确。
- [ ] 开发任务与当前工作区其他改动的文件归属已协调。
- [ ] 单机 default 无注册/设备登记前置，远程入口不能借此免认证。
- [ ] 每个工作包有可独立验证的退出条件，尚未实施的能力保持提案标记。

以上为团队开发准备清单，不表示本次需要逐项向用户请求额外权限，也不表示已自动勾选完成。
