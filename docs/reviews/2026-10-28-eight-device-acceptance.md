# 八设备实际验收清单

状态：实机验收受阻，整体未完成（2026-10-28 23:30 复核）。记录不包含设备序列号、凭据或私人内容。

当前真实缺口：远端附件后端和共享上传/预览页面已通过隔离传输及真实模型验收，手机包已构建但尚未安装验证，手机原生选图到电脑会话的实际闭环仍未验收；电脑反向调用手机系统能力尚未接通。这些与文字会话委派分别验收。其他任务正在修改设备页、语音/会议及跨网络连接，本记录只记本任务实际设备证据，不将并行源码改动视为通过。

设备改名回归：正在监听时执行 `prepare({label})` 仅更新受信所有者中的显示名称，保留端口、设备 UUID、证书和配对，避免改名使原电脑会话端点失效。新增断言覆盖新连接码名称、原配对继续 TLS 同步、重启后名称与身份保留。`tests/peer-lan.test.ts` 17 项真实 TLS/SQLite 回归通过，证据 `.local/eight-device-acceptance/peer-name.log`；没有模型调用。最新独立验收包已包含修复，但尚未安装，不将此结果记为真机改名验收。之前 iPhone 安装记录见 `.local/eight-device-acceptance/ios-installed-build.json`，最新未安装产物见 `attachment-builds.json`。

| 目标           | 当前证据                                                          | 连接/执行/事件/恢复                                                                                                          |
| -------------- | ----------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Mac Studio     | 本机已检测，Apple M4 Max；当前工作区                              | 与 iPhone 原生互联、人工会话委派/结果、实际页面流式通过；隔离发起端的真实文件任务通过，手机审批及其余设备未完成              |
| Mac Pro        | 待确认实际型号与可操作入口                                        | 未验收                                                                                                                       |
| Windows 台式机 | 待连接                                                            | 未验收                                                                                                                       |
| Windows 笔记本 | 待连接                                                            | 未验收                                                                                                                       |
| 华为手机       | ADB 实际识别 WLZ-AN00；HarmonyOS 4.2.0，Android API 31，arm64     | 独立验收包安装；双向 TLS、原电脑会话提交与读取、真实模型回答、授权撤销通过；页面/系统能力待验收                              |
| iPhone 15      | 实际检测为 iPhone 15 Plus，iOS 27.0.1；USB 已配对，开发者模式可用 | 双向 TLS、人工会话委派/回答/短时锁屏草稿恢复通过；新包原生页面正文流式通过，正常应用后续人工复核、系统内容选择及断网仍待验收 |
| Apple Watch    | 按用户要求暂缓；当前缺少 watchOS 应用                             | 未实现/未验收                                                                                                                |
| iPad           | 型号、系统、设备连接待确认                                        | 未验收                                                                                                                       |

执行计划见 `docs/plans/2026-10-28-eight-device-delivery.md`。日常应用数据不用于构造测试实体；独立 native-tests 应用与临时 Mac 宿主仅访问自己的测试数据。真实模型须走既有网关与计量。用户需协助设备解锁、同网连接及系统权限提示；用户确认和自动化证据分开记录。

## iPhone 15 Plus 与 Mac Studio：原生互联实机证据

2026-10-28，独立签名的 `ac.cn.tlaic.keeco.native-tests`（展示名 KeeCo 验收）运行在物理 iPhone 15 Plus，临时电脑宿主运行在当前 Mac Studio。首次连接被 iOS 本地网络权限拒绝；用户明确允许后重新执行成功。

- `tests/peer-sessions-ios.test.ts`：1 项通过，35.37 秒；原生测试 `KeePeerSessionTests.testContinuesOriginalDesktopSession`。
- 手机真实系统 Keychain、SQLite、JavaScriptCore 共享宿主，经真实局域网双向 TLS 配对和授权，列出电脑已有会话，提交一次输入并读取实际模型回答。
- 模型为既有授权网关中的 `sophnet/qwen3.7-max`；断言一次成功调用、一次计量回执，电脑原会话仅一条输入且包含对应授权引用，手机本地会话数量为零。未使用固定模型回答。
- 原生引擎 suspend/resume 后设备 ID 保持且可继续读取；电脑撤销授权后读取返回 403。此项**不是实际锁屏、系统挂起或断网恢复验收**。
- 手机测试数据库、Keychain service 与 Mac 临时宿主均有独立清理；未覆盖日常安装包、日常模型配置或数据。
- 本地证据：`.local/eight-device-acceptance/ios-peer-run.log`、`.local/peer-ios-session-native.log`。控制端仅用于临时测试协调，使用随机 Bearer token；产品数据通道仍为真实双向 TLS。

尚未据此宣称完成：实际页面中的配对/选择/发送路径、OS 后台恢复、跨网连接、系统能力内容选择和授权执行、其余六台设备。

## 手机界面和系统入口进展

- iPhone 物理设备：相册/文件/联系人原生选择器、日历创建/查询前置确认均真实呈现，并通过取消关闭、操作状态取消检查。未发送短信、未保存日历、未选择私人内容，不代表完整内容读取已通过。第二轮使用与生产一致的系统 Keychain 和 KeeCredentialVault 装配，10.473 秒通过。
- 页面原生测试已走通首页项目/会话、站内搜索、侧栏、设置目录以及关闭设置返回首页。原测试选择器不匹配当前页面（搜索按钮和关闭设置标签等），已修正，并在首个失败处终止，避免级联假失败。
- 真机截图发现默认模型检查失败时没有触屏关闭入口；共享 `PersonalWelcomeFlow` 恢复非忙碌状态的关闭按钮。相关 7 项前端导航/关闭回归通过，不涉及模拟推理。
- 初次页面测试缺少 `KeeCredentialVault` 装配，设备目录报错来自测试环境缺项；补齐后真机首页正常显示“本机/连接设备”。默认模型 `/api/v1/models/check` 的原生适配仍待补齐，当前不能把弹窗可关闭宣称为手机本地模型配置已完成。
- 软键盘自动触摸等待未通过：JS focus 未成功唤起软件键盘，等待人工点击超时。用户反馈持续黑屏后确认原因是 NativeTests 自动测试结束返回空宿主；改用同一独立 bundle ID、正常应用启动（NativeTests 配置覆盖 SWIFT_ACTIVE_COMPILATION_CONDITIONS=DEBUG，独立 derivedData），实际安装并启动后，用户明确确认“看到页面，键盘不挡输入框”。此为人工真机确认，不能写成自动几何测试通过。
- Android 新增 acceptance build type，独立包名 `ac.cn.tlaic.keeco.acceptance`，展示名 KeeCo 验收，构建两份 APK 成功。`tests/peer-sessions-android.test.ts` 已去除固定模型回复并支持物理局域网真实模型；首次华为实际执行 1 项通过，20.64 秒，核对一次成功模型调用与一次计量回执。原会话一条输入、手机无会话副本、引擎暂停恢复后读取及授权撤销拒绝通过。日志 `.local/eight-device-acceptance/android-peer-run.log`。

## 追加证据

- iPhone 增量事件读取：提交前获取事件游标，真实回答后从该游标读取非空事件、核对会话 ID 和游标推进；1 项通过，23.35 秒。日志 `.local/eight-device-acceptance/ios-peer-events-run.log`。
- iPhone 人工验收安装不能对全局 `PRODUCT_BUNDLE_IDENTIFIER` 作命令行覆盖（会同时覆盖 SPM framework ID 导致安装拒绝）。采用已有 NativeTests 的独立 app ID，仅移除测试宿主编译条件，正常启动生产 `KeeCoAppHost` 与页面。日常 app ID 不变且未覆盖。
- 华为安装命令在 USB/系统安装器切换后可能返回非零，即便 APK 已安装；通过指定包的设备端 APK SHA-256 与本次本地产物比较确认，未把命令退出码单独视为安装证据。

## iPhone 人工页面闭环

用户实际扫描临时电脑二维码后确认“直接提示配对成功了”；电脑记录配对并将授权限制为一个临时会话的读取与输入提交。用户从首页选择 Mac Studio 验收，进入“手机委派电脑实机验收”，确认“已收到回答 42”。电脑随后记录两条带 `peerAccess` 的输入、两次成功的真实模型调用，各有一次计量回执；不将两条人工输入误写为单次自动化测试。

首轮宿主最终记录三条人工输入、三次成功调用及对应计量，结束后已清理。证据为 `.local/eight-device-acceptance/manual/report.json` 与用户明确反馈。锁屏恢复见后文；华为页面闭环和系统内容选择仍单独验收。正常 iPhone 验收应用已启动，用户确认键盘不遮挡输入框。

## 锁屏恢复与远端流式缺口

### 本地服务启动恢复（21:54）

实际检查发现日常 8080 返回 502，后端在 `identity-peer-trust` 迁移校验处退出。只读核对日常库确认已应用 v7 的原始两条语句校验为 `3a594ca6d495c37027886de9b56dd0127fac5148e56ce4fe1a8beecad511abe5`，后续代码将 `network_offer` 加入同一版本导致不一致。恢复 v7 原语句，新列使用 v8；没有修改数据库校验记录或删除业务数据。独立数据库覆盖 v7 升级及 v8 重开，连同局域网、远程连接回归共 20 项通过，日志 `.local/eight-device-acceptance/peer-migration-regression.log`。工作区监视器自动恢复宿主，4310 进程 cwd 为当前 KeeCo 工作区，8080 首页提供 Vite 开发源码，`/health/ready` 返回 HTTP 200、`ready:true`、SQLite。清理仅限本任务两个 iOS 派生目录的可重建索引、模块缓存和编译中间文件，保留安装产物及验收日志。

- 用户在 iPhone 原远端会话输入未发送的“恢复验收草稿”，锁屏约 10 秒，返回后明确确认“原会话、草稿和回答都在”。这覆盖本次短时锁屏；未覆盖系统杀进程、长时间后台或跨网漫游。
- 用户同时指出没有流式思考/回答。定位到共享远端 `SessionAccess` 只读取 durable events，电脑事件 JSON 路由也未提供实时预览。原生/真实模型底层成功不能覆盖这一缺口。
- 共享事件路由新增有界瞬时预览轮询，复用原 `SessionPreviewHub`，逐次按当前会话权限及模型片段可见性过滤，返回前再检查访问。队列有容量和闲置回收；按顺序交付且不推进到未交付帧，溢出/重启要求从持久结果重建。
- 设备协议允许预览游标，手机受信端保留预览元数据；共享远端会话客户端分别投递文本/思考预览，并在活动期间更快补拉。未合成思考内容，不将未返回的模型 reasoning 宣称可见。
- 后端构建、前端类型检查、相关 ESLint 通过；事件路由/预览缓冲 10 项、远端会话前端 5 项通过。这些单元用例直接验证事件传输，不模拟模型推理。
- iPhone 真实模型预览传输回归：42.44 秒、1 项通过，收到 77 个实际文字预览片段。**原断言未检查片段是否早于最终回答，不能据此宣称实时流式通过。**真实网关一次成功模型调用、一次计量回执，保持原会话授权/撤销/无本地副本断言。证据 `.local/eight-device-acceptance/ios-peer-stream-run.log`。
- 安装正常启动的 iPhone 独立验收应用后，第二轮临时宿主“Mac Studio 流式验收”人工测试失败：用户对 400 字及 800 字回答均反馈等待后整篇出现。最新长文调用成功且有一次计量回执，但网关传输记录的正文/思考增量均为 0；需继续定位上游和渲染时序，不能把执行成功视为流式成功。该轮临时宿主及数据库已清理，证据 `.local/eight-device-acceptance/manual-stream/report.json`。
- 新增“正文预览早于持久化最终回答”的原生断言；首次重跑被 iPhone 锁屏阻止启动，没有新的功能验收结果。证据 `.local/eight-device-acceptance/ios-peer-live-stream-run.log`。继续通过隔离双宿主、真实网关定位时间顺序，再回到真机验收。
- 双宿主真实模型排查发现 200 毫秒活动轮询会超出双向 TLS 通道的 180 次/分钟会话限流，改为至少 750 毫秒并为快照和操作预留余量，不放宽安全限流。新增持续一分钟的轮询速率回归；前端共 6 项通过。
- `KEECO_REAL_PEER_STREAM=1 KEECO_REAL_PEER_UI=1 vitest run tests/peer-stream-real.test.ts`：隔离双宿主、真实双向 TLS、390×844 共享远端页面通过。模型一次调用/一次计量，真实正文增量 1092 字符；生成期间页面正文从部分内容持续增长到 969 字符，最终回答随后保存；没有页面异常。证据 `.local/eight-device-acceptance/peer-stream-real.json`、`peer-stream-before-final.png`、`peer-stream-ui.log`。这是浏览器页面证据，**不是 iPhone 原生页面通过**；上游本轮能够持续输出，也不能否定上一轮零增量记录。
- iPhone 原生 WKWebView 页面检查 `testRemoteSessionPaintsBeforeRealModelCompletes` 已在物理 iPhone 15 Plus 通过（原生 26.652 秒、外层 48.17 秒）：使用隔离账号、系统 Keychain、实际设备配对与受限临时会话；最终回答保存前页面正文长度实际为 `[55,110,184,329,374,449,554,632,677,790,897,959,1076,1145,1196]`，不是仅检查桥接片段。外层仍断言真实模型一次成功调用、一次计量回执、原会话一条带授权的输入。本轮证明原生页面能够实时显示，不撤销上一轮人工失败事实；正常启动应用的后续人工复核另记。证据 `.local/eight-device-acceptance/ios-peer-ui-stream-run.log`、`ios-peer-ui-native.log`。模型本轮未返回 reasoning，思考流式未验证。

## 远端项目执行与工具审批（22:05）

- 新增真实模型验收 `tests/peer-execution-real.test.ts`：独立双宿主、双向 TLS、独立数据库与临时项目，电脑项目的 `numbers.json` 含三项随机整数，提示不提供数值。要求实际读取、求和、写入 `result.json`，从远端会话项目读取审批请求，仅批准该临时文件及准确内容，最后核对文件、输入文件未改变、运行正式成功和远端事件。发起端为隔离宿主，**不是物理手机页面验收**。
- 首轮实际执行停在文件写入审批，同时发现连接协议仅允许 UUID 工具调用 ID；实际模型调用 ID 为 `call_…`，与 KeeCo 数据实体 ID 不同。审批路径现接受有界单段协议调用 ID；仍要求 `approval.respond`、原会话/运行归属及准确请求摘要，不允许持久授权。路径越界、缺失摘要与 `remember` 拒绝用例共 2 项通过。
- 第二轮确认远端批准后文件正确写出，但验收脚本提前结束并取消了后续模型调用，因此不计为任务完成。保留诊断 `.local/eight-device-acceptance/peer-execution-file-before-completion.json`。
- 最终轮 46.94 秒通过：原运行 `succeeded`、无失败，结果文件 sum 为 2232，与当次随机输入独立核对一致；远端收到 27 条事件，工具包含实际列目录、读、写、复核和 `agent.finish`；7 次真实模型调用均成功、各 1 次计量回执，发起端没有复制会话输入，临时目录已清理。证据 `.local/eight-device-acceptance/peer-execution-real.json`、`peer-execution-real.log`。
- 手机当前安装包尚未包含本轮审批路径修复；不能据此宣称手机批准电脑文件操作已通过。华为测试组件仍在设备安装器等待人工确认，其余电脑/iPad仍待提供可连接设备。

### iPhone 文件审批页面验收准备（22:10 后）

新增 `KEECO_IOS_PEER_EXECUTION=1` 模式，复用原生 WKWebView 配对、授权和共享会话页面。模型读取电脑临时项目的随机数字，手机检查准确目标、写入内容和请求，再点击页面“仅本次允许”；等原运行正式成功，外层核对实际文件、原输入未变、真实模型全部成功与计量、原会话授权绑定。测试入口为 `KeeNativeBridgeIntegrationTests.testRemoteSessionApprovesComputerFileTask`，不是通过后台直接代替页面批准。

共享 UI/受信载体准备及 iOS `build-for-testing` 成功，签名验证通过。构建证据 `.local/eight-device-acceptance/ios-approval-build.json`、`ios-approval-build.log`。**没有安装或实机运行**：`devicectl` 将原 iPhone 15 Plus 标记为 unavailable，已请用户重新 USB 连接并解锁；华为测试组件的 ADB 安装进程仍存活并等待系统确认。正常启动的独立 App 产物另行保留，不能把 NativeTests 空白宿主留给用户当日常界面。

## 手机附件发送到电脑：后端阶段（22:27）

此前远端会话输入只接受空附件列表。已增加独立的 `attachment.submit` 会话授权（必须同时允许读取和继续对话），旧文字授权不会扩大。受信电脑通过现有 Document/Artifact 所有者发布字节并分配权威 ID；上传引用持久绑定账号内主体、配对、授权及修订、会话和来源设备，提交前验证同一绑定。上传暂存有数量、大小、过期和关闭清理边界；256 KiB 分块使用协商后的专用传输请求上限，普通控制请求仍保持原限额。在线云端与手机作为附件接收者尚未装配，明确拒绝该操作。

`tests/peer-session-upload.test.ts` 使用独立双宿主、真实 TLS/SQLite/文件存储，700000 字节随机文件分块上传，独立核对散列和实际下载字节；重复分块/提交幂等、篡改分块拒绝、只有文字授权不能上传、同一授权内另一会话不能读取/引用、宿主重启后恢复、撤权后拒绝均通过。本项无模型调用，也不是相册或真实照片验收。与路径及局域网回归共 20 项通过，日志 `.local/eight-device-acceptance/peer-attachment-regression.log`；新增授权前置条件单独回归通过。API 编译通过，日常 8080 就绪。

**本阶段（22:27）尚未交付给手机使用**：当时选图/附件组件、预览和授权界面尚未接入此传输；后续页面进展见下节。仍需以真实照片、真实模型及真机验收，不能把本项后端通过写成手机发图已完成。

## 远端附件共享页面与手机包准备（22:55）

- 共享输入框接入远端附件上传、草稿刷新恢复、发送引用和发送成功后的清理；原生选图/文件返回的本地附件经授权读取后上传到目标电脑，不把手机本地 ID 当作电脑附件 ID。只有 `attachment.submit` 授权才显示添加入口，旧文字授权不扩大。远端预览、缩略图和下载通过当前配对/授权/会话读取，手机预览保持只读。
- 接收电脑新增有界 64 KiB 读取分块，读取前核对上传绑定和当前附件可用性；四份缓存有时限并在关闭时释放。真实 TLS/SQLite 附件回归补充读取分块重组与字节核对，连同授权前置条件共 4 项通过。日志 `peer-attachment-read-regression.log`。
- 检查发现原 256 KiB 上传分块经 Base64 编码超过 iOS/Android 的 256 KiB 桥接封装上限；共享发送改为 128 KiB 分块，保留桥接安全上限。实际图片上传请求加 1024 字节桥接开销后最大为 176203 字节。
- `KEECO_REAL_PEER_ATTACHMENT=1 vitest run tests/peer-attachment-ui-real.test.ts` 最终 27.05 秒通过：两个隔离宿主、真实双向 TLS、390×844 共享页面，上传仓库内图片并解码预览，关闭后仍在原会话；上传包含随机整数的文本，刷新恢复并在可见弹窗核对正文，随后从输入框提交，真实模型返回正确和，电脑原输入引用准确附件和授权，发送后清空已发送附件。一次真实模型成功调用及计量回执，`passed=true`、`cleaned=true`、无页面异常。报告 `.local/eight-device-acceptance/peer-attachment-ui-real.json`，截图 `peer-attachment-image.png`、`peer-attachment-preview.png`、`peer-attachment-ui-final.png`。这是浏览器和仓库图片证据，**不是物理手机选取相册照片验收**。
- 较早截图在弹窗入场动画前捕获，虽然 DOM 文本断言成功，截图未显示内容；验收改为等待弹窗实际可见、动画完成且没有被遮挡。最终截图已人工查看。另一次真实模型自行请求 `data_ingest`，停在审批，未完成；保留 `peer-attachment-ui-awaiting-approval.json/png`。最终轮明确仅回答附件中的数字、不导入数据，没有自动批准额外操作。没有把审批等待计为完成。
- 附件/预览相关 28 项前端现有测试、前端类型检查及相关 ESLint 通过。日常 8080 `/health/ready` 为 `ready:true`、SQLite；未使用日常库创建验收实体。
- 最新共享 UI/受信载体准备成功，独立 iOS NativeTests 构建和正常启动的独立验收 App 构建成功，两份签名验证通过；Android acceptance 主包及测试包构建成功。产物 SHA-256 和 `built_not_installed` 状态记录在 `.local/eight-device-acceptance/attachment-builds.json`。iPhone 当前 unavailable；华为在线，但先前测试包安装仍等待系统确认。本轮没有安装、没有新增真机通过结论。普通 iOS 验收 App 使用独立 bundle ID 并取消空白测试宿主启动条件，保留日常 App 和数据。

下一步仍为手机安装后复核正常页面流式、精确工具审批、原生相册/文件选择及远端附件；其余电脑/iPad 和跨网络连接单独验收。模型本轮未输出 reasoning，不能宣称思考流式已通过。

## 审批等待与 iPhone 附件实机入口（23:07）

- 真实附件验收中观察到：没有 `approval.respond` 的手机只显示“等待确认”，却没有确认入口。共享会话页现显示“请在远端设备确认”，不扩大授权、不显示不能用的审批按钮。
- 使用真实模型明确请求导入临时附件，独立双宿主的窄屏共享页面在 35.40 秒通过等待状态验收：提示可见，手机没有审批卡按钮，运行没有完成；模型调用成功且有计量。报告 `peer-approval-wait-real.json` 中 `passed=true` 仅指等待状态符合预期，同时 `taskCompleted=false`；没有批准导入，关闭并清理独立环境。截图已实际查看。前端类型检查和相关 ESLint 通过，现有布局回归 13 项通过，未把布局单元测试称为真机证据。
- 增加 `KEECO_IOS_PEER_ATTACHMENTS=1` / `testRemoteSessionUploadsAttachmentThroughPage`：从真实 WKWebView 文件输入框上传仓库图片，经过原生桥接及双向 TLS，显示解码预览后移除；再上传随机整数文本，通过共享输入框发送给电脑真实模型，核对页面答案、正式成功状态、电脑保存的原始字节及会话授权引用。此用例不调用系统照片选择器，仍须另做用户选图验收。
- 新入口的 Swift 编译、iOS `build-for-testing`、正常启动的独立 App 构建和签名检查通过；Android acceptance 主包/测试包同步构建成功。更新产物散列及完整 iOS bundle 目录摘要，仍记录 `built_not_installed`。iPhone unavailable、华为安装器等待系统确认均重新核实，未新增真机通过记录。
- 全仓 `tsconfig.tools.json` 检查仍有设备发现类型重复声明、桌面测试、会议测试、签名声明、工具可见性及默认插件测试错误；本轮修复了此前迁移测试的只读数组适配问题并通过该回归。没有把全仓类型检查记录为通过，也未修改其他任务的文件来掩盖错误。日志 `ios-attachment-test-types.log`。
- 代码核对表明手机本机工具已装配 `device.media.pick`、文件、联系人、日历及短信编辑器，并校验运行权限；这不等于电脑反向调用手机系统能力或这些工具的完整实机链路已验收。短信工具仅打开编辑器，不宣称读取短信或自动发送。

## 手机接收端远端审批适配（23:18）

手机接收端原先在授权校验时直接拒绝 `approval.respond`，即使受限会话可以接收电脑输入，电脑也不能回应手机任务的工具审批。现接入既有 `run.approval.decide` 控制 owner：先由 PeerSessions 校验显式授权和会话角色，再核对运行的会话、租户与人类主体，最后把准确调用 ID、请求摘要和决定交给原控制 owner。运行状态、摘要、过期、当前执行权限继续由原 owner 检查；不增加持久授权、不替手机操作系统确认弹窗。手机作为附件接收者仍明确拒绝 `attachment.submit`，不随本次修改扩大范围。

`mobile-peer-approval.test.ts` 和既有协议路径回归共 7 项通过，覆盖准确转发、另一会话/租户/主体、非人类主体、失效摘要、缺失 owner、路径越界和持久授权拒绝；这些是协议适配测试，无模型调用，也不是实机执行证据。移动端项目编译、相关 ESLint 和受信 bundle 边界检查通过。全仓工具类型检查仍有前节所列其他错误，本轮新增适配文件无报告错误。

Android acceptance 主包/测试包构建成功。iOS 准备首次因与 Android 同时写共享 UI 目录失败；确认两个构建终态后串行重做 iOS 准备，并逐文件核对 1216 份共享 UI 文件与 iOS/Android 打包目录一致，没有复用失败的半成品。随后 iOS 测试包、正常启动的独立 App 构建及签名验证通过，产物摘要已更新。真机安装/运行仍未发生：iPhone unavailable，华为的系统安装流程仍未完成。后续必须验证电脑向手机任务提交、实际系统能力确认、审批拒绝/撤权、事件与结果返回，不能把本项适配测试写成反向调用已交付。

## iPhone 重新连接后的审批验收尝试（23:30）

用户确认 USB 已连接并解锁后，物理 iPhone 成功启动 `testRemoteSessionApprovesComputerFileTask`，但在选择 Wi-Fi IPv4 接口处失败，尚未发起模型任务或显示文件审批。本次不计为审批通过；原日志保存在 `.local/eight-device-acceptance/ios-file-approval-network-initial.log`。为区分接口缺失与 `peer.command` 的本地鉴权拒绝，测试新增明确拒绝码与接口诊断，构建通过。重试时 Xcode 已无法发现目标设备，`devicectl` 显示 unavailable，`xctrace` 显示 Offline；证据为 `ios-file-approval-device-offline.log`。已请求用户稳定 USB 连接并确认同一 Wi-Fi。正常启动的独立验收包已准备，但设备离线导致暂时无法恢复安装；不得将自动测试宿主的空白页当成正常应用。

## USB 识别但开发连接未恢复（23:48）

用户再次确认连接稳定后，Mac 的 IOUSB 枚举实际包含 iPhone；开发者模式记录为 enabled、配对记录为 paired，但 CoreDevice tunnelState 为 unavailable、DDI 服务不可用。`xcdevice` 报 interface=usb、available=false、deviceprep -27；`devicectl` 锁定状态查询与恢复普通独立验收应用均报 1011（无法定位设备）。因此不能再将此状态简单归因于未插线。当前没有运行中的 xcodebuild；已尝试重启当前用户的 CoreDeviceService 与 remotepairingd，连接仍未恢复，未取消配对或删除设备数据。正常启动验收应用的签名核验通过，但恢复安装未成功。已请求用户检查解锁/信任/配件连接提示，必要时重启 iPhone 后解锁。此次没有启动新的模型任务，也没有新增功能通过证据。诊断见 `.local/eight-device-acceptance/ios-reconnect-xcdevice.json`。

## 再次重试连接

用户要求“再试试”后再次执行设备查询与实际锁定状态读取，仍为 unavailable / CoreDevice 1011。尝试重新建立现有配对（未取消配对）返回 CoreDevice 4000。Xcode 设备窗口明确显示 `Internal logic error: Connection was invalidated`；重启 Xcode 后结果未改变。USB 仍枚举同一物理 iPhone。尚未收到手机已重启的确认，此轮没有运行模型或功能验收，没有恢复普通验收应用安装。
