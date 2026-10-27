# 验收数据隔离

## 业务能力编译与会话工作区（2026-10-27）

Node 24 构建 `node_modules/.bin/tsc -b apps/api` 后，运行 `KEECO_BUSINESS_SESSION_UI=1 node_modules/.bin/vitest run tests/local-creator-harness.test.ts -t business-system`，再运行 `node scripts/acceptance/business-workflow.mjs`。前者连接完整原生 Harness 与生产会话 UI，后者覆盖实际编译产物的版本、错误重试与导出。均使用临时 SQLite、独立附件、cookie、浏览器及页面服务，不向日常库写入实体；模型为确定性协议夹具。报告分别在 `.local/business-session/`、`.local/business-workflow/`，须同时 `passed=true`、`cleaned=true` 且异常为空。实际范围见 [编译与会话联调](../../docs/reviews/2026-10-27-business-system-compiler-validation.md)。

## 真实 qwen 与桌面会议

构建当前工作区后，用 Node 24 执行 `node --import tsx scripts/acceptance/meeting-real-desktop.mjs .local/meeting-real-desktop/<轮次>`。入口启动完整桌面宿主、OS 钥匙串、独立 SQLite／附件／cookie 及无热更新的独立 Vite 服务。现有开发桌面须保持运行且授权可用；该进程只读现有账号与设备连接，逐次经现有企业资源入口调用 `sophnet/qwen3.7-max` 和 `fun-asr-realtime`，不复制供应商密钥，不替换模型或识别输出。

输入是本地生成的中文预录 WAV，经桌面 getUserMedia、真实 ASR、会议 Agent、持久化及回放。三段发言包含交付日期更正和未批准预算；验证会中更新、窗口隐藏时连续采集、结束收尾、回放、390px 布局及重载。它不是物理麦克风、实际会议系统音频或安装包验收。用户当前不方便进行物理麦克风测试，该项不可计为通过。

报告含调用状态、耗时、token 和自有测试转写，不含凭据。先完成构建再运行；开发宿主热重启会断开已有授权通道并使流式转写失败，不得把此轮计为成功。脚本结束关闭自有进程、清理临时数据和验收钥匙串；仅 `passed=true` 且 `cleaned=true` 才算完整通过。

追加 `--conversation` 可验收左侧会话展示：后台整理过程默认折叠、键盘展开／收起、完整转写按需展开、持续录音时保留未发送草稿、字幕区域高度稳定、自动整理请求不重复吸顶。记录见 [会议会话展示验收](../../docs/reviews/2026-10-26-meeting-conversation-presentation.md)。

追加 `--operation-origin` 从隔离 SQLite 核验整理任务的 service 身份、结构化请求和 notice 投影，确认自动整理没有创建 human 输入，同时实际提交一条补充并检查它才是 human 输入。与 `--conversation` 一起使用；纪要保存后还须等待共享任务及真实补充处理结束，避免验收主动断开未结束的模型请求。见 [会议整理操作来源验收](../../docs/reviews/2026-10-26-meeting-operation-origin.md)。

## 会议录音与实时整理（2026-10-26）

Node 24 构建 `node_modules/.bin/tsc -b apps/api apps/desktop` 后，执行 `node scripts/acceptance/meeting-duplex.mjs` 和 `node scripts/acceptance/meeting-duplex.mjs .local/meeting-duplex-desktop --desktop`。两次各自启动独立 SQLite、附件目录、cookie、浏览器 profile、Vite、模拟 ASR 与模型服务。桌面模式使用隐藏的 Electron 测试窗口，保持应用主窗口相同的沙箱和后台节流配置，不启动日常桌面宿主或读取真实会议。

覆盖首段转写立即启动整理、首轮已授权工具定义、模型认证失败时录音与转写继续、键盘重试、同一整理任务持续消费新增原文、1440px/390px、真实一分钟音频轮换、计时超过一分钟、片段回放、结束收尾及刷新恢复。报告 `.local/meeting-duplex/report.json` 与 `.local/meeting-duplex-desktop/report.json` 均须 `passed=true`、`cleaned=true`、`pageErrors=[]`。真实供应商、操作系统系统音频权限、休眠及长时会议不在此模拟验收范围，详见 [修复与验收记录](../../docs/reviews/2026-10-26-meeting-duplex-recovery.md)。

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

保持工作区 Vite 5173 后，`node scripts/acceptance/peer-sessions.mjs .local/peer-sessions-acceptance http://127.0.0.1:5173` 验收设备分组与共享会话实际路径。`KEECO_PEER_UI=1 node_modules/.bin/vitest run tests/peer-sessions-cloud-ui.pg.test.ts` 验收云端会话授权选择、保存恢复、390px 和键盘路径。报告须同时 `passed=true`、`cleaned=true`，页面异常为空。

原生会话用例默认跳过；只有显式指定本轮独立模拟器且实际执行通过才计为原生证据。不得指向日常使用的模拟器或物理设备替换测试数据。

- Android：设置真实 `ANDROID_HOME` 与 Java 21，执行 `npm run build:trusted -w @keeco/mobile`、`npm run sync:native-trusted -w @keeco/mobile`，在 `apps/mobile/android` 构建 `./gradlew :app:assembleDebug :app:assembleDebugAndroidTest`；安装两份 APK 至自有独立模拟器后，执行 `KEECO_ANDROID_PEER_SERIAL=<本轮序列号> node_modules/.bin/vitest run tests/peer-sessions-android.test.ts`。`ANDROID_HOME` 须保留在测试进程环境中。
- iOS：执行 `node apps/mobile/ios/App/TrustedCarrier/build-carrier.mjs`；按 `apps/mobile/ios/README.md` 完成原 UI 准备，在独立 Simulator 构建当前 `App` scheme，派生目录使用 `.local/peer-ios-derived`。执行 `KEECO_IOS_PEER_SIMULATOR=<本轮UUID> node_modules/.bin/vitest run tests/peer-sessions-ios.test.ts`，用例复制当前 xctestrun 并只运行 `KeePeerSessionTests`，结束移除复制的配置。需要本机真实 IPv4 网卡；测试模型端口是隔离协议夹具。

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

本地文件、项目资料与浏览器：构建当前工作区后运行 `node scripts/acceptance/local-plugin-execution.mjs`。使用隔离临时 SQLite、附件/浏览器目录和 cookie，模型仅使用本机协议替身。验证真实 Office 文档、项目文件和资料、Chromium 表单操作、授权撤销、重启、页面授权与任务续行；不连接云端业务数据。报告和截图在 `.local/local-plugin-acceptance/`，退出清理临时数据。范围与限制见 [文件、资料和浏览器验收记录](../../docs/reviews/2026-10-18-local-file-material-browser-execution.md)。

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

构建当前 API 后，Node 24 执行 `node scripts/acceptance/plugin-management.mjs`。入口启动当前工作区 Vite、独立 SQLite、附件目录、cookie 与浏览器，验证真实插件导入／安装、Bearer 凭据保存与重开恢复、修改工具范围保留凭据、页签草稿、目录筛选返回及 390px 布局。退出清理自有服务与临时数据，报告 `.local/plugin-management/report.json` 须 `passed=true`、`cleaned=true`、`pageErrors=[]`。此入口不调用真实第三方服务，不代表 OAuth、多账号或云端验收。

## 考拉轻量浮窗（2026-10-26）

Node 24 构建 `node_modules/.bin/tsc -b apps/api apps/desktop` 并保持当前工作区 Vite 5173 运行，执行 `node scripts/acceptance/companion-window.mjs .local/companion-compact-verified`。入口使用独立 SQLite、附件、cookie、profile 和确定性模型，退出清理自己的数据及宿主。验证整只考拉鼠标拖动、点击与拖动分离、键盘移动、待机与执行动效、单击直接打开同一个主会话、浮窗不再展开输入面板、主会话执行状态、日程/待办跳转、免打扰/减少动态效果、窄屏及位置重启恢复。仅报告 `passed=true` 与 `cleaned=true` 共同成立算通过；不代表安装包或真实模型质量验收。

考拉浮窗验收同时覆盖状态卡片默认隐藏、悬停跨到卡片、键盘访问和原生右键菜单。菜单对象由真实 Electron 创建，自动脚本替换 popup 为受控回调，检查固定条目并模拟选择/关闭，校验免打扰持久化、设置跳转及隐藏恢复；报告通过仅代表动作及 IPC 路径通过，不代表原生菜单渲染、系统关闭行为或逐项鼠标点击验收。网页中不得再出现右键菜单 DOM 或因菜单产生额外滚动区域。

## DataMind 真实会话（2026-10-26）

先构建当前工作区 API，保持日常桌面宿主授权及 Vite 5173 运行，使用 Node 24：`node --import tsx scripts/acceptance/datamind-session-real.mjs .local/datamind-session-real`。可追加第三个位置参数指定现有授权模型标识；缺省取已连接资源的首选模型，不复制供应商凭据。

入口自建并仅写入独立 SQLite、附件目录和 cookie，真实上传四份仓库测试资料，以 plugins=[] 提交普通会话。单次输出上限 8192；验证 DataMind 成功结果、四份接入记录、金额、排除项及依据。显示 settled 后保留临时服务供页面检查，完成后对其日志中的 PID 发送 SIGTERM，并确认报告 passed=true、cleaned=true。中途失败不计通过；不得把最终回复数字正确当作工具验证成功。记录见 `docs/reviews/2026-10-26-datamind-real-session.md`。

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
