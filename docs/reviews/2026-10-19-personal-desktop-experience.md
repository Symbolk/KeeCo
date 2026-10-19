# 个人端体验与企业资源标识

状态：本次功能与用户后续纠正已落地；SophNet / DeepSeek-V4-Flash 真实多轮、上下文追问、人工决策、Word 创建回读和下载已通过隔离验收。菜单统一左对齐，资源列表已移除域名与重复计费说明，来源与安全图标分别按实际事实显示。临时设备全部撤销，测试库与附件已清理。以下按过程保留早期失败记录，当前结果以文末为准。本次不包含生产发布或长期性能认证。后续跨模块类型与回归整改记录见 `2026-10-19-local-test-integration.md`；下文保留当时的检查结果。

## 改动

- 个人中心企业授权卡片收敛为名称、资源数量、授权状态、整行资源入口；移除概览中的账单、额度说明和定时汇总请求。连接维护仍在连接页面。
- 企业来源与安全规则独立标记，不再成对显示。模型/供应商、智能体等没有安全设置的资源只显示企业来源标识。来源使用服务端资源归属、安装记录或连接器授权快照，不能凭当前页面、会话归属或插件包名称推断。
- 权限列表及详情根据实际保存的账号权限设置或企业策略版本显示安全标识；来源另行判断，个人规则可以只显示安全标识。标识仅用于展示，不参与授权摘要和执行决策。
- 决策点及策略进入设置，按权威 accountId 持久化。已有会话的新任务使用账号策略，已经运行的任务保留执行绑定；会话只显示待处理事项和真实决策历史。SQLite 与 PostgreSQL 复用同一决策实现，PG 增加 0284 迁移及存储接线，没有另建 Harness 执行循环。
- 性能设置展示桌面进程、本地后端 CPU/RSS、数据目录和磁盘可用量，明确测量范围。采样按需缓存，目录扫描限时限量且不跟随符号链接；隐藏页面暂停轮询，空闲会话决策读取降频。
- 初次使用时无需配置模型也能查看设置；欢迎引导提供可见关闭入口。

## 验证记录

- 当前工作区服务端构建、前端类型检查和前端构建通过。前端仍有既有的分包体积和第三方直接 eval 提示，没有据此宣称启动或负载性能已全面达标。
- 11 个相关界面测试文件 152 项通过；首次使用引导 11 项、工具会话展示 26 项通过。
- 权限标识补充回归：个人授权与企业策略页面共 21 项通过，资源来源判定 2 项通过，日志为 `.local/experience-permission-ui.log` 与 `.local/experience-permission-backend.log`。8080 已提供包含新标识的权限组件。
- 最终合并运行 11 个相关后端测试文件，共 103 项通过，日志为 `.local/experience-all-backend.log`。包括 SQLite 持久化/恢复、PG 真实账号、跨实例并发策略冲突、答复幂等、失权拒绝、来源标识、工具/技能投影和桌面 IPC 边界。
- 隔离 Chromium 检查企业卡片、资源弹窗、决策设置、桌面和窄屏性能页面，无 pageerror。企业卡片截图使用显式视觉数据，仅证明布局，不冒充企业授权或模型执行验收。
- 独立 Electron user-data 与临时数据目录启动真实桌面应用，读取真实进程用量，核验未配置模型时设置页无欢迎弹窗遮挡。两种浏览器验收均退出并删除临时数据。
- 补充隔离存储负载测量：8,000 个文件共 32,768,000 字节，首次统计约 96.4 ms，20 次缓存读取合计约 0.15 ms，返回字节数一致，临时目录已清理。证据为 `.local/personal-experience-20261019/storage-load.json`；这一规模不能代表大附件库或长时间运行任务的性能。
- 日常 8080 `/health/ready` 返回 SQLite ready；页面包含当前 Vite 入口，更新后的性能组件可经 8080 读取。API、dev.ts 进程 cwd 为当前 KeeCo 工作区，Vite cwd 为当前 `src/client`；未切换发布目录。未认证的性能 API 返回 401。

证据与可重跑入口：

- `.local/personal-experience-20261019/ui-report.json`、`desktop-report.json` 和同目录截图。
- `.local/experience-backend-final.log`、`experience-ui-tests.log`、`experience-tools-tests.log`、`experience-onboarding-tests.log`、`experience-tool-ui-tests.log`。
- `scripts/acceptance/personal-experience.mjs`、`scripts/acceptance/desktop-performance.mjs`。

## 磁盘清理

核验无运行进程引用后，删除 8 个旧 `.local/service-releases/*/node_modules`，保留源码、日常数据库、附件、密钥及数据库备份。文件系统可用容量实测增加 4,763,602,944 字节，约 4.44 GiB。明细为 `.local/experience-cleanup.json`。该操作没有改变日常服务检出目录。

## 尚未完成

真实产品验收任务已经从浏览器提交到隔离的本地 Harness，供应商返回 HTTP 400：Coding Plan 订阅无效或已过期。失败与临时目录清理记录在 `.local/personal-experience-20261019/report.json`。固定回复的协议测试没有被计为真实模型验收。

2026-10-19 03:08（北京时间）再次运行真实隔离场景，glm-5.2 仍返回相同订阅错误；进程已退出，报告确认 `cleaned: true`。复核日志为 `.local/experience-real-recheck.log`。该外部阻塞连续三轮未解除，剩余真实场景验收需恢复订阅或切换到用户授权的可用模型。

需要当前可调用的已授权模型，继续实际产品矩阵生成、多轮追问、决策确认和任务期间的用量观察；多轮场景已加入验收入口。未取得有效模型前不能核验这些结果，也没有发布或提交当前工作区的其他改动。

## 测试模型组 Flash 复核

用户随后明确要求使用测试环境返回的模型组中的 Flash。通过本机既有企业设备连接读取实时模型目录，确认来源为 `https://testplatform.tlaic.ac.cn`，包含 `DeepSeek / DeepSeek-Flash` 和 `SophNet / DeepSeek-V4-Flash` 两项。

对前者通过现有资源使用入口提交实际产品验收方案，返回 503。继续在测试服务器原位检查该模型唯一启用的 OpenAI Chat 路由，上游明确返回 HTTP 401、`authentication_error`，配置凭据无效。未复制云端凭据、改企业模型配置或写入测试会话实体；资源调用证据在 `.local/personal-experience-test-flash-20261019/resource-report.json`。此前误选另一网关的结果不作为测试环境模型组的验收证据。

用户已明确选择 SophNet / DeepSeek-V4-Flash。通过已授权企业资源入口完成两轮实际产品方案与上下文追问，分别耗时 110,397 ms、59,871 ms，均收到有效正文及用量。证据在 `.local/personal-experience-sophnet-flash-20261019/resource-report.json`。此入口只验证资源调用，没有把它等同于端侧完整 Harness、工具或决策交互验收。桌面截图所示会话的后续模型已通过原有选择器改为 SophNet / DeepSeek-V4-Flash；旧消息的实际模型记录保留。

## 根据用户截图纠正会话呈现

- 移除通用“生成回复”步骤重复的企业双图标；模型名称前及实际企业工具、技能的标识保留。
- 未知企业模型失败使用中性的“模型请求失败。”，不再推断为暂时故障、建议等待重试。
- 移除会话底部自行增加的“自动决策 · 数量”与历史汇总块。新决策从既有 Harness 记录投影到所属 run 的普通处理过程，记录点、策略来源、实际选择及是否应用；待人工决定仍保留真实候选操作。Web/本地共用投影，没有另建决策执行循环。历史记录没有可靠 run 关联时不按时间猜测归属，也未补造历史记录。
- 界面回归 5 文件 158 项通过；当前桌面已看到重复标识和计数块消失。证据 `.local/experience-correction-ui.log`。自动化断言用于行为回归，不充当真实模型场景验收。

## 设备授权与本地会话恢复

设备凭据解析不依赖浏览器账号会话有效期。发现的本地问题是普通 cookie 到期后没有恢复本地 default 账号。修复限定为受信本机入口、原账号、未撤销的普通到期会话；设备封禁、凭据版本变化和账号不匹配仍拒绝。前端只对本地后端业务处理前明确标识的 401 做一次恢复和重发，保留原请求体与幂等标记，不把供应商 401 当作本地登录过期。

## 供应商分组与真实连接验收入口

以下双图标截图属于早期验证记录，已被文末“标识语义纠正”取代，不再作为当前标识规则。

实测测试环境旧目录返回 37 个模型，但省略供应商 ID；本地连接 ID 曾被选择器用于分组，导致 SophNet（32）、MiniMax（2）、火山方舟（2）、DeepSeek（1）合并。连接模型现在用连接范围与真实供应商名称组成纯 UI 分组 key，模型资源定位符及授权不变。另修复选择器增加双图标后第三列宽度不足，造成盾牌裁切和箭头换行。49 项选择器回归、6 项样式约束检查通过，桌面实屏确认四组独立、双图标完整；证据 `.local/experience-provider-groups.png`。

`scripts/acceptance/personal-experience.mjs --connected-test` 已增加真实测试企业设备接入路径：独立 SQLite/附件/cookie/随机内存密钥，通过正式设备授权接口接入，再精确选择 SophNet / DeepSeek-V4-Flash。任务覆盖验收矩阵、上下文追问、Word 创建回读和实际人工决策；结束核验临时设备撤销并清理本地临时根。不会复制日常设备凭据或企业供应商 Key。

首次临时授权尚未批准，状态查询返回 409 后已取消待授权请求并清理。验收脚本已将查询间隔由 500 ms 改为与应用一致的 3 秒，对明确的暂时查询失败在原挑战有效期内重查；没有将该失败记为模型验收。旧码已取消，当前等待用户确认本次临时设备授权，确认后重新生成挑战。记录 `.local/personal-experience-connected-20261019/report.json`。

补充 1440 / 390 像素隔离浏览器实测：窄屏双列曾把供应商名称压到约 10 像素，现有列表在窄屏按上下排列，名称可用宽度恢复为 208 像素。模型和供应商行的双图标均完整位于行内，已人工查看截图；无页面异常、临时目录已清理。报告 `.local/personal-experience-menu-20261019/ui-report.json`，截图同目录 `model-picker-1440.png`、`model-picker-390.png`。此次使用显式目录视觉数据，仅证明布局，不代表真实模型或授权通过。

## 目录与使用入口补查

继续检查发现共用模型目录详情未向既有详情组件传入企业来源标记，已补齐。供应商名称解析现在只更新个人模型；授权模型保留目录返回的供应商名称，避免旧连接目录共用连接 ID 时错误覆盖名称。当前桌面使用独立的连接资源目录，因此此共用目录修正已通过类型检查，尚未作为桌面实屏验证宣称。

实际桌面连接资源使用弹窗原来只有资源名与企业名，缺少双图标和供应商名；现已补齐，双图标仍只依赖 `source.kind === 'organization'`。原有调用、审批及凭据流程未改动。原位热更新后已查看 SophNet / DeepSeek-V4-Flash 的弹窗，截图 `.local/experience-resource-detail.png`。该检查只读取日常目录、打开已有资源，没有提交测试消息。4 项既有资源调用及撤销回归通过，目标文件 lint 通过；记录 `.local/experience-resource-detail-ui.log`、`.local/experience-resource-detail-lint.log`、`.local/experience-model-catalog-typecheck.log`。

## 标识语义纠正（用户最新要求）

用户明确指出模型、智能体没有安全设置，不能同时显示企业与安全标识。共享组件现将 `enterprise` 与 `securityConfigured` 独立判断；未提供安全设置事实时默认不显示盾牌，也不再宣称“受企业安全策略约束”。模型选择、列表、详情、会话模型和智能体等现有入口统一生效。权限页仅对服务端返回的非零 `settingsRevision`、企业策略页仅对已保存策略的非零 `revision` 显示安全标识；未保存的默认策略和编辑草稿不算已设置。

6 个相关界面测试文件共 108 项通过，包括四种标识组合、企业模型不显示安全标识、来源与权限设置相互独立。实际桌面模型入口已核验只显示企业来源标识。日志 `.local/experience-independent-marks-tests.log`，截图 `.local/experience-independent-model-mark.png`。未修改 Harness 或服务端授权行为。

## 菜单对齐与资源列表精简

用户要求所有同类页面菜单统一对齐。修复共享资源侧栏菜单被按钮默认居中样式覆盖的问题，改为左对齐，覆盖应用商店、记忆、自动化、知识等共用 ResourceExplorer 的页面；个人中心、用量和模块侧栏同样在共享导航样式中明确左对齐。窄屏仅有图标的折叠菜单保留图标自身居中，不影响文字菜单对齐。

移除连接资源列表标题旁的服务域名与每行“按实际使用的资源核算费用”，保留资源名、供应商、企业来源及来源图标。桌面已确认商店列表与记忆菜单更新；截图 `.local/experience-menu-aligned.png`。相关资源与导航检查 5 项通过，前端构建通过，记录 `.local/experience-menu-cleanup-tests.log`、`.local/experience-menu-cleanup-build.log`。

用户随后授权处理临时设备，已通过正式测试环境页面批准本次隔离设备，精确选中 SophNet / DeepSeek-V4-Flash。真实 Harness 验收已结束：首个实际任务在约 120 秒后返回 `connected_model_unavailable`，尚未完成后续多轮、文档与决策验收。最终报告确认 `cleaned: true`、`deviceRevoked: true`；证据目录 `.local/personal-experience-connected-approved-20261019/`。

只读核对测试 API 日志，相关请求 `01a151bf-821c-7222-a788-67d8d100adae` 于 2026-10-19 01:23:07 UTC 返回 HTTP 500。当前日志没有具体错误码，不能据此断定供应商故障或会话过期；模型适配器默认 120 秒超时只是待验证线索。记录 `.local/experience-connected-api-diagnostic.log`。此前直接资源调用成功不能替代此次完整会话验收。

## 企业会话流式传输修复

从实际失败继续检查发现：设备会话入口固定 `stream: false`，本地连接也没有转交原会话的 `onDelta`。这与共用 Harness 的增量行为不同。修复限定在资源传输层：通过 `Accept: application/x-ndjson` 协商流式响应，原有思考、正文、工具增量及最终结果返回原会话驱动；未协商的旧客户端继续得到 JSON。没有修改 Harness 的执行循环、工具调度或决策算法。

读取端限制单帧 4 MB、全流 16 MB，检查连接仍有效，截断流不作为完成结果；调用方取消会关闭响应，服务端断连会取消上游调用。流式等待采用有实际内容进展才续期的空闲超时，并保留共用协议的 15 分钟绝对预算。服务端只记录和转交白名单错误码，不输出供应商原始响应或凭据。

3 个针对性测试文件共 22 项通过，包括真实 HTTP 路由的隔离 PostgreSQL 企业计费、流式协商、跨网络分片中文、取消、撤权、大小限制，以及持续输出跨越旧三分钟上限。服务端 TypeScript 构建通过，目标文件 lint 通过。全仓 `tsconfig.tools.json` 仍有其他存量错误，不宣称全仓类型检查通过。日志 `.local/experience-stream-tests.log`、`.local/experience-stream-build.log`、`.local/experience-stream-tools-typecheck.log`。

测试环境已从 `keeco:test-device-resources-1404792612c4` 更新为 `keeco:test-device-stream-20261019`，健康标识 `independent-execution-990e78460af3`。补丁基于原测试镜像，只替换 `device-resources` 与新增 `device-model-stream` 两个模块及其源文件；实际编译产物来自本机已验证的 TypeScript 构建。其他运行产物哈希保持一致，发布源文件摘要校验通过，未迁移数据库，保留原镜像与配置用于回滚。此为测试补丁，不能作为生产 master 拉取与构建流程的替代。证据 `.local/experience-stream-release/`。

测试服务器磁盘余量不足，按用户允许清理旧备份的要求，仅删除 `backups/complete-release-20261007/final-before.dump`（934,246,837 字节）。未删除数据库卷、附件、密钥或回滚镜像；当前文件系统余量见文末复核，旧观测差额不作为本次释放量。精确缓存回收未释放额外空间，不计入释放量。

真实 SophNet / DeepSeek-V4-Flash 场景正在 `.local/personal-experience-stream-20261019/` 独立环境运行；最终结果和清理状态以该目录报告为准，尚不计为通过。

第一次流式真实调用已完成约 4 分钟的产品矩阵生成，并显示人工完成决策。此轮没有再出现原先的模型请求失败，但验收脚本错误地断言 `HumanDecisionView.context` 必须包含正文：决策证据有独立的有界截取，不能当作最终回复。已改为读取同一 run 的持久化 `agent_message` 正文，校验实际操作、预期和失败信号；没有放宽产品内容要求或伪造模型结果。另补齐隔离账号的基础/Office 能力许可，并计划通过正常插件组合界面选择 Office 插件，避免无工具的会话被误用于文档创建验收；其真实接入缺项见下文。

该轮最终报告 `cleaned: true`、`deviceRevoked: true`。53 次实际后端性能采样记录于 `.local/personal-experience-stream-20261019/report.json`；首末 RSS 约 388 / 510 MiB，末次 CPU 约 4.85%，不代表端侧全部进程或长期稳定性结论。完整重跑证据目录 `.local/personal-experience-stream-full-20261019/`。

## 本地会话插件装配补齐

`.local/personal-experience-stream-full-20261019/` 在调用模型前发现本地 `/api/v1/session-plugins` 为 404。Office 虽已挂载 HTTP 功能，却未进入 Composition 的装载记录，无法通过已有会话插件组合使用。现将其注册到实际宿主 Composition，接通与 Web 共用的目录、组合解析、执行绑定与会话模块装载；目录来自真实装载及可执行能力，不补造静态资源。没有改变 Harness 循环或决策算法。

`.local/personal-experience-office-20261019/` 进一步发现提交后的继承绑定缺少 `sessionPlugins` 活性校验适配，导致合法 Office 选择被拒绝为 `plugin_operation_revoked`，未发生模型调用。现从同一 Composition authority 解析操作用于复核；新增回归覆盖正常继承和插件移除后的拒绝。该轮人工终止并自动撤销设备、清理隔离库，报告中的 AbortError 是测试退出原因，原产品拒绝原因来自隔离库的输入记录。

4 个相关测试文件共 17 项通过；服务端构建、目标文件 lint 通过。全仓工具类型检查仍失败于存量问题（包括未修改的 execution-lane 测试 header 类型），不能宣称全仓通过。证据为 `.local/experience-local-plugins-final-tests.log`、`.local/experience-local-plugins-build.log`、`.local/experience-local-plugins-lint.log`、`.local/experience-local-plugins-tools-types.log`。

`.local/personal-experience-office-final-20261019/` 在模型调用前因验收脚本过早判断异步目录按钮失败；已改为等待真实可见的加入/已加入状态，不改变产品结果。该轮同样 `cleaned: true`、`deviceRevoked: true`。当前完整实测证据目录为 `.local/personal-experience-office-complete-20261019/`，完成状态以实际报告为准。

## 真实多轮结果与严格文档核验

`.local/personal-experience-office-complete-20261019/` 已通过真实验收矩阵生成、同会话 P0/P1 追问、两次人工确认与策略继承，浏览器未报告页面异常。期间在隔离账号补齐原生 Office 的创建、读取、编辑、导出许可；权限变更及时间保存在 `document-authorizations.json`，未改变日常账号或企业授权。

文档任务真实生成并导出了包含五类场景的完整 DOCX，原样文件及调用事件保存于 `saved-documents/`。但不能将该轮认定为完整通过：原脚本未适配原生 Office 的操作名与包装回执，先报了错误断言；人工复核还发现模型回读后又新建最终文件并导出，没有回读这个最后版本。脚本已修正回执解析，并严格要求最终导出的文件 ID/版本与回读一致、包含五类场景、下载内容摘要匹配。单独真实复测入口为 `--connected-test --document-only`，不重跑已经完成的多轮结果。

此前各轮隔离设备均已撤销、临时库与附件已清理。该轮 194 次实际本地后端采样，峰值 RSS 1,146,765,312 字节（约 1.07 GiB），最后 CPU 约 13.5%；包含多次模型重试及文档处理，不能当作轻载或长期内存稳定性证明。当前不宣称长期性能验收完成。

再次通过 SSH 核对同一测试容器，仍运行 `keeco:test-device-stream-20261019`，`/health/ready` 返回预期发布标识。当前测试目录所在 `/mnt` 文件系统为 956 GiB、可用约 637 GiB，根文件系统可用约 80 GiB；与前文构建阶段观测的空间口径不同，前文数值不作为当前余量。保留已删除备份的精确字节记录，不把两次文件系统余量差值归因于清理。没有继续扩大删除范围。

## 最终真实文档与文件入口验收

`.local/personal-experience-document-20261019/report.json` 的独立真实复测已成功完成。SophNet / DeepSeek-V4-Flash 通过正常会话插件组合使用 Office，创建含五类场景及操作、预期、失败信号、待验证状态的 Word，回读最后版本并导出同一文档。文档 `01a151f6-5bb2-71f7-b355-2b64da0f55ed` 的 v1 下载为 14,952 字节，SHA-256 为 `d7588097d6f5760a65b46298073a0a7d3806fe8a7648bc7062047c448312920c`，与实际导出回执一致；ZIP 与正文 XML 独立检查通过。原样产物为该目录 `real-acceptance-matrix.docx`，不是人工补写的模型回复。

人工完成决策已实际确认。桌面与窄屏页面无 pageerror，最终报告 `cleaned: true`、`deviceRevoked: true`。该轮 45 次实际后端采样 RSS 约 273–597 MiB，末次 CPU 约 7.15%；这是短时文档负载的观测范围，不代表端侧全部进程或长期无泄漏。与前轮已通过的真实多轮/追问共同构成本次场景验收，文档中的“待验证”只是模型编写的清单状态，不能替代产品测试结果。

最后复核发现共享会话展示只识别旧的 `session.office` / `plugin.keeco-office` 回执，原生 `office.*` 的标准 value 包装未解析，导致已生成文件缺少入口。共享展示层现同时解析两类实际回执，复用既有文档预览入口和变更版本记录；错误回执不产生成功文件，名称与 ID 仍取自同会话实际工具记录，没有修改 Harness 执行或授权行为。

3 个针对性界面测试文件共 58 项通过，包括原生 Office 文件点击后打开权威文档 ID。另以本轮真实任务的 4 条 Office 回执回放展示解析，确认最终创建、回读、导出显示同一个文件，记录 `.local/experience-native-office-real-receipts.json`。回放只验证展示适配，不冒充额外一次模型运行；新增入口未再进行付费模型重跑。前端完整构建通过，日常 8080 已返回新的展示代码且 `/health/ready` 为 SQLite ready，仍使用当前工作区服务。

最终展示改动的前端类型检查与目标文件 lint 均通过，日志分别为 `.local/experience-native-office-final-typecheck.log`、`.local/experience-native-office-lint.log`。本次没有合并发布分支或部署生产。
