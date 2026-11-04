# 验收数据隔离

## 飞书应用安装与平台认证入口（2026-11-02）

Node 24、当前工作区后端构建与 Vite 5173 可用时，运行 `node --import tsx scripts/acceptance/feishu-installation.ts <证据目录>`。使用独立 SQLite、附件、cookie 和临时加密密钥，启动实际 personal-local 宿主。覆盖缺少应用配置时原位错误/重试且无开发者表单、配置后经原认证服务打开飞书 OAuth 地址、取消保留安装草稿、原 OAuth 回调返回身份后自动绑定（不在 KeeCo 展示账号下拉或选择已有授权）、桌面/390/320px 安装、修改日程最小范围增量授权及取消、应用身份配置与平台权限查询/搜索、刷新恢复、卸载删除独立数据密钥且保留外部授权。浏览器外部请求被拦截，提供方 token/user_info、平台权限及应用配置为明确协议输入；原回调校验、引用签发、安装准备、存储及管理链路使用真实隔离实现。不代表真实飞书认证或业务 API 验收；不调用模型。报告必须 `passed/cleaned/isolated=true`、`pageErrors=[]`、`realProvider=false`。生命周期、重启恢复、多安装隔离、失败重试与撤权通过 `tests/app-store-feishu-reference.local.test.ts` 验证。

## 服务连接历史记录迁移（2026-10-31）

Node 24、当前工作区后端构建和 Vite 5173 可用时运行 `node --import tsx scripts/acceptance/connection-migration-ui.ts <证据目录>`。使用独立 SQLite、附件、cookie 和临时密钥，启动实际 personal-local 宿主，种入受信历史 HTTP 凭据夹具。通过真实浏览器执行显式迁移和共享 secret-input 重新授权，核对原连接 ID、旧密文归档、revision、操作与 scope、非秘密地址标签、失败重试、取消焦点、重载，以及 1440/390/320px 截图。故障场景仅中断一次迁移网络请求，不伪造成功响应。报告须 `passed/cleaned=true`、`errors=[]`；零模型和第三方调用，不代表令牌已被外部服务接受或其他提供方已迁移。

在上述迁移命令末尾加`--repositories`，同时验证仓库操作开关。入口另种入一条受信、隔离的GitHub连接夹具，不向GitHub发请求；原生和兼容目录中同ID操作仅显示一个开关。覆盖键盘开关、一次真实网络中断后保留原权限、重试持久化、刷新恢复，以及1440/390/320px截图。该检查证明管理UI与本机存储路径，不证明GitHub认证或仓库远程调用。

## 会话连接所需交互（2026-10-31）

Node 24、当前工作区后端构建和 Vite 5173 可用时，运行 `node --import tsx scripts/acceptance/session-connection-required.ts <证据目录>`。入口使用独立 SQLite、附件、cookie 和临时 AES-GCM 密钥，启动实际 personal-local 宿主、共享会话 UI、原生 ToolRuntime 与认证连接请求 API；不调用模型或第三方，不替换模型响应。绑定用的模型目录仅为未调用元数据，原运行与真实 Session 的关联由受信协议夹具建立，因此不代表首条输入准入或真实模型验收。

检查 1440/390/320px 连接卡片、无需应用的 HTTP 连接直接进入服务地址与秘密令牌表单、Escape 关闭恢复原入口焦点且保留请求、刷新保持原请求、等待时无工具 correlation、键盘取消后持久 dismissed 并移除卡片。取消保留 `notDispatched: true` 的失败回执，不能误以为出现 correlation 就已执行工具。报告须 `passed/cleaned=true`、`errors=[]`；新增连接后继续执行、OS 宿主重启、真实提供方与模型仍需单独验收。

同一入口追加 `--home` 验证首页“等你处理”通过同一连接请求权威发现待办，复用共享连接卡片；检查来源跳转回原会话、返回后保留原请求、答复网络失败原位重试，以及实际取消后原请求 dismissed/工具 notDispatched 回执。仍为隔离宿主与工具协议夹具，不含模型/提供方调用。

追加 `--authorization-scopes` 在隔离宿主声明认证辅助范围，检查卡片及弹窗显示、实际授权请求包含辅助范围而持久工具范围不变；弹窗打开后撤回声明，验证旧尝试真实取消、新请求与显示一致。该声明仅是隔离协议夹具，不代表 HTTP 服务具有刷新能力。

## 手机 Office 真实交付场景（2026-10-31）

先完成工作区编译与 `npm run build:trusted -w @keeco/mobile`，保持已授权桌面宿主和 Vite 5173 可用，再运行 `node --import tsx scripts/acceptance/mobile-model-setup-real.mjs <证据目录> <已授权模型ID> --office --office-background`。运行中避免编译／格式化触发日常宿主热重启。入口使用独立 SQLite、附件、临时 AES-GCM 密钥和浏览器，通过既有模型网关、授权与计量生成真实 KeeCo 手机 Office 验收方案、验收矩阵和交付评审三份文件；不会替换模型响应。

检查正文、真实 SUM 公式、六页 PPT、实际附件导出、共享手机阅读器窄屏与重载，以及原文档 ID／版本重开。后台场景在真实模型请求未完成时 suspend，实际等待 90 秒后 resume，不跳时钟；核对后台版本无迟到提交。必须核对报告 `passed/cleaned`、调用计量和失败记录，单独的连接检查不算 Office 验收。此入口是裸受信运行时与浏览器验收，不是物理手机功耗测试。

iOS 系统面板验收使用独立模拟器与 NativeTests 应用 ID：将真实生成的三个文件临时复制到 `apps/mobile/ios/App/Generated/public/office-acceptance.{docx,xlsx,pptx}`，仅运行 `AppTests/KeePrivateFileStoreTests/testActualOfficeExportsAndShareSheets`，随后清理三个临时资源与自建模拟器。未供应真实文件时该项会明确跳过，不能算通过。检查实际分享／导出面板和未操作时的 pending 状态；不发送第三方，也不把面板打开等同已送达。实施及逐轮失败见 [手机 Office 记录](../../docs/reviews/2026-10-31-mobile-office.md)。

## 输入附件预览场景（2026-10-31）

使用当前可信 bundle 和 Vite 5173，运行 `node --import tsx scripts/acceptance/mobile-model-setup-real.mjs <独立证据目录> --input-preview --image=<实际图片路径> --word=<实际Word路径>`。通过实际共享输入框上传真实文件，独立 SQLite／附件目录，核验 390/320/1280px 的预览、关闭、继续草稿和显式移除，不跳工作区、不显示下载／转发／相册／编辑。需 passed/cleaned=true；此场景不调用模型，报告 realModel=false，不替代 Office 生成或原生手机验收。运行中不要修改前端源码触发热更新。

## Office 技能真实模型评测（2026-10-30）

Node 24、当前工作区构建可用时运行 `node --import tsx scripts/acceptance/office-skill-real-model.ts <证据目录> <任务>`。任务为 `quarterly-pptx`、`proposal-docx`、`finance-xlsx`、`weekly-template-pptx`、`notice-docx`、`finance-template-xlsx` 或 `theme-guide-path`。使用独立 SQLite、附件和 cookie，经现有模型网关、授权和计量调用真实模型，并绑定对应 Office 技能。不打开浏览器。模板任务使用现有内置模板，并比较主题、母版、版式及样式部件摘要；Excel 核验真实公式及重算结果，不接受写死结果。`theme-guide-path` 检查带图片的选择、生成、预览重排和存为模板。入口使用本机所有者启动，不创建本地账号；连接缺失会报告失败，不替换模型。报告须 `passed/cleaned/isolated/realModel=true`，`structureFailures` 为空。确定性检查只证明文件结构。不写日常数据，不把这次结果说成第 2–6 块已完成。

## Office 排版容量与内容保真（2026-10-30）

Node 24 构建后端后运行 `node --import tsx scripts/acceptance/office-layout-geometry.ts [证据目录]`。使用真实 PPTX 内核与浏览器 SVG 渲染检查原始 8 条目录同页、章节正文、指标多段值和结束页两段文字，核对输出内容及实际文字边界并保存截图；不访问日常库、不调用或模拟模型。

真实模型入口为 `ACCEPTANCE_MODEL_ID=sophnet/GLM-5.2 node --import tsx scripts/acceptance/session-control-real-model.ts <证据目录> --ppt-layouts`。沿用已有隔离 SQLite、附件、cookie、宿主与授权计量网关，创建一份十页文稿，完成问答、大纲模式纠正、逐页生成、检查与导出；额外核对 8 条目录保存在同页、章节正文和指标单位不丢失。报告须 `passed/cleaned/isolated/realModel=true`、`layoutContentPreserved=true`、`pageErrors=[]`。成功报告不抹去中途工具失败；原供应商超时是否消除须另有证据。审查范围与保留限制见 `docs/reviews/2026-10-30-ppt-page-failures-provider-timeout.md`。

容量回归使用同一入口的 `--ppt-capacity`，要求 31 页、指定超过 64 字符的完整封面标题，报告还须 `capacityContentPreserved=true`。该入口同样使用真实网关并验证导出文件；仅单元测试通过不能代替本项。

## 全格式文档任务范围授权（2026-10-31）

运行 `ACCEPTANCE_MODEL_ID=sophnet/GLM-5.2 node --import tsx scripts/acceptance/session-control-real-model.ts <证据目录> --all-document-task-scopes`。当前工作区后端、Vite 和桌面密钥通道须可用，并有已授权的真实模型连接。独立 SQLite/附件/cookie/随机临时宿主密钥，经原有模型网关、授权和计量执行；只读访问现有模型连接，失败不能降级成模拟模型或复制凭据。

模型创建 Word、Excel、PPT、Markdown、文本、代码六份文档，导入隔离 PDF；Word 创建后真实提问并续行。每份文档至少两次成功写入，创建其余文件后回到第一份继续修改，再次打开同一 PDF 保留原 documentId 和已写批注，逐份 inspect/export。总授权必须恰好7次，不允许逐写入追加授权；核验七份文件文本标记、Excel 真实公式及重读计算值75/67.5、PDF 原页数/正文内容流保持且批注改变、下载200和匿名401。保存原始及续行账本、七份产物、1440/390/320截图、页面错误、真实模型请求和计量回执。`passed=true` 才算完整通过；报告中的 `realModel=true` 是入口模式标记，凭据预检失败且没有模型请求不算真实调用通过。

边界与迁移回归：构建后执行 `vitest run tests/office-task-permission.test.ts tests/office-task-permission.sqlite.test.ts tests/office-task-permission.pg.test.ts`，覆盖七种格式、旧范围兼容、已有文档显式授权、外部修改、导入附件变化、另一文档、多文档独立持久化、SQLite历史迁移与重开、并发幂等、撤销和可信续行。PG必须使用隔离临时schema且不得跳过。此逻辑测试不能替代上述真实验收。

## 新 PPT 任务范围授权（2026-10-30）

Node 24、当前工作区构建与 Vite 5173 可用时运行 `ACCEPTANCE_MODEL_ID=sophnet/GLM-5.2 node --import tsx scripts/acceptance/session-control-real-model.ts <证据目录> --ppt-task-scope`。模型必须已在现有网关中配置和授权；使用独立 SQLite、附件、cookie 与宿主，经现有网关及计量调用真实模型，不更改日常模型配置。直接提供合成材料，首次“允许本任务”后创建 1 份 PPT，回答阻塞问题并跨轮回读，保存大纲、纠正生成模式、逐页生成 10 页、检查、导出并确认完成。原生 Office 和受信操作信封可以混用，但必须共用同一范围。

严格核对原始及续行两轮账本：整个流程仅 1 次授权、只创建 1 份文档、10 次成功逐页生成、实际 PPTX 恰好 10 页且保存完成状态；不使用 compose/transact 替代生成。检查附件下载 200、匿名 401、1440/390/320px 授权卡与键盘决定、实际模型调用及计量回执。报告须 `passed/cleaned/realModel/isolated=true`、`officeApprovalCount=1`、`approvals.length=1`、`pageErrors=[]`。保留中途失败事实；这条入口验证首次一次授权，不证明所有既有授权均可零次，也不覆盖已有/上传文档范围、在线 Web 或安装包。

无模型逻辑回归：构建后运行 `vitest run tests/office-task-permission.test.ts tests/office-task-permission.pg.test.ts tests/personal-local-approval-projection.test.ts tests/session-approval-policy.test.ts tests/session-approval-policy.pg.test.ts tests/native-run-approval-policy.test.ts tests/tool-discovery-permissions.test.ts`。验证权限边界、撤销、过期、外部修改断链、受信续行、严格/强制策略、重启恢复、前后置权限复核、并发决定和 SQLite/隔离 PostgreSQL 事务；PG 跳过不能计为通过。前端覆盖 `CapabilityAuthorizationPage.test.tsx`、`InteractionDock.test.tsx`、`HomeAttentionCard.test.tsx`。

## PPT 生成模式纠正与跨轮回读（2026-10-30）

Node 24、当前工作区构建与 Vite 5173 可用时运行 `node --import tsx scripts/acceptance/session-control-real-model.ts <证据目录> --generation`。使用独立 SQLite、附件与 cookie，通过现有模型网关、授权和计量链路调用真实模型：阻塞提问并回答、跨轮读取原问题回执、读取临时项目材料、创建文稿、按真实模板页启动大纲、在生成前改为 newTheme/tech、逐页生成四页、检查、导出、确认完成。不得用 compose/transact 插页替代逐页生成；检查 PPTX 内持久化状态、恰好四页、附件下载与匿名拒绝。报告要求 `passed/cleaned/realModel/isolated=true`，每次模型调用都有计量回执；保存原始失败调用，不能以最终成功掩盖恢复过程中的错误。该入口不写日常数据，不证明其他模型、在线 Web 或安装包已验收。

## 会话过程顺序（2026-10-30）

Node 24、当前工作区构建与 Vite 5173 可用时运行 `node --import tsx scripts/acceptance/session-control-real-model.ts <证据目录> --process-order`。复用独立 SQLite、附件、cookie 与浏览器上下文，经现有授权模型网关和计量链路调用真实模型，先读取不存在的临时项目文件，再恢复读取、写入与重读清单。浏览器观测真实流式思考、说明、失败、成功和最终回复，核验已有步骤不重排/重建、结束不自动收起、失败原位可见、1440/390/320px、键盘折叠与刷新顺序。报告要求 `passed/cleaned/realModel/isolated=true`、每次调用都有计量回执，`processOrder.reordered/remounted/pageErrors` 均为空（`pageErrors` 在报告顶层）。观测文件和截图保存在证据目录；不伪造或重放模型响应。此入口不代表截图中 PPT 故障、特定 GLM 模型、在线 Web 或原生安装包已通过验收。

## 多设备会话连续性第一批（2026-10-30）

`node scripts/acceptance/personal-provider-apps.mjs .local/session-continuity/final-browser` 追加服务连接读取失败恢复、390px 键盘断开确认与重试、真实断开后刷新保持、设置布局及客户端账号信息隐藏检查；仍使用独立 SQLite、附件、Cookie 和端口，不调用模型。

`node scripts/acceptance/connection-card.mjs .local/session-continuity/pairing-ui` 验证显式发起配对、双端核对数字、390/320px 与键盘路径。它是全拦截 API 的 UI 夹具，不访问业务库，不证明物理相机、真实跨设备网络或模型调用；协议层另运行 `tests/peer-remote-connectivity.test.ts` 的隔离配对用例。两份浏览器报告均要求 `passed=true`、`cleaned=true`、`pageErrors=[]`。范围、证据与未完成依赖见 [实施记录](../../docs/reviews/2026-10-30-session-continuity-implementation.md)。

## 个人提供方应用所有者与连接（2026-10-30）

Node 24 下先构建当前 API，并保持工作区 Vite 5173 可用，运行 `node scripts/acceptance/personal-provider-apps.mjs`。脚本启动独立 personal-local 宿主（临时 SQLite/附件/cookie/端口），使用明确命名的本地 secret-input 协议提供方验证登记失败恢复、键盘提交、真实保存、宿主重启后保持同一应用、显式选择、完成连接、原绑定重新授权，以及已有连接时继续添加。检查 1440/390/320px；成功响应来自真实 API，仅首次保存注入 503 验证错误恢复。

证据默认在 `.local/identity-connector-personal-apps/browser/`，也可通过第一个参数指定目录。要求 `report.json` 中 `passed=true`、`cleaned=true`、`pageErrors=[]`，并检查截图。结束关闭自有宿主与浏览器、删除临时业务目录；不会写日常使用的数据库或配置。该验收不调用模型，不证明真实 GitHub/飞书 OAuth 或设备身份迁移完成。详见 [个人应用批次](../../docs/plans/2026-10-30-personal-provider-app-ownership.md)。

## Mac 商店开发包（2026-10-29）

`node scripts/acceptance/desktop-package.mjs --app <实际签名的KeeCo.app> --evidence <独立证据目录> --version <版本号> --mas`
验证已签名 MAS development 包的首次启动、系统钥匙串、SQLite、包内前端、设置持久化与重启恢复。`--mas` 仅接受 `com.keeco.desktop`，在 macOS 管理的容器内使用唯一临时目录，清理只针对该次目录及独立验收钥匙串，不删除整个容器。报告须 `cleaned` 和 `keychainCleaned` 同时为 true；追加 `--hold` 可保留原生窗口供检查，并在证据目录写入 `continue` 后继续退出/重启及清理。追加 `--hold-after-relaunch` 会在重启后再次保留窗口，供验证文件授权恢复；写入 `continue-relaunch` 后完成清理。这不是 TestFlight 安装或模型/终端/外部智能体验收；手动执行的能力检查应另存真实证据。

## 创建项目弹窗（2026-10-29）

图标配色补充：`node scripts/acceptance/create-project-dialog.mjs .local/project-appearance` 同时验证图标／颜色创建、编辑成表情、重载显示、恢复默认、键盘与明暗窄屏选择器。构建后运行 `vitest run tests/project-appearance.test.ts tests/projects-isolated.pg.test.ts`，分别在独立 SQLite 与 PostgreSQL 临时 schema 核验迁移、持久化、幂等与权限；PostgreSQL 缺少独立测试配置时会跳过，不可记为通过。

当前工作区 Vite 5173 与已编译 API 可用时，运行 `node scripts/acceptance/create-project-dialog.mjs`。脚本使用独立临时 SQLite、附件目录、cookie 和浏览器上下文，验证名称创建、目录自动命名与手动名称保留、选取取消、说明折叠、真实持久化与重载、提交失败重试、键盘关闭和焦点恢复，以及 390/320px 缩放时的草稿连续性。原生目录选择器使用受控宿主端口返回真实临时目录，不代表操作系统选取窗口验收；不调用或替代模型。结果位于 `.local/create-project-dialog/`，要求 `passed=true`、`cleaned=true`、`pageErrors=[]`。详见 [改动与验收记录](../../docs/reviews/2026-10-29-create-project-dialog.md)。

## 智能体产品路径（2026-10-29）

会话标题事件：Node 24、当前 API 构建和 Vite 5173 可用时运行 `node scripts/acceptance/session-title-stream.mjs .local/session-title-stream-browser`。使用独立 SQLite、附件、cookie 和浏览器，经实际 PATCH 改名和真实 SSE 验证空会话第 0 条事件、详情与消息页读序交错、项目导航同步、桌面当前会话不再触发 15 秒占位标题补读、390px 实时改名、断网期间修改后重连及刷新恢复。只延迟真实消息页读取，不伪造事件或调用模型；报告须 `passed/cleaned/isolated=true`、`pageErrors=[]`，并核对 `renameSequence` 与 `initialItemWatermark`。`vitest run tests/session-event-routes.test.ts` 验证空流与权限边界；重建手机受信包后执行 `vitest run tests/mobile-trusted-session-entries.test.ts -t 'empty native event cursor'` 验证实际 bundle/SQLite 重开续读。后者是 Node VM 受信包检查，不是原生安装验收；本脚本不验证自动标题模型质量。

项目会话批量分页：Node 24、当前 API 构建和工作区 Vite 5173 可用时，运行 `node scripts/acceptance/project-session-batches.mjs .local/project-session-batches`。使用独立 SQLite、附件、cookie 和浏览器上下文，验证三个展开项目合为一次首屏请求、没有逐项目旧接口读取、50+10 分页、后续页失败保留已有会话及同游标键盘重试、390px 按需展开。报告须 `passed/cleaned=true`、`pageErrors=[]`、`legacyRequests=0`；仅对分页 HTTP 注入故障，不调用或替代模型。`vitest run tests/project-session-pages.test.ts` 验证 SQLite 和独立 PostgreSQL 临时 schema 的跨 200 条分页、时间戳并列、微秒游标、逐组授权及撤权；PostgreSQL 缺少独立配置时跳过不能记为通过。先执行 `npm run build:trusted -w @keeco/mobile`，再执行 `vitest run tests/mobile-trusted-session-entries.test.ts -t 'project batch pages'`，验证实际受信 bundle 在 Node VM 中的 SQLite 重开续页和身份拒绝；该检查不代表 Android/iOS 安装包验收。

手机首页最近会话：Node 24、当前 API 构建和工作区 Vite 5173 可用时，运行 `node scripts/acceptance/mobile-home-recent.mjs .local/mobile-home-recent`。使用独立 SQLite、附件、cookie 和浏览器上下文，通过实际 API 创建临时项目及空会话；验证 390/320px 首屏最近三条包含项目会话、复用导航数据、键盘查看全部和恢复焦点、进入后返回及刷新保留草稿、共享项目区域折叠持久化，以及列表读取失败后的真实接口重试。只中断列表 HTTP 读取，不调用或替代模型；报告必须 `passed/cleaned=true`、`pageErrors=[]`。真实首页待处理路径使用 `session-control-real-model.ts <证据目录> --mobile-home`，核对实际授权模型调用和计量回执。窄屏浏览器通过不能替代 Android/iOS 原生安装包或在线 Web 验收。

任务停止与完成后反馈：Node 24、当前工作区 API 构建及 Vite 5173 可用时，分别执行 `node_modules/.bin/tsx scripts/acceptance/session-control-real-model.ts .local/product-task-stop-real --stop` 与 `node_modules/.bin/tsx scripts/acceptance/session-control-real-model.ts .local/product-feedback-real --feedback`。前者在真实模型提出工具审批后，通过 390px 共享输入框键盘停止，核验 202 控制回执、权威取消终态、未批准操作无成功执行回执以及刷新后的取消/用户放弃去重；后者实际完成提问、审批、文件交付与人工确认，再提交负反馈、刷新读取并重复提交，核验反馈记录身份和匿名完成后问题样本各不重复。仅走现有授权/计量网关，独立 SQLite、附件、cookie 和浏览器上下文，报告须 `passed/cleaned/realModel=true` 且 `pageErrors=[]`；检查每次模型调用及计量回执。`vitest run tests/session-reply-feedback.sqlite.test.ts tests/session-reply-feedback.pg.test.ts tests/product-rum.test.ts` 验证共享契约、持久化和权限；PostgreSQL 无独立配置时跳过不能记为通过。负反馈是完成后用户报告问题的信号，不直接证明执行状态错误；原生手机传输另行验收。

资料分表存储：构建后运行 `vitest run tests/data-generation-parts.test.ts tests/data-plugin-publications.test.ts tests/data-plugin-exploration.test.ts tests/data-plugin-lifecycle.test.ts`，在独立 SQLite 验证旧版本迁移、归档摘要一致、重开、事务回滚、级联清理及有界表格分页；不调用或替代模型。真实会话命令分别追加 `--structured` 与 `--archive`，验证 JSON/XLSX 分析及发布、导出、恢复、固定版本读取和释放保留。报告应同时为 `passed=true`、`cleaned=true`、`realModel=true`，且 `storage.version=2`、`inlinePayloads=0`、`missingParts=0`；SQLite 通过不能代表 PostgreSQL、向量索引或日常全部资料库已升级。

资料抽取缓存：构建后运行 `vitest run tests/office/extraction-cache.test.ts tests/office/attachment-text.test.ts tests/local-project-data.test.ts`，验证实际 Office worker、来源变化、撤销、旧账号缓存隔离及完整载荷容量。项目用例自行创建并清理独立 SQLite、附件和 cookie；不安装或替代模型。真实模型路径使用下述资料会话命令追加 `--structured`，覆盖 JSON 与多工作表 XLSX 的接入、金额和来源。缓存是有界进程内派生数据，既不是资源 ID，也不是访问授权；不能用缓存命中替代原资源校验。

数据工具入口：`node --import tsx scripts/acceptance/datamind-session-real.mjs <证据目录> <已有授权模型标识> --auto-close` 在隔离 SQLite、附件和 cookie 中跑真实资料会话。报告须验证首轮模型请求只包含接入、查询、读取、检索四个数据工具，以及精确金额、排除项和来源；追加 `--exploration` 验证高级工具按需发现与八项实际探索调用。`offeredTools` 只记录工具标识，不记录提示词或凭据；运行成功及清理成功必须分别检查。编译或注册测试不能替代模型实际收到的工具面与最终资料答案验收。

模型来源与默认值：`node --import tsx scripts/acceptance/device-model-settings-real.mjs <证据目录> <已有授权模型标识>` 在独立 SQLite、附件及 cookie 中验证空来源、连接服务、默认模型权威来源、真实模型验证、保存与刷新恢复，覆盖 1440/390/320px。调用沿用现有桌面模型网关与计量链路；模型缺少上下文配置或授权时明确失败。元数据与 UI 分组检查不调用模型，不能替代在线企业目录或原生手机验收。

考拉统一提醒策略：构建当前工作区后，运行 `node scripts/acceptance/companion-notification-policy.mjs`。使用实际 Electron、独立 SQLite、附件、cookie 和宿主配置，验证旧本机暂停迁入账号、键盘保存、390/1440px 布局、宿主重启恢复，以及账号时段在浮窗的实际消费。该路径不安装或调用模型，不代替真实任务或系统通知弹出验收。结果默认在 `.local/companion-policy-browser/`，要求 `passed=true`、`cleaned=true`、`pageErrors=[]`。

使用 Node 24，在当前工作区 `tsc -b` 构建完成、Vite 5173 可用时运行 `node --import tsx scripts/acceptance/agent-product-navigation.mjs`。入口创建独立 SQLite、附件目录及 cookie，验证首次打开与模型修复入口的草稿保留、系统技能管理权限及按需指令展开、资料搜索/移除与原件保留、会议日期/项目跨页筛选、键盘进入后返回和刷新恢复。覆盖 1440/390px，不调用或替代模型。结果位于 `.local/agent-product-browser/`，必须同时 `passed=true`、`cleaned=true`、`pageErrors=[]`。

该入口可追加证据目录参数，保存每轮独立报告；共享状态验收同时拦截资料读取 HTTP 请求，区分等待、503 失败、403 访问撤销与空结果，检查原因保留并恢复真实接口后通过键盘重试。共享 GET 恢复最多等待 30 秒，失败断言等待 40 秒；不能因脚本先超时而判定界面从未显示失败。HTTP 故障注入不替代任何模型或 ASR 调用。

桌面录音防休眠单独运行 `node scripts/acceptance/meeting-wake-lock.mjs`：实际 Electron 与 OS powerSaveBlocker，检查可信窗口、外部窗口拒绝、释放、刷新及崩溃清理；不替代真实录音或长会议验收，报告在 `.local/meeting-wake-lock/`。真实资料/模型和会议 ASR 结果及未验收范围见 [实施记录](../../docs/reviews/2026-10-29-agent-product-implementation.md)。

会议追加存储检查：`npx vitest run tests/meeting-parts-migration.test.ts tests/meeting-catalog-isolated.pg.test.ts`。SQLite 使用临时目录；PostgreSQL 仅从 `.local/test-database.yaml` 读取独立测试库配置并创建/清理临时 schema，缺少配置时显式跳过，不能记为通过。这些是持久化和授权检查，不替代 ASR／模型验证。`meeting-real-desktop.mjs` 同时检查实际识别转写与修订的分表数量、追平后增量响应、完整历史读取及录音回放；默认短录音不代表一小时验收。

连续录音机制：Node 24、当前 API/桌面构建与现有已授权模型/ASR 可用时运行 `node --import tsx scripts/acceptance/meeting-real-desktop.mjs .local/meeting-long-real --long-recording`。按用户 2026-10-29 调整后的门槛，实际连续采集至少 11 分钟，测试语音在第 5、10 分钟提供检查点，第 5 分钟断开语音传输 40 秒后恢复；沿用最终纪要、原始录音回放、缺口记录与刷新恢复检查。达到墙钟时长后仍等待权威录音时长持久化，不用计时器冒充实际采集。`progress.json` 每分钟记录已确认的录音状态、时长、来源数和附件数，最终以 `report.json` 的 `passed/cleaned/realModel/realAsr` 及实际调用回执为准。进程仍活着时继续观察同一个运行，不因观察超时启动副本；运行期间不要重建或重启模型网关后端。输入为标注的合成测试语音，ASR 和模型均真实调用，这项检查验证持续运行机制，不能宣称已完成真人会议内容、物理麦克风、操作系统休眠或移动后台验收。先前已启动的 61 分钟运行保留其原始门槛和报告，不中途改写证据。

## 权限与审批统一（2026-10-29）

Node 24 下先执行 `node_modules/.bin/tsc -b packages/execution-plane apps/api`。`node --import tsx scripts/acceptance/permission-unification-real.ts` 通过现有已授权模型网关和计量链路运行九个场景；使用独立 SQLite、附件、cookie 与实际临时文件，日常身份库只读，不复制供应商凭据。`ACCEPTANCE_MODEL_ID` 可选择已有授权模型，`PERMISSION_REAL_CASES` 选择场景，`PERMISSION_REAL_EVIDENCE` 选择报告目录。报告须同时 `passed=true`、`cleaned=true`、`errors=[]`，并核对调用计量回执。

保持当前工作区 Vite 5173 可用，执行 `node scripts/acceptance/permission-unification-ui.mjs [证据目录]`，验证真实设置保存、重载、直达、授权两个主视图与筛选保持、窄屏、键盘和错误重试；不调用模型。报告默认在 `.local/permission-unification-ui/`。PostgreSQL 测试仅使用 `.local/test-database.yaml` 的独立数据库临时 schema；相关测试、结果及日常宿主集成阻塞见[验收记录](../../docs/reviews/2026-10-29-permission-approval-unification.md)。

## 起始页布局与处理记录（2026-10-29）

运行 `node scripts/acceptance/home-layout.mjs`，需要当前工作区 Vite 5173 和已编译的 API。脚本创建独立 SQLite、附件目录和 cookie，验证待办真实读写、完成后从全部待办恢复、日程返回、日历来源管理入口、待处理事项读取、侧栏搜索、共享阅读宽度输入框、窄屏、明暗主题与失败恢复。首页就地显示待办读取失败/部分失败和日历来源异常，保留恢复入口与已有内容；全部待办为直接入口，运行任务预览最多三条并保留全部入口。界面投影夹具不执行或替代模型，不接触日常业务数据。报告和截图在 `.local/home-layout/`；核对 `passed`、`cleaned`、`pageErrors`，如存在 `shutdownForced` 则表示隔离宿主经超时监督结束。详细范围见 [验收记录](../../docs/reviews/2026-10-29-home-layout.md)。

运行 `node scripts/acceptance/home-attention.mjs` 对比待办读取性能：独立 SQLite、附件目录和 cookie 中保存 48 个会话、4,800 条普通历史记录和一条待回答问题，比较旧版全会话读取与筛选接口的实际请求数、字节数和耗时，并验证桌面/390px 首页只读筛选接口、不附加输入原文。报告和截图在 `.local/home-attention/`。此测试不调用模型、不替代模型，也不使用日常业务数据。

## 手机记忆与设置反馈（2026-10-28）

当前工作区 Vite 5173 与 `apps/api/dist` 构建可用时，使用 Node 24 运行 `node --import tsx scripts/acceptance/mobile-feedback.mjs`。入口启动独立 SQLite、附件目录、cookie 与 Chromium/WebKit，实际验证记忆新增、保存、刷新恢复、版本历史、键盘关闭、窄屏布局和设置单标题，不拦截业务 API、不调用模型。结束清理临时数据；`.local/mobile-feedback-browser/report.json` 须同时 `passed=true`、`cleaned=true`、`pageErrors=[]`。原生会议与真实 ASR/模型的证据及未验证边界见 [手机反馈修复记录](../../docs/reviews/2026-10-28-mobile-feedback.md)。

## 外部智能体事件与状态真实验收（2026-10-28）

先以 Node 24 构建 `tsc -b apps/api apps/desktop`，保持当前桌面宿主的已授权模型网关可用，运行 `node --import tsx scripts/acceptance/external-agent-events-real.mjs .local/external-events-real sophnet/qwen3.7-max`。当前入口使用本机已安装的 Codex App Server；路径见脚本。新建独立 SQLite、附件、cookie、Vite、浏览器以及 Codex HOME／CODEX_HOME，退出后清理自有进程和临时数据。

模型通过已有宿主授权及计量链路调用，Responses 转换器只做协议转换，不使用模拟模型、固定回答或预录工具输出。覆盖真实搜索无匹配与显式非零退出、工具结束与 turn 完成的区分、原生历史无刷新同步、空公开 reasoning 不误报无回复、实体 ID 重载稳定、真实取消确认、窄屏／键盘及匿名读取拒绝。报告须同时 `passed=true`、`cleaned=true`、`errors=[]`，并核对实际模型请求及计量回执。

该入口不代表所有外部提供方、网络断连／进程重启或安装包验收；完整发现、最终证据与边界见 [外部事件状态审查](../../docs/reviews/2026-10-28-external-agent-event-semantics.md)。

断连与重启扩展：`node --import tsx scripts/acceptance/external-agent-recovery-real.mjs .local/external-recovery-real sophnet/qwen3.7-max`。入口构建当前生产前端，创建独立 Node 后端进程和隔离数据库；实际断开浏览器网络、终止只读观察进程、SIGKILL 后端并重启、SIGKILL Codex 执行进程并显式续写。核验原 cookie／文档不变、事件前缀不丢失、源完成事实补齐、条目 ID／revision 稳定、无重复可见消息、无自动任务重跑；同时覆盖后端重启时源仍离线的组合故障。最终一轮 8 次真实模型请求及其计量回执通过，临时环境已清理。范围与失败记录见 [恢复验收](../../docs/reviews/2026-10-28-external-agent-recovery-real.md)。

## AI4S 插件 A2A 接入真实验收（2026-11-03）

先构建 `tsc -b`，再运行 `node --import tsx scripts/acceptance/ai4s-plugin-a2a-real.mjs .local/ai4s-e-run`（第一参数为证据目录，第二参数或 `ACCEPTANCE_MODEL_ID` 为已授权模型）。入口自启 9 个 AI4S `serve.py`（默认端口 18001–18009；02 用位置参数传端口、09 不支持 `--port` 覆盖），并新建独立 SQLite、附件目录、独立 cookie 与随机主密钥的隔离 personal-local 宿主；结束 kill 全部 python serve 与隔离宿主进程，删除 `mkdtemp` 临时目录，不写日常共享库或真实配置。

Layer 2 是无模型的 A2A 真实互操作：逐一校验 agent-card（`protocolBinding=JSONRPC`、url 以 `/a2a/v1` 结尾、skills 非空）、`SendMessage`→终态、同 messageId 幂等同 taskId、`GetTask`、`CancelTask`、未知 taskId 返回 `-32602`；06／07 用真实长任务验证 working→轮询→completed。7 个 completed，04／05 按各项目契约走 failed 路径。Layer 3 在隔离宿主内经 HTTP 验证 9 个 ai4s provider 列表、setup（keeco 拒绝、api-key 保存）、能力授权开关、`linkObservedSession` 后端 UUID v7 关联及一次真实 connection.run 与审计账本行。Layer 4 才是真实模型会话级联调（选择／提及 ai4s 智能体→会话模型经授权网关调用 `external.*.run`→结果回传）；隔离宿主无已授权网关凭据时如实标记「未验证」，全程禁止 mock／固定回复／预录响应。启用真实会话层：在命令追加 `--session <modelId>`（或复用第二参数）；模型不可用（未提供 modelId 或默认模型探测 available=false）时该项标 unverified 并写明「模型网关/授权不可用」，不冒充通过。

报告须同时 `passed=true`、`cleaned=true`、`errors=[]`，并核对 `unverified` 与逐项目结果。机器证据在 `.local/<evidence>/report.json`（含 layer2／layer3／projectResults／modelSession）；完整范围、逐项目通过／不支持／未验证表、实施偏差与缺陷见 [AI4S 插件 A2A 接入验收](../../docs/reviews/2026-11-03-ai4s-plugin-a2a-acceptance.md)。该入口不代表已完成真实模型会话层联调或本地 8080 ingress 探测，二者按实际结果标记，不据隔离层通过冒充。

## Harness 真实模型恢复调试（2026-10-28）

按当前 AGENTS.md，涉及模型的调试只允许真实调用；下文历史使用模型夹具的入口不适用于当前调试要求。

保持现有桌面宿主及企业资源授权可用，先用 Node 24 执行 `node_modules/.bin/tsc -b apps/api`，再运行 `node --import tsx scripts/acceptance/harness-real-model.ts`。默认通过既有设备资源网关调用 `sophnet/qwen3.7-max`，日常身份库只读；不复制供应商密钥、不更改日常模型配置。测试使用 `.local/test-database.yaml` 的独立测试数据库、临时 schema 和附件目录；无浏览器或登录 cookie。真实工具仅向该 schema 写入计数记录。

覆盖输入／模型回执／工具回执确认丢失及重试耗尽、SIGKILL 与自然租约过期后的接管、未进入模型的准备状态恢复、外部执行结果未知时拒绝重跑、处理确认／最终结算确认丢失、补充输入重复投递、真实推理流取消、工具回执落库时取消及结算后台重试。核对真实请求数、工具执行数、持久化输入、回执不变、旧租约写入拒绝及每次成功模型请求的一条网关计量回执。结算用例按真实时间等待，不使用虚拟时钟。

`HARNESS_REAL_CASES` 可指定脚本中的逗号分隔场景；`HARNESS_REAL_EVIDENCE` 指定证据目录，默认 `.local/harness-real-model`；`ACCEPTANCE_MODEL_ID` 显式选择已授权模型。测试请求明确限制为每次 2048 输出 token，以限制调试消耗；不修改产品的模型能力上限与 256000 回退值。

报告的 `passed` 只代表已执行的场景，须同时检查 `cleaned` 和 `unverified`。此入口没有声称完成真实截断续接及其并发矩阵：远端须先声明 `outputContinuationProtocol=durable-output-v1` 并升级对应实现，才能在真实供应商截断下继续验收。禁止人为修改 finish reason 或用预录响应补齐。记录见 [真实模型 Harness 调试](../../docs/reviews/2026-10-28-harness-real-model-debug.md)。

## 业务能力编译与会话工作区（2026-10-27）

Node 24 构建 `node_modules/.bin/tsc -b apps/api` 后，运行 `KEECO_BUSINESS_SESSION_UI=1 node_modules/.bin/vitest run tests/local-creator-harness.test.ts -t business-system`，再运行 `node scripts/acceptance/business-workflow.mjs`。前者连接完整原生 Harness 与生产会话 UI，后者覆盖实际编译产物的版本、错误重试与导出。均使用临时 SQLite、独立附件、cookie、浏览器及页面服务，不向日常库写入实体；模型为确定性协议夹具。报告分别在 `.local/business-session/`、`.local/business-workflow/`，须同时 `passed=true`、`cleaned=true` 且异常为空。实际范围见 [编译与会话联调](../../docs/reviews/2026-10-27-business-system-compiler-validation.md)。

## 真实模型与桌面会议

构建当前工作区后，用 Node 24 执行 `node --import tsx scripts/acceptance/meeting-real-desktop.mjs .local/meeting-real-desktop/<轮次>`。入口启动完整桌面宿主、OS 钥匙串、独立 SQLite／附件／cookie 及无热更新的独立 Vite 服务。现有开发桌面须保持运行且授权可用；该进程只读现有账号与设备连接，逐次经现有企业资源入口调用 `sophnet/qwen3.7-max` 和 `fun-asr-realtime`，不复制供应商密钥，不替换模型或识别输出。

可通过 `ACCEPTANCE_MODEL_ID` 显式选择既有授权网关内的真实整理模型，不修改日常配置。追加 `--speech-gap` 在实际识别后中断 ASR 传输 40 秒，恢复实际音频发送后结束会议，核验首次中断时间写入会议证据、API 重读和页面刷新后仍保留，并用键盘展开中断说明；原始录音仍须保存并可回放。这只证明已观察的传输中断被保留，不证明所有语音都被补齐或精确定位丢失区间，也不是一小时会议验收。

入口会在会话权威已无运行和待执行输入后，核验页面不再显示“进行中／排队中”和“停止”。追加 `--settlement-read-race` 在最终整理运行期间重载页面，将实际读取到的运行中响应暂缓到真实任务结束后原样送达；随后核对实际结束记录为 `notice`，以及页面恢复空闲。没有改写会话响应、模型输出或运行回执，用于覆盖不同读取完成顺序导致的旧状态滞留。

默认输入是本地生成的中文预录 WAV，经桌面 getUserMedia、真实 ASR、会议 Agent、持久化及回放。三段发言包含交付日期更正和未批准预算；验证会中更新、窗口隐藏时连续采集、结束收尾、回放、390px 布局及重载。默认模式不是物理麦克风、实际会议系统音频或安装包验收。

待办保留检查要求首版已记录小林的原分工与周五期限，后续改期有随修订保存的 `actionChanges` 和第 2 段引用，最终待办仍保留小林并改为下周一。摘要或决定写对日期不能替代待办保留；未批准预算仍须处于未决状态。结构与持久化检查可运行 `npx vitest run tests/meeting-action-changes.test.ts tests/local-meetings.test.ts tests/meeting-digest.test.ts`，其中不调用模型，真实语义验证仍使用本入口。

追加 `--action-withdrawal` 增加第 4 段测试语音，明确取消小王核对预算的安排；先验证该承诺实际保存，再验证引用真实撤回转写的 null 去向、正确的上一版待办位置，以及其他承诺和未决预算不被移除。该模式保留实际变更记录到报告的 `actionChangeHistory`，模型与识别结果均来自真实调用。

默认流程同时核验通用插件工作区描述：结束并保存真实会议后，仅将隔离浏览器的 UI 标签恢复为历史格式，刷新后用键盘打开，确认同一标签转换为插件贡献且纪要保持。结果记录于 `workspaceContribution`；不会改写业务记录、替换模型或 ASR 响应。

追加 `--composer-entry` 验证通用输入框贡献的新会话创建：实际创建请求返回前保留响应，在等待期间继续修改草稿与执行选项，检查重复入口禁用、只创建一次、跳转后保存最新完整草稿快照。随后继续实际录音、ASR、模型整理和回放流程。仅延迟原始 HTTP 响应，不构造会话 ID 或模型结果。 追加 `--background-recovery` 检查实际另一会话提交、同一录音继续、真实语音重连及左侧导航返回；直接创建的会议不要求出现在考拉浮窗。基础流程还核验已认证宿主发布唯一且生效的会议 UI 绑定，另检查会议贡献的桌面键盘开合、390px 会话菜单开合和语音设置读取／关闭；全程保留原纪要，并继续验证原文、后台过程及历史标签恢复。

用户于 2026-10-27 授权系统声音＋麦克风验证。真实采集入口追加 `--app /绝对路径/KeeCo.app --system-audio --background-recovery`，必须使用当前工作区构建的 macOS 应用包，并完成其操作系统权限。此模式不启用假媒体设备：本地 WAV 由 afplay 播放，直接测量系统音轨，混入物理麦克风，再连接真实 ASR。覆盖其他会话提交、ASR 断线、考拉返回、隐藏窗口、刷新后键盘继续与旧录音保存。`--trace-permissions` 仅用于记录原权限判定，不代表正常运行验收；`--launch-services` 是排查进程权限归属的实验启动方式，尚未完成验证。用户随后要求跳过系统密码解锁，当前真实采集未通过，详见 [后台会议与恢复验收](../../docs/reviews/2026-10-27-meeting-background-recovery.md)，不可记为通过。

报告含调用状态、耗时、token 和自有测试转写，不含凭据。先完成构建再运行；开发宿主热重启会断开已有授权通道并使流式转写失败，不得把此轮计为成功。脚本结束关闭自有进程、清理临时数据和验收钥匙串；仅 `passed=true` 且 `cleaned=true` 才算完整通过。

追加 `--conversation` 可验收左侧会话展示：后台整理过程默认折叠、键盘展开／收起、完整转写按需展开、持续录音时保留未发送草稿、字幕区域高度稳定、自动整理请求不重复吸顶。记录见 [会议会话展示验收](../../docs/reviews/2026-10-26-meeting-conversation-presentation.md)。

追加 `--operation-origin` 从隔离 SQLite 核验整理任务的 service 身份、结构化请求和 notice 投影，确认自动整理没有创建 human 输入，同时实际提交一条补充并检查它才是 human 输入。与 `--conversation` 一起使用；纪要保存后还须等待共享任务及真实补充处理结束，避免验收主动断开未结束的模型请求。见 [会议整理操作来源验收](../../docs/reviews/2026-10-26-meeting-operation-origin.md)。

## 会议录音与实时整理（2026-10-26）

Node 24 构建 `node_modules/.bin/tsc -b apps/api apps/desktop` 后，执行 `node scripts/acceptance/meeting-duplex.mjs` 和 `node scripts/acceptance/meeting-duplex.mjs .local/meeting-duplex-desktop --desktop`。两次各自启动独立 SQLite、附件目录、cookie、浏览器 profile、Vite、模拟 ASR 与模型服务。桌面模式使用隐藏的 Electron 测试窗口，保持应用主窗口相同的沙箱和后台节流配置，不启动日常桌面宿主或读取真实会议。

覆盖首段转写立即启动整理、首轮已授权工具定义、模型认证失败时录音与转写继续、键盘重试、同一整理任务持续消费新增原文、1440px/390px、真实一分钟音频轮换、计时超过一分钟、片段回放、结束收尾及刷新恢复。报告 `.local/meeting-duplex/report.json` 与 `.local/meeting-duplex-desktop/report.json` 均须 `passed=true`、`cleaned=true`、`pageErrors=[]`。真实供应商、操作系统系统音频权限、休眠及长时会议不在此模拟验收范围，详见 [修复与验收记录](../../docs/reviews/2026-10-26-meeting-duplex-recovery.md)。

追加 `--settings-only` 仅执行会议设置保存、重载、新会议默认、旧会议覆盖、窄屏与模拟权限等待取消，不采集音频。该入口的完整模式也覆盖切换新会话后继续原录音、考拉会话返回原会议、转写连接中断后保留采集并重连、页面刷新后恢复旧录音并继续，以及窄屏和键盘入口。`companion-window.mjs` 补充真实桌面浮窗跨窗口状态与返回路径验证；其会议状态由明确的协议夹具提供，实际音频采集仍由 `meeting-duplex.mjs` 验证。见 [后台会议与恢复验收](../../docs/reviews/2026-10-27-meeting-background-recovery.md)。

完整受信桌面宿主增加 `--native-host`；此模式由实际桌面宿主启动独立后端和考拉原生浮窗，浮窗接收当前录音容器的真实观察，不注入会议状态夹具。`--virtual-audio` 仅在验收 profile 内将输入替换为 WebAudio 440Hz 测试音，并将 AudioContext 输出设为 `sinkId: {type: 'none'}`；仍使用真实 AudioWorklet、MediaRecorder、Opus、IndexedDB、附件 API 和普通 Session 整理任务。此模式不申请物理音频权限，录音文件用 OfflineAudioContext 解码校验时长及非静音能量，不播放扬声器。ASR 和模型依然为明确的协议替身。可增加 `--soak-minutes=22` 进行真实墙钟时间的隐藏主窗口持续录制，每分钟核验同一采集和已保存片段；结束时经考拉返回、刷新续录、保存和最终整理后清理。命令执行本身不等于通过，须核对报告和实际等待时长。

## 日程打开会议与会议记录（2026-10-26）

Node 24 执行 `node scripts/acceptance/agenda-recording.mjs`。入口自行启动当前工作区 Vite、独立 SQLite、附件目录、cookie 和浏览器上下文；验证 1440px／390px 弹窗、键盘关闭恢复焦点、仅打开不创建会话、开启记录关联权威会话并实际采集音频、暂停保存及刷新不重启录音。使用合成麦克风、本机 ASR 对端与显式会议启动替身，不打开真实会议或访问日常数据库。退出关闭自有服务并清理临时目录，报告 `.local/agenda-recording/report.json` 须 `passed=true`、`cleaned=true`、`pageErrors=[]`。真实系统音频权限和外部客户端入会不在本轮范围，见 [验收记录](../../docs/reviews/2026-10-26-agenda-recording-dialog.md)。

## 模型失败与插件补充输入恢复（2026-10-26）

保持当前工作区 Vite 5173 运行，Node 24 执行 `node scripts/acceptance/model-failure-ui.mjs`。全部业务 API 由独立浏览器上下文拦截，不连接数据库或真实模型。验证 1280px／390px 下插件读取失败停止轮询、错误在手动重试中保持可见、键盘重试成功后恢复读取，以及结束记录先于运行状态到达时核对后端、撤掉停止按钮并保留草稿。有限 SSE 夹具会显示连接恢复提示。报告 `.local/model-failure-ui/report.json` 须 `passed=true`、`cleaned=true`、`errors=[]`；不代表在线测试服务器或真实提供方凭据已修复。

## 跨设备会话与原资源权威移交（2026-10-25）

Node 24 下先执行 `node_modules/.bin/tsc -b apps/api apps/mobile`，再运行以下隔离用例；根 Vitest 会解析包的编译输出，不能依靠仍在运行的监听编译器判断输出已更新。

```sh
node_modules/.bin/vitest run tests/peer-sessions-native.test.ts tests/peer-sessions-cloud.pg.test.ts tests/peer-sessions-multicloud.pg.test.ts
node_modules/.bin/vitest run tests/pg-owner-transaction.test.ts tests/peer-document-handoff.pg.test.ts tests/peer-resources-handoff.pg.test.ts tests/peer-session-handoff.pg.test.ts tests/sync-pg-stores.pg.test.ts
```

PG 用例只读取 `.local/test-database.yaml` 的独立测试数据库配置，创建并清理临时 schema；SQLite、附件与 cookie 也按测试隔离。所有者验收包含原 ID、历史回执、激活失败回滚、封存写入拒绝和同步代次推进；不能据此宣称云端资源移交通道已接通。

保持工作区 Vite 5173 后，使用 Node 24 执行 `node --import tsx scripts/acceptance/peer-sessions.mjs .local/peer-sessions-acceptance http://127.0.0.1:5173`。脚本使用两个独立 SQLite、附件目录、cookie 和真实回环 TLS，验证首页设备筛选、原会话发送、原路返回、草稿恢复及撤销拒绝。模型仅经已有受信宿主的授权与计量通道真实调用；可用 `KEECO_ACCEPTANCE_MODEL` 指定已授权模型、`KEECO_ACCEPTANCE_DATA_ROOT` 指定宿主目录，缺少模型或上下文元数据时明确失败，不提供固定回复。追加 `--navigation-only` 仅验证导航、设置、记忆真实读取与窄屏布局，不调用模型，不能视为发送验收。报告须同时 `passed=true`、`cleaned=true`，页面异常为空。最新路径及真机边界见[移动端导航连续性验收](../../docs/reviews/2026-10-28-mobile-navigation-continuity.md)。

原生会话用例默认跳过；仅显式指定本轮设备且实际执行通过才计为原生证据。物理设备使用独立应用包名和临时数据库，不得替换日常应用数据。两端会话测试均通过既有授权网关调用真实模型，核对成功调用与计量回执；不提供固定回复或模拟模型。

- Android：设置真实 `ANDROID_HOME` 与 Java 21，执行 `npm run build:trusted -w @keeco/mobile`、`npm run sync:native-trusted -w @keeco/mobile`，在 `apps/mobile/android` 构建 `./gradlew :app:assembleDebug :app:assembleDebugAndroidTest`；安装两份 APK 至自有独立模拟器后，执行 `KEECO_ANDROID_PEER_SERIAL=<本轮序列号> node_modules/.bin/vitest run tests/peer-sessions-android.test.ts`。`ANDROID_HOME` 须保留在测试进程环境中。
- iOS：执行 `node apps/mobile/ios/App/TrustedCarrier/build-carrier.mjs`；按 `apps/mobile/ios/README.md` 完成原 UI 准备，在独立 Simulator 构建当前 `App` scheme，派生目录使用 `.local/peer-ios-derived`。执行 `KEECO_IOS_PEER_SIMULATOR=<本轮UUID> node_modules/.bin/vitest run tests/peer-sessions-ios.test.ts`，用例复制当前 xctestrun 并只运行 `KeePeerSessionTests`，结束移除复制的配置。需要本机真实 IPv4 网卡；`KEECO_ACCEPTANCE_MODEL` 和 `KEECO_ACCEPTANCE_DATA_ROOT` 可选择已有授权模型与宿主配置。

物理设备补充：

- iOS：使用 `NativeTests` 配置，`xcodebuild build-for-testing ... -configuration NativeTests -destination 'platform=iOS,id=<设备 UDID>' -derivedDataPath .local/eight-device-ios-derived -allowProvisioningUpdates DEVELOPMENT_TEAM=<已有开发团队>`。安装产物为独立的 `ac.cn.tlaic.keeco.native-tests`（KeeCo 验收）。运行 `KEECO_IOS_PEER_DEVICE=<设备 UDID> KEECO_IOS_PEER_DERIVED=.local/eight-device-ios-derived KEECO_PEER_ADDRESS=<Mac 局域网 IPv4> node_modules/.bin/vitest run tests/peer-sessions-ios.test.ts`。手机需解锁、同网并允许该应用访问本地网络。
- Android：Java 21、`ANDROID_HOME` 配置正确后，构建 `./gradlew -PkeecoTestBuildType=acceptance :app:assembleAcceptance :app:assembleAcceptanceAndroidTest`，安装两份 acceptance APK。包名为 `ac.cn.tlaic.keeco.acceptance`（KeeCo 验收）；运行时指定 `KEECO_ANDROID_PEER_TEST_PACKAGE=ac.cn.tlaic.keeco.acceptance.test`、`KEECO_ANDROID_PEER_SERIAL=<本轮设备>`、`KEECO_PEER_ADDRESS=<Mac 局域网 IPv4>`。须先确认华为系统支持 Android APK，不能以 USB 连接成功代替兼容性确认。
- 测试协调端使用临时随机 Bearer token，结束删除 iOS 临时 xctestrun；产品数据仍经真实双向 TLS。手机系统选择器、页面、锁屏断网和实际能力执行单独记录，不由原生引擎测试推定通过。

人工页面实机验收：先以独立包名安装可正常启动的应用。iOS 可复用 NativeTests 的独立 bundle ID，通过 `xcodebuild build ... -configuration NativeTests SWIFT_ACTIVE_COMPILATION_CONDITIONS=DEBUG -derivedDataPath .local/eight-device-ios-manual-derived` 构建正常宿主；不得把普通 NativeTests 空白 XCTest 宿主当作可用的人工验收应用，也不得全局覆盖 PRODUCT_BUNDLE_IDENTIFIER（会污染依赖 framework 标识）。

设置 `KEECO_PHYSICAL_MOBILE_MANUAL=1 KEECO_PEER_ADDRESS=<Mac Wi-Fi IPv4>` 后运行 `tests/physical-mobile-session.manual.test.ts`。仅在用户在场时展示 `.local/eight-device-acceptance/manual/pairing.png`；扫码只授权临时宿主上的“手机委派电脑实机验收”会话。用户通过真实手机页面发送消息并确认看到结果；报告中的模型调用和授权输入由电脑端实际记录，人工确认另写验收文档。测试最多运行 15 分钟，也可创建同目录 `stop` 文件提前结束，结束清理电脑临时数据库与二维码。手机验收应用中遗留的测试配对不属于日常账号；不要将临时宿主停止后的不可达状态误报为生产可用。未产生真实成功调用时测试失败。

流式专项：`KEECO_REAL_PEER_STREAM=1 KEECO_REAL_PEER_UI=1 node_modules/.bin/vitest run tests/peer-stream-real.test.ts` 启动隔离双宿主和窄屏浏览器，经真实 TLS/模型网关检查最终回答保存前正文已经增长。报告在 `.local/eight-device-acceptance/peer-stream-real.json`，结束清理临时数据。该项不是实机验收。iPhone 原生页面验证在上述真机命令额外设置 `KEECO_IOS_PEER_UI=1`，仅运行 `KeeNativeBridgeIntegrationTests.testRemoteSessionPaintsBeforeRealModelCompletes`；须重新 build-for-testing，并在测试后恢复正常宿主的验收应用。模型未返回 reasoning 时不得合成或声称思考流式已通过。

Android 低层回归类在 `ac.cn.tlaic.keeco.trusted` 包内：`TrustedEngineInstrumentedTest`、`TrustedLifecycleInstrumentedTest`、`SqliteBindingInstrumentedTest`、`PeerTlsInstrumentedTest`。iOS 对应 `KeePeerTlsTests`、`KeeTrustedNetworkTests`、`KeeCredentialVaultTests`、`KeeTrustedAbiConformanceTests`、`KeeTrustedRuntimeAsyncTests`。检查测试数量和失败数，不能只依据 adb 退出码或 Xcode 构建成功。

测试结束清理本轮自有模拟器、AVD 和临时目录，保留报告及日志；不能清理其他任务的设备。物理局域网权限、复杂 NAT、手机文件／材料装配及安装包验收边界见 [最新验收记录](../../docs/reviews/2026-10-25-device-interconnection-acceptance.md)。

## 数字分身首页入口与数据更新

保持工作区 Vite 5173 运行，使用 Node 24 执行 `node scripts/acceptance/companion-home-control.mjs`。使用独立 SQLite、附件、cookie 和浏览器上下文，验证打开首页无会话写入、真实待办事件及补拉更新、输入与焦点保留、分身解析失败后键盘重试进入唯一会话，以及 390px 布局。只验证真实 Session 接纳，不调用真实外部模型或声称首页已经由模型生成。退出清理临时数据；`.local/companion-home-control/report.json` 须同时 `passed=true`、`cleaned=true`。

## 会话计划更新

执行 `node scripts/acceptance/session-plan-ui.mjs`，使用独立 Vite、浏览器上下文和内存会话投影，拦截全部业务 API，不访问日常数据库、附件或 cookie。覆盖回答问题后的续行、计划替换、刷新恢复、结束后键盘展开处理过程及 1280/390/320px 布局。报告 `.local/session-plan-ui/report.json` 须同时 `passed=true`、`cleaned=true`、`errors=[]`；结束清理临时入口与服务。此入口验证共享会话展示，不代表真实模型或桌面安装包验收。

## 移动端会话详情

保持当前工作区 Vite 5173 运行，用 Node 24 执行 `node scripts/acceptance/mobile-session-detail-ui.mjs`。此入口拦截全部业务 API，使用独立浏览器上下文，验证单顶部栏、320px／390px／横屏菜单与输入框、工作区往返及取消重命名保留草稿、深浅色与键盘菜单。退出关闭上下文，不连接数据库或模型。证据位于 `.local/mobile-session-detail-ui/`，报告须 `passed=true`、`cleaned=true`；有限 SSE 夹具保留真实连接恢复提示。不代表手机原生软键盘或后端验收，见 [适配记录](../../docs/reviews/2026-10-25-mobile-session-detail.md)。

## 项目首页卡片

保持工作区 Vite 5173 与当前后端构建可用，使用 Node 24 执行 `node scripts/acceptance/project-overview.mjs`。该入口使用独立 SQLite、附件、cookie、浏览器和临时 Git 目录；目录选择为显式测试端口，不调用真实模型。验证无项目 Tabs 的卡片首页、最近四条会话与完整列表、搜索和返回焦点、共享输入草稿、真实文件读取及关联／更换／取消关联、记忆／收藏／设置卡片入口、深浅主题和 390px 布局。退出清理自有临时资源。

可用 `PROJECT_OVERVIEW_EVIDENCE` 指定证据目录，`PROJECT_OVERVIEW_UI_ORIGIN` 指向当前工作区的独立前端预览。报告须 `passed=true`、`cleaned=true`、`pageErrors=[]`；本轮记录见 `docs/reviews/2026-10-25-project-home-cards.md`。不代表线上 Web、原生文件夹选择器或安装包验收。

## 移动端视口与设置导航

手机单次授权：`node scripts/acceptance/mobile-approval-ui.mjs` 使用真实共享授权卡片与移动请求适配器、显式原生协议夹具，覆盖批准/拒绝、失败重试、草稿保留及 1280/390/320px 键盘路径。独立 Vite 与浏览器上下文不访问业务数据库、附件和日常 cookie，结束自动清理。报告 `.local/mobile-approval-debug/ui-report.json` 必须 `passed=true`、`cleaned=true`、`errors=[]`；此入口不代表物理手机或真实模型恢复验收，边界见 [手机授权调试记录](../../docs/reviews/2026-10-27-mobile-approval-debug.md)。

当前工作区 Vite 5173 运行时，执行 `node scripts/acceptance/mobile-settings-ui.mjs`，并执行 `node scripts/acceptance/mobile-session-detail-ui.mjs`（Safari 内核检查加 `--webkit`）。设置脚本临时挂载共享组件，结束删除入口；两者均隔离浏览器、拦截业务 API，不访问日常数据库。覆盖 320px／390px／横屏布局、底部设置分类、设备错误状态、新建会话单头部、输入及操作可达性；报告须 `passed=true`、`cleaned=true`。WebKit 需已安装 Playwright 对应浏览器。真机和安装包边界见[修复记录](../../docs/reviews/2026-10-27-mobile-viewport-navigation.md)。

共享开发服务持续热更新时，可将当前工作区前端构建到独立临时目录、用 Vite preview 启动仅监听本机的预览，并用 `MOBILE_UI_ORIGIN=http://127.0.0.1:<端口>` 指定会话脚本的前端地址。验收后关闭预览并清理临时构建，不更改日常服务配置。

## 社区技能市场联调

构建当前 API 并保持工作区 Vite 5173 运行。在 community 仓库启动 `COMMUNITY_PREVIEW_PORT=25575 ADMIN_PREVIEW_PORT=25588 PREVIEW_INFO_FILE=/tmp/keeco-community-skill-preview.json node tests/oauth-enterprise.integration.mjs --preview`，等待 `PREVIEW_READY`，再在 KeeCo 运行 `node scripts/acceptance/community-skills.mjs`。可用 `COMMUNITY_PREVIEW_INFO` 指定自有 fixture 信息文件。

此入口创建独立 KeeCo SQLite、附件、cookie、浏览器和内存宿主密钥，验证真实社区 MCP/REST、安装/更新/卸载、个人 Token 发布/fork 幂等、审核隔离和窄屏表单。结束自动清理 KeeCo 自有临时资源；社区 preview 由启动者 SIGTERM，并检查其临时 PostgreSQL 目录、API/UI 子进程均已清除，再删除信息文件。报告 `.local/community-skills-acceptance/report.json` 必须 `passed=true`、`cleaned=true`、`pageErrors=[]`；社区清理另行确认。不得把 fixture 凭据用于日常环境，也不得以本轮结果宣称线上或真实模型质量已验收。详见 [实施记录](../../docs/reviews/2026-10-24-community-skill-hub.md)。

## 点击响应与失败恢复（2026-10-27）

执行 `node scripts/acceptance/click-response-ui.mjs`，使用独立 Vite 和浏览器上下文挂载正式共享请求层、查询策略、账户菜单与文档导航保护组件。全部 API 拦截为显式故障夹具，不访问日常数据库、附件或 cookie；以浏览器虚拟时钟验证完整 30 秒读取预算。

覆盖 1280／390／320px 的读取卡住后超时、键盘重试、草稿保留、当前页菜单关闭、导航保存等待与失败提示、恢复后键盘切换。报告 `.local/click-response-ui/report.json` 须 `passed=true`、`cleaned=true`、`errors=[]`。结束关闭独立服务并删除临时入口。正式后端入口另跑下述 `application.mjs`；此故障夹具不代表在线 Web 或物理手机验收。

## 本地页面加载与导航恢复

`node scripts/acceptance/application.mjs` 使用独立 Electron 宿主、SQLite、附件、cookie、浏览器目录和验收钥匙串身份，检查桌面与本机 Web 的 33 个路由入口及 1440/390px 布局。额外通过应用内导航反复切换会话、资料与自动化，检查保留页面；显式拒绝页面错误边界、插件视图失败以及运行时/HTTP 错误。`--quick` 仅检查 1440px，不能视为窄屏通过。

默认使用工作区 Vite 5173；源码持续热更新时，可将当前前端构建到独立临时目录，启动仅监听本机的 Vite preview，再传入 `APPLICATION_UI_ORIGIN=http://127.0.0.1:<端口>`。`APPLICATION_EVIDENCE` 指定本轮证据目录，报告必须 `passed=true`、`cleaned=true`、`runtimeErrors=[]`、`pageErrors=[]`。脚本清理自己的宿主、临时数据和钥匙串；独立预览及构建目录由启动者关闭和删除，不切换日常运行配置。入口检查不代表所有业务操作、真实模型或安装包验收。

## 运行策略用户路径

Node 24 构建当前 API、保持工作区 Vite 5173 运行后，执行 `node scripts/acceptance/runtime-user-paths.mjs`。使用独立 SQLite、附件、cookie、浏览器 context 和临时内存宿主密钥，验证记忆整理审阅／版本历史／并发冲突／召回预览、模型路由设置与实际调用、变化任务的界面创建／暂停／恢复／共享会话执行，以及宿主重启去重、1440／390px 布局。外部模型为本机确定性 HTTP 对端，不调用真实模型，不写日常数据。报告在 `.local/runtime-user-paths/<timestamp>/report.json`，需 `passed=true`、`cleaned=true`、`pageErrors=[]`。结果与边界见 [实施记录](../../docs/reviews/2026-10-24-runtime-user-paths.md)。 同一入口还验证共享会话中的逐次实际记忆记录、调用切换、归档读取和权限撤销，见 [记忆调用记录验收](../../docs/reviews/2026-10-24-memory-call-records.md)。 记忆界面插件化迁移复用此入口，生命周期和完整路径结果见 [记忆插件界面验收](../../docs/reviews/2026-10-24-memory-plugin-ui.md)。

运行策略入口还通过隔离宿主真实 Cordis Fiber 验证路由与主动任务的停用、恢复、接口拒绝、界面卸载、草稿保留和任务去重，见 [运行策略插件界面验收](../../docs/reviews/2026-10-24-runtime-plugin-ui.md)。不新增生产管理端点。

## 管理台体验回归（2026-10-24）

先启动当前工作区 Vite，再用 `node scripts/acceptance/ui-system-browser.mjs` 建立 KeeCo 独立 TEST schema、附件和 cookie 的管理验收环境（4346/4347）。入口为合成账号的真实注册/登录和独立管理凭据；其目录成员显式引用已有账号。

在 community 仓库运行 `COMMUNITY_PREVIEW_PORT=25475 ADMIN_PREVIEW_PORT=25488 PREVIEW_INFO_FILE=/tmp/community-admin-experience-preview.json node tests/oauth-enterprise.integration.mjs --preview`，等待 PREVIEW_READY。然后在 KeeCo 执行：

```sh
COMMUNITY_PREVIEW_INFO=/tmp/community-admin-experience-preview.json node scripts/acceptance/admin-experience.mjs
```

可用 `ADMIN_EXPERIENCE_EVIDENCE` 选择证据目录。runner 检查 fixture 信息和隔离 origin，关闭自有浏览器；两个 fixture 仍由启动者负责 SIGTERM 清理。结束必须核验临时 schema、临时 PostgreSQL/附件目录及本轮 API/UI 监听均已清除，并删除入口信息文件。不能只以浏览器 passed 宣称清理完成。避免在运行 Umi dev 时并行执行 `max setup`（会重建 dev 生成目录）；可用 `tsc -p admin/tsconfig.json --noEmit` 做类型检查。验收范围、最终证据及工作区阻塞见 `docs/reviews/2026-10-24-admin-experience-audit.md`。

## 核心产品体验

Node 24 构建当前后端，保持当前工作区 Vite 5173 运行，执行 `node scripts/acceptance/product-experience.mjs`。使用独立 SQLite、附件目录、cookie、临时宿主密钥和浏览器上下文，检查技能目录查询/筛选/排序的详情返回与刷新恢复、会话草稿、真实项目创建、主题设置恢复以及 390px 布局；不调用模型。结束关闭自有宿主及浏览器、删除临时数据，报告 `.local/product-experience-acceptance/report.json` 须同时 `passed=true`、`cleaned=true`。

需要同时验收 community 时，先在该仓库启动 `COMMUNITY_PREVIEW_PORT=25375 ADMIN_PREVIEW_PORT=25388 PREVIEW_INFO_FILE=/tmp/community-product-experience-preview.json node tests/oauth-enterprise.integration.mjs --preview`，等待 `PREVIEW_READY`。该进程拥有临时 PostgreSQL、附件和两个 Go 服务。再在 KeeCo 运行 `COMMUNITY_PREVIEW_INFO=/tmp/community-product-experience-preview.json node scripts/acceptance/product-experience.mjs`，可通过 `COMMUNITY_ROOT` 指定 community 仓库路径，默认 `../community`。

community 浏览器用例位于其 `tests/product-experience.browser.mjs`：目录返回/滚动、网络故障重试、账号隔离草稿、发帖防重复提交、回复失败恢复与真实持久化；仅向上述临时数据库写入。网络故障由隔离浏览器注入。跨项目 runner 只关闭自己创建的资源；运行后必须向拥有 community 数据库的 preview 进程发送 SIGTERM，确认其临时数据库目录已删除、API 与 UI 监听端口关闭（必要时关闭本轮 preview 残留的 UI 子进程），删除 preview 信息文件。报告中的 `communityDatabaseCleanup` 为待清理时，不得宣称跨项目清理完成。可用 `PRODUCT_EXPERIENCE_EVIDENCE` 保存每轮独立证据目录。范围与本轮结果见 `docs/reviews/2026-10-24-product-experience-audit.md`。

## 插件内部技能归属

`node scripts/acceptance/meeting-skills.mjs` 与 `node scripts/acceptance/coding-skills.mjs` 使用独立 SQLite、附件与 cookie，验证各自只存在一个父插件、插件详情包含四份 Skill、共享会话选择及刷新恢复，结束清理临时数据。结构与发布生命周期测试见 `tests/bundled-plugin-skills.test.ts`、`tests/meeting-skills.test.ts` 和 `tests/coding-skills.test.ts`。本轮结果和未通过的扩展检查见 `docs/reviews/2026-10-24-plugin-owned-skills.md`。

## 标准插件 Skill 与 stdio

Node 24 下构建当前后端，保持当前工作区 Vite 5173 运行后，执行 `npx vitest run tests/local-agent-plugin-mixed.test.ts`。macOS 再执行 `KEECO_TEST_AGENT_PLUGIN_DESKTOP=1 npx vitest run tests/local-agent-plugin-mixed.test.ts`，验证真实工作区 Electron、私有宿主通道、钥匙串和受管后端。

两组均在独立 SQLite、附件、cookie、浏览器目录中，经界面导入 Skill + 标准 stdio MCP 混合包、安装、授权和启用；同一共享会话加载 Skill 指令并实际调用子进程工具，验证完整重启、升级保留数据、撤销拒绝和停用清理。模型为本机确定性 HTTP 协议对端。证据分别位于 `.local/agentplugins-acceptance/` 和 `.local/agentplugins-desktop-acceptance/`，报告须同时 `passed=true`、`cleaned=true`，桌面组清理专用钥匙串项。不是在线 Web 或安装包验收。边界和实现见 [标准插件验收记录](../../docs/reviews/2026-10-24-standard-plugin-desktop.md)。

## 共享标签与本机终端

Node 24 构建当前后端和前端后，运行 `node scripts/acceptance/user-terminal.mjs`，使用独立 SQLite、附件、cookie、HOME、项目、Vite 和浏览器上下文，验证真实 PTY、共享标签、刷新恢复、控制权、断线、Tab／Ctrl+C／vi、关闭清理及窄屏。桌面能力和目录选择是显式测试端口。

macOS 另运行 `node scripts/acceptance/user-terminal-desktop.mjs`，验证真实当前工作区 Electron 的私有能力通道、受管后端 PTY 和宿主退出清理，无终端能力替身；独立数据、浏览器目录和钥匙串项在退出时清理。证据分别位于 `.local/user-terminal-acceptance/<timestamp>/` 和 `.local/user-terminal-desktop-acceptance/<timestamp>/`，须同时 `passed=true`、`cleaned=true`。不代表 Windows、EXE／DMG 安装或物理输入法验收，详见 [终端实施记录](../../docs/reviews/2026-10-23-cordis-terminal-workspace.md)。

## 项目分支选择

保持当前工作区 5173 前端运行，构建当前 API 后，用 Node 24 执行 `node scripts/acceptance/project-branches.mjs`。使用独立 SQLite、附件、cookie、临时宿主密钥和真实临时 Git 仓库，验证输入框上方的当前分支、已有分支列表、实际切换、未提交修改保留、刷新恢复、390px 窄屏及非 Git 文件夹隐藏入口。目录选择使用显式测试端口，不代表 Electron 原生选择器或在线 Web 验收。证据位于 `.local/project-branches-acceptance/`，报告须同时 `passed=true`、`cleaned=true`；退出清理临时数据。

## 单页设置与主题色

构建当前后端与桌面宿主，并用 `scripts/dev.ts` 启动当前工作区后，使用 Node 24 执行 `node scripts/acceptance/general-settings.mjs`。该入口启动独立 Electron 宿主、SQLite、附件、cookie、浏览器 profile 和钥匙串身份，前端读取工作区 5173。

验证设置单页居中、无分类侧栏、授权主菜单及旧入口跳转、账号区域与开发说明已移除、旧外观/任务偏好/决策/关于入口迁移、完全访问确认、模型与任务选项呈现、执行/推理/速度/决策策略的刷新持久化、版本与文档入口、语言切换、字体/字号/主题色/消息追加偏好的刷新持久化、自定义 HEX、完整重启后的语言/外观/任务与决策设置恢复、共享输入框使用已存权限、四种新增主题色在深浅色模式下的恢复、导航/设置/弹窗/下拉菜单/输入框的实际字体与字号、390px 超大字号窗口、发送按钮与商店资源头像的主题色一致性。无需模型或企业凭据，不发送会话。证据在 `.local/general-settings-acceptance/`，报告须同时 `passed=true`、`cleaned=true`。结束关闭隔离宿主并清理临时数据及钥匙串项；不是安装包或在线 Web 验收。

## 项目依赖工作区

Node 24 下先构建当前后端，再执行 `node scripts/acceptance/project-environments.mjs`。该入口启动独立 Vite、SQLite、附件目录、cookie 和本地项目，验证共享工作区依赖页签、准备状态、清单过期、确认清理、跨页签取消、无效清单的恢复入口及浅深色／390px 布局。下载端口提供本地真实 tar 包夹具，HTTP 身份、持久化、缓存读写和界面均为正式实现；不使用真实模型，不把此结果当成公网下载验收。

结束关闭浏览器、任务所有者和临时宿主，清理全部临时目录。报告与截图位于 `.local/project-environment-acceptance/`，此前失败报告保留。真实系统代理／公开 npm／断网 Docker 的单独入口为 `KEECO_TEST_PROJECT_RUNTIME=1 KEECO_TEST_NPM_REGISTRY=1 KEECO_TEST_SYSTEM_PROXY=1 npx vitest run tests/project-npm-sandbox.test.ts`，不得向日常项目写入测试文件。

## 同一会话中的需求、办公文档与开发

在 Node 24 下构建当前后端后，执行 `node --import tsx scripts/acceptance/coding-real-model.ts --connected-data-root <已连接企业的本机数据目录> --model <已授权模型标识> --mixed-session`。显式复用已有企业模型连接；日常身份库只读、凭据仍由原宿主和企业校验。测试会话、SQLite、附件、cookie、项目和 Git 都在独立临时目录中，结束取消自有运行、关闭宿主并清理。报告位于 `.local/coding-mixed-session-real-model-acceptance/report.json`。

先经共享输入接口讨论需求，再要求实际制作文本办公文档，最后在同一个会话启动按该文档开发的目标。不预选 Coding 技能，不预注入工具结果；模型自行发现工具。前两轮各有 180 秒等待上限，Coding 仍为原 8 分钟、三次唤醒，企业转接器仍限制 30 次模型调用。报告记录模式、阶段、会话及运行标识；核验文档保存、前文标记、开发阶段实际读取文档、原测试先失败后通过、Git 差异及 81 个独立边界用例。

`tests/coding-real-model-acceptance.test.ts` 的 mixed / mixed-lost-context 用例只验证入口和判定器：确定性模型协议正向完成，以及文档丢失前文标记时拒绝继续。该协议检查不代表真实模型质量。Ask／Execute／Goal 是脚本代表用户明确选择；工具选择才由模型决定，不宣称自动模式切换、复杂 Office 格式、浏览器交互或长时任务均已通过。

差异验收要求每个最终修改文件的实际补丁均被成功、完整读取，并与最终 `git diff HEAD` 比较；Git 清单和修改前的旧差异不能替代。协议用例包含清单提示后读取补丁、快照 Git 命令失败后读取项目补丁，以及元数据／旧差异误报完成的反向判定。环境提示保留原命令失败事实，不切换宿主执行，不放宽工具权限。

`goal-objective-retry` 协议用例故意提交缩短目标，要求 agent.finish 在成功之前拒绝，在同一回合用完整目标与原调用依据修正后通过；必须仍只有基线和修复后两条测试记录。目标预检还由 SQLite／内存及独立 PostgreSQL 用例验证，不代替后端最终完成校验或真实模型验收。

## 其他隔离入口

- 数字分身设置：构建当前 API、保持工作区 5173 前端运行后，执行 `node scripts/acceptance/companion-settings.mjs`。独立 SQLite、附件、cookie 和临时宿主密钥；验证真实设置保存/刷新、冲突保留、390px 布局和键盘暂停，不调用真实模型。报告 `.local/companion-phase2/report.json` 应同时为 `passed=true`、`cleaned=true`。原生执行及模型选择见 `tests/companion-execution.test.ts`，模型协议夹具不代表真实模型质量。

- 腾讯会议真实卡片：用户通过上述独立 CLI 授权后，执行 `node scripts/acceptance/tencent-meeting-cards-real.mjs --profile <本任务已授权且包含 auth/data 的独立目录>`。只在受信登录端口复用本任务加密配置，实际查询官方服务并经过正式 Connections、标准日程 API 和独立 SQLite 转换卡片；验证桌面/390px、键盘授权入口、周期实例、入会链接、刷新恢复和断开保留卡片。报告及私有截图位于 `.local/tencent-meeting-cards-real/`；须同时 `passed=true`、`cleaned=true`。该入口不会重新要求扫码，不代替独立记录的实际用户授权，也不访问日常 KeeCo 数据库；清理所有临时数据，原授权目录由上一步官方 CLI 退出流程清理。

- 腾讯会议官方 CLI 真机读取：用户明确授权后，将官方 `@tencentcloud/tmeet@1.0.19` 固定版本安装到隔离工具目录，以独立 `TMEET_CLI_CONFIG_DIR` 和 `TMEET_CLI_DATA_DIR` 执行 `auth login --no-browser`，由用户在官方页面登录并确认权限。再执行 `node scripts/acceptance/tencent-meeting-cli-real.mjs --cli <官方可执行文件绝对路径> --profile <包含 auth/data 子目录的独立目录> --output <私有证据目录>`。仅查询已有会议，报告只保存标题、时间、外部会议标识和链接是否存在；不写业务库，不保留原始录制/纪要响应。`authenticated=true` 不等于已有会议读取通过，须同时检查 `complete=true` 和 `existingMeetingsReadable=true`，空列表不得误报通过。登录待完成时不要反复生成授权码；使用后通过官方退出命令清理该独立授权，不能删除其他 CLI 账号的共享钥匙串主密钥。

- 日程文本草稿：构建当前 API 并保持工作区 5173 前端运行后，执行 `node scripts/acceptance/meeting-agenda-text.mjs`。使用独立 SQLite、附件、cookie 和临时宿主密钥，验证仅两种会议来源、腾讯同步凭据入口、解析失败保留输入、编辑草稿、390px 弹窗、键盘保存与刷新恢复。解析响应是显式协议替身，保存和读取使用真实隔离 API；不代表真实模型质量、飞书 OAuth、腾讯日历同步或 CLI／MCP 授权通过。报告位于 `.local/meeting-agenda-text/report.json`，须同时 `passed=true`、`cleaned=true`。

- 日程通知到会议产物：构建当前 API、桌面及前端后，执行 `node scripts/acceptance/personal-local-asr.mjs --intelligence --agenda`，可加 `--ui-upstream=http://127.0.0.1:<端口>` 指向当前工作区的独立前端构建。使用独立 SQLite、附件、cookie/profile 和钥匙串身份；真实插件、原生日程项目、共享会议会话及录音链路运行。只在该验收宿主中替代系统通知显示/点击和外部应用打开，并限制唯一测试会议 URL；首次打开故意失败，验证零音频，重试后验证转写、整理、暂停/恢复、回放、导出及刷新后项目关联。ASR/模型为协议替身、麦克风为合成 WAV，不打开真实会议；不代表系统通知权限、物理麦克风、系统声音、实际入会或真实模型质量通过。报告 `.local/meeting-agenda-live/report.json` 须同时 `passed=true`、`cleaned=true`。不与 `--web`、`--real`、长时或其他故障模式组合。

- 会议恢复缓存：`node scripts/acceptance/meeting-audio-storage.mjs` 使用独立 Electron profile 和本机临时页面，打包当前 `audioJournal.ts` 验证新字节格式、旧 Blob/上传回执兼容、逐字节一致、失败重试、页面重载恢复及已清空缓存的存储用量。使用不易压缩的确定性合成字节，额外加速执行 24 段各 60 次增长恢复点写入，记录存储峰值与最终占用；不把加速写入称为真实时长录音。无供应商或日常数据。报告为 `.local/meeting-audio-storage/report.json`，需同时确认 `passed=true`、`cleaned=true`。完整录音流程仍另跑；此脚本不证明音频解码或数小时资源上界。

- 固定前端验收：开发期间持续修改源码时，可将当前前端构建到独立临时目录，用仅监听本机的静态预览服务托管，再传 `--ui-upstream=http://127.0.0.1:<端口>` 给 `personal-local-asr.mjs`。它只改变该轮隔离后端的 UI 上游；日常 5173/4310/8080 保持原工作区。验收完成后关闭预览并删除该临时构建；不要覆盖正在运行的长时验收所使用的 `dist/client`。此参数不自动声明来源已冻结，应记录构建来源和完成时间。

- 会议编码器诊断：`--durable-audio --observe-recorders` 仅在隔离页面观察原生 MediaRecorder 的数据/停止事件，失败报告附观察计数及本机音频检查点元数据；不记录音频字节。默认恢复验收不替换 MediaRecorder 构造器。诊断不能代替原生路径的通过结果，也不能从一次超时或重跑通过直接推断根因。

- 会议技能质量：在下述 `meeting-quality.ts` 命令追加 `--skills`，会额外调用测试模型运行四个实际发布技能，增加模型请求与费用。仍只使用显式授权测试服务和独立个人本地环境；各案例增加 80 段中性记录，将关键证据置于最近原文窗口之外。验收核对原生工具回执中的全部原文、技能输出及原文未被修改，报告保留技能修订、发布摘要、实际读取序号、最终运行输出，以及通过正式会话 items 接口分页读取的全部成功正文（按调用标识记录，不保存内部推理）；不能只评审末尾“已完成”而漏掉此前交付。漏读判为链路失败。完整读取不代表理解正确，仍须逐项评审 `review.md`。协议替身测试验证四个技能实际加载与完整翻页、漏读拒绝、清理和质量待评审状态。

- 会议启动计时：`personal-local-asr.mjs --intelligence --dev-ui --delayed-microphone`（Web 加 `--web`）仅在独立页面将首次麦克风请求延迟 25 秒，检查“正在启动录音”、等待时零计时、授权后原文时间不包含等待，并完成原有录音/回放/定位/导出流程。报告在 `.local/meeting-delayed-microphone/` 与 `.local/web-meeting-delayed-microphone/`。这是请求等待模拟，不是操作系统权限弹窗验收；检查 `passed=true`、`cleaned=true`。

- 真实会议整理质量：先明确授权测试服务，再以 `KEECO_MEETING_ACCEPTANCE_API_KEY` 环境变量提供测试密钥，执行 `node --import tsx scripts/acceptance/meeting-quality.ts --base-url <授权测试接口的 /v1 地址> --model <模型标识>`。仅接受 HTTPS 或本机环回 HTTP，不发现或读取日常凭据；独立 SQLite、附件、cookie 和内存主密钥，默认总期限 8 分钟，结束清理。四组固定原文分别覆盖撤回/承诺、配置故障归因、未知说话人/分歧、数值更正/恶意引文，经实际会议保存和模型网关生成草案。`.local/meeting-real-quality/report.json` 的 `pipelinePassed` 只代表协议和原文保存通过，`qualityStatus` 保持 `awaiting-content-review`；须逐项检查同目录 `review.md` 的原文、模型输出与判定标准并记录依据，不能把有效 JSON 当质量通过。`tests/meeting-quality-acceptance.test.ts` 验证空洞但合法输出仍待评审、失败清理与错误报告不泄露密钥，协议测试不能作为真实模型质量证据。

- 会议持续录音：构建当前前端后，`node scripts/acceptance/personal-local-asr.mjs --intelligence --soak-minutes=120`（Web 加 `--web`）使用当前构建界面、独立 SQLite/附件/cookie/profile 和合成麦克风，不修改日常 Vite 环境。先用 `--soak-minutes=1` 检查验收入口。每 30 秒发送递增原文，每 15 秒检查同次采集仍在运行、PCM 持续到达与分钟片段持续上传，采样浏览器堆及存储用量；结束后逐条核对原文、下载附件核验字节数，验证暂停/结束尾句、回放、定位、导出和刷新。报告分别在 `.local/meeting-soak-<分钟>m/` 与 `.local/web-meeting-soak-<分钟>m/`；`progress.json` 仅是观测记录，不能作为进程仍活着或验收已通过的证明，最终仍须 `report.json` 中 `passed=true`、`cleaned=true`。不等于真实供应商准确率、物理麦克风、休眠或安装包验收。

- 原生任务收尾：`npx vitest run tests/native-tool-receipt-replay.test.ts tests/session-model-messages.test.ts tests/session-item-hydration.test.ts tests/personal-local-harness.test.ts tests/dsh-f02-input-confirmation.pg.test.ts tests/session-model-messages.pg.test.ts`。验证完成批次、失败回执不能结束任务、最终总结、跨身份拒绝及重放／投影恢复；SQLite 为临时文件，PostgreSQL 仅使用 `.local/test-database.yaml` 的独立 schema。完整开发协议流程另用 `coding-real-model-acceptance.test.ts`，要求真实 Docker，但模型是明确协议夹具。企业真实模型仍用下述入口，不混淆两类证据。边界见 [任务收尾记录](../../docs/reviews/2026-10-22-native-task-finalization.md)。

- 会议原文录音定位：完整 `personal-local-asr.mjs --intelligence --dev-ui` 流程（Web 加 `--web`）同时检查暂停尾句与结束尾句分别定位到其所属采集的音频、播放器获得焦点且不自动播放。截图为普通会议报告目录下的 `audio-location.png`。这里只验证附近片段定位，不代表 ASR 字词时间戳对齐。

- 会议采集中断：`node scripts/acceptance/personal-local-asr.mjs --intelligence --dev-ui --capture-interruption`（Web 加 `--web`）在独立环境主动关闭模拟语音连接，检查中断原因/时间持久化、当段音频回放及刷新后的提示。报告在 `.local/meeting-capture-interruption/` 或 `.local/web-meeting-capture-interruption/`，须同时 `passed=true`、`cleaned=true`。设备结束、音频上下文暂停与收尾超时另有单元测试；不代表物理拔插、系统休眠或真实服务自动重连已经验收。

- 企业模型 Coding 目标验收：构建当前 API／CLI 后，以 Node 24 执行 `node --import tsx scripts/acceptance/coding-real-model.ts --connected-data-root /absolute/authorized/desktop-data-root --model <企业目录中的 modelId>`。仅在用户明确允许使用已有企业连接时运行；省略 `--model` 使用企业首选模型，不修改日常默认模型。读取日常身份库使用 SQLite readOnly，既有受信宿主只提供读取密钥的通道，逐次通过原企业设备资源接口鉴权；不导出供应商密钥、不复制企业数据。会话、项目记录、附件、cookie 和验收主密钥均为独立临时数据。源码项目与独立宿主均在系统临时目录；快照通过受信传输直接进入容器，不要求 Docker 共享宿主目录。启动前实际运行快照预检，不改 Docker 全局配置、不退回宿主执行。目标最多 3 次唤醒、8 分钟，转发最多 30 次模型请求；在线后端未声明单次 token 预算协议时，报告如实记录无远端 token 硬上限。验收检查真实工具回执、先失败后通过的公开测试、原始测试与说明未变、实际 Git 差异及沙箱内 81 个独立检查。只有 `.local/coding-real-model-acceptance/report.json` 同时 `passed=true`、`cleaned=true` 才算该场景通过。`tests/coding-real-model-acceptance.test.ts` 用明确协议夹具验证正确修复、硬编码假修复拒绝与取消清理，不作为真实模型质量证据。

- 企业模型压缩压力验收：在上述命令末尾增加 `--compact-context`，只把临时模型目录的上下文容量设为 `min(企业声明容量, 32768)`，报告保留两种容量，企业模型实际配置不变。除原开发检查外，必须存在已持久化的压缩摘要，且对应运行的成功推理实际使用该摘要；仅调用摘要模型或普通修复成功均不能通过。报告独立写入 `.local/coding-compaction-real-model-acceptance/report.json`。协议测试另覆盖摘要失败但修复完成时仍判压力验收失败；真实运行不注入摘要或工具选择。窗口压力场景不能代替多小时复杂仓库任务及 Windows 安装版验收。

- 多模块 Coding 验收：上述命令增加 `--scenario manifest`，检查独立临时文件清单 CLI 项目。模型须同时修复参数解析与文件处理两个模块，保留现有 CLI、测试、样例与说明，提交真实测试和两个文件的差异依据。独立检查覆盖规范化参数、嵌套隐藏路径、后缀、排序、无副作用、完整输入校验、溢出，以及实际 CLI 的成功／失败输出和退出码；检查程序不放入模型项目。默认预算仍为八分钟、30 次请求。报告为 `.local/coding-manifest-real-model-acceptance/report.json`，叠加 `--compact-context` 时为 `.local/coding-manifest-compaction-real-model-acceptance/report.json`。协议测试验证正确实现通过、仅通过公开测试但漏掉嵌套隐藏目录的实现被拒绝；协议夹具不作为企业模型质量证据。

- 会议产物与保真启动：`npx vitest run tests/meeting-digest.test.ts tests/local-meetings.test.ts` 验证有界分批、引用与手动刷新；客户端 `MeetingRecordPane.test.tsx` 和 `streamingSpeechCapture.test.ts` 验证分类、检索定位、完整导出与录音初始化失败释放。完整流程使用下述 `personal-local-asr.mjs --intelligence` / `--intelligence --web`，开发界面加 `--dev-ui`；检查各自报告 `passed=true`、`cleaned=true`。这些协议测试不代表长时音频、崩溃恢复或真实模型质量通过，边界见 [推进记录](../../docs/reviews/2026-10-22-meeting-assistant-quality.md)。

- 会议连续保存与恢复：上述完整协议命令增加 `--durable-audio`，保持当前工作区 Vite 5173 并加 `--dev-ui`。独立 SQLite、附件、cookie/profile 和宿主密钥；实际录制跨越一分钟，验证分段上传而 ASR 继续、暂停续录、原始音频回放、本机恢复点、模拟上传失败后重试。Web 额外验证同源第二窗口不能恢复正在写入的录音，桌面仅终止自有验收窗口的渲染进程以验证恢复。报告分别在 `.local/meeting-durable-audio/` 与 `.local/web-meeting-durable-audio/`，须核对 `passed=true`、`cleaned=true`；这不代表多小时、休眠、系统磁盘故障、真实 ASR 或安装版质量通过。

- 会话内语音配置：`personal-local-asr.mjs --intelligence --dev-ui`（Web 加 `--web`）验证打开会议语音设置、修改隔离密钥、真实模拟连接校验新密钥，以及关闭弹窗后会话 URL/草稿不变并继续录音。设置截图 `meeting-settings.png` 与上述普通会议报告同目录。该流程不触碰日常个人语音设置；`--real` 不执行自动改密钥步骤。

- 会议技能与完整证据：构建当前 API 后，`node scripts/acceptance/meeting-skills.mjs` 使用独立 SQLite、附件、cookie 和当前 Vite 验证四个技能目录、详情、选择及刷新恢复，报告 `.local/meeting-skills-acceptance/report.json` 须 `passed=true`、`cleaned=true`。`npx vitest run tests/meeting-skills-harness.test.ts tests/meeting-evidence.test.ts tests/session-meeting-evidence.test.ts tests/meeting-skills.test.ts` 验证真实个人本地任务加载已发布技能、授权分页读满 85 段原文，以及版本、撤销、跨账号、草案漂移与回执重读边界。模型为确定性 HTTP 协议替身，不代表真实会议分析质量通过。

- 原生历史正文：构建当前工作区后执行 `node scripts/acceptance/native-agent-history.mjs`。默认读取 WorkBuddy、DeepSeek Harness、OpenClaw、Hermes、Kimi Work 已有真实会话，在独立 SQLite、附件和 cookie 中验证共享时间线、刷新和窄屏；不调用模型，不新建原生测试会话。可用 `KEECO_NATIVE_HISTORY_PROVIDERS=kimi-work` 限定提供方（逗号分隔），用 `KEECO_NATIVE_HISTORY_EVIDENCE` 指定证据目录；Cursor 仅在原生认证可用后显式加入。结束清理临时宿主，核对报告的 `passed=true`、`cleaned=true`。边界见[原有提供方验收](../../docs/reviews/2026-10-21-native-session-history.md)与[新增提供方验收](../../docs/reviews/2026-10-22-native-agent-expansion.md)。

- Codex 消息、工作步骤与工具活动：Node 24 构建当前 API、保持 5173 Vite 运行后，执行 `node scripts/acceptance/codex-presentation.mjs`。使用独立 SQLite、附件、cookie、临时宿主密钥与显式 App Server 协议夹具，验证流式进度、唯一最终回复、共享步骤／工具、刷新、宿主重启、窄屏及未认证读取拒绝；结束清理，报告 `.local/codex-presentation-acceptance/report.json` 须同时 `passed=true`、`cleaned=true`。不调用真实模型，不代替安装版或真实 Codex 验收。历史导入／重建／隔离由 `tests/native-catalog-plugin.test.ts` 和 `tests/session-sqlite.test.ts` 覆盖，详见 [验收记录](../../docs/reviews/2026-10-21-codex-session-presentation.md)。

- 执行结果恢复：`tests/project-workspace-recovery.test.ts` 验证待处理清单重建、源修订变化、链接不跟随、文件大小边界及逐项放弃；`tests/project-workspace.pg.test.ts` 在隔离 PostgreSQL 和真实容器中验证接口所有权、执行阻断、下载、另存副本、原路径版本冲突与恢复后继续执行。文件浏览器脚本的同步冲突段使用明确的响应夹具验证共享树、真实差异渲染、窄屏和确认交互，不能替代上述服务器端恢复验收。

- 原生 Git 会话链路：`npx vitest run tests/native-git-workbench.test.ts tests/project-git-tools.test.ts tests/builtin-service-ownership.test.ts`。独立 SQLite、附件、cookie、密钥和临时 Git 仓库，通过模型协议夹具验证 Ask／Plan 写操作不可发现、旧修订拒绝、显式暂存／条件提交、分支操作、版本化冲突编辑、合并／两步变基继续与中止，以及无关修改保留。服务器共享工具通过下一项 `project-workspace.pg.test.ts` 的真实容器与数据库回写验证；服务器测试不含完整模型 HTTP 会话，二者均不代表真实模型质量验收。结束自动清理。

- 服务器项目目录执行：构建 API 后执行 `npx vitest run tests/project-workspace.pg.test.ts tests/project-workspace-regressions.test.ts tests/project-files-isolated.pg.test.ts tests/session-goal-completion.test.ts`。使用 `.local/test-database.yaml` 的独立临时 schema、附件与 cookie，真实 Docker 运行目录由 `mkDockerMountableDir` 提供；要求已有 `keeco-project-runtime:local` 镜像。覆盖空目录物化／创建／删除、目录与文件一起回写、父目录移走再移回、执行期间移动目录和新增文件的冲突保护、旧隐含目录补齐、扫描截断与完成依据。结束清理临时库、目录和自有容器；不能据此宣称真实模型长程研发已验收。

- 本地编程执行快照：构建 API 后，普通回归执行 `npx vitest run tests/local-project-folders.test.ts`，使用临时 SQLite、真实文件和明确的沙箱测试端口。真实容器验证执行 `KEECO_TEST_PROJECT_RUNTIME=1 npx vitest run tests/local-project-folders.test.ts tests/local-snapshot-sandbox.test.ts`，要求 Docker 与已构建的 `keeco-project-runtime:local` 镜像；快照使用普通系统临时目录，通过有界传输进入无宿主挂载的容器，并清理临时目录与自有容器。验证空目录作为工作目录、目录变化影响源码摘要、生成文件不回写、重复调用不重跑、旧执行记录的覆盖范围保持未知。普通回归不能替代该 Docker 验证。

- DSH／OpenClaw／Hermes 真实本机任务：构建后启动 `node scripts/acceptance/external-agent-setup-live.mjs --native-providers`，再串行运行 `external-agent-tasks-live.mjs --<provider>-only --native --project --file-scenario=<scenario>`。provider 为 `deepseek-harness`、`openclaw`、`hermes-agent`，scenario 为 `approve`、`reject-write`、`cancel-write`、`revoke-write`。使用原生登录／模型，消耗真实服务额度，不能传 `--wire-fixture` 冒充真实验收。检查各结果文件无顶层 `failure`，结束 SIGTERM 清理宿主并核对 `cleaned=true`。协议、版本及边界见[本机运行验收](../../docs/reviews/2026-10-21-native-agent-runtime-validation.md)。
- 已有原生会话续聊：上述任务命令增加 `--native-resume`，先创建真实原生会话、记住随机口令，再经目录导入并恢复，最终答复必须回忆未重放的口令。OpenClaw 宿主须额外带 `--openclaw-resume-fixture`，使用独立原生会话库及临时配置；现有会话走明确的正式 CLI 本地接口，新任务仍走 A2A。取消后的未知回执不能用于重复执行同一会话。DSH/Hermes 的原生验收历史保留，不直接删除私有数据库内容。结果及实际负向覆盖见[原生续聊验收](../../docs/reviews/2026-10-21-native-library-continuation.md)。

- 本机协议能力：`node scripts/acceptance/native-agent-protocols.mjs` 实测 Codex/ZCode 目录和 WorkBuddy ACP 初始化能力，不发送模型请求；结果 `.local/external-agent-library/protocols.json`，仅关闭自有进程并清理临时目录。
- 本机智能体项目／会话目录：构建当前工作区后执行 `node scripts/acceptance/external-agent-library.mjs`。独立 SQLite、附件、cookie、密钥和浏览器，读取本机真实协议/索引，验证现有项目与会话列表关联、重复加载幂等、来源标记、Codex 原生历史、目录授权阻断、桌面及窄屏展示；不调用模型、不恢复原会话、不授予目录权限。结果 `.local/external-agent-library/report.json` 须 `passed=true`、`cleaned=true`。实现范围见 [本机目录设计](../../docs/plans/2026-10-21-native-agent-library.md)。

- WorkBuddy 本机认证与真实模型：构建当前工作区后执行 `node scripts/acceptance/workbuddy-native.mjs`。每个场景自动启动新的隔离宿主，复用原程序已有账号与默认模型，覆盖批准创建／修改、拒绝创建／修改、待审批取消／撤销目录、长提示词；不使用模型替身或 KeeCo 默认模型。会消耗原账号模型额度。结束清理临时数据并保留原生登录，核对 `.local/external-agent-setup-live/workbuddy-native.json` 中 `passed=true` 及各项 `cleaned=true`。版本与边界见[原生桥接](../../docs/reviews/2026-10-21-workbuddy-native-bridge.md)。

- 本地文件夹项目与编程入口：构建当前工作区后执行 `node scripts/acceptance/local-project-folders.mjs`，使用工作区 5173 Vite、临时 SQLite、附件、cookie、内存密钥和真实临时 Git 仓库。目录选择使用显式宿主测试端口，覆盖创建后选中、真实差异、已有会话项目栏与窄屏；不计为 Electron 原生选择器或真实模型编程验收。报告 `.local/local-project-folders-acceptance/report.json` 须 `passed=true`、`cleaned=true`。后端权限、目录替换、重复创建、重启与卸载见 `tests/local-project-folders.test.ts`；阶段范围见 [原生编程设计](../../docs/plans/2026-10-20-native-coding-projects-design.md)。

- SQLite 通用插件与 MCP：构建当前服务并保持工作区 Vite 运行，执行 `npx vitest run tests/local-standard-plugins.test.ts tests/mcp-input-decisions.test.ts tests/standard-mcp-session.test.ts tests/sqlite-mcp-stores.test.ts`。使用临时 SQLite、附件、cookie、浏览器及本机协议服务，覆盖上传/目录/安装、凭据与授权、真实会话调用及表单续调、重启、升级、回执和 stdio。独立在线 Worker 使用 `tests/execution-worker-mcp-recovery.pg.test.ts`，只写独立 TEST 临时 schema。退出清理；详见 [补验记录](../../docs/reviews/2026-10-20-sqlite-standard-plugins.md)。

- 历史模型授权迁移修复：`node scripts/acceptance/model-tenant-grants.mjs`。只使用独立 TEST 数据库中的两组随机临时 schema，验证迁移源证据、计划指纹、冲突/撤销拒绝、审计、备份失败回滚及原行恢复；不读取日常本地库或真实供应商凭据。退出清理临时 schema。此入口不会修复真实数据；实际维护脚本默认 preview，应用须核对明确企业映射与计划指纹，见 [模型恢复记录](../../docs/reviews/2026-10-20-model-recovery.md)。

- ZCode／WorkBuddy 文件审批：启动下述独立宿主后，顺序执行 `external-agent-installed-wire.mjs --zcode` 或 `--workbuddy`，并指定 `--file-scenario=approve`、`--file-scenario=reject-write`、`--file-scenario=reject-edit`、`--file-scenario=cancel-write`。真实已安装程序配合本地确定性模型服务，经共享会话和公开审批 API 验证实际磁盘结果，不能替代远端模型验收。结束清理宿主，详见 [文件审批验收记录](../../docs/reviews/2026-10-20-external-agent-file-approvals.md)。

- 桌面外部智能体配置：构建后以 Node 24 启动 `node scripts/acceptance/external-agent-setup-live.mjs`，再执行 `node scripts/acceptance/external-agent-installed-wire.mjs`，使用本机 Codex 和明确的本地协议模拟服务完成配置／授权／会话委托。OpenCode 使用官方独立验收二进制，通过宿主参数 `--opencode-executable /absolute/test/opencode` 指定，再运行后者的 `--opencode` 模式；不作为日常安装启用。`external-agent-tasks-live.mjs` 的默认模式供用户在隔离页面自行配置真实连接；没有连接时不能计为通过。结束向宿主发送 SIGTERM，核对 `.local/external-agent-setup-live/report.json` 的 `cleaned=true`，并删除临时下载程序。详见 [配置验收记录](../../docs/reviews/2026-10-20-external-agent-setup-acceptance.md)。

- 会话与会议的桌面／本机 Web 一致性：构建当前工作区后分别执行 `node scripts/acceptance/personal-local-asr.mjs --intelligence` 和 `node scripts/acceptance/personal-local-asr.mjs --intelligence --web`。两次使用各自临时 SQLite、附件、cookie/profile 和钥匙串身份；Web 模式使用无 preload 的独立 Chromium 访问隔离本地后端，复用同一组录音、同会话聊天、草稿、标签、恢复、导出及窄屏检查，并验证会议不改变共享导航宽度、不隐藏浏览器入口。报告分别位于 `.local/personal-local-meeting-live/` 和 `.local/web-personal-local-meeting-live/`，均须 `passed=true`、`cleaned=true`。
- 在线 Web 会议：构建后执行 `npx vitest run tests/session-meetings.pg.test.ts`。依赖独立 `.local/test-database.yaml`，每次创建临时 schema、附件、cookie、浏览器配置和独立前端构建目录，使用真实在线 API 组合根、账号注册认证、共享会话页面与 Chromium 合成麦克风；语音及模型使用本机确定性协议服务。覆盖录音／暂停续录／尾句／音频、同会话模型问答与会议上下文、刷新、跨账号与附件权限、同源保护、模型审计及跨实例整理去重／过期恢复。结束清理全部临时数据，报告 `.local/session-meetings-online-web/report.json` 须 `passed=true`、`cleaned=true`。这验证在线后端代码，不代表已部署测试服务器或真实供应商质量通过。

- 应用下载与桌面更新：构建当前工作区后执行 `node scripts/acceptance/desktop-updates.mjs`。使用独立 SQLite、附件、cookie/profile 与钥匙串身份，验证真实宿主/preload/界面的下载入口、发现新版、进度和重启按钮；更新传输是明确模拟，不运行安装器、不接入日常数据库。结束清理临时目录与钥匙串项，报告和截图在 `.local/desktop-updates-acceptance/`。不计作签名安装、真实增量节省或 Windows/macOS 安装升级验收。
  发行验收增加 `--app /absolute/test/KeeCo.app --live-catalog --evidence /absolute/evidence`：使用已安装副本，在任何网络拦截前读取真实 HTTPS 目录，防止模拟路由掩盖 CSP/CORS 问题。更新传输仍为模拟。
  只验证实际下载目录时增加 `--catalog-only --version <version>`：打开平台卡片并核对全部安装包链接指向指定版本，不启用模拟更新传输。

- 实时 ASR 模型目录与企业授权：构建当前 API、客户端后，执行 `node scripts/acceptance/speech-model-catalog.mjs` 和 `npx vitest run tests/speech-model-enterprise.pg.test.ts`；个人语音回归执行 `node scripts/acceptance/personal-local-asr.mjs --intelligence`。分别使用独立 SQLite／TEST 临时 schema、附件、cookie 和模拟供应商，结束清理。真实供应商与金额结算不计入通过，详见 [验收记录](../../docs/reviews/2026-10-20-speech-model-catalog-acceptance.md)。

- 执行观测：构建当前工作区服务端和前端后，用 Node 24 执行 `node scripts/acceptance/execution-observability.mjs`。独立 SQLite、附件目录、cookie、临时主密钥和浏览器，覆盖技能版本/摘要/核验阶段、真实委派存储投影、等待与失败、结果校验失败不计完成、重复同步及宿主重启。使用明确的预置执行事实，不调用模型。报告在 `.local/execution-observability/`，结束删除临时数据。ACP 配置使用 `npx vitest run tests/acp-configuration.test.ts tests/acp-configuration.pg.test.ts`，后者只读取专用 `.local/test-database.yaml` 并创建、清理临时 schema；未配置时跳过不能算通过。详见 [验收记录](../../docs/reviews/2026-10-20-execution-observability-acceptance.md)。

- 有数据页面响应式：构建当前 API、保持 5173 Vite 运行后，用 Node 24 执行 `node scripts/acceptance/responsive-populated.mjs`。独立 TEST schema、附件目录、cookie 和端口，覆盖 25 个入口在三种尺寸下的长内容、多条记录、列表／网格和末行操作。工作流兼容目录使用明确标记的读取适配，不计作业务链路通过；不调用真实模型或外部服务。结束清理，报告和限制见 [复查记录](../../docs/reviews/2026-10-20-responsive-populated.md)。

- 数据插件真实模型：先构建当前工作区 `packages/plugins`、`apps/api`，保持 5173 Vite 运行，再用 Node 24 运行 `node scripts/acceptance/data-plugin-live.mjs --model-config /path/to/existing-settings.json --model sophnet/DeepSeek-Flash --protocol openai.chat --base-url https://platform.tlaic.ac.cn/api/gateway --thinking disabled`。配置从已有设置的 `env.ANTHROPIC_AUTH_TOKEN/ANTHROPIC_BASE_URL/ANTHROPIC_MODEL` 读取，实际凭据仅存内存；只允许向同源网关转发。参数均须匹配实际供应商；`--thinking` 仅在供应商支持 `thinking.type` 时显式使用，不是插件的模型名特判。4348 启动独立 SQLite、附件、cookie、内存主密钥和临时模型目录，插件不预装、无预置文件、无固定回答或工具调用序列。通过浏览器安装「灵玑 • DataMind」、上传普通原始文件、自然提问并检查答案。最多 60 次真实供应商请求，可能计费；报告写入 `.local/data-plugin-real/report.json`。SIGINT/SIGTERM 保存报告并清理临时数据根。失败轮次必须另存，不能算成功；结果见[真实模型验证记录](../../docs/reviews/2026-10-20-data-plugin-real-model.md)。

- 实时会议融合：`node scripts/acceptance/personal-local-asr.mjs --intelligence`，构建当前工作区后运行。独立数据根配置 ASR 和聊天模型协议模拟器，经真实模型目录、Session 和附件 API，验证录音中自动笔记/滚动纪要、原文定位、停止尾句及最终纪要、Markdown 内容、刷新恢复和不重复提交。报告在 `.local/personal-local-meeting-live/`；该模式不能与 `--real` 组合，不调用真实供应商。结束清理临时 SQLite、附件、cookie、profile 和钥匙串项。详见 [实时会议融合验收](../../docs/reviews/2026-10-19-live-meeting-fusion-acceptance.md)。

- 个人本地语音输入：构建当前工作区后端、前端及桌面宿主，使用 Node 24 执行 `node scripts/acceptance/personal-local-asr.mjs`（macOS，需要 Tingting 系统语音）。默认加载工作区 `dist/client`；`--dev-ui` 可改为代理工作区 5173 Vite，不更改日常服务配置。独立 Electron 数据目录、SQLite、附件目录、cookie、浏览器 profile 与钥匙串项；通过真实设置界面配置本地协议模拟服务，以合成中文音频经过 getUserMedia、AudioWorklet、WebSocket 验证非静音 PCM、草稿保留及延迟最终结果。临时 Electron 进程关闭 AudioServiceSandbox 以读取临时 WAV，生产宿主和渲染器沙箱不变。`--real` 在独立“语音隔离验收”窗口等待用户填写真实供应商凭据；不发送聊天或调用聊天模型。报告分别在 `.local/personal-local-asr/` 和 `.local/personal-local-asr-real/`；结束清理临时目录和钥匙串项。模拟模式不得计作真实识别通过，两种模式均不计作物理麦克风、操作系统首次授权或 DMG/EXE 安装验收。
- 会议录音：同一入口增加 `--meeting`，经首页麦克风的“会议模式”开始录音，验证非静音音频、延迟尾句、原有草稿、WebM/文字附件上传下载、录音回放、刷新后的草稿与附件引用一致，以及重新打开附件播放。报告位于 `.local/personal-local-meeting/`，可组合 `--real` 输出至 `.local/personal-local-meeting-real/`。用户本轮选择先完成无需真实凭据的验收；真实百炼仍待验证。详见 [会议验收记录](../../docs/reviews/2026-10-19-personal-local-meeting-acceptance.md)。

- 真实产物闭环：先构建当前工作区服务端及前端，使用 Node 24 执行 `node scripts/acceptance/artifact-recovery-real.mjs --connected-test`。输出临时设备码后，在 testplatform 完成设备授权；仅委托模型调用，本地 SQLite、附件和浏览器 cookie 独立。默认选择 SophNet 的 DeepSeek Flash，可用 `KEECO_ACCEPTANCE_MODEL` 指定精确展示名或执行模型 ID。验证模型生成 Word、浏览器人工编辑保存、模型修改同一文档且保留人工修改、预览刷新、重开与下载原文件内容；正常完成或捕获失败后撤销本轮临时连接并清理数据。证据保留于 `.local/artifact-recovery-real/`，委托调用次数不可由本机直连计数推断。`--tools-only` 无模型调用，使用真实文档与项目文件 API 补测草稿恢复、刷新失败和版本冲突，证据在 `.local/artifact-recovery-engineering/`。不得把工程模式当作真实模型验收。
- 连续崩溃与宿主重启（macOS arm64）：先构建当前工作区，再执行 `npx electron-builder --projectDir apps/desktop --config ../../scripts/acceptance/desktop-recovery-builder.json --mac --arm64 --dir --publish never`，然后运行 `node scripts/acceptance/desktop-recovery-full.mjs`。使用独立未签名测试宿主和当前工作区后端，真实触发两轮各四次界面崩溃。出现 `AWAITING_NATIVE_RESTART` 时在 60 秒内点击测试宿主原生弹窗的“重新启动”；验证冷却保护、自动和手动重启、存储保留及后端退出。证据在 `.local/desktop-recovery-full/full-report.json`；临时数据库、附件、profile 和钥匙串项在结束后清理。该测试不是 DMG/EXE 安装或跨平台验收。详细结果见 [产物与桌面恢复验收](../../docs/reviews/2026-10-19-artifact-desktop-acceptance.md)。
- 桌面恢复：`node scripts/acceptance/desktop-recovery.mjs`（macOS，先构建当前工作区）。使用临时 SQLite/附件目录、独立 cookie、浏览器 profile 与钥匙串服务；真实终止界面进程并核对恢复后的工作台、存储和同一后端，另验缺失运行组件的安全提示。结束清理临时数据及本轮钥匙串项，证据写入 `.local/desktop-recovery/`。这是开发宿主烟测，不代表安装包或 Windows/Linux 验收。

端云统一 160 项：使用 Node 24 执行 `node scripts/acceptance/central-edge-cloud.mjs --execute`。
入口将当前工作区（含未提交改动）冻结到独立副本，不复制符号链接、日常配置、依赖、构建物或个人研究录音。
每轮在 TEST PostgreSQL 55433 新建专用数据库，使用短路径私有 HOME、独立 SQLite/附件/cookie，重新安装依赖、构建前后端、迁移并执行完整矩阵。
结果、逐项日志及哈希保留于 `.local/edge-cloud-agents/acceptance-evidence/central_*`；成功、失败或中断均清理测试数据库和私有配置。
`manual`、`blocked`、版本不适用和跳过均不算通过；零自动失败不表示全平台发布准入。日常桌面宿主、SQLite 和五个已停止会话不参与此流程。

连接器与设备统一管理：先执行 `npm run build:server && npm run build:client`，再运行 `node scripts/acceptance/connections-devices.mjs`。使用 Node 24、已安装的 Playwright Chromium、当前构建的应用入口和真实临时 SQLite；自动验证页面入口、配对/撤销、租约归属、凭据轮换、服务连接/断开、重启持久化和真实 HTTPS 请求。数据库、附件、cookie、宿主密钥均隔离，结束自动清理。外部请求仅访问公开的 `example.com`，系统 DNS 为非公网 fake IP 时验证默认拒绝，再通过生产适配器的宿主 DNS 注入机制验证真实 TLS。报告及截图位于 `.local/connections-acceptance/`，覆盖范围见 `docs/reviews/2026-10-18-connections-application-acceptance.md`。

插件迁移后的授权页面回归：构建当前工作区并保持 5173 Vite 运行后，执行 `node scripts/acceptance/capability-authorizations.mjs --verify-ui`。使用独立 TEST 临时 schema、附件目录、cookie 和全新 Chromium 上下文，实际登录并验证能力列表、分类独立滚动、开关持久化、我的授权、详情、批量取消/确认、标识搜索和撤销。仅社区模型目录未配置的明确 503 作为环境边界记录，其他服务错误和页面异常均失败；成功或失败都会关闭浏览器并清理临时数据。`node scripts/acceptance/unified-plugin-catalog.mjs` 同时检查商店全部详情，并在默认会话、调试 Agent、已发布 Agent 中走真实授权、延迟工具发现、Cordis 装配和 DOCX 保存；模型是确定性协议替身。

统一会话链路：构建当前工作区后运行 `node scripts/acceptance/personal-companion.mjs --question-chain`，验证交心问候使用持久化 UUID v7 问题、重复回答幂等、正常交心能力恢复及禁止创建旧提问 Surface；`--browser` 保留 4324 隔离环境。运行 `node scripts/acceptance/conversational-creators.mjs --schedules --personal-only`，验证 Skill/Agent 创建、测试、确认发布、原会话使用，已安装图式 Agent 经 Session 入账与幂等重放，以及对话创建定时任务、审批和到期执行。`--schedule-browser` 保留 4323 供 UI 核验。模型为确定性协议替身，实际 API、执行器与存储均使用当前代码；每个环境使用独立 TEST 临时 schema、附件目录及 cookie，SIGTERM 后清理。完整证据见 `docs/reviews/2026-10-16-unified-conversation-acceptance.md`。

Office Word 同段图文：构建当前服务，以 `KEECO_OFFICE_EVIDENCE=.local/office-word-inline-evidence-v12 node scripts/acceptance/office-agent-browser.mjs` 启动独立环境。让 WorkBuddy 实际生成同一段内“图前说明：本周共读虚构小说。”、行内 PNG、“图后说明：请准备一段摘录。”的 DOCX，保留未修改原件为 `WorkBuddy-同段图文原件.docx`。KeeCo 从 UI 上传，人工把图前文字改为“图前说明：本周共读《星河来信》。”保存第 2 版；引用同一段，让真实 Agent 仅改图后文字为“图后说明：请准备两段摘录，并注明页码。”并单独加粗“两段摘录”，保存第 3 版；人工在句末前续写“，并带上纸笔”保存第 4 版。执行 `node scripts/acceptance/office-word-inline.mjs REAL_SESSION_ID REAL_DOCUMENT_ID`，核验四版原生部件/图片/范围外段落、实际模型回执、局部加粗和拒写原子性。历史阅读关联及另一账号是明确的人为隔离准备，不替代模型回复。另需实际关闭重开、只读第 1 版与当前标签复用、浏览器下载、WPS 及 `render_docx.py` 全页核验。结束退出临时账号、关闭测试标签、SIGTERM 清理并核对三个清理字段为 true；移除私有 cookie 上下文及本轮字体缓存。

Office Word 图文表格：构建当前服务，以 `KEECO_OFFICE_EVIDENCE=.local/office-word-media-evidence-v10 node scripts/acceptance/office-agent-browser.mjs` 启动独立环境。通过 WorkBuddy 实际生成含内嵌 PNG、四行三列表格（标题跨三列、时间跨两行）的虚构读书会 Word，保留原件为证据目录中的 `WorkBuddy-图文表格原件.docx`。从 UI 上传，人工把签到说明改为“现场领取两张摘录卡。”保存第 2 版；引用分享说明，让真实 Agent 直接改成“每人分享一段喜欢的文字，并说明理由。”保存第 3 版；人工把图后说明改成“图片后说明：请提前准备一段摘录，并带上纸笔。”保存第 4 版。执行 `node scripts/acceptance/office-word-media.mjs REAL_SESSION_ID REAL_DOCUMENT_ID`，逐版核对原件 ZIP/图片/合并属性、真实 Agent 回执、旧版图片读取和拒绝越权/错误基线/失败批次。它会在隔离库补充明确的人为历史阅读关联及另一临时账号，不生成或替换 Agent 回复。另需实际关闭重开、旧版/当前切换、浏览器下载、WPS 和 `render_docx.py` 全页核验；脚本成功不能替代 UI。结束退出临时账号、关闭验收标签、SIGTERM 清理独立环境并核对报告三个清理字段均为 true；私有上下文勿展示或提交。

Office PDF 原生批注：构建当前服务，以 `KEECO_OFFICE_EVIDENCE=.local/office-pdf-notes-evidence-v9 node scripts/acceptance/office-agent-browser.mjs` 启动独立环境。通过 WorkBuddy 实际生成含第 2 页 Text 便签的双页 PDF，将该文件保存为证据目录中的 `WorkBuddy-原生批注.pdf` 并从产品 UI 上传。实际导入第 1 版，人工新增“人工补充：请带上纸笔。”为第 2 版，精确引用原有便签并让真实 Agent 直接修改为“请提前准备一段喜欢的摘录，并带上纸笔。”保存第 3 版，人工继续修改第二条为“人工补充：请带上纸笔，并提前十分钟到场。”保存第 4 版。执行 `node scripts/acceptance/office-pdf-notes.mjs REAL_SESSION_ID REAL_DOCUMENT_ID` 核对真实 Agent 回执与逐版原件、页面内容流/资源保留，并在另一隔离副本检查旋转、删除、撤销、CAS、原子性、回放与越权拒绝。该脚本不替换模型；缺失实际文件或闭环直接失败。关闭重开、浏览器下载、原生 WPS 与渲染比对仍需实际操作，不能用脚本成功替代。结束退出临时账号、关闭验收标签、SIGTERM 清理环境并核对报告；私有上下文含临时 cookie，勿展示或提交。

Office 固定快照：先构建当前服务，以 `KEECO_OFFICE_EVIDENCE=.local/office-snapshot-evidence-v8 node scripts/acceptance/office-agent-browser.mjs` 启动隔离浏览器环境。在真实产品会话中让 Agent 创建正文为“第一版：活动安排在周六下午三点。”的 Word、修改第 2 版，再人工接续“人工草稿：请带一本书。”并保存第 3 版。执行 `KEECO_OFFICE_EVIDENCE=.local/office-snapshot-evidence-v8 node scripts/acceptance/office-snapshot-read.mjs REAL_SESSION_ID`，检查固定版本、原件字节、PPT/XLSX 历史读取和伪造/未授权请求。其他三格式使用 `/tmp/workbuddy-word-loop-20261016/` 内明确的 WorkBuddy 原生测试文件，经真实 API 准备当前版本；缺少这些文件时直接失败，不制造替身。脚本不替换 Agent 回复，也不调用额外模型。浏览器操作完成后向持有环境的进程发送 SIGTERM，并核对 `report.json` 的 `cleaned/schemaRemoved/directoryRemoved` 均为 true；读取脚本自身结束不会关闭仍供浏览器使用的环境。私有上下文含独立 cookie，勿展示或提交。

Office 身份与重启：先构建当前服务，再执行 `node scripts/acceptance/office-identity.mjs`。使用独立 TEST 临时 schema、附件目录和 cookie，实际 HTTP 验证文档/提案/生成状态的新 UUID v7、附件权威 ID、旧别名与回执兼容、同名副本区分、历史分叉拒绝及应用重建后的恢复；不调用模型。来源数据库仅开启只读事务核对隔离，结束清理，报告 `.local/office-identity-acceptance.json`。历史 ID 仅在隔离库内作为明确的兼容夹具构造，不重写用户历史数据。

`node scripts/acceptance/on-demand-tools-real.mjs --execute`：真实 Claude Opus 4.7 的“你好”工具上下文 A/B，以及项目 CSV→JSON/Markdown→回读→完成的多阶段验收。默认不运行其他路由，`--complex-only` 只执行复杂任务；`--include-deepseek` 额外尝试已配置 DeepSeek。旧策略通过隔离进程的旧发现 schema 兼容分支重现，不替换模型回复。来源模型目录只读，业务使用独立 TEST schema、附件和 cookie；最多 32 次供应商调用，每次 8192 输出 tokens，结束自动清理。先构建当前工作区；调用可能计费，结果及限制见 [真实模型验收记录](../../docs/reviews/2026-10-14-tool-discovery-real-acceptance.md)。

个人供应商直通：`npx vitest run tests/personal-provider-native.test.ts tests/personal-provider-native-isolated.pg.test.ts`。先执行 `npm run build:server`；完整 API 测试使用独立 TEST 数据库临时 schema、独立附件目录和 cookie，本地模拟上游覆盖无需模型记录的 Messages、流式、count_tokens、用量与追踪，以及跨账号、Key 权限/撤销、供应商停用、RPM 和不可核验预算拒绝。结束检查 schema 和附件目录已清理，不调用真实供应商。实现与限制见 `docs/reviews/2026-10-14-personal-provider-native.md`。

`node scripts/acceptance/org-sync-login-events.mjs`：在独立 TEST 临时 schema、附件和 cookie 中验证当前 Host 的飞书凭据读取、邮箱唯一关联、团队复用、手工成员保留，以及密码登录审计、历史会话回填、筛选分页和权限。飞书响应为协议替身；缺失字段或邮箱歧义必须停止同步。结束清理，结果 `.local/org-sync-login-events-result.json`。

## 开放基准过程可视化

`node scripts/acceptance/evaluation-visibility.mjs` 在独立 TEST 临时 schema、附件目录和 cookie 中运行创建／优化评价服务，经真实 HTTP 验证进度、失败／停止、证据权限与重启恢复。模型和基准为明确标注的协议替身，不是能力成绩。`--browser` 保留 4327 测试服务并连接工作区 Vite；`SIGUSR1` 释放浏览器观察暂停点，`SIGTERM` 清理。验收范围和真实 Docker 复测限制见 [可视化验收记录](../../docs/reviews/2026-10-13-evaluation-visibility.md)。

## 统一账号认证主线（P1）

`node scripts/acceptance/feishu-email-link.mjs`：受信飞书回调邮箱自动关联验收。独立 TEST schema、附件和 cookie，飞书响应为明确的协议替身。覆盖旧账号与个人账号、新邮箱自动注册和并发去重、企业邮箱、原密码及角色保留、并发幂等、邮箱歧义、绑定冲突、停用、单次状态、客户端伪造邮箱及审计回滚；不向线上发起测试登录。结束清理，结果 `.local/feishu-email-link-result.json`。

使用 Node 24，先执行 `npm run build:server`。`node scripts/acceptance/identity-mainline.mjs` 在独立 TEST 临时 schema、附件目录和 cookie 中检查 default 自动初始化、真实 HTTP 来源限制及服务重启后的账号/项目连续性。增加 `--browser` 时在 `http://127.0.0.1:4326/` 保持环境供浏览器验证，前端代理当前工作区 5173；SIGINT/SIGTERM 清理。不得修改日常配置或指向共享 schema。

`node scripts/acceptance/feishu-registration.mjs` 使用明确标记的飞书协议替身；未绑定回调后由测试主动选择注册或证明原账号，不把回调即开户作为成功条件。线上迁移和成员修复不属于此入口。完整范围、命令及限制见 [P1 回执](../../docs/reviews/2026-10-13-identity-mainline-p1.md)。

## 出站登记（P1）双宿主验收

先执行 `npm run build:server`（脚本读取 `apps/api/dist/local-entry.js`），再运行 `node scripts/acceptance/personal-local-outbound-admission.mjs`。两个独立 personal-local/SQLite 宿主各有自己的测试密钥库、数据根和 cookie：源宿主的**生产**登记路由消费目标宿主的配对邀请并写入密封凭据（脚本不播种任何凭据行），随后断言密封列不是可用凭据、明文键与两把宿主主密钥不出现在隔离根、双宿主关闭重开后登记仍可读、`cloud:<tenantId>` 作用域以真实 Bearer 委托并在同一账本结算、锁定密钥库 fail-closed、撤销幂等且下一次委托零远端 run。模型为回环协议替身；不读 `~/.keeco`、共享 PostgreSQL schema、日常服务或真实凭据。退出码 `0` 全过、`1` 有失败、`3` 存在明确 BLOCKED 相位（当前为旋转认证，属 A01/A02 待收敛项）——BLOCKED 不打印 PASS，也不以 0 退出。报告写 `.local/edge-cloud-acceptance/personal-local-outbound-admission/report.json`。

## 生产模型协议完整验收

停用路由恢复：导出脚本可增加第三个参数，明确列出最多 20 个停用路由 UUID，只读导出，不改变生产状态。`ACCEPTANCE_RECOVERY=1` 仅在独立测试库中启用明确选择的路由及其模型，禁止与 `all` 联用。`ACCEPTANCE_NON_STREAMING=1` 验收 Chat/Messages JSON 三轮，`ACCEPTANCE_THINKING=enabled` 显式开启 Messages 思考；默认不追加轮次引导提示。`production-protocol-recovery-diagnose.mjs` 的 claude/kimi/kimi-replay/qwen/models 模式只做有界合成上游对照，不算网关结算通过。

`scripts/maintenance/restore-model-protocols.mjs CONFIG PLAN RECEIPT --preview|--apply` 校验隔离流式和非流式通过证据及文件散列、路由和模型完整快照；仅恢复精确路由并写审计，模型必须已启用。`production-protocol-quarantine-check.mjs` 同时在独立数据库验证停用/恢复预览回滚、证据篡改与旧快照拒绝、审计和其他模型不变。恢复后使用只读 `production-protocol-recovery-state.mjs` 核对本轮 5 条恢复、79 条启用、Qwen 仍未修复以及价格未变。最新证据见 `docs/reviews/2026-10-13-production-protocol-recovery.md`。

`production-protocol-export.mjs CONFIG PRIVATE_DIRECTORY` 仅在生产宿主运行，通过单连接只读一致性事务读取当前启用模型、路由、价格、汇率和对应供应商；只复制目录，不复制用户、Key、会话或余额。供应商凭据以本轮随机测试密钥重封，私有文件权限 0600、目录 0700，不得提交或带离生产宿主，结束销毁。

`production-protocol-e2e.mjs PRIVATE_DIRECTORY TEST_DATABASE_URL [all|ROUTE_IDS] [REPORT_SUFFIX]` 必须使用独立 PostgreSQL 实例，数据库名匹配 `keeco_protocol_test_*`。用生产实际镜像启动真实 HTTP API，随机 TEST schema、独立附件目录和 cookie，注册合成账号并创建测试 Key；权威 ID 由 `@keeco/ids` 生成，目录中的关联重新映射。每条路由最多三次真实请求、两路并发，验证两轮工具结果回传、最终回答消费第二轮随机结果、SSE 正常终止，以及逐请求权威输入/缓存/输出用量、价格快照、精确金额、预占结算和用户/租户账本对账。`ACCEPTANCE_PROFILE=auto` 使用自动工具选择、不强制关闭思考，输出上限 8192；默认 forced 上限 4096。`ACCEPTANCE_CONTINUATION=explicit` 在工具结果后追加用户下一步指令，结果保留该模式，不将引导式多轮验收声明为自主任务规划质量评测。

只读目录使用生产凭据可能产生供应商费用，但全部 KeeCo 业务写入和扣费均在测试数据库。失败未知用量保留 uncertain，不能伪造零费用 settled。脚本 finally 清理 schema 和附件；容器/数据库实例、网络和私有目录由调用方负责清理，强制终止后的遗留也须核验。完整 `.sse` 和请求只包含合成内容；证据保留前排除所有 `*.private.json`。

`production-protocol-diagnose.mjs` 只作最多五条精确路由的直接上游故障对照，不能计作完整网关通过。`production-protocol-replay.mjs PRIVATE_DIRECTORY REPORT_SUFFIX...` 在无外网容器中回放本轮合成响应，检查字节透传和最终计量。`node --test scripts/acceptance/production-protocol-wire.test.mjs` 验证验收解析器的稀疏工具索引、截断和失败流判定。

## 其他隔离入口

- `node scripts/acceptance/feishu-team-link.mjs`：独立 TEST schema、附件目录、cookie 验证人工核实的飞书账号与历史企业成员关联；保留个人主体、历史用户、团队及角色，拒绝错误外部身份，覆盖预览、重复执行、重复登录、同邮箱不自动合并及退出企业后不自动加回。结束自动清理。
- `node scripts/acceptance/model-protocol-plan.mjs PLAN_JSON`：将模型协议修复计划映射到独立 TEST schema 和模拟上游，经真实 Bearer 网关逐条验收新增协议；验证原默认路由和调用方输出参数保留、失效计划拒绝和不可用模型停用。使用独立附件目录和 cookie，结束自动清理；不调用真实模型。

- `node scripts/acceptance/feishu-registration.mjs`：编译当前 API 后，用独立测试库的随机 schema、附件目录、cookie 和模拟飞书上游验收首次开户、重复与并发登录、无邮箱、邮箱重名、应用身份隔离、历史绑定、退出企业、删除个人资料后的登录、停用与冲突拒绝、事务失败回滚及重试。包含从 0241 的增量迁移与重复执行验证。结束清理 schema、附件，报告 `.local/feishu-registration-result.json`；不向生产发起测试登录。

- `node scripts/acceptance/projects-browser.mjs --office --verify-office`：真实 Office/PDF/HTML 验收。先编译当前工作区 API；独立 TEST schema、附件目录和 cookie。通过生产 Office HTTP 接口创建、保存、回读和导出再导入 DOCX/XLSX/PPTX；验证两页 PDF 的原始字节、摘要和只读拒绝；HTML 导入和源码保存；所有文档在原有文件目录可见；渲染器独立 CSP 不放开主应用权限。成功、异常和退出均清理。去掉 `--verify-office` 后在 4321 保留真实浏览器环境，从会话「浏览文件 → 我的文件」打开，检查标签切换、原生编辑、保存、关闭取消与放弃重开；网页通过悬浮「渲染网页／编辑源码」切换。Office 导出/再导入会留下同名附件和文档，卡片的「附件／文档」标识可区分。PDF 当前只支持阅读，不把禁用保存计为编辑通过。浏览器证据见 `docs/reviews/2026-10-13-office-workbench-acceptance.md`。

- `node scripts/acceptance/projects-browser.mjs --git --verify-git`：真实 Git 工作区 API 验收，使用 Docker 中的 `keeco-project-runtime:local`（可通过 `KEECO_PROJECT_SANDBOX_IMAGE` 指定已安装镜像），覆盖文件树、版本条件保存与冲突、暂存/未暂存差异、显式路径提交、历史回读及保留其他暂存文件。先编译当前工作区 API。独立 TEST schema、附件目录、Git 仓库与 cookie，成功/失败均清理。去掉 `--verify-git` 后在 4321 保留浏览器环境，预置 README.md 已暂存、src/main.ts 未暂存、src/untracked.ts 未跟踪；用输出账号登录后，从会话「浏览文件 → 项目文件」进入编辑，再进入「源代码管理」检查差异与历史。退出发送 SIGINT/SIGTERM，回收本轮容器、仓库、附件与 schema。

  Docker 必须共享临时目录。本机 Colima 已共享 `.local/project-runtime`，运行时可在命令前设置 `TMPDIR="$PWD/.local/project-runtime"`；脚本仍在其下创建并清理本轮随机子目录，不使用日常项目仓库，不修改 Docker 配置。

- `node scripts/acceptance/projects-browser.mjs --workbench`：统一文件工作区验收，预置个人 Markdown 文档、项目代码和 HTML；验证原生编辑、保存回读、多文档草稿保留、项目文件树和未启用 Git 的真实提示。使用当前 5173 源码，独立 schema、附件目录与 cookie，退出清理。

  `projects-browser.mjs` 可通过 `KEECO_ACCEPTANCE_UI_UPSTREAM` 指向当前工作区另起的临时 Vite（例如 `http://127.0.0.1:5179`）。适用于其他源码热更新干扰尺寸、草稿与标签切换验收时；该实例仍读取当前工作区源码，只关闭自身 HMR/文件监听，修改待验收代码后须重启并刷新。此选项仅改变隔离验收 API 的前端代理，不修改日常 8080 / 4310 / 5173 服务。结束时一并关闭临时 Vite、删除专用缓存。

- `node scripts/acceptance/session-tabs-browser.mjs`：4328 端口的会话协作标签页前端验收，使用真实标签栏和分栏组件。独立 TEST schema、临时附件目录与 cookie；业务 API 全部拒绝，退出自动清理。覆盖拖动、完整视图、窄屏与标签内草稿保留，不替代完整会话 API 验收。

- `node scripts/acceptance/model-pricing.mjs`：先构建 API，在独立 TEST 临时 schema、附件目录和 cookie 中核验个人与共享模型的管理、用户、文档接口价格一致，确认读取不改变原始十进制定价。`--browser` 在 4326 保留环境，4327 为本轮浏览器设置测试 cookie；前端使用工作区 5173，文档需先构建。结束发送 SIGINT/SIGTERM 清理，不调用真实供应商。

- `node scripts/acceptance/gateway-body-limit.mjs`：先构建 API，在独立 TEST 临时 schema、附件目录和 cookie 中验证约 80 MB 的 Bearer/个人网关请求到达本地模拟上游，显式 1 MiB 策略仍拒绝、0 回退到 128 MiB、超过 128 MiB 被拒绝；结束清理，结果写入 `.local/image-validation.json`。不调用真实供应商。镜像验收设置 `GATEWAY_ACCEPTANCE_PROXY` 指向同一隔离网络的 Caddy，可验证代理及实际 HTTP 链路；此模式 API 在容器内监听 4310。

- `node scripts/acceptance/documentation.mjs`：在独立测试 PostgreSQL 中创建临时数据库、个人账号、附件目录和 cookie，遍历文档页面与引用资源，校验匿名/无效/退出会话及缺失路径；成功和失败均清理。先构建 API 和 `npm run build:docs`。加 `--browser` 在 4326 提供真实隔离 API，4325 仅为本轮测试浏览器设置临时 cookie；SIGINT/SIGTERM 后清理。加 `--bridge` 将同一套验收通过独立文档服务执行，验证向主 API 实时转发会话校验的部署方式。

- `node scripts/acceptance/unified-plugin-catalog.mjs`：独立测试 PostgreSQL 临时数据库、附件和 cookie；验证商店与会话目录一致，以及 Office＋foundation＋monitor(capacity=17) 在默认会话、调试 Agent、已发布 Agent 中通过真实 Cordis Loader 装配并持久化 DOCX；断言缺少依赖和错误配置被拒绝。模型为本地确定性协议模拟，结束清理。先编译当前 API。`--browser` 在 4328 留存隔离环境，4329 为本轮浏览器设置临时 cookie；需从当前工作区 `src/client` 启动独立 Vite（`npx vite --host 127.0.0.1 --port 5189 --strictPort`），退出 SIGINT/SIGTERM 清理。不得将浏览器验收指向日常共享库。

Agent 网页研究与 HTML 交付：`node scripts/acceptance/conversational-creators.mjs --research --real-model sophnet/GLM-5.2`。真实模型逐轮创建项目、Agent、四个研究 Skill、HTML Skill；正式发布后执行网页读取、HTML 保存/打开、反馈修订、记忆写入与新会话验证、临时简讯、定时任务及一次性到点验证。仅在独立 TEST 临时 schema、附件目录、cookie 中写入，来源是脚本中明确列出的五个具体页面；不把模型知识当成已读取资料。共享模型目录只读，调用可能计费，每个进程最多 180 次请求，每次最多 8192 输出 tokens / 180 秒。

添加 `--research-browser` 在 4323 保留浏览器验收环境。失败时关闭服务并将隔离环境的恢复信息保存在权限为 0600 的 `.local/research-isolated-checkpoint.json`；修复代码、重新编译后用同一命令加 `--research-resume` 恢复，不在共享库重建实体。成功后浏览器验收完成发送 SIGINT/SIGTERM，清理 schema、附件、恢复文件与服务。恢复文件只含合成测试环境凭据，不得加入发布包。报告 `.local/agent-research-acceptance.json` 仅在所有断言完成后标记 passed；失败和模型实际输出会保留用于复审。

对话定时任务：编译当前工作区后运行 `node scripts/acceptance/conversational-creators.mjs --schedules`。在独立 TEST 临时 schema、附件目录、cookie 中，经真实 Agent/Skill Creator 发布图式 Agent，再通过 Automation Creator Cordis 工具收集目录、提交配置、模拟用户批准确切的创建调用；断言批准前没有任务、批准后持久化及真实到点执行结果。模型是明确标注的确定性协议替身，不评价研究质量。结果 `.local/conversational-schedules-acceptance.json`，结束自动清理。`--schedule-browser` 在完成上述验证后保留 4323 环境供浏览器核验，退出 SIGINT/SIGTERM 清理；这一模式不执行无关的组织资源场景。

验收数据不得写入日常使用的 KeeCo 数据库。测试租户、唯一名称、禁用资源或测试完成后恢复部分字段，都不构成数据库隔离。

历史 `p19-live-batch*.mjs` 与 `standard-mcp-live.mjs` 曾直接连接共享 API，残留账号、智能体、插件、模型及配置；现在由导入守卫在任何网络/数据库操作前拒绝执行，源码仅保留为历史断言参考。不要移除守卫后继续在共享环境运行。

可用隔离入口：

- `node scripts/acceptance/conversational-creators.mjs --creator-auto-optimize --personal-only --question-continuation --session-auto-compaction`：验证会话跨轮自动摘要的生成、持久化和后续消费，核对原始输入不变，再走创建、自动修复、发布与同会话使用。使用确定性模型协议替身及独立 TEST 数据库、临时 schema、附件和 cookie，结束清理；不评价真实模型摘要质量。报告中的 `automaticContext.verified` 必须为 `true`。

- `node scripts/acceptance/document-operations.mjs`：用实际 HTTP API、会话工具调度和确定性模型协议替身，验证中文 DOCX 创建/修改、缺少 documentId、111 条命令、提案确认、旧选区拒绝、重新选择后的继续编辑。需要已编译的服务、发布清单，以及 `.local/test-database.yaml` 指向名称匹配 `keeco_document_test_*` 的独立数据库；每次另建临时 schema、附件目录和 cookie。仅通过正常审批接口确认精确匹配的合成调用，不绕过产品授权。报告 `.local/document-operations-acceptance.json`（可用 `DOCUMENT_REPORT` 指定路径），结束清理 schema、附件和模拟服务；不调用真实供应商，不评价模型生成质量。

- `node scripts/acceptance/personal-companion.mjs`：交心与当前记忆的四轮完整链路（读取、保存、覆盖、遗忘、继续），使用确定性模型协议模拟器和实际 API/工具/数据库；不会调用真实供应商。默认结束清理。`--browser` 在 4324 保留独立浏览器环境，完成后发送 SIGINT/SIGTERM 清理 schema、附件、cookie 对应数据和模拟服务。

- `node scripts/acceptance/personal-companion.mjs --real-model sophnet/GLM-5.2`：真实模型九轮交心验收，包含首次问候、长期偏好、临时要求、不记住、闲聊、更正、次日问候、回忆和删除。只读解析日常目录中已授权且无供应商预算上限的共享模型，实际调用可能产生费用；业务数据全部使用独立 TEST schema、附件和 cookie。最多 36 次供应商请求，每次 2048 输出 token、90 秒超时，供应商失败停止验收；不注入模型回复或工具选择。只自动批准合成测试用户的 memory.write，不绕过产品审批。次日通过回拨隔离数据时间验证，模型现场生成回复。结果在 `.local/personal-companion-real-model.json`，`passed` 仅代表列出的数据断言，自然度必须人工阅读原话。
- 加 `--continuation` 单独验收真实模型推荐新会话、检索并推荐已有会话，以及前后两次问候；结果 `.local/personal-companion-continuation-real.json`。工具只返回草稿链接，测试核对未擅自向目标会话发言。已有会话仅检索当前授权可编辑会话标题，不读取历史正文；共享目标不携带摘要。

- `node scripts/acceptance/conversational-creators.mjs`：两个会话命令的完整个人库闭环；独立 Skill 创建，以及 Agent 自动创建缺失 Skill，候选执行、真人确认发布、原会话使用已发布版本。使用确定性模型协议模拟器（最多 60 次调用），实际模型网关、GraphDriver、领域发布及数据库；不能视为真实供应商生成质量验收。默认完成后自动清理独立 schema/附件/cookie/模拟服务。`--browser` 在 4323 端口保留一个待确认的 Agent 与 Skill 组合供浏览器验收，结束发送 SIGINT/SIGTERM 清理；此模式报告标注 `preparedForBrowser`，不宣称发布验证完成。
  `--collaboration` 覆盖任务需求记录、Skill 保留草稿、Agent 继续优化、重复选择幂等、旧确认失效、真人重新准备确认以及同一实体发布；23 次确定性请求，报告 `.local/conversational-authoring-collaboration.json`。可与 `--browser` 组合查看带需求摘要的评审卡。
  `--split-publication` 额外覆盖仅发布配套 Skill、重复确认幂等、原会话使用该 Skill、再确认发布保留的 Agent，验证最终复用同一 Skill 修订。确定性模式还在原会话发送修改要求，实际调用 revise → test → prepare，核对 Agent 身份不变、技能不重发、正式修订包含修改后的指令；结果保存至 `.local/conversational-creators-split-publication.json`。
  `--cancel-during-test` 单独运行取消验收：暂停确定性上游的一次候选评测，通过真实会话 API 发送“取消”，验证上游连接中止、后续 Agent 测试不启动、两份草稿保留且没有发布；报告为 `.local/conversational-creators-cancellation.json`。不能与真实模型、浏览器保留或分步发布模式组合。
  `--pause-during-test --personal-only` 通过会话停止 API 验证父运行取消、上游连接中止、Creator 显示 `test_interrupted`、两份草稿保留且没有发布；报告为 `.local/conversational-creators-pause.json`。自动优化验收还覆盖模型容量经实际 API 显式清空为 null、恢复及 PostgreSQL 持久化。
  加上 `--resume-after-cancel` 继续覆盖真人恢复、原草稿 ID、取消/恢复来源审计、重新测试、全新确认、发布及同会话使用。默认确定性自动清理模式还去除创建者目录角色，验证其他账号不能发现、读取或确认其资源；完成发布后加入/退出独立测试团队，验证团队上下文也能使用四个会话指令、个人上下文不能读取团队技能、退出后团队权限失效但个人资源仍可运行。所有数据仍仅位于临时 TEST schema。
  添加 `--real-model deepseek/deepseek-flash` 使用已授权共享模型进行实际生成与执行，可能产生供应商费用。来源目录为单连接只读事务；仅支持无 spend cap 的共享模型，最多 36 次调用、每次 4096 输出 tokens、120 秒超时，输入只包含合成销售数据。检查后续运行 `succeeded`、预期输出和正式修订绑定，不只检查会话是否结束。此模式不能与 `--browser` 合用，结束自动清理。

- `node scripts/acceptance/agent-studio-browser.mjs --verify --opensandbox-config /private/opensandbox.yaml`：在正常 Agent Runtime 中验证 OpenSandbox Docker 调试、文件读写、Python 命令和 IP 直连拒绝。模型为确定性合成工具调用，沙箱及服务端是真实实例；仅批准本轮合成 sandbox 工具调用，仍经过正式审批 API。私有 YAML 提供 `opensandbox` 配置，默认读取独立测试数据库，结束清理 schema、附件、cookie 与沙箱。
  添加 `--real-model deepseek/deepseek-flash` 可验证真实模型发起沙箱 Python 计算并回复结果；完整文件与网络边界仍由上述确定性场景验证。真实模型验收仅只读解析已授权共享模型，使用隔离账本，具有请求次数、token 和超时限制。

- `node scripts/acceptance/project-sandbox.mjs`：项目容器的真实文件/网络隔离、子进程、超时、取消、Git 和回收验收；仅使用临时合成文件，无数据库写入。需预先构建项目运行时镜像，并使 Docker 共享当前宿主机临时目录。运行条件与复审证据见 `docs/reviews/2026-10-09-project-workspace-fixes.md`。

- `node scripts/acceptance/agent-studio-browser.mjs`：4322 端口的 Agent 创建与统一 Session 调试验收；个人账号、本地模拟模型（最多 24 次请求）、独立 schema/附件/cookie，退出自动清理。启动时预置一条真实完成的调试会话：捕获模型发布修订 → 以客户端工厂的草稿形状创建 `StudioDebugAgent` → 调试快照 → session 提交 → 轮询至收敛，浏览器打开即有 T8 调试历史可查；预置不收敛或输入未 accepted 时脚本直接失败，不以就绪假象代替。显式添加 `--real-model deepseek/deepseek-flash` 可调用已授权的真实共享模型（可能计费）：来源目录与凭据以单连接只读事务访问，不修改日常配置和账本；只允许指定无 spend cap 模型，最多 8 次请求、每次 512 输出 tokens、45 秒超时，所有验收写入仍隔离。

- `node scripts/acceptance/projects-browser.mjs --managed`：旧组织账号直接创建项目、项目记忆和会话归属验收，隔离 schema、附件目录和 cookie；退出清理。
- `node scripts/acceptance/projects-browser.mjs`：4321 端口的个人项目验收；临时账号、项目与会话，独立 schema、附件目录与 cookie，退出清理。用于创建、编辑、归档恢复和会话归属，不调用真实模型。
- `npx tsx scripts/acceptance/market-standard-browser.ts`
- `node scripts/acceptance/published-agent-browser.mjs`
- `node scripts/acceptance/reply-feedback-browser.mjs`：4315 端口的回复反馈验收，预置已完成回复；使用输出的测试账号登录，验证评价菜单、原因多选、提交和刷新回读，结束时发送 SIGINT/SIGTERM 清理。
- `node scripts/acceptance/session-recovery-browser.mjs`（检查点恢复：已结束对话种子、独立 cookie/附件目录，退出自动清理）
- `node scripts/acceptance/file-system-browser.mjs`：4319 端口的文件系统验收，预置 SVG、HTML、Markdown、CSV 与未知格式；验证面包屑、右键菜单、新建、复制粘贴及可视化预览，退出时自动清理。
- `tests/` 中自行创建并清理独立 schema 的集成测试。
- `node node_modules/vitest/vitest.mjs run tests/model-native-api-isolated.pg.test.ts`：实际 API 组装下的个人模型、多模态请求、embedding、附件与计量验收；使用临时 schema、附件目录、cookie 和本地模拟上游，不调用真实供应商。
- `node node_modules/vitest/vitest.mjs run tests/model-catalog.test.ts`：模型目录内存/数据库契约；PostgreSQL 分支已改为随机临时 schema，不再清理测试配置中的固定 schema。

以上浏览器入口读取 `.local/test-database.yaml`，为每轮创建随机 schema，并在退出时删除。新增验收必须拥有完整生命周期：独立 schema、独立附件目录、独立 cookie 名称、关闭模拟服务、成功/失败/信号退出时清理。不能将 `config/local.yaml` 或共享 `keeco` schema 作为写入目标。

清理存量数据应先备份，再核验来源与关联关系，并通过精确记录清单执行；不能仅凭“测试”等关键词删除用户的真实内容。

## 真实会话分段耗时验收

构建当前工作区后运行 `node scripts/acceptance/session-latency-real.mjs --execute`，用已授权共享 DeepSeek 实际完成普通提交、问题卡、回答续接、网页搜索/抓取和最终回复。`--companion` 单独验收交心问候、回答和同日去重。计时包含 HTTP、Run/Call/Attempt、上下文来源与 SQL 次数、供应商首字节和完成时间，不修改实际执行返回值。最多 30 次上游请求，每次 4096 输出 tokens、180 秒；报告默认 `.local/session-latency-real/report.json`，可通过 `KEECO_LATENCY_EVIDENCE` 分轮保存。独立 TEST schema、附件目录、cookie，成功、失败和信号退出均清理；日常模型目录只读。

`npx tsx scripts/acceptance/session-latency-presentation.ts REPORT.json` 将该普通会话的实际输入和条目交给当前前端呈现逻辑，验证两次 Run 只呈现一条任务回复；它不代替浏览器视觉验收。Creator 的 `--real-model deepseek/deepseek-flash --schedules --personal-only` 进一步覆盖实际 Agent 创建/发布/使用、安装入口、定时对话审批及到期执行，最多 48 次真实调用；`--skill-only --real-model deepseek/deepseek-flash --personal-only` 单独覆盖 Skill，最多 36 次。两者每次限制 4096 输出 tokens、120 秒，均保存执行账本计时并自动清理。详见 [本轮实测与限制](../../docs/reviews/2026-10-16-real-session-latency.md)。

## 只读目录的真实供应商诊断

`model-provider-capabilities.mjs` 是显式付费的上游兼容性诊断，不是向日常 API 写验收数据的入口。它在单连接 `BEGIN READ ONLY` 事务内读取指定共享模型及解密凭据，不修改模型、账号、品牌、配置或用量表。Key 身份、Fastify 实例和回执仅在进程内；只发送脚本生成的图片，不读取用户附件。它不替代隔离环境的完整治理验收，且拒绝带 spend cap 的供应商。

先编译当前工作区：`node node_modules/typescript/bin/tsc -b apps/api`。使用 Node 24。下列示例中的模型 ID 必须确实存在并获得授权；省略 `--execute` 仅打印帮助。

```sh
node scripts/acceptance/model-provider-capabilities.mjs --execute \
  --config config/local.yaml --tenant local \
  --models sophnet/qwen3.5-flash,sophnet/gpt-5.3-codex,sophnet/claude-sonnet-4-6 \
  --report .local/model-provider-capabilities.json

node scripts/acceptance/model-provider-capabilities.mjs --execute \
  --models sophnet/gpt-5.3-codex --only-upstream --websocket-inference \
  --report .local/model-provider-websocket.json

node scripts/acceptance/model-provider-capabilities.mjs --execute \
  --models deepseek/deepseek-flash --only-upstream --files \
  --file-reference-format deepseek-chat --report .local/model-provider-files.json
```

`--websocket-inference` 验证首轮和 `previous_response_id` 续轮；没有该开关时只检查握手与立即关闭。`--codex-wire` 另测本地 Codex 检出的 `stream:true` 消息格式，默认使用省略该字段的标准格式。只得到 101 不代表推理通过。

只有 `--files` 才上传合成 PNG，使用 1 小时过期策略，在 finally 删除本轮拿到的远端 ID。该探测是 Bearer `/files` 的 OpenAI/DeepSeek 形状；不代表所有 Files 协议通用。`--file-reference-format deepseek-chat` 使用 DeepSeek 的扁平文件引用块，其他协议不应套用。脚本不记录账户文件列表，清理失败会在权限 0600 的报告记录 `pendingCleanupFileId`，须按该精确 ID 处理。进程被强制杀死、机器断电和网络失败不能保证即时删除，供应商有效期是第二层保障。

脚本退出码 0 仅表示诊断完成，是否通过应读取每项结果；错误状态不能由退出码或模型目录标签替代。每次真实推理可能由供应商计费，不写入 KeeCo 日常账本。

## 独立 OCR 可行性诊断

```sh
node scripts/acceptance/ocr-local.mjs --execute --report .local/ocr-local.json
```

需要本机 `tesseract`，默认使用 macOS 的 Hiragino Sans GB；其他环境通过 `--font /absolute/path/to/chinese-font` 指定覆盖测试文字的字体。脚本下载官方固定版本中英文语言包并校验摘要，使用临时目录，不修改系统语言包或产品配置，结束清理。英文或中文不匹配时退出码为 1，报告保留实际结果、坐标和置信度。它验证独立进程能力与合成样例，不代表扫描件、表格或生产 OCR 已验收。

本轮真实结果与接入要求见[四项核查](../../docs/reviews/2026-10-09-model-gateway-followup-assessment.md)。

- `node scripts/acceptance/conversational-creators.mjs --optimizers`：在同一独立测试生命周期内先创建 Skill/Agent，再验收 `/skill-optimize`、`/agent-optimize`、预算、最终验证、真人采用、原资源新修订及原会话使用。使用确定性模型协议替身与显式测试计数器（不作为生产计数能力），最多 160 次调用；当前完整场景 93 次。不能与真实模型、取消/分步 Creator 模式混用。结果 `.local/conversational-optimizers-acceptance.json`。
- `--optimizer-browser`：同样隔离，在 4323 留下待采用的 Agent 优化卡片供 UI 验收；报告不声称自动采用已经完成，结束 SIGINT/SIGTERM 会清理 schema、附件、cookie 所属测试环境及模拟服务。

- `node scripts/acceptance/conversational-creators.mjs --creator-auto-optimize`：独立 TEST 临时 schema 内验收创建测试失败自动触发优化插件、原实体修复、技能依赖刷新、复测、真人确认发布与原会话试用。使用显式测试计数器和确定性模型替身，共 30 次调用；结束自动清理，不可与其他 Creator 模式混用。报告 `.local/conversational-creators-auto-optimization.json`。
  `--personal-only` 可用于只验收个人创建闭环和跨账号隔离，不运行额外的团队资源场景；报告中 `teamBoundaryRequested: false` 明确记录此范围，不代表团队能力通过。
  `--question-continuation` 在确定性模式下追加真实提问、回答及自动续行，核验原账号认证信息、模型版本绑定和两次运行的成功终态，可与 `--creator-auto-optimize --personal-only` 组合。报告中的 `questionContinuation` 单独记录结果，仍使用临时 TEST schema 并自动清理。

- `--organization` 可与 `--creator-auto-optimize` 或 `--optimizers` 组合，在隔离数据库内将创建者空间设为组织类型，验证四个指令的闭环不依赖空间类型。组织目录读取保留原目录角色；`tests/session-authoring-access-isolated.pg.test.ts` 独立验证无目录角色的组织成员仍可使用全部指令，以及停用账号身份、退出成员关系和停用空间的拒绝。

- `node scripts/acceptance/creator-repair-real-model.mjs --execute --tenant <tenant> --user <user> --model <model>`：显式付费的真实 Creator 故障修复诊断。只读解析已授权共享模型，草稿和回执只在内存，不写共享库、不发布。使用真实 CreatorService、优化插件、GraphDriver 和模型执行与评价；最多 12 次调用，联合容量预留总预算 1.1M，每次请求输出 8,192、65 秒超时。仅支持无 spend cap 的源供应商。验证修复、复测、实体身份保持与待确认状态；配套 Skill 修复后若 Agent 已通过，不要求再次修复。不能替代独立 TEST schema 正式发布验收或隐藏集增益证据。

- `node scripts/acceptance/personal-companion.mjs --memory-following`：在独立 TEST schema 中直接检查模拟供应商收到的当前记忆引用。覆盖交心与普通会话共用全局/个人 Markdown、运行中更新后下一轮刷新、停用和清空后恢复，共 2 个会话、8 个已验证模型轮次。测试结束清理，结果 `.local/memory-following-acceptance.json`。

- `node scripts/acceptance/personal-companion.mjs --ordinary-memory`：普通会话写入闭环，独立 TEST schema、附件和 cookie。通过真实工具调度及模拟供应商请求验证首次自动写入、跨普通会话更正、临时要求不写入、交心共享读取、当前项目写入、部分遗忘、整层遗忘和继续会话；页面接口回读同一 Markdown。确定性协议替身不评估真实模型识别偏好的概率；测试模拟批准五次确切的 memory.write，不绕过产品审批，结束清理。

- `node scripts/acceptance/personal-companion.mjs --personalized-browser`：4324 端口的交心回访问候与推荐卡片验收；独立 TEST schema、附件目录和 cookie，预置三天前的交心输入和真实 Highlight。检查有聊天内容时仍问候、当天重复进入、桌面及新会话卡片只填入草稿；SIGINT/SIGTERM 清理，不调用真实模型。

- `node scripts/acceptance/local-highlights.mjs`：先构建服务端，使用当前工作区 5173 前端及临时 SQLite、独立附件目录和 cookie，验收项目收藏空状态、创建、搜索、隐藏／取消与恢复及窄屏文字标签；结束自动清理，截图和报告位于 `.local/highlights-local-acceptance/`。不读取或写入日常数据，不调用模型。
- `node scripts/acceptance/highlights-browser.mjs`：构建服务端后，在 4325 启动 Highlights 浏览器验收环境，代理工作区的 5173。仅使用 `.local/test-database.yaml` 的临时 schema、临时附件和专用 cookie；打印临时账号与会话/项目/个人入口。使用确定性分析器，SIGINT/SIGTERM 清理。
- `node scripts/acceptance/highlights-browser.mjs --real-model deepseek/deepseek-flash`：在相同隔离环境中使用正式 Highlights 分析器和真实模型。只读解析日常模型目录中的已授权、无供应商额度上限的共享模型，最多 4 次调用、每次 4096 输出 token、60 秒超时，可能产生供应商费用；不写日常数据或用量账本。断言决策、观点及持久任务完成，结果存于 `.local/highlights-real-model.json`，自动清理。该合成样例验证调用链，不代表发现质量评估集。

交心目的性开场与 GenUI 闭环：

```sh
node scripts/acceptance/personal-companion.mjs --real-model sophnet/GLM-5.2 --discovery
```

此模式用真实模型生成首次与隔天问候，通过 surface action 提交回答，并检查现有 Markdown 写入、闲聊/跳过不写入和同日去重。测试仅操作独立临时 schema。样式验收可用 `--discovery-browser` 回放该次报告的问题与选项；此浏览器模式不属于真实模型验证，退出时同样清理隔离数据。

交心工作场景多轮与跨会话闭环：

```sh
node scripts/acceptance/personal-companion.mjs --real-model sophnet/GLM-5.2 --work
```

真实模型生成工作选项，经 surface action 选择后继续谈具体事项、卡点与时间约束，再实际生成新建/已有会话推荐，将返回的摘要提交到普通会话继续执行。另开无摘要会话验证模型实际选择保存的长期背景被最新 Markdown 注入并用于建议。临时任务细节通过会话摘要传递，不要求全部写入个人记忆。检查推荐不会自动发消息、不会连续生成问卷。最多 60 次供应商调用，每次 8192 输出 token、240 秒上限；更高输出预算供推理与编码后的会话链接使用。供应商失败即停止，不伪造成功。报告为 `.local/personal-companion-work-real.json`，所有业务写入在独立临时 schema，结束清理。

若已经完成已有会话推荐但后续因传输中断，可追加 `--resume-work` 分段复测最后两步：从上述真实报告读取原始工具摘要和模型写出的 Markdown，在新隔离环境通过正常记忆 API 恢复该合成样本，再真实生成普通会话续接与无摘要新会话回复。结果单独保存为 `.local/personal-companion-work-resume-real.json`，不将分段复测冒充为单次不中断的全程成功。下游主动取消连接不判作代理全局失败，仍由运行终态与预算判定。

### GenUI 共享控件样式

`node scripts/acceptance/genui-controls-browser.mjs` 在专用测试库临时 schema 中创建通用 A2UI（普通/主要/文字按钮、多选、标签、嵌套卡片、弹窗）、传统表单及问答/审批样例。使用脚本打印的地址与临时账号，分别验收电脑、390px 与 320px 手机布局，检查选中、禁用、焦点与长文案换行。原生媒体播放器保留浏览器控件。此脚本不配置真实模型，动作执行依赖对应服务，不用于验证模型或业务执行结果；浏览器只操作本地选项、切换、弹窗和草稿。SIGINT/SIGTERM 结束时清理 schema 与附件目录。

### 共享表单控件与确认弹窗

`node scripts/acceptance/ui-controls-browser.mjs` 在 4327 提供纯前端控件验收页，引用当前工作区 5173 的组件和样式。使用独立测试库临时 schema、独立附件目录和 cookie，拒绝业务 API 和所有非 GET 请求。覆盖普通/密码/多行输入、禁用与校验状态、Ant Select、统一搜索、文字按钮和删除/退出确认；支持明暗主题及 320px 窄屏。页面只更新内存中的操作计数，不执行真实删除或退出。SIGINT/SIGTERM 清理临时 schema、目录及 Vite 入口。该入口不替代业务流程验收。

- `node scripts/acceptance/login-devices-browser.mjs`：在 4326 代理当前工作区 Vite，提供登录设备管理验收账号及不同客户端记录。独立 TEST schema、附件与 Cookie；使用真实登录、主设备、禁止和恢复 API，不伪造在线状态。SIGINT/SIGTERM 或受控异常退出清理。后端自动化覆盖见 `tests/login-devices-isolated.pg.test.ts`（含历史迁移、并发唯一主设备、多设备 WebSocket、禁用撤销与跨账号拒绝）。
  可设置 `KEECO_DEVICES_ACCEPTANCE_UI` 为待验收的前端构建目录，仅让此隔离验收服务读取静态产物；日常 8080 服务仍必须运行当前工作区 Vite。

## ctx.genui 迁移与首个协议

- `node scripts/acceptance/genui-loop.mjs`：完整 API、个人模型网关、执行账本与 GenUI 所有者的隔离闭环。确定性本地模型生成百度卡片和信息卡，验证消息投影、回答进入实际模型上下文、重复动作去重、持久问题自动续行、许可摘要拒绝、批准后写入与拒绝无副作用；本轮 7 个运行全部收敛。独立 TEST schema、附件、Cookie 和模拟供应商均自动清理，报告 `.local/genui-loop.json`。
- `node scripts/acceptance/genui-loop.mjs --browser`：4324 提供同一真实链路的个人测试账号，从应用商店点击“百度一下”或“了解你的需要”后发送即可生成。发送“测试授权：请记住回答先给结论”与“测试拒绝：不要记住这个样本”分别验证真实 `memory.write` 待批准和拒绝分支。只操作本轮合成个人记忆；SIGINT/SIGTERM 关闭并清理，报告 `.local/genui-loop-browser.json`。不调用外部模型，不评价真实模型选择协议的成功率。
- `node scripts/acceptance/genui-controls-browser.mjs --verify`：使用完整 API 装配，验证个人登录、GenUI 协议目录、百度卡片创建与数据库回读、旧读取 URL 兼容、非法参数及伪造授权卡拒绝。自动清理临时 schema、附件目录、cookie 所属环境和服务。
- 不加 `--verify` 时在 4324 保留浏览器验收环境，包含 A2UI、信息收集/授权面板和百度搜索卡片；结束发送 SIGINT/SIGTERM 清理。面板中的历史合成审批只用于展示，不代表真实授权已被批准。
- 设计、所有权迁移及后续社区边界见 `docs/plans/2026-10-12-cordis-genui-design.md`。

## ctx.h2h / ctx.intentRouter

- `node scripts/acceptance/intent-router.mjs`：当前 API 构建下，使用独立 TEST 数据库临时 schema、附件目录、cookie 与模型配置，验证交心、桌面普通会话、项目会话的建议协议。模型为本地确定性工具协议服务；覆盖真实模型网关、Cordis 工具、GenUI、候选授权、无点击无目标副作用、编辑摘要、并发幂等、同名候选、项目外新对话、过期与权限撤销、交心旧执行绑定拒绝。该验收不代表真实模型的自然语言识别质量已评估。
- 加 `--browser` 完成接口断言后，保留临时环境并打印随机端口和测试账号供浏览器点击验收；结束发送 SIGINT/SIGTERM，清理 schema、附件和服务。日常库与测试库端点必须不同。结果保存于 `.local/intent-router-acceptance.json`。
- 旧交心工作场景脚本保留为历史验收资料；本次交心只负责相互理解，任务通过 `intent.suggest` 展示去向，由用户点击进入可编辑草稿，不自动执行。

- `node scripts/acceptance/resource-remediation.mjs`：并发/清理/预算/归档/SQLite 整改验收。先构建当前工作区，PG 使用独立 TEST 库的唯一临时 schema；实际 API 使用独立附件目录、cookie 和本地模型/对象存储替身。覆盖 PG 双连接池原子预留、SQLite 强杀恢复及队列上限、真实 Cordis 清理失败回执、SSE 合并、实际 API 自动归档与模型预算拒绝；结束清理。S3 仅运行本地协议替身，明确跳过真实存储测试。JSON 结果写入 `docs/reviews/evidence/2026-10-13-resource-remediation/`，不调用真实模型。

- 资源整改入口另覆盖完整 Session 检查点/后缀与损坏回放、1千/1万/10万事实、双实例公平调度及真实 outbox 用户轮转。证据按测试文件去重，后续定向报告覆盖此前同文件结果；不是累加重复执行次数。
- `node scripts/acceptance/sandbox-resource-limits.mjs /private/opensandbox.json`：仅对本轮专用 OpenSandbox server 与配套 [资源镜像](../../deploy/opensandbox/README.md) 运行。显式私有配置须含 opensandbox 连接与 workspace image；不使用日常数据库。创建 180 秒 TTL、拒绝外网的独立沙箱，主动触发 CPU/内存/PID/FD/临时盘/只读根限制，finally 删除沙箱；专用 server、转发和私有凭据由调用者清理。勿指向其他用户的执行环境或以探针成功替代实际超限验证。

- 资源整改续批新增最小驻留工作集、历史分页/异步 fork、SQLite SessionPersistence 和 profile 释放、真实插件宿主 CPU 卡死重启及挂载容量检查。`resource-remediation.mjs` 的当前输出目录为 `docs/reviews/evidence/2026-10-13-resource-remediation-continuation/`。
- `agent-studio-browser.mjs --verify --supervised` 使用正式 `apps/api/dist/index.js` 子进程，经真实 HTTP 验收同一隔离链路。运行在不含开发依赖的镜像中时，使用 `--definition-fixture /private/client-factory.mjs`，该文件必须由本工作区 `tests/fixtures/agent-definition/from-client.mjs` 通过 esbuild（Node / ESM / client tsconfig）打包，不能手写替代规范。镜像须单独挂载 TEST 数据库配置、测试脚本及私有沙箱连接；数据库使用专用实例/临时 schema，禁止挂入日常 API 配置。测试结束移除容器、临时目录和私有配置。

## SkillsBench 原生评分器校准

`node scripts/acceptance/skillsbench-calibration.mjs CONFIG.yaml` 使用固定上游提交和 BenchFlow TaskRuntime，验证空产物为 0、上游 oracle 为 1。配置结构与 `evaluation.skillsbench` 相同，也可直接以该对象为 YAML 根。仅校准执行 / verifier 协议，不调用真实模型、不出具 KeeCo 能力成绩。临时目录和容器结束清理，结果摘要 `.local/skillsbench-calibration-result.json`。实现与限制见 `docs/reviews/2026-10-13-skill-benchmark-implementation.md`。

## 默认模型与历史模块退役

`node scripts/acceptance/model-defaults-browser.mjs` 使用独立 TEST 临时 schema、附件目录和 cookie，在 4328 启动本地个人账号及两个合成模型，前端代理当前工作区 5173。验证设置保存、首页/交心跟随默认、首页显式选择向 Session 交接；不调用真实供应商。SIGINT/SIGTERM 清理全部临时资源。数据库迁移、原始记录及绑定保留、写拒绝、实际执行绑定由 `tests/model-defaults-retirement-isolated.pg.test.ts` 验证。

## 首页从无历史状态开始

先运行 `node scripts/acceptance/home-overview-browser.mjs --empty --browser`：4326 提供当前工作区前端、独立 TEST 临时 schema、附件目录与 cookie；不创建项目、会话或成果，直接验证真实空首页。开始操作、附件选择、已有草稿保留、交心导航与窄屏布局均在该隔离环境检查。

再运行 `node scripts/acceptance/home-overview-browser.mjs --browser --decisions` 对照历史状态：包含长回复、空会话、原生 DOCX/PPTX 与一条待回答问题，均为合成 fixture。首页只追加最多三条最近事项，不能切换主体或重置输入状态。不调用真实模型、不替换浏览器响应、不写日常库。SIGINT/SIGTERM 清理，报告 `.local/home-overview-http.json` 的 `cleaned` 必须为 true。

- `node scripts/acceptance/capability-authorizations.mjs`：构建当前 API 后，在 4336 启动授权中心 UI 验收环境，代理当前工作区 5173 前端。只使用独立 TEST 临时 schema、附件目录和 cookie，提供合成临时账号，不调用模型；用于验证“设置 → 能力与授权”的全量动态目录、Agent／Skill／Workflow／浏览器筛选、主动授权和撤销。SIGTERM/SIGINT 自动清理。数据库/会话批准闭环执行 `npx vitest run tests/capability-authorizations-isolated.pg.test.ts`。

## Browser-use / Computer-use 插件验收（WP07）

`node scripts/acceptance/browser-computer-use.mjs`：完整 API 生产组合（真实 session run 生成循环、账本派发、真实 Chromium 与合成站点）下的端到端验收。独立 TEST 临时 schema、launch 根目录、附件目录和 cookie；模型为本地确定性协议替身（stub，非能力成绩）。覆盖 A03 跨轮资源连续性、附件投递入库（owner 使用权威 accountId，artifacts.created_by 经服务端显式转换到历史 user 引用）、A25 双客户端视图协商、A07 接管/独占人控输入/诚实拒绝/交还续行、A26 控制器互斥与陈旧 transform 拒绝、A08 停止、A04 只读观察，以及浏览器“以后都允许”保存／授权中心展示／撤销；结束校验优雅退出无孤儿 Chromium（app.close 钩子销毁全部驱动会话）。`--kill-check` 模式对受管 API 子进程发起 SIGKILL 后如实清点孤儿进程。manifest schema 为 `browser-computer-use-acceptance/1`，报告 `.local/acceptance/browser-computer-use-<时间戳>.json`。A09 中途崩溃回放由 `tests/interaction/recovery.test.ts` 组件级覆盖；组件级行为见 `tests/interaction/`（26 文件）。

`node scripts/acceptance/browser-computer-use-real-model.mjs`：真实模型端到端小样本（2026-10-15 指令①）。同一生产组合与隔离纪律，但模型为真实供应商个人直通（`personal/<providerRowId>/<upstreamModelId>`，默认 `--provider sophnet --tool-model GLM-5.2 --vision-model qwen3.7-plus`）。凭据纪律：对共享开发库仅执行一次只读 SELECT（model_providers 行），masterKey 与解密后的 apiKey 仅存内存并经 `POST /api/v1/model-providers?scope=own` 重密封进隔离 throwaway schema（结束 drop），任何密钥不落工作区文件或 manifest；源配置缺失、供应商行缺失或解密失败均为显式阻塞（缺凭据报阻塞），绝不回退替身。六场景：dom-vision（真实工具模型 browser.read）、file-delivery（点击下载→browser.files→interaction_deliveries+artifacts 摘要对账）、screenshot-consumption（帧附件上传→真实视觉模型回答仅存在于像素中的判别问题）、annotation-supplement（steer `[target annotations]` 送达运行中模型，代号只存在于标注 note）、human-takeover（轮询观察等待模型自身写入后接管+set_text+resume，读回 human-echo 值）、fix-loop（项目文件 CAS 修复 bug 页面→workspace 再物化→diff 证据→模型重验证）。上限（caps）：`--max-calls-per-run`（每 run 工具调用）、`--max-total-requests`/`--max-total-tokens`（全脚本 usage_events 轮询）、`--run-deadline-ms`，超限即 `POST /runs/:id/cancel` 硬停。个人供应商无目录定价，cost_micros 为 NULL，只报告 tokens 不伪造费用。manifest schema `browser-computer-use-real-model/1`，报告 `.local/acceptance/browser-computer-use-real-model-<时间戳>.json`。这是小样本，不替代 WP14 的 24 任务×5 矩阵。

`node scripts/acceptance/computer-use-vertical.mjs`：WP08 最小可运行 macOS Computer Use 真实纵向验收（handoff 优先级 C）。完全无数据库（内存 interaction store、合成 run/account UUID），唯一 OS 影响是被 pinned 驱动自身启动/杀掉的 Calculator。阶段：A 溯源（磁盘 binary sha256 必须等于 manifest/config pin `56bc8817…`，不符即 BLOCKED exit 2）；B 真实驱动活性（`get_screen_size` 实调——2026-10-16 实机事实：未授权机器上该调用同样回 `permissions_pending`，协议形状的回答本身即活性证明）；C TCC 门拒真（生产 `CuaProvider.describe()` 实调 `check_permissions`：未授权时 available=false 并点名两项权限，`ComputerUseService.open` 在任何资源行/副作用之前拒 `capability_unavailable`——诚实拒绝即通过，exit 0 并在 manifest 记录用户动作；`--expect-granted` 时改为失败）；D 跨进程 element_token 存活（launch→snapshot→click 为三个独立驱动进程，token/capture_id 跨进程存活是 CLI transport 能否 ground act-on-observe 的决定性证据；denied 如实记录并指向 MCP stdio 持久传输决策，绝不静默通过）；E 全链（授权后：service.open 真实 launch_app+首观察 → 经 operation ledger 点击计算器数字键并复验显示 → stop 真实 kill_app 无残留）。manifest schema `computer-use-vertical/1`，报告 `.local/acceptance/computer-use-vertical-manifest.json`。2026-10-16 当前实机结果：A/B/C 全 verified（未授权拒真通过），D/E 等待用户在 System Settings → Privacy & Security 为 `.local/spikes/wp08-cua/dl/cua-driver` 授予 Accessibility 与 Screen Recording 后重跑。

`node scripts/acceptance/remote-node-restart.mjs`：远程节点重启与真实持久操作不重放的端到端验收（2026-10-16 指令②③）。同一生产 API 组合与隔离纪律（独立 TEST 临时 schema、launch 根目录、附件目录和 cookie、合成站点、本地确定性 openai.chat stand-in——非能力成绩）；真实前置是一个独立远程浏览器节点子进程：真实 credential 配对、磁盘 operation journal 持久化、SIGTERM 优雅退出、凭据撤销时 terminal 拒绝退出。十场景：pairing（凭据配对建立 attach 资格）；E-vertical + E-settlements（open→set_text→read 纵向 + 5 个 invocation 全部落 settlement 行）；A-crash-window（节点 SIGKILL 后 doomed act 诚实失败 `node_offline/deadline_expired`，effect=0）；A-node-restart（强杀后重配对恢复，unsettled 保留不误判）；B-ack-loss（ack 丢失窗口内 effect 恰一次=1）；B-node-restart-and-verify（控制面 SIGTERM 重启 + 复验 effect=1 不重放、settlement 行 16 条）；C-cp-restart（控制面重启后同会话续行 observe+read——跨进程 session↔resource 重水合）；F-offline-revocation（离线撤销后节点退出、terminal refusal）；D-journal-corruption（journal 损坏拒启、原文保留）。不重放对账以 DB 权威行 + journal 文件双重核对（kills/effect/argsDigest/modelRequests）。run 8→16 迭代修出的真实产品缺陷：envelope fence 0 基域（首代远程 act 被 positive revision 拒绝）；operation deadline 生命周期界（90s 窗口覆盖节点重启）；节点侧 Zod 路径诊断；ActiveBrowserResources 进程内指针在 CP 重启后丢失（④-2 持久 session↔resource 关联表现在由工具路径回读重水合，kind/状态过滤，绝不猜 resourceId）；C 场景双根因之第二根因——auto-compaction 的 capacity-reservation 预算在无目录窗口的 personal 模型（contextLength null）上永不可验证（`model_call_budget_unverifiable`，dispatch 前抛出、零模型请求），catch-all 将其转成对用户输入的终态拒绝且重试必败（历史单调增长）——修复为：规划不可能返回 null 跳过压缩、非 validate 类压缩失败降级为保留原始历史继续、拒绝理由必须携带真实原因；脚本侧 settle 盲区（input 未产生 run 时旧 run 冒充成功）改为按 input claim 校验。方法论：forensics 先于断言、DB 小列投影、`--repro-c` 诊断模式（trimmed 链 + stand-in 逐请求日志，非验收证据）。manifest schema `remote-node-restart-acceptance/1`，报告 `.local/acceptance/remote-node-restart-<时间戳>.json`，cleanup 如实记录（schema drop、目录清理、孤儿 Chromium=0、api/node 重启计数）。2026-10-16 run 16：10/10 全绿（effects A=0/B=1/B2=1、C 续行真实派发 3 个模型请求）。企业设备派发授权属指令第 2 项（`apps/api/src/interaction-enterprise*.ts` + migrations 0266/0267 + `tests/interaction/enterprise-*.test.ts`），本脚本不覆盖。

能力授权性能复测：构建当前工作区后运行 `node scripts/acceptance/capability-authorizations.mjs --benchmark`，对 146 项（随注册目录变化）的真实能力目录、单项更新和批量更新计时。只使用独立 TEST 数据库临时 schema、附件目录与 cookie，完成后自动清理；不带参数继续提供 4336 隔离浏览器入口。

能力提供方盘点：构建当前工作区后运行 `node scripts/acceptance/capability-authorizations.mjs --inventory`，通过同一隔离环境读取真实授权目录，输出 `.local/capability-inventory.json`，仅包含能力及提供方元数据，不保存账号会话或 cookie；完成后自动清理。此模式不执行业务工具，注册状态不代表每项能力均已完成调用验收。

- `node scripts/acceptance/interaction-tabs.mjs`：真实工作区前端 + API + 独立 TEST schema，验证手动打开与智能体自动打开 Browser Use / macOS Computer Use 标签、地址栏、画面点击、中文输入和鼠标滚动；截图与报告在 `.local/acceptance/interaction-tabs/`。使用同工作区独立 Vite（关闭 HMR，避免其他研发改动打断验收）和现有 KeeComputerUse 已授权 helper；临时原生应用从实际 NSScrollView/NSTextView 回读滚动与中文输入，计算器从 AX 显示值核验结果。退出关闭本轮资源并清理 schema、附件、cookie、临时应用及 LaunchServices 注册；不改日常模型配置。模型规划为确定性替身，provider 实际执行。
- `node scripts/acceptance/computer-use-api.mjs`：真实 Session → macOS 驱动 → PostgreSQL 操作记录，以及实时观看、人工接管、停止后拒绝旧令牌／旧画面的验收。独立测试 schema 和附件目录，退出清理。

- `node scripts/acceptance/account-auth-cutover.mjs`：仅在独立 TEST 临时 schema 验证旧账号切换到统一账号认证，覆盖计划指纹、原 ID/资源引用、旧会话拒绝、弱密码停用、经服务端验证的飞书主体重新绑定及设置独立密码、新会话真实启动 Chromium、撤销与重跑幂等；临时附件/cookie/schema 退出清理。报告 `.local/acceptance/account-auth-cutover.json`。
- 正式数据迁移工具是 `scripts/identity/account-auth-cutover.mjs`，默认只生成计划；执行必须提供 `--apply --expect-plan <已审核指纹>`，并先取得弱凭据处置选择。保留历史哈希仅为可恢复审计，运行时不再验证旧成员密码或签发/接受旧会话。不要把正式迁移工具当成验收 fixture 脚本。

## 本地委托、同步与执行桥接（2026-10-18）

历史本地文件、项目资料与浏览器入口 `local-plugin-execution.mjs` 使用脚本化模型响应，已按 2026-10-28 真实模型约束停用；导入守卫在创建临时目录、宿主或模型协议服务前拒绝执行。保留代码及 `.local/local-plugin-acceptance/` 作为历史记录，不得移除守卫继续验收，也不得将旧报告当作当前真实模型证据。旧范围见 [文件、资料和浏览器验收记录](../../docs/reviews/2026-10-18-local-file-material-browser-execution.md)。后续替代入口须接入现有真实模型授权及计量链路，并保留数据隔离与清理。

本地项目和插件工具闭环：构建当前工作区后运行 `node scripts/acceptance/local-tool-execution.mjs`。使用临时 SQLite、独立附件目录、cookie 和宿主密钥，经真实 HTTP、Harness、Cordis 内置工具及浏览器授权开关，验证项目查询/创建/修改/归档/恢复、项目内会话、当前项目与会话位置、授权撤销和重启。模型仅使用本机确定性协议替身，不连接云端业务资源；实际工具执行并核对持久化副作用，不以模型回复代替结果。结束清理临时数据，报告 `.local/local-tools-acceptance/report.json` 的 `cleaned` 必须为 `true`。范围及边界见 [项目与工具验收记录](../../docs/reviews/2026-10-18-local-project-plugin-execution.md)。

`node scripts/acceptance/local-execution-chains.mjs`：先构建当前工作区；启动两个隔离 personal-local 实例，各自使用临时 SQLite、附件目录、cookie 和内存随机宿主密钥。以真实 HTTP 走会话输入、Harness、配对设备委托、结果回收、同步快照/增量/确认、离线意图和重启恢复；Playwright 打开会话并发送第二轮消息。模型使用明确标注的本机 SSE 协议替身，不调用云端数据库或真实模型服务，不代表真实模型任务能力评估。复用生产 SyncReplica，验收用缓存写在临时目录；不等于所有业务资源均已支持跨设备自动复制。

报告和截图：`.local/local-execution-acceptance/`。结束清理所有临时业务数据，日常 `~/.keeco-dev` 不写入测试实体。当前运行约定及范围见 [验收记录](../../docs/reviews/2026-10-18-local-execution-chains.md)。

# 2026-10-19 个人端体验

- `node scripts/acceptance/personal-experience.mjs`：临时 SQLite、附件、cookie、加密密钥下运行真实产品验收任务；使用当前环境已配置的 Anthropic 兼容模型。模型不可用会明确失败，不能把该失败算作验收通过。`--ui-only` 只检查布局和真实本机用量，企业卡片使用明确标注的视觉数据，不代替真实模型验收。证据在 `.local/personal-experience-20261019/`。
- `node scripts/acceptance/desktop-performance.mjs`：独立 Electron user-data 和数据目录，验证受信 IPC 的桌面进程 CPU、内存与设置页面；没有模型也能进入性能设置。退出清理隔离目录。
- `node scripts/acceptance/personal-experience.mjs --connected-test`：为隔离实例生成测试企业设备授权挑战，经正式授权后使用测试目录中的 SophNet / DeepSeek-V4-Flash，执行多轮任务、Word 创建回读与人工决策。无需 Anthropic 环境变量，不复制日常设备凭据；退出撤销临时连接、取消未完成挑战并清理临时目录。授权失败或模型任务失败均不能算验收通过。可用 `KEECO_EXPERIENCE_EVIDENCE` 指定独立证据目录。

## 统一数据插件 G0 与现有聊天工程闭环

使用 Node 24 运行 `node scripts/acceptance/data-plugin.mjs`。脚本构建当前工作区并执行安装/会话版本、原 owner 持久化/可靠修改、跨数据/证据与正式 personal-local 聊天四组测试，并运行现有插件组合器的组件测试。每个用例创建临时 SQLite、附件根及回环上游端口，使用合成主体/临时密钥；G0 安装 HTTP 使用 Fastify inject 的受信测试 actor；聊天验收启动真实 startPersonalLocal，通过独立本地账号、cookie 与 session-inputs 完成调用，不使用日常 cookie。结束清理测试根和临时 JSON 报告，结构化结果输出到 stdout。

结果明确区分 `engineering: passed`、`semanticQuality: not_run` 和 `dailyHostInstalled: false`。没有调用真实模型，不读取日常 `~/.keeco-dev` 配置/凭据，也不连接共享 PostgreSQL。该入口覆盖 G0 与 W3/W12 的个人本地接线，不能替代完整 W13 发布验收。宿主接线范围见 [聊天闭环验证记录](../../docs/reviews/2026-10-19-unified-data-plugin-chat.md)。实现与限制见 [G0 研发验证记录](../../docs/reviews/2026-10-19-unified-data-plugin-g0.md)。

### 数据插件应用界面联调

构建当前工作区后运行 `node scripts/acceptance/data-plugin-browser.mjs`，在 `http://127.0.0.1:4348` 打开同一套 KeeCo 应用页面。后端为真正的 personal-local 组合根，前端代理工作区 5173；使用临时 SQLite、独立附件根、每次启动独立 cookie、内存密钥和四份合成原始文档，模型使用本机确定性协议替身。插件不会预装，须从界面安装、加入组合并发送消息。`SIGINT`/`SIGTERM` 会关闭端口、清理临时根并输出 `cleaned: true`。不读取日常库、日常凭据或云端资源。该脚本用于 UI/执行链路调试，不是自然语言模型质量评价。

## 安装包企业 ASR

构建并从 DMG 复制安装后，执行 `npx tsx scripts/acceptance/desktop-enterprise-asr.ts --app /absolute/installed/KeeCo.app --evidence /absolute/evidence`。使用独立 TEST 临时 schema、临时 SQLite、附件、Cookie、浏览器配置和钥匙串，启动真实安装版宿主，通过设备连接 API 接入隔离企业，再用真实渲染器与合成麦克风音频验证 ASR 模型目录、企业语音转发、转写尾句和录音保存、退出企业后不可用且个人配置保留。企业上游为明确的协议模拟器，不计为真实供应商、物理麦克风、系统首次授权或 Windows 安装验收。结束清理测试数据；保留报告和截图。真实供应商识别需另行验证。

## 个人中心企业资源（2026-10-20）

- `node scripts/acceptance/profile-resources.mjs`：Node 24、当前 API 构建与工作区 5173 Vite；独立临时 SQLite、附件、cookie、内存密钥和浏览器上下文。企业及资源目录使用明确的视觉替身，验证企业筛选、资源搜索、对应服务的 Token／费用链接、异常状态、旧地址回退及三种宽度／深色页面。退出清理临时数据，报告 `.local/profile-resources-acceptance/report.json` 须 `passed=true`、`cleaned=true`。不代表真实企业授权、费用结算、安装包或本地模型代理通过。范围见 [实现记录](../../docs/plans/2026-10-20-profile-enterprise-resources.md)。

文件资源管理器：保持当前工作区 5173 Vite 运行并构建后端后，执行 `node scripts/acceptance/file-explorer.mjs`。并行开发时可加 `--isolated-ui`，启动读取当前源码的独立 Vite 并关闭该验收实例的热更新，避免页面在交互中被其他修改刷新；日常服务不受影响。使用独立 SQLite、附件目录、cookie、临时 Git 仓库和真实 DOCX/XLSX/PPTX；验证个人目录与项目目录、编辑标签、重命名、个人文件复制/粘贴、项目目录剪切/复制/取消/粘贴、同目录副本命名、跨项目复制、拖放、未保存保护和窄屏导航。项目目录移动验证标签与草稿保留、保存到新路径及旧路径消失；复制验证已保存内容、空目录、源文件与未保存草稿保留。浏览器自动化不会访问日常个人库；结束关闭服务、独立 Vite 和浏览器并删除临时目录，结果位于 `.local/file-explorer-acceptance/report.json`。该入口不验收真实模型或远端仓库。

仓库服务连接：运行 `node scripts/acceptance/repository-connections.mjs`，使用当前 Vite、独立 SQLite／附件／cookie 和宿主注入的提供方协议替身。覆盖 GitHub/Gitee 账号验证、仓库／分支读取、加密存储、同账号令牌更新、跨账号拒绝和撤销；合并请求部分覆盖独立读取授权、工作区目录树与并排差异、刷新后恢复工作区、读取期间提交变化拒绝与重新读取、窄屏导航及缺失文本补丁提示。新账号的模型引导通过正常关闭操作跳过，不创建模型或调用模型。报告在 `.local/repository-connections-acceptance/report.json`。不使用真实 PAT，不代表真实远端网络、克隆、推送或发布审查评论验收。退出时关闭隔离宿主及浏览器并清理数据目录。

服务器项目仓库：先用 `docker build -t keeco-project-runtime:local - < deploy/project-runtime.Dockerfile` 更新运行镜像（Git 至少 2.43，构建时检查），Node 24 构建当前 API 后运行 `npx vitest run tests/project-repositories.pg.test.ts`。该用例使用 `.local/test-database.yaml` 的独立临时 schema、附件、cookie、密钥与 Docker 可挂载目录；通过完整 API 验证会话认证、项目所有权与归档限制、逐操作授权、未知推送回执与防重复发送、远端核验、真实容器获取／差异／合入、超过 64 KiB 的补丁、合入与浏览器保存冲突时保留双版本，以及执行中撤销连接。提供方 HTTP 元数据及固定地址到临时裸仓库的映射为受信测试替身，Git 运输和工作区执行均为真实容器；不代表真实 PAT／HTTPS 或服务器浏览器验收。成功和失败均清理测试库、附件、工作区与运输目录。镜像升级同时运行 `tests/repository-git-runtime.test.ts`、`tests/repository-push-transport.test.ts` 和 `tests/project-workspace.pg.test.ts`。

文件浏览器入口现已覆盖项目空目录创建、移动／重命名、删除、Git 暂存与提交、分支切换，以及快速打开未展开的深层文件。快速打开检索遵循目录服务的权限及容量限制，超限明确显示不完整结果。

服务器仓库浏览器：Node 24 构建当前 API、更新上述运行镜像后，执行 `node scripts/acceptance/repository-server.mjs`。入口自行启动当前源码的独立 Vite，关闭该实例热更新；使用专用测试数据库临时 schema、附件、cookie、密钥、真实 Docker 与临时裸仓库，覆盖工作区文件／Git 标签、明确授权推送、获取／比较／合入、已打开编辑器刷新、390px 与深色主题，以及合入期间并发保存后的双版本核对和另存副本。报告及截图在 `.local/repository-server-acceptance/`；只有报告 `passed=true` 且 `cleaned=true` 才表示该次验收通过。提供方元数据、DNS 与 HTTPS 地址到裸仓库的映射是明确测试替身，不使用真实 PAT，不代表在线服务器部署或真实公共提供方网络验收。成功及失败均清理自有服务、浏览器、临时 schema 和目录。

独立 worker 仓库任务：Node 24 构建当前 API／CLI、准备上述 Git 运行镜像后，运行 `npx vitest run tests/repository-worker.pg.test.ts`。使用专用测试数据库的临时 schema、独立附件／cookie／密钥及真实容器，验证 GitHub／Gitee 的授权绑定、持久化任务接手、比较与补丁、已审阅合入、项目文件回写，以及正常完成／回执丢失后 worker 重新装配不重复写入。初始化 API 在执行前关闭；模型与提供方元数据为协议替身，远端观察由真实 Git 预置，不访问真实 PAT 或公共提供方。worker 在同一测试进程中关闭并重建，不代表 OS 强杀恢复或真实模型长程验收。退出清理 schema、附件与工作区。

服务器工作区连接池至少需要 3 个连接；执行锁最多占用连接池容量减 2，保留文件读写、凭据事务与归属检查的连接。`npx vitest run tests/project-workspace-lock.test.ts` 使用隔离临时 schema 验证 3 连接下的并发等待、跨进程占锁、取消／超时及异常连接销毁。恢复状态读取在占锁时返回 `pending`，不以空列表表示已无冲突；共享页面退避重查直到得到已核对结果，离开页面取消查询。

文件树视觉与交互验收还覆盖行内菜单与 Esc 关闭、文件图标和名称对齐、200px 工具栏不重叠、系统深色主题，以及工作区标签页内的目录位置。Git 行内动作先将指针移到对应文件／目录，模拟真实可见操作，不通过透明按钮点击。

仓库克隆：Node 24 构建当前 API、保持工作区 Vite 后，执行 `node scripts/acceptance/repository-clone.mjs`。使用完整隔离 personal-local 宿主、独立 SQLite/附件/cookie/密钥、提供方协议及目录选择替身、真实临时 Git 源仓库，验证授权、克隆任务、关窗继续、项目树打开代码、取消退出确认和窄屏；另以真实 SQLite 事务回滚模拟完整下载后的项目创建失败，通过共享检查／确认界面恢复原目录，核对下载次数不增加、本地修改保留且只新增一个项目。报告在 `.local/repository-clone-acceptance/report.json`，结束清理数据与目录。不使用真实 PAT，不代表真实提供方私有仓库认证或 Windows 安装版验收。

克隆容器执行适配：Node 24 构建 API／CLI 并准备项目运行镜像后，执行 `npx vitest run tests/repository-clone-runtime.test.ts tests/repository-clone-runner.test.ts tests/repository-git-runtime.test.ts tests/repository-clones.test.ts`。新增运行器使用真实容器和隔离目录，提供方 URL 到本地源仓库的映射为受信测试替身；验证下载／无网络检出、凭据不进入检出环境、历史与文件保留、空仓库、取消、默认分支异常和目标目录并发变化。测试退出删除临时目录与容器。本入口只验证执行适配；完整服务器入口另见下文的连接授权与共享页面验收。

服务器克隆账本与初始项目导入：构建当前 API／CLI 后，运行 `npx vitest run tests/repository-clone-store.pg.test.ts tests/project-tree-transfer.test.ts tests/project-file-tree.test.ts tests/project-tree-api.test.ts tests/project-files-isolated.pg.test.ts`。独立 TEST 临时 schema 验证双实例幂等接收、账号隔离、跨实例取消、租约失效不重跑，以及项目、文件和完成回执的同事务发布／回滚；本机文件 API 使用独立 SQLite。该入口只验证账本与发布事务；下载、连接授权及共享 UI 另有下文的集成验收。结束清理临时 schema、附件与目录。

服务器克隆执行与项目发布：构建当前 API／CLI 后，运行 `npx vitest run tests/repository-clone-import.test.ts tests/repository-clones-owner.pg.test.ts tests/repository-clone-store.pg.test.ts tests/project-tree-transfer.test.ts`。真实容器 Git 下载到受信宿主按预留项目 ID 创建的独占目录，再由同一执行所有者导入文件并提交项目／完成记录；验证首次工作区访问保留提交历史、跨实例取消、执行中撤销、关闭期间入队、发布已提交但响应丢失时不重跑，以及失败保留目录但无半成品项目。下载地址映射到隔离临时 Git 源，授权撤销由显式宿主端口替身驱动，不代表公网 PAT 或真实连接授权链路已通过。目录、文件额度沿用现有文件系统；链接、子模块声明及内部控制路径明确拒绝，不静默遗漏。普通仓库目录包含的 `.vscode`、`build`、`dist` 等内容正常导入。服务器连接器／HTTP／共享 UI 已由下文入口装配验证；磁盘硬配额和残留目录恢复入口待完成。测试使用独立 TEST schema、附件和挂载目录，退出清理。

服务器克隆连接授权与共享页面：构建当前 API／CLI 后，执行 `npx vitest run tests/connection-authority-reader.test.ts tests/repository-clone-server.pg.test.ts tests/repository-clones-owner.pg.test.ts`，再执行 `node scripts/acceptance/repository-clone-server.mjs`。API 和 worker 复用同一宿主；配置项目目录与密钥后声明从仓库创建项目能力。真实连接服务校验操作授权、账号、撤销和凭据版本；创建项目的事务使用同一数据库连接复核，三连接池用例验证并发账号更新等待时仍可完成。浏览器验证关闭弹窗后继续、打开工作区文件树和编辑器、全局项目／会话导航保留、取消后无半成品项目以及 390px 窄屏。报告位于 `.local/repository-clone-server-acceptance/report.json`。提供方元数据及 HTTPS 到临时 Git 源的映射是显式测试替身，不代表公网 PAT 验收。当前导入限制为 2,000 个文件、单文件 1 MiB、总文件 32 MiB；链接和子模块声明被明确拒绝，LFS 对象未自动下载。测试使用独立 TEST schema、附件、cookie、密钥和目录，结束清理。

克隆任务的工具生命周期：构建当前 API／CLI 后，运行 `npx vitest run tests/repository-clone-jobs.test.ts tests/repository-clones.test.ts tests/repository-connections.test.ts tests/repository-clone-worker.pg.test.ts tests/repository-clone-server.pg.test.ts`。桌面、API 与 worker 装配相同的任务查询／取消操作；独立 TEST schema、账号、模型目录、连接授权与真实 Git 容器验证双提供方从任务接收、待执行状态到完成／取消，并在 worker 重新装配后查询原任务，下载及项目不重复创建。工具协议替身读取真实任务回执，不调用公网模型；提供方元数据与 Git 地址仍为受信测试映射。任务查询最多等待 20 秒，取消查询不等于取消下载；查询和取消须单独获得操作授权，并校验当前账号、连接和提供方。`clone-project` 工具参数使用 `projectName`，HTTP 表单仍使用 `name`；能力版本为 1.1.0，不绕过 Harness 对路由字段的保护。结束清理测试 schema 和目录。

已管理文件与生成目录过滤：构建当前 API／CLI 后，运行 `npx vitest run tests/project-workspace-regressions.test.ts tests/project-workspace-recovery.test.ts tests/repository-clone-import.test.ts tests/repository-clones-owner.pg.test.ts tests/project-workspace.pg.test.ts`。项目文件清单及 Git 当前索引中的路径不受生成目录默认过滤影响；真实临时 Git／Docker 验证克隆、编辑器保存到执行器、执行修改回写、显式暂存新文件、分支切换带入／移除文件，并核对未管理的缓存不进入项目文件库。恢复测试核对已管理文件与新增 Git 文件的中断结果，Git 索引不可读时保留待核对内容。文件系统／Git／数据库写入只在隔离临时目录与 TEST schema；不代表公网仓库、浏览器文件树或真实模型调用的新增验收。

项目推送：Node 24 构建当前 API、保持工作区 Vite 后，执行 `node scripts/acceptance/repository-push.mjs`。使用独立 personal-local SQLite、附件、cookie、密钥和临时 Git 工作副本／裸远端；通过受信测试端口注入提供方元数据与本地运输。覆盖项目仓库关联保存与关窗后身份核验恢复、关联设置收起／展开、源代码管理中的提交审阅、独立写授权、实际提交推送、响应丢失后的记录查询与关窗恢复、只读核验远端提交后保留原未知回执并重新审阅（不重发）、获取远端历史并核对确切提交差异及本地 HEAD／索引／工作文件保持原样，以及 390px、浅／深色和项目／会话导航。报告与截图在 `.local/repository-push-acceptance/`，结束关闭隔离宿主并清理数据。无真实外网写入，不替代真实提供方 HTTPS／PAT、服务器工作区及 Windows 验收。

### 编程技能目录与会话选择

`node scripts/acceptance/coding-skills.mjs` 使用当前 Vite 与独立 personal-local SQLite、附件目录、cookie 验证内置编程技能目录、说明、会话选择及刷新恢复；临时数据在 finally 清理，证据写到 `.local/coding-skills-acceptance/`。不连接真实模型；原生任务绑定及 Ask/Plan/执行边界另由 `tests/coding-skills-harness.test.ts` 使用 HTTP 协议替身和真实临时文件验证。

### 方案审阅与执行

Node 24 构建当前 API、保持工作区 Vite 后，运行 `node scripts/acceptance/session-plan-review.mjs`。独立 personal-local SQLite、附件、cookie 和内存密钥，HTTP 模型协议替身生成确定方案；验证刷新恢复、审阅完整内容、继续规划、窄屏弹窗和同一会话中的一次 Execute 提交，沿用审批设置。报告与截图在 `.local/session-plan-review-acceptance/`，结束清理临时宿主与数据。文件真实修改另由 `tests/coding-skills-harness.test.ts` 覆盖；此脚本不代表真实模型质量或完整 Goal 验收。

## 白板标签页与图文笔记（2026-10-21）

Node 24 下运行 `node scripts/acceptance/whiteboard-engine.mjs` 验证绘图底层；构建当前后端后运行 `node --import tsx scripts/acceptance/whiteboard.mjs` 验证真实白板编辑器、API、Cordis、工具贡献、HMR、笔记与导出。后者启动独立 Vite 与 API，使用临时 SQLite、账号／会话、Cookie 和文件目录，结束在 finally 清理；不读取日常凭据或写入日常库。报告与导出产物位于 `.local/whiteboard-acceptance/`。工具直接由测试驱动，不代表真实 LLM 或物理笔／IME 通过；范围见 [验收记录](../../docs/reviews/2026-10-21-whiteboard-plugin.md)。

### 目标额度与持续任务控制

Node 24 构建当前 API、保持工作区 Vite 后，执行 `node scripts/acceptance/session-goals.mjs`。脚本使用独立 personal-local SQLite、附件、cookie 和内存密钥，验证真实目标 API、暂停／刷新恢复／继续／停止、可选 Token 上限和 390px 窄屏。额度回执由测试明确构造，不调用真实模型；实际模型协议及累计用量链路由 `tests/coding-skills-harness.test.ts` 覆盖。报告与截图在 `.local/session-goals-acceptance/`，finally 中关闭宿主和浏览器并删除临时数据。

### 原生智能体模型来源

`external-agent-setup-live.mjs --native-providers` 启动独立宿主后，在隔离库内配置真实模型，并通过公开连接接口为 OpenClaw/Hermes 选择 `authMode: keeco` 与目录模型 ID。运行 `external-agent-tasks-live.mjs --<provider>-only --native --keeco-model --project --file-scenario=approve`，验证真实创建、修改及网关记录；`reject-write`、`cancel-write`、`revoke-write` 检查审批边界。切回 `authMode: local` 后移除 `--keeco-model`，隔离库保留模型目录时加 `--catalog-present`（仅放宽“无默认模型”验收前置条件，不改变实际委托路径）。文件场景必须串行。报告带模型来源、审批前内容状态与模型网关回执；结束 SIGTERM 清理宿主。范围见 [模型来源验收](../../docs/reviews/2026-10-21-native-agent-model-source.md)。

### 共享输入区目标启动

`node scripts/acceptance/session-goal-launch.mjs` 验证首页与会话内 Goal 配置、刷新恢复、非执行 context 后的预算续行、时间线状态和窄屏弹窗，并覆盖模型授权撤销后的暂停／明确重试、实际工具回执驱动的目标完成及完成依据展示。新目标遇到前一轮尚未汇总的结果时，允许正常的 30 秒忙碌重试，不缩短产品调度间隔来通过测试。使用独立 personal-local SQLite、附件目录、cookie 及本地确定性 HTTP 模型协议服务；不消耗真实模型、不写日常库。先构建 API，保持当前工作区 Vite 5173 运行。报告及截图输出 `.local/session-goal-launch-acceptance/`，结束关闭宿主和浏览器并删除临时数据。该检查不替代真实模型长程任务质量验收。

Git 文件冲突：保持当前工作区 Vite 运行并构建后端后，执行 `node scripts/acceptance/git-conflicts.mjs`。使用独立 SQLite、附件目录、cookie 和真实临时 Git 合并冲突，覆盖冲突专属目录组、来源版本切换／对照、共享文件标签编辑保存、剩余标记保护、明确暂存、继续合并、受影响路径确认后取消合并与窄屏导航。报告及截图位于 `.local/git-conflict-acceptance/`，退出时关闭隔离宿主／浏览器并清理临时目录。该入口使用原生 Git 验收合并的继续／取消；多步变基、单次拣选／还原和异常边界由真实临时仓库服务测试覆盖。签名、钩子、自动保存工作进度、复杂交互式变基、Windows 和远端推送未由该入口验收。

远端获取后的文件审阅同样由 `node scripts/acceptance/repository-push.mjs` 覆盖：临时远端真实修改代码并增加中文目录文件，获取后打开共享审阅标签，检查实际差异、刷新后恢复、390px 文件抽屉及深色主题，并核验本地未保存文件、暂存区和 HEAD 保持原值。提供方认证与网络运输为显式测试替身；独立 SQLite／附件／cookie／Git 目录在结束时清理，不替代真实 HTTPS 或 Windows 验收。截图为 `.local/repository-push-acceptance/comparison-files*.png`。

`repository-push.mjs` 另覆盖“合入本地”：先确认现有工作／暂存修改被保留并阻止写入，再仅清理该脚本创建的临时夹具修改，重新审阅后明确授权并快进到确切远端提交，检查中文文档／代码内容、本地 HEAD、未发生远端写入以及进入源代码管理。新增合入弹窗窄屏与深色截图；分叉后的暂停、继续、冲突取消和异常回执通过 `tests/repository-integration.test.ts` 的真实临时仓库测试覆盖，不将其标记为这条浏览器脚本已完成的交互验收。

项目文件拖放另由 `repository-clone-server.mjs` 验证：在上面的隔离项目内，使用浏览器原生拖拽将已打开的代码文件移到根目录再移回文件夹，检查实际 API 内容及旧路径消失、文件树不残留旧条目、页面无异常。截图 `.local/repository-clone-server-acceptance/project-file-moved-to-root.png`；单元回归运行客户端的 `components/advanced/fileExplorer/FileNavigator.test.tsx` 和 `app/workspace/ProjectFileTree.test.tsx`，覆盖未保存编辑保护、过期拖拽及并发目录刷新。

服务器完整下载恢复：构建 API／CLI 并应用当前迁移后，运行 `npx vitest run tests/repository-clone-recovery.pg.test.ts tests/repository-clone-store.pg.test.ts tests/repository-clone-server.pg.test.ts tests/repository-clone-jobs.test.ts`；客户端运行 `shared/connections/RepositoryCloneRecovery.test.tsx`、`shared/connections/RepositoryCloneControls.test.tsx`。`repository-clone-server.mjs` 同时验证完整下载因超限导入失败后，仅修正隔离夹具文件，再通过检查／明确恢复创建原项目且下载次数不增加。恢复截图为 `.local/repository-clone-server-acceptance/project-clone-recovery*.png`。不完整下载、缺少下载确认的旧任务及本机目录宿主未包含在成功恢复能力内，不能将这些用例视为断点续传或本机恢复验收。

### 外部智能体共享会话展示

构建当前工作区 API 并保持 Vite 5173 运行，分别执行 `node scripts/acceptance/codex-presentation.mjs` 和 `node scripts/acceptance/codex-presentation.mjs --claude-code`。两者使用显式协议夹具与真实独立 personal-local 后端／浏览器，验证实时步骤、工具输出、最终答复去重、刷新和宿主重启恢复、窄屏及未认证隔离，结束清理临时 SQLite、附件、cookie 与宿主。报告在 `.local/<provider>-presentation-acceptance/`。其余提供方的协议、连接和持久化矩阵见 [共享会话展示验收](../../docs/reviews/2026-10-21-external-agent-session-presentation.md)；不能将这些夹具验收称为八个原生应用连接真实模型的全面验收。

桌面克隆进程崩溃恢复：Node 24 构建当前 API 后运行 `npx vitest run tests/repository-clone-process-recovery.test.ts`。测试逐场景启动独立 Node 宿主子进程和 SQLite／附件／cookie／密钥／Git 目录，在下载未确认、下载已确认但项目未提交、项目事务已提交但调用未返回三个边界以 SIGKILL 终止宿主，再由全新进程打开同一隔离数据目录。验证 SQLite 完整性、原任务状态、完整下载凭据、恢复／重复确认、唯一项目和原 ID、本地修改保留及零重复下载；结束等待子进程退出并清理临时目录。故障门仅存在于 `tests/fixtures/repository-clone-host.mjs`，无生产配置开关。该测试覆盖开发宿主进程，不等于 Electron 安装包、Windows 或真实提供方认证验收。

共享命令执行记录：Node 24 构建 API／CLI 后运行 `npx vitest run tests/project-workspace.pg.test.ts`。仅使用 `.local/test-database.yaml` 的独立测试库、临时 schema／附件／cookie 和真实容器；覆盖重复调用的实际执行次数、源码改变／旧快照版本、运行中查询、宿主 SIGKILL、保留结果恢复及中断调用不重跑，结束清理自有进程、容器和临时数据。本机及完成依据运行 `tests/local-project-folders.test.ts`、`tests/session-goal-completion.test.ts`、`tests/project-workspace-regressions.test.ts`；客户端组件运行 `app/workspace/ProjectExecutionReview.test.tsx` 和 `app/workspace/ProjectGitWorkspace.test.tsx`，验证运行状态更新、取消旧请求、同步遗漏和无 Git 时的记录入口。组件测试不代替浏览器视觉验收或真实模型长程任务验收。

执行记录分页：保持当前工作区 Vite 5173，构建 API 后运行 `node scripts/acceptance/project-execution-history.mjs`。独立 SQLite／附件／cookie／密钥及无 Git 临时目录，通过真实项目 API 与原生目录选择夹具建立项目；45 条历史记录为显式读取夹具，未执行对应命令。浏览器验证工作区标签与全局会话导航、三页切换、固定分页栏、当前源码变化、按 ID 查旧记录、未登录拒绝及 390px 布局，结束关闭宿主／浏览器并清理临时数据。报告与截图在 `.local/project-execution-history-acceptance/`。两端分页另由 `tests/local-project-folders.test.ts` 和 `tests/project-workspace.pg.test.ts` 覆盖，原库升级重启运行 `tests/local-execution-migration.test.ts`；不将这些结果替代实际模型长程任务验收。

项目草稿冲突：构建当前 API 后执行 `node scripts/acceptance/project-file-conflicts.mjs`。使用独立 personal-local SQLite、附件、cookie、密钥、临时项目文件及当前源码私有 Vite；原生目录选择器为显式宿主夹具，其余文件读写使用实际 API。验证外部修改与未保存草稿的高亮差异、内联／并排、390px、取消不写入、确认后版本条件保存和刷新恢复，退出清理自有服务与目录。报告与截图在 `.local/project-file-conflicts-acceptance/`。这不替代综合文件树拖放、服务器项目及真实模型研发验收。

文件目录拖放回归：`file-explorer.mjs --isolated-ui` 使用项目首页“文件”标签打开工作区，完整覆盖同一横向位置拖入空目录，以及目录重命名后携带未保存草稿移动／保存到新路径。客户端 `components/advanced/fileExplorer/FileNavigator.test.tsx` 提供真实缩进宽度与鼠标坐标，避免 jsdom 零布局漏检，并验证悬停展开、目标高亮、循环／同目录／外部拖入拒绝。验收仍遵循上述独立数据与清理约定。

日程项目与会议交接：`node --import tsx scripts/acceptance/meeting-agenda.mjs` 使用独立 personal-local SQLite、附件目录、登录 cookie、内存密钥和私有 Vite。挂载真实原生项目概览及插件页面，验证日程默认页签、邀请创建、原生会议会话项目关联与重复打开、改期/延后提醒持久化、来源停用拒绝继续入会及 390px 布局。会话导航使用显式测试回调，未执行真实供应商登录、操作系统通知采集、外部入会或录音。退出清理自有宿主、浏览器、Vite 和临时目录；报告与截图位于 `.local/meeting-agenda-acceptance/`，检查 `passed` 与 `cleaned`。

同一入口验证完全一致的跨来源记录：真实后端保留两条日程与唯一会议绑定，插件显示一张卡片，从任一引用打开同一原生会话，提醒及延后行为去重；改期后分开展示且保留原记录。`cross-source.png` 为 390px 来源并列卡片。通知显示仍使用显式适配器，不覆盖不同短链接、模糊标题或未知时间的关联推断。

该入口同时验证飞书插件配置、PKCE 授权回调（无 KeeCo cookie）、加密连接、所选日历同步、同一项目内的会议会话与断开后提醒撤回。飞书 HTTP 请求在验收进程内由显式替身响应，不使用真实供应商凭据或日程；不放宽生产域名/回调/账号边界。`feishu-calendar.png` 为 390px 日历选择弹窗，真实飞书权限及安装包行为需另行验收。

Google 路径复用同一插件弹窗和真实后端：配置、离线 PKCE 回调、日历选择、日程同步、原生项目内会议会话，以及只含 ID 的取消记录撤回提醒并保留会话。供应商 HTTP 同样是显式替身；`google-calendar.png` 是窄屏选择弹窗。独立 Vite 不监听工作区文件变化，避免其他编辑在验收中途触发页面重载；日常 `scripts/dev.ts` 热更新保持不变。

日程提醒增量：上述日程验收还运行真实 Cordis 提醒定时器及原生通知控制器，OS 显示/点击是显式测试适配。模拟通知点击后核验插件会议卡片与原有项目会话 ID，截图 `notification-card.png`；不把该结果表述为 macOS/Windows 实际通知交付或跨应用通知采集完成。

原生计划与压缩后进程恢复：Node 24 构建 API／CLI 后，运行 `npx vitest run tests/native-process-recovery.pg.test.ts -t 'persisted compaction boundary|SIGKILL at (model-receipt|tool-receipt|prepared)$'`。仅使用 `.local/test-database.yaml` 的独立测试库与临时 schema；摘要落盘后真实 SIGKILL，等待数据库租约到期，再由新进程恢复。验证原事件不变、计划与用户约束保留，以及工具和摘要不重复执行，结束清理进程与 schema。模型和摘要为显式协议夹具，不替代真实模型长程验收；补充回归与实现边界见 [压缩后的计划与恢复](../../docs/reviews/2026-10-22-compaction-plan-recovery.md)。

带依赖的企业模型研发验收：Node 24 构建当前 API 后，执行 `npx tsx scripts/acceptance/coding-real-model.ts --connected-data-root ~/.keeco-dev --model sophnet/GLM-5.2 --scenario dependencies`。只读使用已连接企业的模型授权；隔离 SQLite、附件、cookie、项目及 Electron 用户目录／认证通道。模型需自行发现依赖工具、审查清单、准备固定版本的 TypeScript 与 YAML 包，复现失败后只修复两个源码模块，通过 `npm test` 并读取完整最终差异。脚本不预下载、不预安装、不提供修复实现；正式依赖下载适配器使用真实系统代理解析，命令在断网容器中离线安装。独立检查在新容器内重新编译并核验 YAML 边界和 64 个依赖图。报告 `.local/coding-dependencies-real-model-acceptance/report.json`；保留失败报告，检查 `passed` 与 `cleaned`，不将通过外推为压缩／进程恢复或小时级任务验收。

`npx vitest run tests/coding-dependencies-scenario.test.ts` 仅验证上述场景的判定器：使用工作区已安装的同版本依赖，在临时目录检查原错误、完整修复和遗漏边界的部分修复。该测试不调用真实模型、不下载公网依赖，不得计为模型验收。

同一命令加 `--compact-context` 验证 32K 窗口，报告改为 `.local/coding-dependencies-compaction-real-model-acceptance/`。必须有落盘摘要被后续成功推理消费，且全部原研发检查仍通过；仅有摘要或代码变更不能算成功。后续报告的每条 compactions 附带依赖／执行事实，便于核验压缩前后的依据。当前两轮压力试跑均未完成，结果与生产修正见 [带依赖研发记录](../../docs/reviews/2026-10-22-coding-dependencies-acceptance.md)。

会议混合音频：`node scripts/acceptance/meeting-system-audio.mjs` 使用私有 Vite、浏览器隔离上下文及两路合成音源，通过真实 Web Audio 混音、Opus 编码与解码核验两路频率和资源释放。不连接数据库、不写业务附件、不读取真实麦克风或系统声音；退出清理临时目录和浏览器。报告 `.local/meeting-system-audio-acceptance/report.json`；该脚本不代替 Windows/macOS 安装包权限、原生系统回环或真实会议录制分析验收。

系统日历同步：日程项目验收追加显式 EventKit 替身的授权、所选日历同步、项目会议会话和缺失提醒撤回。真实系统权限/日历不读取，截图 `system-calendar.png`。`tests/system-calendar.test.ts` 覆盖不可变分页、独立 SQLite 同步、授权/账号/来源/插件撤销、全天事件及旧宿主协商；`tests/desktop-control.test.ts` 验证受信宿主协议。原生构建可运行 `node scripts/release/build-system-calendar.mjs <独立临时输出路径> [arm64|x64]`，仅 `status` 操作不请求权限或读取日历；真实授权与安装包验收须单独记录。

Outlook 日程路径同样包含在 `meeting-agenda.mjs`：真实插件/API/加密连接，Microsoft OAuth、UserInfo 和 Graph 使用显式 HTTP 替身，验证本机 PKCE 回调、日历同步、日程项目内共享会议会话以及取消后撤回提醒并保留关联。`outlook-calendar.png` 为 390px 弹窗；不代表真实 Entra 应用许可、Microsoft 邮箱或 Teams 入会已验收。

钉钉日历路径包含在 `meeting-agenda.mjs`：真实插件/API/加密连接，钉钉授权、身份和日历接口使用显式 HTTP 替身。验证只读授权地址、无 KeeCo cookie 的 `authCode` 回调、主日历/共享/订阅日历列表及闲忙日历过滤，选择共享日历同步、原生「日程」项目内共享会议会话和取消后的提醒撤回及关联保留。`dingtalk-calendar.png` 为 390px 弹窗。不代表真实钉钉许可、数据或入会完成验收。

企业微信和腾讯会议 CalDAV 路径包含在同一脚本：供应商 HTTP 由 `tests/fixtures/agenda-caldav.ts` 明确替代，插件、加密连接、API、SQLite 及日程项目/共享会议会话真实运行。验证同步账号表单、同主体更新密码保留连接、日历选择/同步和取消后保留会话、撤回提醒。截图为 `wecom-calendar.png`、`tencent-meeting-calendar.png`；不代表实际同步密码、服务端日历范围和循环展开兼容性已验收。

真实桌面通知入口：`node scripts/acceptance/meeting-agenda-native.mjs --app <当前代码构建的 KeeCo.app> --evidence <独立报告目录>`。使用真实打包宿主、原生 Notification 和日历辅助程序，创建独立 SQLite／附件／cookie／浏览器目录及钥匙串身份，不替换通知、媒体或供应商接口。脚本创建一条明确标注的验收提醒，等待 60 秒，需在系统通知中点击「KeeCo 日程通知验收」；不自动打开会议或采集音频。分别记录原生 show 回执与真实点击打开卡片，两项均成功且清理完成才报告通过。系统日历仅查询可用权限及列表数量，不主动授权、不读取事件；报告不保留日历名称和账号。运行结束关闭宿主并清理临时数据和对应钥匙串项。此入口不等同于 DMG 安装、签名、真实供应商授权或会议录音验收。

## 跨页面字体与主题色验收

用 Node 24 执行 `node scripts/acceptance/appearance-pages.mjs`，工作区前端需已由 `scripts/dev.ts` 启动。
入口复用当前桌面宿主代码，独立 SQLite、附件、cookie、浏览器 profile 和钥匙串身份，结束清理。
检查智能体／技能／插件的列表与详情，在 14 px 微软雅黑、18 px 宋体及深色模式下的实际字体、字号和头像主题色；技能与插件使用隔离后端内置资源，智能体目录响应使用临时 UI 数据。
会话使用生产共享渲染组件和临时 Markdown／图表样例，检查正文、标题、列表、表格、代码、链接和 Mermaid；不发送模型请求，不验证智能体执行或对话存储。代码保留等宽字体，字号跟随设置。
证据在 `.local/appearance-pages-acceptance/`，须同时 `passed=true`、`cleaned=true`。这不是安装包、在线 Web 或第三方插件自定义界面的验收。

## 项目文件夹概览

运行 `node scripts/acceptance/project-overview.mjs`，需要工作区 Vite 5173、已构建的 API 和本机 Chrome。使用临时 SQLite、附件、独立 cookie、内存密钥及真实临时 Git 仓库，验证关联／未关联两类项目、通过宿主选择后保存、更换和取消关联、真实文件路由、刷新恢复、设备标识与窄屏布局。原生目录选择由明确的宿主测试端口提供，不计为原生选择器或真实模型执行验收。报告和截图在 `.local/project-overview-acceptance/`，结束关闭进程并清理临时数据，要求 `passed=true` 且 `cleaned=true`。

- `node scripts/acceptance/project-files-references.mjs`：使用工作区 5173 前端、临时 SQLite、独立附件目录和 cookie，验收合并后的“文件”入口、旧资料链接、项目参考标签和统一搜索、固定版本预览，以及移除引用保留原文档／历史版本／项目文件。测试结束自动清理；截图和报告位于 `.local/project-files-local-acceptance/`，不写入日常数据。

## 资产双语化

当前工作区后端和桌面宿主构建完成、5173 前端运行时，使用 Node 24 执行 `node scripts/acceptance/asset-localization.mjs`。独立 Electron 宿主、SQLite、附件、cookie、浏览器 profile 和钥匙串身份，验证语言菜单仅简体中文／English、资产列表切换、双语资料编辑、空白翻译逐级回退、已发布修订不变和完整重启恢复；另外覆盖原生智能体根级 i18n 创建、真实配置面板保留全部语种与会话字段、构建准入发布安装，以及共享会话的中英文欢迎语和推荐问题。检查 `.local/asset-localization-acceptance/report.json` 同时 `passed=true`、`cleaned=true`；不会写入日常 `.keeco` 或 `.keeco-dev`。不代表安装包、在线 Web 或 PostgreSQL 迁移验收。
日程集中发现同样由 `node --import tsx scripts/acceptance/meeting-agenda.mjs` 覆盖：复用已授权供应商连接与显式系统日历夹具，统一界面批量接入两本新日历、重新发现已保存来源且无重复；截图 `calendar-discovery.png`。真实插件／API／SQLite 参与，系统和供应商协议仍为替身，不能据此宣称六平台首次免配置或真实授权已完成。后端追加 `tests/meeting-agenda-discovery.test.ts`、`tests/system-calendar.test.ts`；前端追加 `app/session/MeetingAgendaDiscovery.test.tsx`，授权后自动返回由 `MeetingFeishuCalendar.test.tsx`、`MeetingCaldavCalendar.test.tsx` 覆盖。

工作区日历能力验证：macOS 执行 node scripts/acceptance/meeting-agenda-dev-calendar.mjs，先完成服务端构建并通过 scripts/dev.ts 准备原生辅助程序。检查真实开发 Electron、私有宿主通道及 EventKit 的未授权状态与发现接口的 authorize 状态；仅在 OS 状态为 not-determined 时运行，不触发许可或读取日历内容。独立数据、附件、cookie、浏览器 profile、钥匙串身份在结束时清理，报告在 .local/meeting-agenda-dev-calendar/report.json。检查 passed、cleaned 与 errors，不能将权限入口可用当作真实授权/同步验收。

## 双语链路补齐

Node 24 构建当前 API 和桌面宿主、保持工作区 Vite 5173 运行后，执行 `node scripts/acceptance/bilingual-followup.mjs`。使用独立 SQLite、附件、cookie、浏览器 profile 和钥匙串身份，验证双语默认/语音模型、原生菜单、英文资产编辑、清空浏览器语言存储后的宿主重启恢复与切回中文。无真实模型调用，退出清理临时数据；`.local/bilingual-followup/acceptance/report.json` 必须同时 `passed=true`、`cleaned=true`。

运行 `node scripts/acceptance/user-terminal.mjs --bilingual` 追加真实 PTY 的实时中英文切换验证，确认 shell PID 和原文输出保持不变，并完成原有终端回归；数据、HOME、项目、cookie、附件和进程均隔离并清理。范围及完整检查结果见 [双语验收记录](../../docs/reviews/2026-10-24-bilingual-followup.md)。

## 应用端前端 i18n

Node 24 构建当前 API 后执行 `node scripts/acceptance/frontend-i18n.mjs`。脚本自启独立 Vite 与 SQLite HTTP 宿主，隔离附件、cookie、密钥和浏览器 context，验证 1440／768／390 像素下菜单、输入框、已打开标签、文件名保留、语言刷新恢复和窄屏商店。报告写入 `.local/frontend-i18n/acceptance/<timestamp>/report.json`，须同时 `passed=true`、`cleaned=true` 且页面错误为空；不调用模型、不写日常数据。真实 Electron 重启与原生菜单配合 `bilingual-followup.mjs` 验证。管理台、线上后端与移动真机不在本批验收范围，详见 [应用端 i18n 验收记录](../../docs/reviews/2026-10-24-frontend-i18n.md)。

## 全应用入口巡检

Node 24 下构建当前后端与桌面宿主，保持本工作区 `scripts/dev.ts` 管理的 Vite 5173 运行，执行 `node scripts/acceptance/application.mjs`。启动独立 Electron、SQLite、附件、cookie/profile 和钥匙串身份，并在同一隔离后端运行本机 Chromium 网页；分别巡检 32 个入口的 1440/390px 布局，拒绝页面异常、控制台错误或 HTTP 失败。`--quick` 仅用于 1440px 排错，不代替完整验收。

报告在 `.local/application-acceptance/report.json`，须 `passed=true`、`cleaned=true`；结束清理临时宿主和专用钥匙串项。不具备的宿主功能只验收明确不可用边界，页面加载不代替业务操作。设置、文件、标准插件和真实 PTY 分别使用本文件对应专项入口；结果见[全应用修复验收](../../docs/reviews/2026-10-24-application-repair-acceptance.md)。

- 移动端首页与推开导航：`node scripts/acceptance/mobile-navigation-ui.mjs` 使用当前 5173 Vite 和独立 Chromium 上下文，拦截全部业务 API，仅验证界面、草稿保持、主题持久化及窄屏/横屏布局；没有数据库或模型调用，不能计作后端或原生验收。真实后端入口 `node scripts/acceptance/mobile-navigation.mjs` 使用临时 SQLite、附件、cookie 和内存密钥，结束清理。证据分别在 `.local/mobile-navigation-ui/`、`.local/mobile-navigation/`，边界见 [验证记录](../../docs/reviews/2026-10-24-mobile-navigation.md)。

### 无云局域网配对与 TLS

`node scripts/acceptance/peer-lan.mjs .local/peer-lan-acceptance http://127.0.0.1:5173`

先构建 `apps/api`，启动当前工作区 Vite。脚本启动两个临时 personal-local 后端，各自使用独立 SQLite、附件、cookie 和随机测试密钥；仅注入回环网卡事实与禁用广播的发布适配器。真实 TLS 1.3 完成页面配对、有限授权、读取及撤销；阻断非 loopback 页面资源请求，结束清理全部临时数据。证据 report 必须 `passed`、`cleaned` 同为 true。此入口不连接日常库或云业务库，不等于真实两机 LAN、相机扫码、Windows 或手机验收。详见 [实施记录](../../docs/reviews/2026-10-24-device-interconnection-peer-lan.md)。

### 无云局域网智能体材料传输

先构建 `apps/api`，运行 `node node_modules/vitest/vitest.mjs run tests/peer-files-native.test.ts tests/peer-files.test.ts tests/material-resumable.test.ts`。原生运行用本机模型协议夹具驱动真实能力发现、执行授权、设备授权、TLS、材料提交与原附件解析，并在关闭源监听、重启两端后从原会话续传。组件测试的受信调用夹具不冒充原生智能体验收。

`node scripts/acceptance/peer-files.mjs .local/peer-files-acceptance http://127.0.0.1:5173` 使用当前工作区 Vite，仅验收必要的配对、内容授权、持久化、撤销和窄屏界面，并验证人工浏览/保存/恢复传输入口及 HTTP 路由不存在。report 须 `passed=true, cleaned=true`。

各入口均使用临时 SQLite、附件、项目、cookie 和测试密钥，结束清理；模型、网卡事实及目录选择为显式测试适配，真实 TLS over loopback。不得据此宣称真实模型、物理双机 LAN、手机、Windows 或安装包验收。详见 [P2 实施记录](../../docs/reviews/2026-10-24-device-interconnection-peer-files.md)。

## 无云局域网智能体任务委托（P3）

Node 24 下运行 `node node_modules/vitest/vitest.mjs run tests/peer-delegation-native.test.ts tests/peer-delegation-complete-native.test.ts tests/personal-local-delegation-billing-composition.test.ts tests/personal-local-delegation-restart.test.ts`。两个原生用例分别覆盖首批委托/取消/离线恢复，以及工具执行、固定材料自动准备、第二块故障与重启补传、远程审批、事件游标与撤权。模型协议为本机确定性夹具，业务执行与 TLS 使用真实实现。

构建当前 `apps/api` 后运行 `node scripts/acceptance/peer-files.mjs .local/peer-delegation-p3-acceptance http://127.0.0.1:5173`，通过已有授权入口检查工具范围、审批模式、远程答复资格的保存和重载，并检查无人工任务与传文件按钮。该脚本不替代智能体执行验收。

隔离及清理条件沿用上一节；不得指向日常库。字段、状态和平台边界见 [P3 补齐记录](../../docs/reviews/2026-10-24-device-interconnection-p3.md)。

## 通知、密钥、账号资料与技术生态

`remaining-experience.mjs` 在上述 `ui-system-browser.mjs` 与 community OAuth preview 的隔离数据中验证通知读取/已读、API Key 读取/创建、账号用户名/密码修改、离开保护和技术生态关联详情返回。测试故障由本次浏览器注入；恢复后必须实际请求成功，用户名/密码通过新的浏览器会话登录验证。不要对日常账号运行。

为避免开发服务热更新干扰，可先构建当前工作区前端，使用 `npm exec --workspace @keeco/client -- vite preview --host 127.0.0.1 --port 25473 --strictPort`，再以 `UI_SYSTEM_VITE_ORIGIN=http://127.0.0.1:25473 node scripts/acceptance/ui-system-browser.mjs` 启动独立后端；仅接受本机 HTTP upstream，默认仍为 5173。不切换日常运行配置，不在浏览器验收过程中覆盖所使用的构建目录。

community preview 就绪后运行 `COMMUNITY_PREVIEW_INFO=/tmp/community-remaining-preview.json node scripts/acceptance/remaining-experience.mjs`。可用 `REMAINING_EXPERIENCE_EVIDENCE` 指定证据目录；该 runner 关闭自己的浏览器和连接池，fixture 所有者仍须负责删除临时 schema、数据库/附件目录和关闭自有 API/UI 监听。报告中 `passed=true` 不代替最终 `cleanup.json`。本轮范围见 [补充体验审查](../../docs/reviews/2026-10-24-remaining-experience-audit.md)。

## 存储与空闲资源优化

Node 24 下先构建 `apps/api`、`apps/desktop`，保持当前工作区 Vite 5173 运行，执行 `node scripts/acceptance/client-resource-efficiency.mjs`。脚本使用真实 Electron 与独立临时 SQLite、附件目录、cookie/profile 和验收密钥身份，验证缓存实际减少、账号与草稿保留、键盘/390px 操作、空闲请求次数及明确注入的失败路径，结束清理。证据位于 `.local/client-resource-efficiency/`，报告必须 `passed=true, cleaned=true`。不代表安装包或真机续航验收，详见 [验证记录](../../docs/reviews/2026-10-24-client-resource-efficiency.md)。

## 设备、企业成员、授权审批与内容发布

`governance-experience.mjs` 复用上述两套隔离 fixture。设置 `COMMUNITY_PREVIEW_INFO` 后，默认验收 community 的加入企业、成员审核／发布权限／移除、服务申请、批准／拒绝授权、Skill 审核、文章草稿与正式发布；`--devices-only` 验收 KeeCo 设备禁止／恢复、另一浏览器会话失效、筛选刷新恢复及插件状态读取鉴权；`--all` 顺序执行两部分。使用 `GOVERNANCE_EVIDENCE` 指定证据目录。

故障仅由独立浏览器拦截；恢复必须实际调用服务。审批范围与发布结果通过真实接口复核，文章同时打开独立公开站确认正文。新建临时内容、成员与权限都留在 fixture 中，不使用日常账号。runner 关闭浏览器；结束仍须停止 fixture 所有者、核验临时 schema／数据库／附件及自有监听已清理，并补充 `cleanup.json`。结果和实际边界见 [设备与治理流程审查](../../docs/reviews/2026-10-24-governance-experience-audit.md)。

## 运行插件统一管理

构建 `apps/api` 后运行 `node scripts/acceptance/runtime-user-paths.mjs`，使用当前工作区 5173 Vite 与临时 personal-local 宿主。脚本通过「应用商店 → 插件 → 插件管理」的真实按钮控制记忆、自动路由和主动任务，检查停用／恢复、重启意图、接口拒绝、记忆实际注入、任务变化游标、审计和窄屏键盘路径。数据库、附件、cookie、密钥和浏览器上下文全部隔离，结束清理。报告要求 `passed=true`、`cleaned=true`。结果与边界见 [验收记录](../../docs/reviews/2026-10-24-runtime-plugin-management.md)。

## 首页日程、待办与执行中智能体

Node 24 下构建当前 `apps/api`，保持工作区 Vite 5173 运行，执行 `node scripts/acceptance/home-dashboard.mjs`。脚本创建临时 personal-local SQLite、附件目录、cookie 和密钥，覆盖空态、手动待办失败重试与持久化、日程详情、布局设置、明暗主题和窄屏，并在结束关闭宿主、清理临时数据。证据位于 `.local/home-dashboard/`，报告要求 `passed=true, cleaned=true`。

运行中的智能体卡片使用明确的展示夹具；真实运行台账筛选由 `tests/personal-todos.test.ts` 覆盖，按实际执行者计数、会话归组与隔离由 `tests/running-agents.test.ts` 覆盖。原应用实时状态边界见 [专项记录](../../docs/reviews/2026-10-24-running-agent-observation.md)。`tests/personal-todos-isolated.pg.test.ts` 使用独立测试数据库内的临时 schema 验证完整迁移及账号隔离，结束删除 schema。不得用日常数据库替代。实际结果与未验收边界见 [首页验收记录](../../docs/reviews/2026-10-24-home-dashboard.md)。

## 原应用智能体状态

`node scripts/acceptance/native-running-codex.mjs` 使用真实本机 Codex，但创建独立 HOME、CODEX_HOME、Unix socket 和本机模拟模型，验证一个客户端启动的任务可由另一只读连接观察到执行及结束。默认使用 macOS 已安装的 CLI；可通过 `CODEX_OBSERVER_TEST_BINARY` 指定受信可执行文件。退出清理测试进程和临时目录，不修改日常 Codex 配置，不调用外部模型。首页展示及跳转仍由 `home-dashboard.mjs` 的显式界面夹具验收；Claude 状态、来源关联和权限见 `tests/native-running-agents.test.ts`、`tests/native-catalog-plugin.test.ts`、`tests/external-agent-library.test.ts`。Codex 桌面 IPC 与 ZCode Server control 的分片、版本、状态与断连测试见 `tests/native-desktop-running.test.ts`；真实本机状态检查、ZCode 正文限制及本轮跳过的 DSH 范围见 [状态观察记录](../../docs/reviews/2026-10-24-running-agent-observation.md)。

## 飞书原生连接器

构建当前 API、保持工作区 Vite 5173 后运行 `node scripts/acceptance/feishu-connector.mjs`，打开输出的隔离地址 `/session/agenda`。此为交互式验收预览：独立 SQLite、附件、cookie 和内存宿主密钥，飞书 HTTP 为协议夹具。可用 `cli_isolatedtest` / `isolated-test-secret` 配置；授权链接只用于读取 state 和 redirect_uri，将 state 与测试 code 交给本机回调，不打开真实供应商授权页。随后选择日历、同步、刷新并检查窄屏／断开。不要对真实提供方使用夹具凭据。

结束对输出的自有 PID 发送 SIGTERM，确认 `.local/feishu-connector-acceptance/cleanup.json` 为 `cleaned=true`。页面验收事实单独记录，不把预览启动当成通过。真实个人账号和日常来源的独立证据见 [飞书连接器验收](../../docs/reviews/2026-10-25-feishu-connector.md)。

## 腾讯会议连接器（2026-10-25）

Node 24 下构建当前 API、保持工作区 Vite 5173，执行 `node scripts/acceptance/tencent-connector.mjs`，通过打印的 `http://127.0.0.1:24321/session/agenda` 做浏览器验收。入口创建独立 SQLite、附件、cookie 与临时宿主密钥；CLI 是协议替身，不使用日常腾讯授权。验证连接后同步、标准卡片、失败重试、断开保留历史、390px 与键盘操作。向本脚本打印的 PID 发送 SIGUSR1 / SIGUSR2 可分别模拟查询失败和恢复；结束发送 SIGTERM，并确认 `.local/tencent-connector-acceptance/cleanup.json` 的 `cleaned=true` 以及端口已关闭。真实账号授权与日常导入单独验收，不能由该 fixture 入口替代，记录见 `docs/reviews/2026-10-25-tencent-connector.md`。

## 设备接续、选择性内容交换与连接宿主边界

Node 24 构建当前 `apps/api` 后，运行 `tests/peer-run-continuation-native.test.ts`、`peer-run-continuation-stop.test.ts`、`remote-run-continuation.test.ts`、`peer-session-attachments-native.test.ts`、`session-import-isolated.pg.test.ts`。检查原生源 Run 收敛停止、原检查点封存、目标独立主体与新 Run、长历史及附件经原材料断点恢复、文本和 PNG 实际进入模型请求、独立导入新 ID、未决外部调用拒绝及媒体变更幂等冲突。

`peer-relay-cloud.pg.test.ts` 使用完整独立云入口，验证中继／WebRTC／LAN 同订单不重跑，以及 WebRTC 用途撤销后只回到获准中继。`verify-peer-portable.mjs` 只检查共享连接状态机的非 Node 闭包，输出 `nativeTransportTested=false`，不能替代手机原生验收。

`peer-files.mjs` 额外检查首次状态接口 503 后保留错误并用键盘恢复，不显示人工数据或任务执行按钮。最新范围、完整测试入口与 A01—A38 缺口见 [2026-10-25 验收记录](../../docs/reviews/2026-10-25-device-interconnection-acceptance.md)。仍按上述临时数据库、附件与 cookie 隔离，禁止转向日常库补证据。

## 数字分身持续目标

Node 24 构建当前后端、保持工作区 Vite 5173 后，运行 `node scripts/acceptance/companion-settings.mjs`。使用独立 SQLite、附件、cookie 与本机无效模型端点，验收分身设置保存恢复、持续目标创建、后台失败暂停、关闭执行后停止目标，以及桌面/390px/键盘路径。报告 `.local/companion-phase2/report.json` 须同时 `passed=true`、`cleaned=true`。自动宿主执行、真实原生工具与完整重启验证见 `tests/companion-continuation.test.ts`，使用独立模型协议对端。结果边界见 [持续推进验收](../../docs/reviews/2026-10-25-companion-continuation.md)。 同一浏览器入口还验证后台失败只发一条应用内通知、标记已读和直接打开目标标签；通知存储、免打扰及问题来源见 `tests/companion-notifications.test.ts`、`tests/notifications.test.ts`，后者使用独立 PostgreSQL schema 并自动清理。通知验收记录见 [持续目标通知](../../docs/reviews/2026-10-25-companion-notifications.md)。

### 四类资源原 ID 权威移交

`tests/peer-document-handoff.test.ts`、`tests/peer-artifact-handoff.test.ts`、`tests/peer-memory-handoff.test.ts`、`tests/peer-session-handoff.test.ts` 验证原领域的准备、激活、冻结与冲突。`tests/peer-handoff-native.test.ts` 在两个独立临时 SQLite 宿主上，经真实 TLS 和原生智能体工具调用完成四类移交，覆盖两端独立账号、原 ID、丢失封存回执、重启及准备冲突后的显式中止。测试使用独立附件目录和 cookie，退出清理；不是手机或物理局域网验收。

`peer-files.mjs` 同一授权窗口允许选择会话、制品、文档和记忆，切换类型清空原选择；不提供人工迁移执行按钮。

## 数字分身常驻与 Web Push

Node 24 构建当前后端后，`tests/companion-resident-worker.pg.test.ts` 在临时 PG schema 内启动真实 CLI 常驻进程，验证 API 关闭后推进及 SIGKILL 重启后的下一轮，无重复目标输入；模型为本机协议夹具，退出清理。`tests/notification-web-push.pg.test.ts` 和 `tests/companion-cloud-worker.pg.test.ts` 验证加密订阅、账号与登录撤销、并发投递和独立 Worker 消费。

保持工作区 Vite 5173 后执行 `node scripts/acceptance/companion-web-push.mjs --controlled-subscription`，使用临时浏览器 profile、schema、附件、密钥和 cookie，验证真实设置页面、认证 API、订阅恢复、390px 键盘操作及关闭应用页后的通知处理。受控模式替换 PushManager 订阅及提供方传输，不能当作真实提供方或系统显示验收。移除该参数尝试真实订阅；`--chrome` 选择已安装 Chrome，`--headed` 显示窗口。报告分别位于 `.local/companion-web-push-controlled/`、`.local/companion-web-push-real/`，必须同时检查 `passed` 与 `cleaned`，不能以服务端 `accepted` 替代设备显示。结果与限制见[专项记录](../../docs/reviews/2026-10-25-companion-offline-push.md)。

## 首页七天日程与待办

使用 Node 24 运行 `node scripts/acceptance/home-week-preview.mjs`，在输出的独立本机地址通过浏览器验证七天切换、日期/分类筛选、待办保存与完成恢复、详情返回、文本生成弹窗及窄屏。复用当前工作区 Vite；SQLite、附件、cookie、宿主内存密钥隔离，不调用真实提供方或客户端。结束对输出的 PID 发送 SIGTERM，确认 `.local/home-week-acceptance/cleanup.json` 为 `cleaned=true`。预览就绪不代表验收通过，实际记录见 `docs/reviews/2026-10-25-home-week-agenda.md`。

## 左侧能力入口（2026-10-26）

Node 24 下构建 API、保持当前工作区 Vite 5173 运行后，执行 `node scripts/acceptance/sidebar-capabilities.mjs`。脚本使用完整 personal-local 能力模块与临时 SQLite、附件、cookie、宿主密钥、浏览器上下文，检查插件／技能／连接器／授权从主导航直接打开、设置重复入口移除、授权筛选往返保留、1440px 与 390px 键盘路径。不调用模型或真实第三方授权，不写日常数据；结束清理。报告 `.local/sidebar-capabilities/report.json` 要求 `passed=true`、`cleaned=true` 且 `errors=[]`。边界及记录见 [入口迁移验证](../../docs/reviews/2026-10-26-sidebar-capabilities.md)。

## 授权入口精简（2026-10-26）

使用 Node 24 运行 `node scripts/acceptance/authorization-entry-ui.mjs`。脚本启动独立 Vite 并加载真实组件，以浏览器拦截全部 API 和外部授权页，验证腾讯会议、日历、共享服务账号、本地设备与 Web 设备确认的 1280px / 390px、键盘和失败恢复路径。不接触业务数据库、附件、真实凭据、日常 cookie 或真实提供方授权。报告 `.local/authorization-entry-ui/report.json` 应满足 `passed=true`、`cleaned=true`、`errors=[]`；截图保留，临时服务与夹具自动清理。范围及结果见 [授权入口清理记录](../../docs/reviews/2026-10-26-authorization-entry-cleanup.md)。

## GitHub / Gitee 网页授权（2026-10-26）

使用 Node 24 构建 API 后执行 `node scripts/acceptance/repository-web-authorization.mjs`。独立 Fastify、Vite、内存凭据存储和浏览器上下文走真实授权路由、连接服务及 UI；平台同意页、令牌交换和仓库 API 为受控夹具。覆盖两平台的桌面/390px、键盘、取消、回放拒绝、不同账号重授拒绝及原连接恢复，不使用日常库、附件、真实平台账号或 cookie。检查 `.local/repository-web-authorization/report.json` 的 `passed`、`cleaned` 与 `errors`。真实 OAuth 应用与回调部署前置条件见 [GitHub/Gitee 网页授权记录](../../docs/reviews/2026-10-26-repository-web-authorization.md)。

## 插件目录、安装与连接管理（2026-10-26）

构建当前 API 后，Node 24 执行 `node scripts/acceptance/plugin-management.mjs [证据目录]`。入口启动当前工作区 Vite、独立 SQLite、附件目录、cookie 与浏览器，验证真实插件导入／安装、Bearer 凭据保存与重开恢复、修改工具范围保留凭据、页签草稿、目录筛选返回及 390px 布局，并核验插件停用/启用后的共享能力状态。退出清理自有服务与临时数据，默认报告 `.local/plugin-management/report.json` 须 `passed=true`、`cleaned=true`、`pageErrors=[]`。此入口不调用模型或真实第三方服务，不代表 OAuth、多账号或云端验收。

### 日历来源状态（2026-10-29）

Node 24 下保持当前工作区 Vite 5173 运行，构建当前 API 后执行 `node scripts/acceptance/product-source-states.mjs [证据目录]`。入口创建独立 SQLite、附件目录、cookie 和来源，通过隔离库元数据验证已连接未同步、同步成功、失败保留最后成功时间及原因；1440/390px 下检查重新连接入口、键盘和溢出。没有替代提供方或模型响应，`actualProviderSync=false`、`modelCalls=0`；不能作为真实提供方同步验收。报告要求 `passed=true`、`cleaned=true`、`pageErrors=[]`，结束清理自有服务与临时数据。

### 智能体安装与浏览目录（2026-10-29）

智能体安装与浏览目录：Node 24 下保持当前工作区 Vite 5173 运行，执行 `node scripts/acceptance/agent-catalog-views.mjs [证据目录]`。使用独立 SQLite、附件和 cookie，经实际原生创建／准入／发布／安装 API 建立目录条目，并读取宿主实际外部安装清单；检查共同展示、单一搜索、视图与搜索刷新恢复、390/320px、键盘及读取故障后的重新扫描。没有提交原生或外部执行请求，没有模型调用或模型替身。退出清理自有服务和临时目录，报告须 `passed=true`、`cleaned=true`、`pageErrors=[]`。此入口只验证目录与导航，不证明安装来源可调用或已获授权。

### 会话任务状态、授权与真实提问（2026-10-29）

Node 24 下保持当前工作区 Vite 5173 运行，执行 `ACCEPTANCE_MODEL_ID=<已有授权模型 ID> node_modules/.bin/tsx scripts/acceptance/session-control-real-model.ts <证据目录> [--question]`。仅使用现有模型网关、授权与计量，隔离 SQLite、项目文件、附件、cookie 和宿主。验证真实模型读写清单、可见的任务范围授权、全文预览、人工完成确认及窄屏键盘操作；`--question` 另要求模型通过真实会话工具发出阻塞问题，验证等你确认、回答与继续执行。`ACCEPTANCE_UI_UPSTREAM` 可显式指定当前工作区 Vite 地址，默认 5173。GET 仅对网络错误作有限重试，不自动重试写操作。报告须 `passed=true`、`cleaned=true`、`realModel=true`、`pageErrors=[]`；未配置或真实调用失败时直接失败，不降级到模拟模型。此入口不证明在线 Web 或原生手机端到端路径。

追加 `--product-metrics` 时，通过实际消息输入框提交，真实模型发出阻塞问题后从桌面首页“去回答”处理，再继续文件任务与人工完成确认。核验同一隔离宿主的 Monitor 实际收到 12 类产品 RUM 样本，以及首条消息和回答完成去重；不是拦截后自造遥测响应。问题呈现覆盖 1440/390px，默认从桌面首页处理。追加 `--mobile-home`（同时启用产品指标场景）会从手机首页直接回答真实问题，检查 320/390/1440px 布局与首屏待处理顺序、搜索及窗口调整后草稿保留，并注入只读列表 HTTP 503 验证失败不冒充空态、键盘重试后恢复实际待办。模型响应与任务执行不替换；此处手机指窄屏浏览器，不代表原生手机后台或在线 Web 验收。测量只上传固定名称和数值，Monitor 是有界内存诊断窗口，不能据此计算全站完成率或宣称长期统计已接通。

追加 `--home-approvals` 时，同样启用产品指标场景，并把真实文件任务的审批移到首页：按服务端返回的授权选项选择“本任务允许”或“仅本次允许”，核验实际请求的任务范围，覆盖 1440/390/320px、键盘和写入全文核对。批准回执后返回同一会话继续执行，失败不得算通过；此入口不证明长期授权、拒绝后续或原生手机全部场景。

追加 `--authorization-center` 会启用真实提问及产品指标场景，并从 `/authorizations?view=waiting` 处理同一文件任务的三项真实审批，验证共享审批选项、实际授权范围、1440/390/320px 和键盘路径。报告还须 `authorizationCenterApprovals=3`；使用独立库、文件、附件和 cookie，结束清理。此入口不证明企业、外部执行者或原生手机完整授权路径。

追加 `--approval-options-failure` 会启用首页审批场景，并在第一项真实审批上暂缓、随后返回授权选项只读 HTTP 503。核验等待和失败期间没有单次／任务／长期批准入口，拒绝仍可用；等待共享读取恢复窗口结束后，通过键盘重试恢复真实授权选项，再继续实际模型及文件任务。只注入读取传输故障，不替代任何模型响应、批准回执或执行结果。报告还须 `approvalOptionsRecovery=true`。

## 考拉轻量浮窗（2026-10-26）

Node 24 构建 `node_modules/.bin/tsc -b apps/api apps/desktop` 并保持当前工作区 Vite 5173 运行，执行 `node scripts/acceptance/companion-window.mjs .local/companion-compact-verified`。入口使用独立 SQLite、附件、cookie、profile 和确定性模型，退出清理自己的数据及宿主。验证整只考拉鼠标拖动、点击与拖动分离、键盘移动、待机与执行动效、单击直接打开同一个主会话、浮窗不再展开输入面板、主会话执行状态、日程/待办跳转、免打扰/减少动态效果、窄屏及位置重启恢复。仅报告 `passed=true` 与 `cleaned=true` 共同成立算通过；不代表安装包或真实模型质量验收。

考拉浮窗验收同时覆盖状态卡片默认隐藏、悬停跨到卡片、键盘访问和原生右键菜单。菜单对象由真实 Electron 创建，自动脚本替换 popup 为受控回调，检查固定条目并模拟选择/关闭，校验免打扰持久化、设置跳转及隐藏恢复；报告通过仅代表动作及 IPC 路径通过，不代表原生菜单渲染、系统关闭行为或逐项鼠标点击验收。网页中不得再出现右键菜单 DOM 或因菜单产生额外滚动区域。

## DataMind 真实会话（2026-10-26）

先构建当前工作区 API，保持日常桌面宿主授权及 Vite 5173 运行，使用 Node 24：`node --import tsx scripts/acceptance/datamind-session-real.mjs .local/datamind-session-real`。可追加第三个位置参数指定现有授权模型标识；缺省取已连接资源的首选模型，不复制供应商凭据。

入口自建并仅写入独立 SQLite、附件目录和 cookie，真实上传四份仓库测试资料，以 plugins=[] 提交普通会话。单次输出上限 8192；验证 DataMind 成功结果、四份接入记录、金额、排除项及依据。显示 settled 后保留临时服务供页面检查，完成后对其日志中的 PID 发送 SIGTERM，并确认报告 passed=true、cleaned=true。中途失败不计通过；不得把最终回复数字正确当作工具验证成功。记录见 `docs/reviews/2026-10-26-datamind-real-session.md`。

2026-10-28 扩展：`--exploration` 验收主智能体实际发现/调用分页、词法检索、表格和图工具；`--lifecycle` 同时增加普通文档关系抽取、精确 SQL、发布、固定版本读取及关闭。`--auto-close` 在结束后自动清理，不保留 UI 服务。每轮使用新的证据目录，失败记录不覆盖。最终答案必须包含业务结论和来源文件，不能用工具清单代替。执行例：`node --import tsx scripts/acceptance/datamind-session-real.mjs .local/data-lifecycle-real sophnet/qwen3.7-max --lifecycle --auto-close`。

新增真实场景（每项另用证据目录，可加 `--auto-close`）：`--archive` 验证命名集合、冻结/校验、导出/恢复、重新发布与固定原文回读；`--collaboration` 验证共享记忆保存/读回/遗忘和技能草稿保存/读回，通过正式审批接口批准本轮明确请求的操作，不更改日常授权；`--structured` 实际上传 JSON 与双工作表 XLSX 并核验精确金额、文件依据与持久表示。技能场景只保存草稿，不执行评测/发布。真实调用仍走现有网关，失败轮次保留，不使用模型替身。

设置界面与 API 使用 `node --import tsx scripts/acceptance/data-settings.mjs .local/data-settings`，不调用或模拟模型。该入口验证未配置状态、保存/重新读取、并发修改冲突、不可用模型拒绝，并提供临时 UI 地址；完成浏览器检查后向输出的 PID 发送 SIGTERM，确认 `cleaned=true`。这不等于真实 embedding 验收；配置真实模型后才能验收向量索引、缓存复用和计量。见[能力验收记录](../../docs/reviews/2026-10-28-data-capabilities.md)。

## 四条真实模型路径（2026-10-27）

本轮使用现有桌面宿主授权的 `sophnet/qwen3.7-max`，隔离数据库、附件及 cookie；不复制提供方凭据。先以 Node 24 构建 `tsc -b apps/api apps/desktop`，保持当前工作区 Vite 5173 和日常宿主稳定。模型调用期间重启日常宿主可能使临时转发授权失效。

- 会议：`node --import tsx scripts/acceptance/meeting-real-desktop.mjs .local/real-four-paths/meeting-diagnostic --conversation --operation-origin`。通过 Electron getUserMedia 输入预录中文语音，调用真实 ASR 与模型；不代表物理麦克风、系统音频权限或安装包验收。
- 中文文档：`node --import tsx scripts/acceptance/datamind-session-real.mjs .local/real-four-paths/datamind-documents sophnet/qwen3.7-max --documents`。上传三份合成交付资料，检验跨文档对照、证据引用、批准状态、责任和日期；断言通过仍须人工核对语义。
- Word 协同：`ARTIFACT_EVIDENCE=.local/real-four-paths/documents-final node --import tsx scripts/acceptance/artifact-recovery-real.mjs --connected-host`。根据输出的独立会话 URL 审核本次创建、导出和修改调用；保留正常逐次审批，不开启持续授权。原生文件下载用于核对人工修改与模型续写是否同时保存。
- Word 读取：完成上一步保留三版 DOCX 后，执行 `node --import tsx scripts/acceptance/datamind-session-real.mjs .local/real-four-paths/datamind-word-final sophnet/qwen3.7-max --office-documents`。附件必须使用真实 DOCX MIME；检验三版实际接入、逐段比较及引用。

DataMind 入口结束后保留服务最多 20 分钟供截图；完成后向该入口输出的 PID 发送 SIGTERM，核对 `cleaned=true`。第三方 OAuth 须另记真实平台同意及回调结果；`plugin-management.mjs` 的示例服务连接回归不能代替真实授权。完整证据和已知问题见 [四路径调试记录](../../docs/reviews/2026-10-27-real-model-four-paths.md)。

腾讯会议真实授权：`node --import tsx scripts/acceptance/tencent-connection-real.mjs` 启动独立宿主，使用输出地址的日程来源入口发起官方授权。最终同意需获得用户对服务协议和权限范围的明确确认。回调成功后入口仅查询未来七天会议并保存计数，不输出令牌或会议正文。页面验证后断开连接，对输出 PID 发送 SIGTERM，确认 `.local/real-four-paths/connections/tencent-real/report.json` 的 `passed`、`cleaned`、`localDisconnected`。本地断开不会撤销腾讯平台侧授权。

### 真实 Agent 业务能力生成

`node --import tsx scripts/acceptance/business-agentic.ts` 使用已有宿主授权模型、生产 KeeCo 页面及真实源码，在独立 SQLite、附件目录、cookie 和浏览器环境中运行。不会生成替代业务页面，不写入日常业务库。默认模型为 `sophnet/qwen3.7-max`；可用 `KEECO_BUSINESS_AGENTIC_MODEL` 指定已授权模型，`KEECO_BUSINESS_AGENTIC_OUTPUT` 指定独立证据目录，保留失败记录。

共享授权模型转发器不再设置额外的总调用次数上限，业务入口不设置固定 10 分钟退出；运行由任务终态或人工停止结束，既有明确配置的 Run 预算和授权继续生效。

这是完整链路验收入口，**入口存在不代表验收已通过**。必须加载插件内置 Skill，保存动静态分析，编译并独立核验执行，再保存与已验证导出一致的真实 Skill 草稿。普通 Creator 草稿和确定性模型夹具不能代替此结果。原始调用、模型与业务失败分别保留；结束关闭自有进程并清理临时库，报告中的 `passed`、`cleaned` 是实际结果。当前结论见 [业务能力编译与会话联调](../../docs/reviews/2026-10-27-business-system-compiler-validation.md)。

## 系统扫一扫与连接（2026-10-27）

使用 Node 24 执行 `node scripts/acceptance/connection-scan.mjs`：临时 Vite 夹具、独立浏览器上下文、所有业务 API 拦截，验证 1280／390／320px 的系统菜单、扫码预览、显式账号连接、企业加入待审核及二维码撤销；结束清理夹具和浏览器。报告位于 `.local/connection-scan/report.json`，须 `passed=true`、`cleaned=true`、`pageErrors=[]`。

保持工作区 Vite 5173 运行，执行 `node scripts/acceptance/system-scan-navigation.mjs` 验证真实首页的搜索位置、＋菜单键盘操作、扫码关闭焦点与搜索草稿保留；同样隔离浏览器并拦截全部业务 API，非本轮功能的请求明确返回未配置状态。报告 `.local/system-scan-navigation/report.json` 不代表日常库、真实企业或物理相机验收。详见 `docs/reviews/2026-10-27-system-scan.md`。

## 技能目录与详情（2026-10-27）

使用 Node 24 执行 `node scripts/acceptance/skill-catalog.mjs`。入口启动当前工作区 Vite 与 personal-local API，使用独立 SQLite、附件目录、cookie、宿主内存密钥及浏览器，验证目录双列/列表切换、直接导入入口、键盘文件展开、管理返回、筛选保留、安装空态、390px / 320px、深色模式及版本接口失败重试。退出清理自有服务和临时数据；报告 `.local/skill-catalog/report.json` 须 `passed=true`、`cleaned=true`、`pageErrors=[]`。不调用模型或真实社区安装、发布，不写日常数据。范围与证据见 [技能页验收](../../docs/reviews/2026-10-27-skill-catalog.md)。

## 会议记录阅读层级

`node scripts/acceptance/meeting-reading.mjs` 使用当前共享会议记录组件与合成会议数据，不访问日常数据库、附件、音频或模型。独立 Vite 与浏览器验证 1440／390／320px、明暗主题、核心与议题层级、长清单展开、按负责人筛选、精确返回原文发起点、键盘页签以及空态／部分结果／失败保留。报告 `.local/meeting-reading/report.json` 应为 `passed=true`、`cleaned=true`、`errors=[]`；截图中的内容是隔离夹具。结束删除临时入口与浏览器上下文。完整桌面集成仍使用上面的会议双工验收入口。

安装包会议回归可执行 `node scripts/acceptance/meeting-duplex.mjs <证据目录> --app /绝对路径/隔离安装/KeeCo.app --virtual-audio`。`--app` 隐含原生宿主模式，使用包内模板、Node、后端和前端，不启动 Vite、不传入开发 Node；报告必须包含实际 `installedVersion`、`passed=true`、`cleaned=true`。数据、附件、cookie、浏览器目录及钥匙串仍完全隔离；合成音频和模拟 ASR／模型不代表真实系统音频验收。

### 外部智能体共享记忆试接（2026-10-28）

先构建当前工作区后端，保持工作区 Vite 在 5173：

```sh
node scripts/acceptance/external-agent-memory.mjs
node scripts/acceptance/external-agent-memory-runtime.mjs
```

第一个入口创建独立 SQLite、附件目录与 cookie，以明确模拟的外部协议端验证真实 MCP、授权、记忆 owner 和共享会话 UI。第二个入口验证本机安装的 Codex/Claude Code 二进制，模型服务和记忆端口为回环 fixture，不使用真实模型或用户凭据。两个入口均清理临时目录，报告保存在 `.local/external-agent-memory-acceptance/`。Claude Code 共享记忆当前仅支持 API Key 连接，OAuth 的 safe-mode 路径不加载 MCP。

## 授权与交互控件

`node scripts/acceptance/interaction-controls.mjs` 使用当前共享授权、回答、选择和 schema 表单组件及明确的合成请求。独立 Vite、浏览器并阻断业务 API，不访问日常数据库或附件；覆盖 1440／390／320px、明暗主题、长正文 Popover 阅读与键盘关闭、单选／多选／输入／开关／下拉框、失败草稿保留及展开入口键盘操作。报告 `.local/interaction-controls/report.json` 须 `passed=true`、`cleaned=true`、`errors=[]`。真实会话授权继续用上方 `external-agent-memory.mjs` 隔离入口；具体范围见 [交互控件验收](../../docs/reviews/2026-10-28-interaction-controls.md)。

## 首次使用与默认模型（2026-10-28）

Node 24 构建 `node_modules/.bin/tsc -b apps/api` 后执行 `node --import tsx scripts/acceptance/first-use-model-real.mjs .local/first-use-model-design sophnet/qwen3.7-max`。入口使用生产页面、独立 SQLite／附件／cookie／Vite，借现有桌面宿主的已授权真实模型验证自动发现、默认绑定、保存失败重试、重载检查及不可用恢复，不复制提供方密钥或创建模拟模型。报告须 passed=true、cleaned=true、errors=[]。只看界面可追加 `--ui-only`，此时 realModel=false，不算模型验收。详见 [首次使用验收记录](../../docs/reviews/2026-10-28-first-use-model-setup.md)。

## 主题颜色一致性（2026-10-28）

使用 Node 24、已有工作区 Vite 5173 与已编译的 API／桌面宿主，运行 `node scripts/acceptance/theme-colors.mjs`。入口启动隔离 SQLite、附件、cookie、浏览器和临时钥匙串，不调用模型。逐一核对 Electron、1280px Web、390px 触控 Web 的全部主题色点与实际主色，覆盖明暗模式、自定义颜色保存与刷新恢复。证据在 `.local/theme-colors-acceptance/`，要求 `passed=true`、`cleaned=true`、`pageErrors=[]`。不代表移动安装包、实体手机或已登录管理台的全流程验收；管理台集成测试及修复边界见 [记录](../../docs/reviews/2026-10-28-theme-color-consistency.md)。

## 手机首次使用模型与首页（2026-10-28）

Node 24 下先执行 `node_modules/.bin/tsc -b apps/mobile` 和 `node apps/mobile/scripts/build-trusted.mjs`，再执行 `node --import tsx scripts/acceptance/mobile-model-setup-real.mjs`。使用独立临时 SQLite、随机 AES-GCM 密钥及当前已授权模型网关，验证手机封闭 bundle 的默认检查、目录发现、配置重试及重启恢复；不模拟模型。报告 `.local/mobile-model-setup-real/report.json` 必须 passed=true、cleaned=true，真实调用须有计量回执。网络设施由 Node 适配到现有授权 relay，此结果不是物理手机网络或安装验收。首页补充使用 `first-use-model-real.mjs <证据目录> --ui-only`，验证实际项目创建、返回显示及窄屏语音入口；此模式没有模型调用，也不验收麦克风。范围见 [手机启动与首页修复](../../docs/reviews/2026-10-28-mobile-startup-model-home-fix.md)。

### 远端电脑实际文件执行

`KEECO_REAL_PEER_EXECUTION=1 npx vitest run tests/peer-execution-real.test.ts` 使用现有真实模型网关、授权和计量，在两个隔离宿主之间完成受限会话提交、读取临时项目随机数字、精确批准结果文件写入、核对文件及远端工具事件，并等待原任务正式成功。报告写入 `.local/eight-device-acceptance/peer-execution-real.json`，临时数据库和项目在结束时清理。它验证当前电脑的实际执行与协议链路，不能替代手机或其他电脑的真机 UI 验收；不设置该环境变量时跳过，不使用模拟模型。

iPhone 真机文件审批页面使用 `KEECO_IOS_PEER_EXECUTION=1`，并沿用 `KEECO_IOS_PEER_DEVICE`（真实 UDID）、`KEECO_IOS_PEER_DERIVED`（本轮 build-for-testing 输出）、`KEECO_PEER_ADDRESS` 后运行 `tests/peer-sessions-ios.test.ts`。该模式调用实际模型，要求从原生 WKWebView 的可见审批卡点击“仅本次允许”，最终核对电脑上的临时结果文件和正式成功状态；设备不可用或测试未运行时不得记为通过。测试后须恢复正常启动的独立验收应用，保留日常包和数据。

远端附件页面使用 `KEECO_REAL_PEER_ATTACHMENT=1 npx vitest run tests/peer-attachment-ui-real.test.ts`。先完成当前工作区 API 构建；入口创建独立双宿主、TLS、SQLite、附件目录、Vite 与浏览器，在 390px 页面上传仓库图片并预览、移除，上传随机数字文本、刷新恢复、预览后提交给已有授权网关的真实模型。验证手机桥接大小预算、电脑输入附件及授权引用、实际答案和计量，结束清理独立数据。报告为 `.local/eight-device-acceptance/peer-attachment-ui-real.json`；等待审批或模型失败不得记为通过。该入口不是物理手机相册验收；真实手机仍需独立安装包及原生选择器验收。底层分块、重启、会话隔离及撤权由 `tests/peer-session-upload.test.ts` 验证，不调用模型。

同一入口追加 `KEECO_REAL_PEER_APPROVAL_WAIT=1` 仅验收无 `approval.respond` 授权时的等待状态：真实模型提出导入操作，页面应提示去远端设备确认，手机不能呈现授权按钮，任务尚未完成。该模式单独保存 `peer-approval-wait-real.json/png`，`passed` 只指等待状态正确，必须同时记录 `taskCompleted=false`，不批准导入操作。

iPhone 原生附件页面使用 `KEECO_IOS_PEER_ATTACHMENTS=1`，沿用上方真机 UDID、派生构建目录和 LAN 地址变量运行 `tests/peer-sessions-ios.test.ts`；不可与 `KEECO_IOS_PEER_EXECUTION=1` 同时使用。入口为 `testRemoteSessionUploadsAttachmentThroughPage`，将仓库图片与随机数字文本交给真实 WKWebView 的文件输入框，验证共享页面上传经过原生桥接和双向 TLS、预览和真实模型答复，并在电脑端核对文件原文与授权引用。**这个入口不打开系统相册，不代表用户选图实机验收**；仍需用户在正常应用中选择照片。设备未连接时只记录构建准备，不记录实机通过。

## 设备与模型设置（2026-10-28）

先完成当前工作区服务端构建，并保持工作区 `scripts/dev.ts` 的 5173 前端运行。使用 Node 24 执行 `node --import tsx scripts/acceptance/device-model-settings-real.mjs .local/device-model-settings-review sophnet/qwen3.7-max`。入口创建独立 SQLite、附件、cookie 和浏览器，复用现有受信宿主的已授权模型网关；不向日常库写入测试实体，不替换真实推理输出。模型参数必须是当前获准且具备上下文元数据的真实模型。

覆盖设备连接码生成／作废、名称保存，模型设置空态、真实发现和验证、默认模型重开恢复、切换、键盘进入服务详情、编辑保存和 1440/390/320px 布局。仅 `passed=true`、`cleaned=true` 且 `errors=[]` 才算该轮通过。它不验证双公网连接或系统 VPN；完整限制见 `docs/reviews/2026-10-28-peer-connectivity-and-model-settings.md`。

## 设备连接流程（2026-10-29）

Node 24 下保持当前工作区 Vite 5173 运行，API 产物需与源码一致，执行 `node scripts/acceptance/device-connection-flow.mjs [证据目录]`。入口启动两个独立 SQLite／附件／cookie 的真实宿主，验证设备码、双方核对、失败重试、配对回执、显式授权、断开和拒绝，以及1440／390／320px、深色模式和键盘焦点。无模型调用，不写日常数据；结束清理自有服务和临时数据。报告须 `passed=true`、`cleaned=true`、`errors=[]`。真机相机和跨公网不在此入口范围内，见 [设备连接流程验收](../../docs/reviews/2026-10-29-device-connection-simplification.md)。

### 跨网络传输

`node scripts/acceptance/peer-connectivity-network.mjs --help` 提供真实两机公网直连验收。必须显式指定获准 SSH 测试主机、两端实际接口及获准 STUN 服务。脚本临时打包工作区 WebRTC/TLS 适配器到远端 `/tmp`，不读取业务凭据、操作业务数据库或更改防火墙，结束删除临时文件。输出 `passed`、`cleaned`、实际路径及错误；该证据仅覆盖真实公网传输，完整服务鉴权另外执行 `tests/peer-connectivity-cloud.pg.test.ts`。

## Harness 排队与跨设备整改验收（2026-10-29）

Node 24 下先构建服务端。`HARNESS_REAL_CASES=budget-limit,deadline-limit,settlement-retry,release-retry HARNESS_REAL_EVIDENCE=.local/harness-queue-real-limits npx tsx scripts/acceptance/harness-real-model.ts` 使用 `.local/test-database.yaml` 中的独立测试库与临时 schema，经现有已授权模型网关检查运行收敛；完整故障矩阵可省略 `HARNESS_REAL_CASES`。只注入数据库确认／释放故障，不替换模型输出。报告必须按单项和整批结果分别判断，退出须 `cleaned=true`。

`node --import tsx scripts/acceptance/meeting-real-desktop.mjs .local/harness-queue-meeting --queue-pause-soak` 增加暂停录音 610 秒、暂停期间两次普通消息经真实模型结算的验证，再继续结束会议流程。使用隔离 SQLite、附件、cookie 和桌面 profile，录入的测试语音经过真实 ASR；不等于物理麦克风／手机验收。运行前需足够磁盘空间，网关不可用不得用模拟模型替代。

`node apps/mobile/scripts/build-trusted.mjs` 后可运行 `node --import tsx scripts/acceptance/mobile-model-setup-real.mjs .local/harness-queue-mobile-model`，验证封闭 bundle 初始化、真实模型检查与重启恢复；Node 原生设施适配不替代 iOS／Android 实机。纯 URL 回归只运行 `npx vitest run tests/trusted-engine-vm.test.ts -t 'loads pure WHATWG URL'`，不要把该文件其他模拟模型用例当作本轮验收。

当前结果与未完成的原生／物理双设备验收见 [整改记录](../../docs/reviews/2026-10-29-harness-queue-cross-device-review.md)。

本轮远端控制补充：`KEECO_REAL_PEER_EXECUTION=1 KEECO_REAL_PEER_CONTROLS=1 npx vitest run tests/peer-execution-real.test.ts` 使用两个隔离宿主、真实双向 TLS 和真实模型，覆盖远端继续、撤回自有输入、停止不暂停整会话、暂停后发送自动继续。报告为 `.local/eight-device-acceptance/peer-controls-real.json`，必须 `passed=true`、`cleaned=true`；未进入业务阶段的磁盘／网关失败不能计为通过。省略 `KEECO_REAL_PEER_CONTROLS` 为远端项目读写与审批验收，报告单独保存，不代表物理手机。

`KEECO_REAL_HARNESS_CAPACITY=1 npx vitest run tests/harness-capacity-real.test.ts` 以四个真实运行占满默认槽位，再提交第五个会话和原会话队列；取消当前运行后，两个等待输入应正常推进。会话标题也调用真实模型，但不计入四个执行槽；报告 `.local/harness-queue-review/capacity-real.json` 单独保留全部调用记录。

`HARNESS_REAL_CASES=approval-policy-unavailable HARNESS_REAL_EVIDENCE=.local/harness-queue-real-approval node --import tsx scripts/acceptance/harness-real-model.ts` 在正式审批存储存在、策略未装配的条件下调用真实模型，要求工具没有执行且运行有界结算，不模拟授权或模型结果。

会议故障入口：`node --import tsx scripts/acceptance/meeting-real-desktop.mjs .local/harness-queue-meeting-failure --capture-failure`。仅修改真实 ASR 请求的采集绑定，让真实后端拒绝 409；验证未保存转写不阻止真实聊天，再实际终止隔离 Electron 渲染进程并等待心跳过期。录音状态与整理状态分别记录；interrupted 不代表整理成功。`--workspace-return` 可单独验证结束会议后收起工作区、再返回播放器的路径。不要在长会话验收之外并行操纵同一页面；窄屏检查切回对话会改变工作区可见性。

## 技能已安装与浏览（2026-10-29）

保持当前工作区 Vite 5173 和已构建 API，使用 Node 24 执行 `node --import tsx scripts/acceptance/skill-catalog-views.mjs .local/skill-catalog-views-browser`。入口创建独立 SQLite、附件、cookie 和浏览器，验证真实本机技能默认展示、两个视图、键盘切换、搜索在详情返回／刷新后恢复、390/320px，以及来源读取 503 时本机目录继续可见并可重试恢复。没有模型调用或替身，不安装远端技能。退出由独立监督进程清理临时数据；报告须同时 `passed=true/cleaned=true`。若隔离库没有来源安装或插件包，不把本机目录结果当作混合来源安装闭环验收。

11 分钟连续录音机制最新证据为 `.local/meeting-eleven-real-v1/report.json`：通过并清理，最终持久时长 660354ms，真实 ASR、17 次成功模型调用及 17 份计量回执；断流恢复、缺口持久化、最终纪要和回放通过。输入是合成测试语音，真人会议内容、物理麦克风和原生后台仍需单独验收。

## 插件已安装与浏览（2026-10-29）

使用当前工作区 Vite 5173、已构建 API 和 Node 24，执行 `node --import tsx scripts/acceptance/plugin-catalog-views.mjs .local/plugin-catalog-views-browser`。入口创建独立 SQLite、附件、cookie 和浏览器，读取实际插件安装目录，验证默认已安装、两视图、键盘操作、搜索／详情返回／刷新恢复、390/320px、无结果提示，以及目录 503 不回退发行列表、重试后恢复。不执行插件或模型，不替换模型返回；结束由监督进程清理自有宿主与临时目录。报告须同时 `passed=true/cleaned=true`。实际库存没有未安装记录时，不宣称已验证真实安装过程；跨分页筛选和失败恢复另由 EnterpriseCatalogSurface 目录用例覆盖。

## 工作流目录权威读取（2026-10-29）

使用 Node 24 构建当前后端，保持当前工作区 Vite 5173，执行 `node --import tsx scripts/acceptance/workflow-catalog.mjs .local/workflow-catalog-browser`。入口建立独立 personal-local SQLite、附件、cookie 与宿主密钥，通过实际登录后的共享作者 HTTP 创建临时工作流，经真实结构校验、发布与撤销后核验目录及共享详情；包含真实本地审批人目录、其他作者访问拒绝、旧版不支持图定义返回 422、刷新、390/320px 和 503 后重试。完整本机宿主开放编排入口；另外通过实际纯数据审批图验证调试提交、刷新后同一执行恢复、批准后结果和会话链接、返回原目录搜索与排序。没有模型调用或模拟模型，报告必须 `passed=true/cleaned=true`。最终监督进程清理自有临时目录。

`vitest run tests/workflow-catalog-isolated.test.ts` 使用独立 SQLite 和配置可用时的 PostgreSQL 临时 schema，检查 205 条资源分页、身份与逐页权限复核、发布撤销和未装配错误；结束清理。未配置 PostgreSQL 时会跳过对应项，不能宣称两种存储均通过。入口依据宿主实际装配开放，不把目录元数据验收当作完整获取／安装或模型执行链路。

`vitest run tests/local-workflow-routes-isolated.test.ts` 检查实际 SQLite 作者接口、关闭数据库后重开、草稿与视图版本冲突、跨作者幂等键／修订详情／智能体绑定边界、发布撤销及未装配执行器拒绝。`tests/api-workflows.test.ts`、`tests/api-workflow-production.test.ts` 和 `tests/workflow-approvers.pg.test.ts` 使用独立 TEST schema 检查在线路由及真实目录；这些检查均不调用模型，也不能替代真实执行验收。

## 工作流运行版本共享校验（2026-10-29）

Node 24 执行 `npx vitest run tests/workflow-pin-authority-isolated.test.ts`。使用实际独立 SQLite 和 `.local/test-database.yaml` 对应的 PostgreSQL 临时 schema，复用同一领域存储接口验证发布版本固定、发布与审批撤销、调试快照范围／摘要／TTL、固定插件解析及缺少模型配置拒绝；PostgreSQL 还检查实际运行器准入入口。未配置 TEST 数据库时跳过 PostgreSQL，不能宣称两种存储都通过。脚本清理自有数据库及 schema，不写日常库，不运行模型或执行器，不能替代实际工作流执行验收。不要为回归本次接线而运行使用模拟模型的旧工作流执行测试。

## 工作流执行队列与重复提交（2026-10-29）

Node 24 执行 `npx vitest run tests/workflow-execution-store-isolated.test.ts tests/workflow-debug-delivery-isolated.pg.test.ts`。实际隔离 SQLite／TEST PostgreSQL 验证投递去重、并发领取、过期领取者隔离、取消／终态版本锁、重开恢复和 PostgreSQL 服务执行范围；HTTP 入口用实际纯数据图准入检查首次创建、重试、输入冲突及启动前取消，明确不提交模型调用、不模拟执行器、不宣称工作流实际执行成功。无 TEST 配置时 PostgreSQL 跳过，不能算作通过；运行后清理自有数据库与 schema。真实工作流执行和模型计量仍须另行验收。

## 图产物与调试快照读取（2026-10-29）

Node 24 构建后执行 `npx vitest run tests/workflow-pin-authority-isolated.test.ts tests/sqlite-graph-waits.test.ts tests/workflow-debug-delivery-isolated.pg.test.ts`。版本检查还验证真实 SQLite／TEST PostgreSQL 固定图读取、执行与 Run 绑定、历史观察和撤销准入区分、工作流插件摘要与调试快照归属，以及 PostgreSQL 新旧 seal 编码和损坏摘要拒绝。等待检查只执行真实纯数据图计时／取消并重开 SQLite；HTTP 检查不启动模型。所有临时数据库／schema 清理，未配置 TEST 数据库时不能将跳过项算作通过；不替代完整运行器、实际模型、插件执行或客户端验收。

## 工作流共享交互与完整纯数据运行（2026-10-29）

Node 24 构建后运行 `npx vitest run tests/workflow-interactions-isolated.test.ts tests/workflow-runtime-stores-isolated.test.ts tests/sqlite-graph-waits.test.ts`。使用临时 SQLite 及 `.local/test-database.yaml` 的独立 schema，验证实际图驱动的信号／问答／审批、重复决定、取消／回退／超时、SQLite v1→v2 等待迁移和恢复，以及真实共享运行器从作者快照准入到队列、唯一会话／Run、重建和终态输出。测试账号用真实身份存储与密码哈希创建；工作流不包含模型节点，不配置模拟模型或工具返回。

副作用检查只保留真实台账尝试并让租约过期，未调用工具，再验证操作者确认记录的摘要、幂等与取消隔离；不作为外部副作用已执行的证据。脚本清理自有数据库和 schema，PostgreSQL 未配置时跳过项不能算通过。客户端入口、真实模型计量、插件执行和宿主持续调度仍须另行隔离验收。

## 工作流执行 HTTP 归属与输入准入（2026-10-29）

```sh
npx vitest run tests/workflow-runtime-stores-isolated.test.ts tests/workflow-execution-store-isolated.test.ts tests/workflow-debug-delivery-isolated.pg.test.ts tests/workflow-interactions-isolated.test.ts
```

共八项检查。使用临时 SQLite 和 `.local/test-database.yaml` 指定的独立 TEST PostgreSQL schema，结束清理。完整纯数据运行检查同时覆盖生产作者发布链、HTTP 并发重放及请求冲突、同租户他人／跨租户访问拒绝、实际等待／结果／取消、指定审批人决定与恢复。错误输入在入队前拒绝，历史错误输入由运行器终结为失败，不能进入无限恢复异常。PostgreSQL 使用在线路由装配，验证会话链接与历史 deadline 透传。此组没有模型节点或模拟模型，不能替代真实模型、客户端和本机宿主完整工作流验收。不要以此运行仍含 Echo／脚本化模型的历史执行测试。

## 本机工作流宿主与真实模型（2026-10-29）

```sh
npx vitest run tests/local-workflow-execution-isolated.test.ts tests/workflow-runtime-stores-isolated.test.ts tests/local-workflow-routes-isolated.test.ts tests/sqlite-graph-waits.test.ts
node --import tsx scripts/acceptance/workflow-runtime-real.mjs .local/workflow-runtime-real
```

前者七项，完整 personal-local 宿主及独立 SQLite／TEST PostgreSQL，纯数据和审批图，无模型替代。包括正常关闭重启、审批恢复、会话终态扫描／消息、生产取消。

后者需要日常已获授权且可用的连接模型，通过 `connected-coding-model.ts` 只读既有身份、调用真实网关并取得计量回执。调试／生产各一次真实模型图；独立宿主和模型转发注册，隔离数据库／附件／cookie／宿主密钥，退出清理，报告只保存结果、调用尺寸与计量统计。没有实际模型时失败并记录原因，不能改成固定输出。脚本不会修改日常配置；当前完整宿主按实际装配提供编排入口，获取／安装、插件工具图及跨端能力需另行验证。

## 工作流执行历史分页（2026-10-29）

```sh
npx vitest run tests/workflow-execution-pagination-isolated.test.ts tests/workflow-execution-store-isolated.test.ts tests/local-workflow-execution-isolated.test.ts
node --import tsx scripts/acceptance/workflow-catalog.mjs .local/workflow-pages-browser
```

第一组在实际临时 SQLite／TEST PostgreSQL 验证 123 条同时间记录的游标完整性、翻页中新记录、页容量、版本／状态筛选、非法参数、权限撤销、跨提交者和跨租户游标、队列并发及 SQLite 重开；包含原完整宿主审批运行回归。无模型调用或替代，所有临时数据库与 schema 清理。

浏览器入口除原共享目录／编排审批路径外，还写入 125 条隔离历史元数据，使用真实执行 HTTP 和真实运行概览组件验证第二页、失败保留、重试、末页和窄屏。个人本机不开放管理台，因此该部分使用临时组件挂载页，不伪造权限／宿主能力、不修改日常配置；不算在线管理台壳层验收。503 只注入历史 GET 请求，按现有最多 30 秒读取恢复预算等待其明确失败；没有模拟模型或工具结果。组件入口文件与隔离宿主目录结束清理，报告须 passed=true/cleaned=true。

## 工作流待处理摘要（2026-10-29）

```sh
npx vitest run tests/workflow-interactions-isolated.test.ts tests/local-workflow-execution-isolated.test.ts tests/workflow-execution-pagination-isolated.test.ts
node --import tsx scripts/acceptance/workflow-catalog.mjs .local/workflow-attention-browser
```

第一组六项，用实际 SQLite／TEST PostgreSQL、纯数据与人工交互图验证自己的提问、他人审批、多人审批中已决定者不再待办、跨归属拒绝、取消／回退／过期清除，以及完整本机宿主列表／详情／观察摘要一致、重启保留及完成清除。无模型或工具替身，结束清理独立数据库／schema。

浏览器在真实审批等待期间读取实际列表／详情，挂载真实运行概览组件确认“等待我处理”，读取真实链接并在完整应用打开同一 executionId 后恢复审批；随后批准完成、结果读取和摘要归零。管理台组件挂载的范围限制与上一节相同，不能声称本机已开放管理台或在线管理台已验收；没有把历史元数据当作真实模型或执行结果。

## 工作流 MCP 调用契约

`npx vitest run tests/workflow-tool-pin-selection.test.ts tests/workflow-mcp-call-isolated.test.ts`：使用临时 SQLite、临时随机文件、独立内存附件和实际 SDK HTTP MCP 工具。检查图准备的参数封装、真实文件摘要、旧错误封装拒绝及停用拒绝；结束清理所有者、服务、数据库及文件，清理失败不得算通过。图版本／解析摘要为显式测试元数据，仅证明已安装工具与图调用输入的契约，不代表完整宿主准入、候选目录、客户端或实际模型验收。该入口没有模型调用，也不使用模型替身。2026-10-29 结果见 `.local/workflow-mcp-tests-final.log`（8 项通过）。

## 本机工作流已安装 MCP 纵向验收

`npx vitest run tests/local-workflow-plugin-isolated.test.ts` 使用独立完整 personal-local 宿主、SQLite、附件、cookie、随机宿主密钥和实际 SDK 文件摘要工具，分别运行 HTTP 与 stdio 两项。覆盖标准包导入／安装／授权／启用、候选解析与归属、调试及生产图、Run 工具审批、实际调用台账及共享会话终态、重启等待恢复、停用拒绝，以及重新启用后的旧固定来源拒绝。stdio 实际启动导入的工具子进程，关闭宿主后核对已调用进程退出。没有模型节点或替身，临时资源全部清理，清理错误不得算通过。2026-10-29 双传输证据 `.local/workflow-stdio-host-final.log`。

`node --import tsx scripts/acceptance/workflow-catalog.mjs <证据目录>` 在既有浏览器路径后调用 `workflow-plugin-ui-check.mjs`，通过共享编排器准备候选并调试实际安装的 HTTP MCP 工具；附加 `--stdio` 切换为真实 stdio 工具子进程。检查真实摘要、刷新后同一执行和桌面／390px 页面；副作用通过既有 HTTP 审批端点批准。该项不代表工具审批控件本身的浏览器验收，不含真实模型。须先构建后端并运行工作区 Vite；继续使用独立宿主与数据，最终报告须 passed=true、cleaned=true。HTTP 证据 `.local/plugin-source-browser-v7/`；stdio 使用 `--plugin-only --stdio`，证据 `.local/workflow-stdio-browser-v1/`。

`npx vitest run tests/mcp-provider-transport-snapshot.test.ts` 检查改动前 Git 版本生成的 HTTP 固定快照字节／摘要兼容，以及 stdio 封存往返、闭合字段和身份漂移拒绝；17 项均为纯元数据，不启动模型、协议对端或数据库。证据 `.local/workflow-stdio-snapshots.log`。

多安装回归：宿主用例现创建同包的个人、租户范围两个真实安装，检查错误候选来源 409、选定来源执行，以及停用选定来源后不替换成另一安装。浏览器入口增加 `--plugin-only` 可仅重跑插件交互路径（仍使用同一隔离宿主和清理监督），覆盖从共享安装改选个人安装、真实自动保存、服务端草稿来源核对、刷新恢复、Run 固定来源、实际摘要结果及 390px 菜单边界。最终证据 `.local/plugin-source-browser-v7/`；完整宿主及创建器纯规范检查见 `.local/plugin-source-host-final.log`。创建器检查不执行模型，其他历史脚本中的模拟模型测试不因此获得运行许可。

## 标准插件失败恢复

构建当前后端并保持工作区 Vite 5173 运行，执行 `node --import tsx scripts/acceptance/plugin-failure-recovery.mjs <证据目录>`。入口建立独立 personal-local SQLite、附件、cookie、宿主密钥和浏览器上下文，通过真实目录安装、未授权启用、保存连接授权、关闭及重开真实 SDK HTTP MCP 服务，验证原因持久化、刷新、停止失败轮询、使用最新控制版本恢复、键盘与 390px，以及原授权下重新启用。未调用模型、未构造模拟模型；只对本次临时目录操作，结束清理，报告须 passed=true、cleaned=true。最终证据 `.local/plugin-failure-browser-v3/`。

范围检查：`vitest run tests/mcp-installed.test.ts`；`vitest run tests/p13-mcp-stdio-approval.test.ts -t 'fails closed with stdio_host_missing'`；`vitest run tests/standard-skill-owner.sqlite.test.ts`。这些检查协议所有者和持久化元数据，不是模型执行。客户端从 src/client 运行 `../../node_modules/.bin/vitest run --environment jsdom app/pages/StandardPluginManagement.test.tsx`。不要为补验改跑含脚本化模型的历史 local-standard-plugins.test.ts；真实浏览器入口已单独提供。
移动端共享生命周期（2026-10-29）：先执行 `node apps/mobile/scripts/build-trusted.mjs`，再以 Node 24 执行 `node --import tsx scripts/acceptance/mobile-model-setup-real.mjs .local/mobile-lifecycle-real sophnet/qwen3.7-max --lifecycle --active-suspend`。入口以隔离 SQLite、临时密钥和现有授权计量网关运行实际受信 bundle，覆盖暂停接纳、执行泵恢复、服务代次重建、宿主时钟前进、同会话及新会话推进。运行中中断须保留取消回执，并仅在已知结果和当前授权下产生有因果来源的新模型续接；不得将未知调用重放当作恢复。报告保留失败批次，成功必须 passed=true、cleaned=true。此入口不等同物理手机后台或系统休眠实测。

## 工作流账号安装与版本执行

`npx vitest run tests/workflow-installations-isolated.test.ts tests/local-workflow-plugin-isolated.test.ts tests/local-workflow-execution-isolated.test.ts`。安装元数据检查使用临时 SQLite 与 `.local/test-database.yaml` 指向的独立测试库临时 schema；无测试 PostgreSQL 配置时该项会跳过，必须如实记录。覆盖账号隔离、并发创建／更新、分页、撤销、软移除、重装沿用 ID、旧快照升级及严格 HTTP 字段。HTTP 元数据检查使用显式测试身份适配，真实 cookie／统一账号和执行由后两项完整本机宿主验证。

宿主检查通过安装 ID 和版本提交真实工作流；HTTP／stdio SDK 工具实际计算临时文件摘要。移除后拒绝通过安装的新提交，已封存任务继续执行；安装更新后的新任务使用新修订，旧任务保留原修订与结果。每项使用独立库、附件目录、cookie、密钥和进程，结束清理；不调用模型，也不使用模型替身。这不是安装页面、在线 Worker 或原生客户端验收。证据见同日实施评审“工作流账号安装与固定版本执行”。

在线账号安装：`npx vitest run tests/workflow-installations-account.pg.test.ts tests/workflow-catalog-isolated.test.ts` 使用独立测试 schema 的完整在线 API、实际注册／登录 cookie 和真实身份库，验证个人与团队资源定位、同团队其他作者拒绝、SSO 要求变化、成员关系撤回、账号会话撤销、固定生产准入、跨资源目录分页及移除保留。生产准入返回的执行记录不代表独立 Worker 已执行。四项证据 `.local/workflow-installation-online-host-v4.log`。

共享安装页面：先构建服务并保持工作区 Vite 5173 运行，再执行 `node --import tsx scripts/acceptance/workflow-installations.mjs <证据目录>`。入口使用独立完整本机宿主、SQLite、附件、cookie、密钥和浏览器，真实发布两个工作流版本，经页面安装、更新、移除／重装，核对权威 ID、版本和发布引用；验证返回保留筛选、刷新、390px、键盘、真实并发版本冲突和读取中断后的恢复。读取中断以浏览器网络中止制造，没有模拟模型或伪造成功响应；此脚本不执行模型或工作流，不替代另列的实际 Run／工具验收。清理成功及 passed=true 才算通过。

## 已安装工作流开始任务

Node 24 构建后端并保持工作区 Vite 运行后，执行 `node --import tsx scripts/acceptance/workflow-installed-run.mjs <证据目录>`。入口自行创建完整 personal-local 宿主、SQLite、附件、cookie、随机密钥及浏览器，结束全部清理。使用真实发布、安装、HumanApproval 和 End 节点，不调用模型或提供模型替身。覆盖草稿刷新、固定安装版本、真实受理响应中止、更新／移除后的原任务找回、共享 Session 刷新审批及结果、新版本任务取消和 390px 表单。报告须同时 passed=true、cleaned=true、pageErrors=[]；不代表在线 Worker、原生手机或模型验收。

`npx vitest run tests/workflow-installations-account.pg.test.ts tests/workflow-installations-isolated.test.ts` 检查独立测试 PostgreSQL schema 与 SQLite 的安装／契约／恢复权限；客户端定向 `WorkflowReleaseRun.test.tsx` 和 `workflowInstallations.test.ts` 是 UI 与 API 元数据检查，不能替代真实宿主执行证据。

## 在线工作流独立进程恢复与真实模型

使用 Node 24 构建后端后，执行 `node --import tsx scripts/acceptance/workflow-online-worker.mjs <证据目录> <Web测试模型私有JSON路径>`。`.local/test-database.yaml` 指向独立测试库。仅此真实调用专项需要支持 OpenAI Chat Completions 的 HTTPS 测试网关及获准使用的测试凭据。将 `baseUrl`、`apiKey`、`modelId` 和整数 `contextLength` 放入权限为 0600 的独立文件。脚本通过隔离 Web 账号的提供方与模型接口配置该路由，按当前账号、模型、提供方和请求 ID 核对网关追踪与用量回执。日常桌面账号和密钥库不参与。独立 schema、附件、cookie、随机密钥和 CLI 子进程在验收后清理。

通过真实账号 API 完成发布／安装／提交／审批，进入 60 秒真实计时等待；API 关闭并释放实际运行权威锁，独立 Worker 装配后 SIGKILL，再由相同逻辑 authority、不同 workerId 的 Worker 恢复。模型必须在 API 停止期间实际调用，核对同一 Run、Session、固定运行版本、一次成功调用及计量回执。Worker 关闭后 API 才重新取得权威锁，读取原结果并验证查询参数取消，不新增模型调用。报告必须 passed=true、cleaned=true、realModel=true。该范围是同一权威的顺序交接，不证明不同权威的长期并行分工、在线浏览器或生产部署。

`npx vitest run tests/local-workflow-execution-isolated.test.ts` 同时验证查询参数和原请求体取消契约、矛盾目标拒绝及本机等待恢复。该用例不调用模型，不能替代上面的真实模型进程验收。

## 在线工作流共享浏览器与真实模型

使用 Node 24 执行 `npm run build`，再让独立 Web API 直接提供编译后的前端。运行 `node --import tsx scripts/acceptance/workflow-online-browser.mjs <证据目录> <Web测试模型私有JSON路径>`。模型配置与独立 TEST 数据库要求同上一节；入口自行创建独立 schema、附件、真实注册 cookie、随机密钥与浏览器上下文，在线 API 取得真实运行权威锁。清理必须关闭 API 后再释放锁，删除测试资源；不修改日常模型配置。

通过共享目录安装已发布工作流、填写请求、刷新恢复草稿、提交到原 Session、刷新审批、批准并读取真实模型结果；核对固定版本、一次成功模型调用和计量回执。即时与刷新结果都只显示一次、不暴露图字符串的 JSON 引号。继续通过共享会话停止及明确拒绝另外两次任务，核对真实终态且无额外模型调用。截图覆盖宽屏发起表单和 390px 审批、结果、拒绝；报告须 passed=true、cleaned=true、realModel=true、pageErrors=[]。

最终证据 `.local/workflow-online-browser-v3/report.json`，包含键盘打开并确认批准。这是真实完整在线 API、PostgreSQL 与共享 UI 在本机隔离运行的验收，不代表已部署网站、独立 Worker 并行分工、原生桌面／手机或全部五条路径。`tests/session-item-hydration.test.ts` 是纯读取投影检查，`WorkflowPendingActions.test.tsx` 是交互元数据检查，两者均未调用或模拟模型。

## 资料核心仓储与两种数据库

Node 24 构建后端后运行 `npx vitest run tests/data-repository-isolated.test.ts tests/data-generation-parts.test.ts tests/data-plugin-exploration.test.ts tests/data-plugin-publications.test.ts`。四个入口仅测试真实文件、SQLite／TEST PostgreSQL 和确定性资料操作，不配置或模拟模型。PostgreSQL 必须使用 `.local/test-database.yaml` 的独立测试库及临时 schema；未配置时对应项跳过，不能报为已验收。

核心仓储在两种数据库使用同一 `UnifiedDataStore`，覆盖当前会话范围、显式跨会话接入、账号隔离、并发 CAS、关联表原子替换、派生关系的原文校验、固定历史内容、撤权后移除及重新接入、53 条资料分页和重开。全文损坏只在临时数据中注入，用于验证行页不读全文而完整读取失败关闭；关闭连接并清理目录／schema，任何清理失败使检查失败。

本机真实模型回归：`node --import tsx scripts/acceptance/datamind-session-real.mjs <证据目录> sophnet/qwen3.7-max --structured --auto-close`。通过现有授权／计量网关和完整隔离宿主接入 CSV、JSON、多工作表 Excel，实际模型查询须返回 0.30 CNY、排除未验收项并逐项标明来源。该模型入口使用 SQLite，不代表在线 PostgreSQL 宿主、企业资料或 embedding 已完成。

## 设计令牌与页面骨架（2026-10-30）

`node scripts/acceptance/design-tokens.mjs [证据目录]` 使用当前 Vite 5173 和已编译 API，创建并清理独立 SQLite、附件目录、cookie 与浏览器上下文。覆盖明暗主题、1440/390px 的创建项目弹窗、外观设置、技能目录和插件目录，保存截图并检查页面异常、横向溢出及 Escape 关闭弹窗。不调用模型，不代表项目创建持久化、设置保存恢复、插件安装或全部详情页验收；目录选择器为受控宿主端口。报告须同时 `passed=true`、`cleaned=true`、`pageErrors=[]`。

## 会话题目、回答与跳过（2026-10-30）

Node 24 下执行 `node_modules/.bin/tsx scripts/acceptance/session-control-real-model.ts <证据目录> --question`；改用 `--skip-question` 验证无回答直接跳过。沿用现有授权和计量网关，使用独立 SQLite、附件、cookie、宿主密钥和浏览器，结束清理。检查 1440／390px 题卡、可命中的回答按钮、跳过入口、工具来源名称单行、键盘提交、两层回执与真实模型继续任务；跳过不代表授予执行权限。必须 `realModel=true, passed=true, cleaned=true, pageErrors=[]`。

使用 `--question-order` 验证回答卡的时间顺序：从实际 API 获取续行消息 ID，检查执行期间、完成后及刷新后，回执均处于原事件序列且早于后续消息，保存 1440／390px 和刷新截图。证据 `.local/question-order-real/report.json` 的三个 `questionOrder*` 结果均须 `inSequence=true, beforeContinuation=true`。

`node scripts/acceptance/interaction-controls.mjs` 补充 1440／390／320px 的旧长题干、固定其他输入与操作区、明暗主题、键盘选择、失败保留草稿。它仅挂载真实共享组件和明确的 UI 样例，不调用或模拟模型、不写数据库，不可替代上述真实链路。定向回归为客户端 `InteractionDock.test.tsx`／`SessionTimeline.test.tsx` 和后端 `tests/native-question-entry.test.ts`。实施与证据见 `docs/reviews/2026-10-30-session-question-readability.md`。

## 审批卡片布局与文件后缀（2026-10-30）

Node 24 下运行 `node_modules/.bin/tsx scripts/acceptance/session-control-real-model.ts <证据目录> --presentation --approval-style`。沿用现有隔离宿主、授权与计量入口；在真实 `office.create` 审批待处理期间，分别打开会话和首页，检查 1440／390／320px 的文件后缀、无重复格式行、按钮可命中、面板不被输入框覆盖、首页没有嵌套底色，并保存截图。随后通过原审批继续真实模型创建、检查及导出 PPTX。报告应为 `passed=true, cleaned=true, realModel=true, pageErrors=[]`，且 `approvalCardLayout` 包含两个入口的六组结果；不能将单独的 UI 样例检查称为模型验收。

## 回答续接与消息队列（2026-10-30）

Node 24 下运行 `node_modules/.bin/tsx scripts/acceptance/session-control-real-model.ts <证据目录> --question-queue`。沿用隔离 SQLite／附件／cookie 与真实授权模型网关；从回答之前持续观察实际 DOM，验证回答不会瞬间或刷新后成为可编辑的排队消息，随后完成实际文件任务，并复核回答卡早于后续内容。报告的 `questionQueueAfterAnswer` 和 `questionQueueCompleted` 均须 `duplicateRows=0`，整体须 `realModel=true, passed=true, cleaned=true, pageErrors=[]`。确定性客户端回归另覆盖 accepted／attached／queued、两种问答模式、历史服务端回执、同文字普通消息并存与暂停恢复；不修改内部调度输入或模型行为。

## AskQuestion 与授权结果卡（2026-10-30）

使用 `node_modules/.bin/tsx scripts/acceptance/session-control-real-model.ts <证据目录> --interaction-results` 完成隔离真实问答和文件审批。等待授权的持久化回执在页面出现，再检查卡片数量；完成并刷新后，检查 AskQuestion／授权结果保留在时间序列中，在 1440／390／320px 验证右上角标签与标题不重叠、结果位于标题下方，并保存卡片及页面截图。报告须 `realModel=true, passed=true, cleaned=true, pageErrors=[]`，`authorizationResultAfterDecision=true`，`interactionResults` 六组检查通过。`interaction-controls.mjs` 另使用明确 UI 样例覆盖三种授权结果及明暗主题；该补充不访问数据库或调用模型。

## Word 文档任务授权（2026-10-30）

运行 `node_modules/.bin/tsx scripts/acceptance/session-control-real-model.ts <证据目录> --word-task-scope`，使用现有授权和计量模型网关、独立 SQLite/附件/cookie/随机宿主密钥，结束清理。通过共享浏览器批准一次 Word 任务范围，创建后真实提问并续行，至少三次 compose 分段写入，检查并导出 DOCX；核对三章正文、全程总授权恰好一次、匿名下载 401、计量回执与无页面错误。必须 passed=true/cleaned=true/realModel=true，不能用权限单测替代。当前首次尝试因本机身份升级校验不匹配而未发出模型调用；需待升级和宿主恢复后执行，不能跳过日常身份库的只读迁移校验。

## 本机设置身份边界（2026-10-31）

Node 24 下运行 `node scripts/acceptance/mobile-settings-owner.mjs [证据目录]`，需当前编译 API 和工作区 Vite 5173。创建并清理独立 SQLite、附件、cookie、随机宿主密钥；检查真实本机所有者无账号字段、无远端连接，320/390/1440px 设置无伪账号、键盘设备入口与返回、连接状态请求中断、旧账号路径跳转，保存截图。报告须 `passed=true, cleaned=true, pageErrors=[]`。不调用模型，不代表原生手机安装、远端连接授权或整个身份迁移已完成。

## 移动端输入菜单（2026-10-31）

Node 24、当前 API 构建与 Vite 5173 可用时运行 `node scripts/acceptance/mobile-composer-menu.mjs <证据目录>`；追加 `--ui-only` 仅验收菜单布局与交互。使用独立 SQLite、附件、cookie、随机宿主密钥及浏览器并清理，覆盖六行入口、390/320px 明暗主题、短视口滚动、键盘、模式与草稿恢复、预算/插件弹窗和桌面菜单。完整入口还通过三种真实 file input 事件上传并刷新恢复附件；不调用模型，不代表原生系统选择器、相机或软键盘验收。完整报告必须 `passed=true, cleaned=true, attachmentPersistenceVerified=true`；`uiOnly=true` 不能当作附件链路通过。当前上传被 SQLite 缺失 `sync_handoff_local_owners` 的触发器错误阻断，详见 [记录](../../docs/reviews/2026-10-31-mobile-composer-menu.md)。

## 首页模型卡片引导（2026-10-31）

Node 24、当前 API 构建与工作区 Vite 5173 可用时运行 `node scripts/acceptance/model-setup-cards.mjs [证据目录]`。使用并清理独立本机所有者、SQLite、附件、cookie、随机宿主密钥与浏览器，验证真实空模型状态的首次卡片、关闭后导航/刷新不重复、输入框键盘重开、1440/390/320px 明暗主题、连接表单返回保留草稿，以及实际读取中断后的错误/重试。报告须 `passed=true, cleaned=true, pageErrors=[]`。该入口不调用模型、不提交凭据，也不模拟模型；不代表模型推理、连接写入与验证后保存、设备配对、企业授权或原生安装验收。

模型目录与验证入口：`node --import tsx scripts/acceptance/model-setup-discovery.mjs [证据目录] [已授权模型ID]`。同样使用独立宿主和存储，先验证字段与 1440/390/320px 布局，再通过既有授权网关加载真实目录、核对仅保存连接、重载不重复创建、返回保留选择，最后真实调用并核对默认模型保存。完整通过需 `passed=true, cleaned=true, realModel=true` 及实际调用记录；仅 `uiPassed=true` 不代表目录或推理通过。身份不唯一等授权预检失败时停止，不选择其他身份或降级模拟模型。

## 飞书旧连接迁移 Web 路径（2026-10-31）

Node 24、当前 API 构建、工作区 Vite 5173 和 `.local/test-database.yaml` 可用时，运行 `node --import tsx scripts/acceptance/feishu-migration-web.ts [证据目录]`。使用实际 Web composition、真实账号权威、独立 PostgreSQL schema、附件目录及 cookie，并在结束清理。验证服务列表不混入设备、网络失败重试、旧 ID/应用/外部身份/密文归档、设备码等待、取消后刷新重开、授权后的原操作子集与刷新令牌保存，以及 1440/390/320px 和键盘。必须 `passed=true, cleaned=true, errors=[]`。飞书 HTTP 为受控协议数据，报告保持 `realProvider=false, realModel=false`；不证明真实飞书账号、模型续行、组织迁移或受控恢复。

## 自定义连接器（2026-10-31）

使用 Node 24、当前工作区构建和 Vite 5173，运行 `node --import tsx scripts/acceptance/custom-connectors.ts`。入口创建独立 SQLite、附件和 cookie，以官方 SDK 的本机 MCP 对端验证单弹窗 HTTP / MCP、协议切换保留草稿、关闭清除令牌、Enter 提交、保存失败重试、显式工具和私网授权、真实协议握手、刷新恢复、撤权后的不可用状态和断开；检查 1440/390px 与键盘入口。结果默认在 `.local/custom-connectors-flow/`（可用首个参数指定目录），须 `passed/cleaned/isolated=true`、`errors=[]`。HTTP 验证真实加密凭据持久化，不代表外部服务可达；没有模型调用，不代表第三方 MCP OAuth、模型使用工具或手机原生验收。实施记录见 `docs/reviews/2026-10-31-custom-connectors.md`。

## 桌面首页五项修复（2026-10-31）

`node scripts/acceptance/home-interface-host.mjs .local/home-interface` 启动交互验收宿主（先构建当前 API，并保持工作区 Vite 5173）。它创建独立 SQLite、附件、cookie 和随机宿主密钥；浏览器打开输出的 origin 自动创建本机所有者。可在证据目录的 `faults.json` 写入 `["/api/v1/session-attention","/api/v1/meeting-agenda"]` 使这两项 GET 返回实际 HTTP 503，改为 `[]` 后用界面重试恢复；不伪造成功响应、不调用或替代模型。用浏览器检查待办真实创建/完成/恢复、草稿刷新、键盘抽屉、日历入口及 1440/390/320px 明暗布局。SIGTERM/SIGINT 关闭后检查 `cleanup.json` 的 cleaned；主机信息仅是启动记录，不代表验收通过。见 [修复记录](../../docs/reviews/2026-10-31-home-interface-remediation.md)。

## 旧应用商店退役（2026-11-01）

运行 `node --import tsx scripts/acceptance/legacy-app-store-removal.ts`；默认使用当前工作区 Vite 5173。也可先构建当前前端并启动独立本地预览，再以 `KEECO_STORE_UI_UPSTREAM=http://127.0.0.1:<预览端口>` 指向它。入口创建独立 SQLite、附件、终端目录、密钥及 cookie，结束清理；检查旧管理查询不会恢复旧商店、八分类键盘切换、旧详情跳转、390px 排版及零旧商店请求。产物位于 `docs/reviews/assets/2026-11-01-legacy-app-store-removal`；无模型调用，不证明应用执行或日常宿主可用。

### Android 设备执行第一步

`node scripts/acceptance/android-device-execution.mjs [隔离清单.json]` 仅收集只读环境证据；退出 2 表示尚未完成性能验收，不作为 CI 通过。默认输出 `.local/android-device-execution/step1/baseline.json`，同时保存版本化预算副本。未测 targets 为空，不允许填推算值。

专用设备上需有独立 `ac.cn.tlaic.keeco.acceptance`（或其子包名）的 DEBUGGABLE + TEST_ONLY APK；普通 APK 不接受。宿主必须实际使用独立路径并在其私有 `files/keeco-device-execution-isolation.json` 写入同一清单，不得仅在日常 APK 中补标记冒充隔离。清单字段：`caseId`（小写字母/数字/短横线），`serial`，`packageName`，`dedicatedDevice: true`，`dataDirectory: files/acceptance/<caseId>/data`，`attachmentDirectory: files/acceptance/<caseId>/attachments`。工具不创建 APK/标记，不安装/清除数据或修改设备。原生测试宿主尚未提供时该入口保持 blocked。

当前不采集真实 Shizuku 执行 UID、不测 JVM 分配及四组性能，不使用安装包存在代替绑定成功。原生仪器与性能采样在后续步骤实施；预算/样本缺失禁止性能通过。协议测试不涉及模型，不证明真实 Binder、取消或后台能力。

## Android Shizuku 独立实机验收

使用 `acceptanceShizuku` 变体（`ac.cn.tlaic.keeco.acceptance.shizuku`，TEST_ONLY），保留旧 `acceptance` 和日常包。JDK 21 / Node 24 下执行 `./gradlew :app:assembleAcceptanceShizuku :app:assembleAcceptanceShizukuAndroidTest -PkeecoTestBuildType=acceptanceShizuku`，仅安装这两个 APK。真实 Shizuku 通过官方版本启动为 shell，由人确认 OS 授权，不用 `pm grant` 代替授权弹窗。

首次授权/完整原宿主查询选择 `ShizukuHostInstrumentedTest#authorizesAndQueriesThroughOriginalHost`，显式传 `-e keecoShizukuInteractive true -e keecoDeviceSerial <ADB序列号>`；此入口为专用测试设备写入实际私有数据/附件路径的隔离 marker。再将 marker 取回本机 `.local/android-device-execution/`，传给 `scripts/acceptance/android-device-execution.mjs` 采集环境；返回 environment_collected 也不代表性能通过。直接 Binder 测试为 `ShizukuBindingInstrumentedTest`，前置条件不足会 skip。

失联测试选择 `ShizukuHostInstrumentedTest#serviceDeathRejectsOldQueriesAndExplicitReconnectRecovers`，显式传 `-e keecoShizukuServiceLoss true`，等待该独立包写出 `shizuku-recovery-stage.json` 后核验 USER=shell 和完整进程名，再结束仅该包的 `:keeco_readonly` 进程，绝不停止共享 Shizuku。手动撤销该包的 OS 授权后，选择 `#revokedOsGrantRefusesQueriesButKeepsOriginalOwnerAvailable` 并传 `-e keecoShizukuRevoked true`。这些人工协调入口必须逐项记录 success/skip/failure；不可把编译或仅安装当作实机通过。结束后保存本机证据并清理这次独立验收数据，保留日常包和原验收包。真实结果与剩余边界见 [Shizuku 过程记录](../../docs/reviews/2026-11-02-shizuku-integration-assessment.md)。

生命周期/卡顿调试选择 `ShizukuLifecycleInstrumentedTest`，先完成上述真实授权，再显式传 `-e keecoShizukuLifecycle true`。测试仅接受独立 TEST_ONLY 包：通过真实 Activity 前后台切换核验自有服务退出及显式恢复；另两项用 instrumentation 的 shell 权限，核验完整进程名、shell UID 和唯一 PID 后短暂 STOP 自有 UserService，确认线程已进入真实 AIDL 调用，再验取消和超时。`finally` 恢复该进程，随后关闭客户端并等待清理；无产品 shell 入口，不停止共享 daemon。若 instrumentation 被外部强制终止，协调器须重新核验相同进程身份后 CONT 并清理独立包，不能留下暂停进程。结果在独立包 `files/shizuku-debug-{background,cancel,timeout}.json`；取回结果和原始 instrumentation 日志，失败或 skip 如实保留。单次进程退出和取消后不发布结果不等于通用后台停止、物理取消或性能预算通过。
