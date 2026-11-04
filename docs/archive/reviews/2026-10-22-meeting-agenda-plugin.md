# 日程插件研发与验收记录

状态：目标继续进行，完整流程未通过验收。用户补充“前端页面呈现也由插件提供”，已纳入实现边界。后续补充的「日程」项目归属、原生日程/会议会话能力与简约 UX 已落实本轮代码。

| 原始要求 | 当前证据 | 结论 |
| --- | --- | --- |
| Cordis 插件管理日程 | `packages/plugins/src/builtin/meeting-agenda/` 服务、SQLite、HTTP 装配；独立账号、幂等更新、取消、改期、延后提醒和卸载测试 | 核心已实现 |
| 前端由插件提供 | 同目录 `client/` 拥有页面、表单、卡片、样式及 Cordis UI 生命周期；宿主只引用插件入口 | 已实现首版 |
| 日程可视化与会议会话归属原生项目 | 插件贡献原生项目默认页签；受信端口幂等创建项目/会话，原生事务关联；改名、归档和重启隔离测试 | 已实现 |
| 扫描整个电脑日程 | 已实现 macOS EventKit 只读采集与所选日历周期同步；原生程序仅检查权限，未读取真实日历。Windows 与第三方私有日程仍待接入 | 部分完成 |
| 飞书、腾讯会议、企业微信、钉钉、Outlook、Google | 六种来源标签和手动邀请归档；无授权/自动同步适配 | 未完成，不计为六平台接通 |
| 挖掘会议信息 | 可从文本提取白名单 HTTPS 链接；歧义不自动选择；未知时间保留 | 部分完成，时间、会议号及多源融合待接入 |
| 接到系统通知后弹会议卡片 | KeeCo 到期日程已有原生通知发送适配、回执与撤回，点击贡献插件卡片；系统显示/点击使用测试替身验证。其他应用通知读取尚未接入 | 部分完成；真实 OS 交付及跨应用采集未验收 |
| 加入会议 | 共享会话中的插件卡片经受信宿主通道请求打开白名单链接；宿主协议、失败和重复请求测试通过；未打开真实会议 | 部分完成，真实客户端未验证 |
| KeeCo 接管会议并录制分析 | 已接入共享会议会话及既有录制入口，UI/原生启动失败边界测试通过；已增加系统声音＋麦克风混音及桌面授权入口；两路模拟音源验证通过，真实 OS 系统回环及全流程未验收 | 未完成 |

## 已执行的验证

本轮后端与桌面：`meeting-agenda.test.ts`、`local-meeting-agenda.test.ts`、`desktop-control.test.ts`、`desktop-menu.test.ts` 共 40 项通过。覆盖并发创建、预留会话后失败恢复、线下日程会话、跨账号/来源撤销、宿主握手和 URL 白名单、无确认不标记启动、同名项目不误绑定、原生会话项目关联、重启/改名保持 ID、归档拒绝继续操作。

前端：`MeetingAgendaPlugin.test.tsx`、`MeetingAgendaHandoff.test.tsx`、`ProjectViews.test.tsx`、`SessionLayout.test.tsx` 共 31 项通过，覆盖权威项目 ID 匹配、跨账号不复用旧绑定、项目默认插件视图与原生页签、插件卸载、宿主失败不启动录制、共享导航回归。合计 71 项相关测试，不是全仓库测试。

`npm run build:server`、客户端 typecheck、`tsconfig.tools.json` typecheck 和日程新增代码 ESLint 已通过。

隔离浏览器命令 `node --import tsx scripts/acceptance/meeting-agenda.mjs` 已运行，报告 `.local/meeting-agenda-acceptance/report.json` 的 `passed=true`、`cleaned=true`，无页面错误。真实本地原生后端、项目概览和插件页面验证了：默认「日程」页签、邀请创建、会议会话原生项目关联与重复打开、改期和延后提醒持久化、来源停用拒绝继续入会、390px 窄屏。截图 `project.png`、`agenda.png`、`narrow.png` 已检查。临时数据库、附件及 cookie 与日常环境隔离，执行后清理。会话跳转使用测试回调观察；不是完整会话录音、真实供应商、系统通知、系统音频或安装包验收。

## 接入依据

- [Windows notification listener](https://learn.microsoft.com/en-us/windows/apps/develop/notifications/app-notifications/notification-listener)：跨应用通知读取有独立系统授权要求，不能直接把 Electron 通知发送接口当作监听能力。
- [Apple EventKit access](https://developer.apple.com/documentation/eventkit/accessing-the-event-store)：读取日历需适当日历访问权限；系统日历可见数据不等于所有第三方客户端私有日程。
- [飞书日程列表](https://open.feishu.cn/document/server-docs/calendar-v4/calendar-event/list)：授权范围、分页和增量同步需逐项处理，不能用单页时间窗口查询宣称全量同步。

下一阶段继续受信采集器及供应商接入、系统通知与系统音频、真实桌面录制分析链路；上述未完成项保持在原目标内。


## 原生提醒发送增量

本轮实现的是 KeeCo 已知日程的系统提醒发送，不是读取飞书、腾讯会议等应用的系统通知；后者仍属于原目标的未完成项。

- Cordis 插件生命周期内每 15 秒同步到期日程，最多 32 条，未确认提醒优先；同一账号只允许一个发送过程。来源停用、取消、延后或过期在下一次同步撤回；点击旧通知只打开日程，会议创建/入会仍重新校验。
- 受信后端经私有宿主通道发送结构化 UUID v7 事件引用、摘要和时间，不接受路径、URL 或脚本。先查询宿主能力，旧版客户端不接收未知操作。
- 原生 `show` 事件才产生可持久保存的回执；只提交发送请求不记作已显示，更不表示用户已阅读。内容摘要变化和延后提醒重新触发；相同内容不因轮询重复弹窗。外部显示与本地回执不能原子提交，崩溃窗口仍可能重复提醒。
- 宿主保存至多 32 个通知句柄，改期/撤回/账号变化关闭旧句柄。60 秒无同步清除；持续拒绝显示或未确认的通知最多每 5 分钟重试。租约使用单调时钟。插件卸载先排空发送再清空通知。客户端页面尚未就绪时，用户点击的事件引用等待受信导航就绪。
- 显示失败在插件来源页提示，日程仍可在项目内查看。没有任何通知会自动打开外部会议或开始录音。

本轮 `agenda-notifications.test.ts`、`meeting-agenda.test.ts`、`desktop-control.test.ts`、`local-meeting-agenda.test.ts` 共 46 项通过；前端 `MeetingAgendaFocus.test.tsx`、`MeetingAgendaPlugin.test.tsx`、`MeetingAgendaHandoff.test.tsx` 共 8 项通过。服务端、桌面编译、工具及客户端类型检查和相关 ESLint 通过。测试范围不代表全仓库或安装包验收。

隔离浏览器报告再次 `passed=true`、`cleaned=true`，真实 Cordis 提醒定时器、原生日程/会话数据、插件会议卡片均参与；OS `show`/`click` 使用显式测试适配，未弹出真实操作系统通知。`notification-card.png` 已查看。六平台授权/同步、跨应用通知读取、真实 OS 弹窗、系统音频以及真实会议录制分析仍未验证。

依据 [Electron Notification 文档](https://www.electronjs.org/docs/latest/api/notification)：`isSupported()` 是支持检测，`show`/`failed` 为实际原生交付事件。macOS 通知还要求应用签名；本轮不能以无系统弹窗的测试替身替代签名安装包验收。

Windows 主进程已设置与 `electron-builder.yml` 一致的 `com.keeco.desktop` AppUserModelID（开发态使用 Electron 可执行路径）。依照 [Electron 平台通知说明](https://www.electronjs.org/docs/latest/tutorial/notifications)，仍需在实际 Windows 安装环境核验开始菜单快捷方式和原生通知交付；不以配置存在替代验收。


## 系统声音与麦克风混合录制增量

- 会议插件沿用同一套录音控制、音频分段保存、ASR 和分析；新增音源选择，没有第二套日程录音器。音频授权直接在用户点击时发起，服务端校验及外部入会请求随后执行；只有宿主入会请求成功后才开始共享录制。
- 原生 `getDisplayMedia` 处理器只接受受信主窗口的主框架、同源、用户操作、音视频请求。Chromium 所需视频限定为 KeeCo 自身窗口，渲染端立即停止并移除，不存储或发送；不开放桌面/其他窗口枚举。音频取系统回环，与麦克风各以 0.5 增益混合。
- Windows 提供能力声明；macOS 仅在 14.2+ 且打包态声明，并增加 `NSAudioCaptureUsageDescription`。普通 Web、旧宿主、Linux 和缺少打包权限声明的 macOS 开发宿主不展示系统音源选项。能力声明不是录音许可或成功证明。
- 没有系统音轨、权限拒绝或输入失效明确失败，不静默仅录麦克风。取消、切换会话、卸载插件及权限迟到结果释放输入；实际录制监控原始输入结束与混音上下文暂停，保留既有中断保存路径。
- `node scripts/acceptance/meeting-system-audio.mjs` 在私有 Vite/Chromium 中生成 440 Hz 与 880 Hz 两路独立测试音，经过实际混音、WebM/Opus 录制及解码后，两路幅值约 0.20，参考噪声低于 0.0001；输入、输出音轨结束，混音上下文关闭。报告 `.local/meeting-system-audio-acceptance/report.json` 中 `passed=true`、`cleaned=true`。不连接业务数据库、不读取真实麦克风或桌面声音。

本轮相关验证：客户端 6 个文件共 41 项测试、桌面授权边界 18 项测试通过；桌面编译、客户端和工具类型检查、相关 ESLint 通过。测试覆盖点击授权顺序、入会失败不录制、迟到授权取消、输入中断和单一混音流复用；不代表全仓库测试。

真实 OS 权限、安装包系统回环、真实远端参会者声音、真实外部入会与分析仍未验收。六平台授权/同步及跨应用通知读取仍未实现，原目标保持进行中。

依据：[Electron display media 请求](https://www.electronjs.org/docs/latest/api/session#sessetdisplaymediarequesthandlerhandler-opts)、[Electron 音频捕获及 macOS 权限声明](https://www.electronjs.org/docs/latest/api/desktop-capturer)。后者说明缺少音频权限声明可能返回无声音轨；本轮未用更换采集后端或关闭安全检查规避系统权限。


## macOS 系统日历增量

原生 EventKit 辅助程序、私有宿主协议、Cordis 分页同步、SQLite 持久来源及插件授权/选择/同步页面已接入。OS 日历来源保持“系统日历”名称，不根据账号展示名推断供应商接通。六个平台的独立授权和跨应用通知读取仍未完成。

原生辅助程序使用固定只读 JSON 操作；打包脚本分别编译目标架构并嵌入日历权限用途描述，打包后校验随包文件。主进程只调用固定资源路径，超时、输出容量和退出清理均受限。macOS 的授权级别为读取所需的 full access，辅助程序没有写入操作。开发宿主与其他平台明确不可用。

同步使用不可变分页，游标绑定日历和时间范围，60 秒到期；完整读取及权限复查成功后应用。停用/重启用递增来源修订，阻止旧结果重新进入；账号变化与插件卸载同样拒绝迟到写入。日程消失只标记暂不可用，不能推断取消，恢复保留 ID；全天事件不产生会议到期提醒。

已使用真实 Swift 编译器构建本机目标，并执行辅助程序的 `status` 操作，结果 `not-determined`；未调用授权或读取真实日历。系统权限和签名安装包尚未验收，不能据此宣称真实自动扫描完成。

依据：[Apple EventKit 访问权限](https://developer.apple.com/documentation/EventKit/accessing-the-event-store)、[Apple 日历读取示例](https://developer.apple.com/documentation/eventkit/accessing-calendar-using-eventkit-and-eventkitui)。读取系统日历只覆盖操作系统向 KeeCo 开放的数据，不等于读取所有第三方应用的私有日程或通知。


本轮后端/宿主相关 48 项测试、前端 11 项测试通过；服务端及桌面编译、客户端及工具类型检查和相关 ESLint 通过。原生辅助程序已分别编译为 arm64 与 x86_64 Mach-O，只有本机 arm64 执行了只读权限检查；x86_64 编译不代表 Intel 实机验收。

隔离浏览器 `meeting-agenda.mjs` 的 `passed=true`、`cleaned=true`，覆盖显式授权、所选日历同步、同一「日程」项目下的共享会议会话及缺失提醒撤回。EventKit 返回值和权限使用明确测试替身，其余使用真实插件、原生本地后端与临时 SQLite。未触发真实 OS 授权、读取日常日历或打开外部会议；签名安装包和真实供应商数据继续待验收。

`system-calendar.png` 已检查，390px 下授权后的日历选择弹窗完整显示，沿用共享弹窗容量与无边框操作。重新连接先等待完整同步，再恢复旧日程的提醒资格；该边界另有回归验证。

## 飞书独立授权与同步增量

飞书应用配置、OAuth 等待与回调、连接管理和日历选择均由日程插件提供。账号登录与日历授权分开；使用共享加密凭据服务、ConnectionsService 的账号/操作授权及撤销，不向前端返回访问令牌，也不改写人的统一账号。只请求日历只读及离线访问范围。

回调使用固定受信本机地址、10 分钟一次性 state 与 PKCE S256；取消、配置更换、账号变化和插件卸载后拒绝迟到结果。回调禁用请求日志，返回固定 HTML、no-store/referrer/CSP 头并清除地址栏查询串。共享连接增加后端预留 ID 的幂等恢复，交换结果加密落地后才安装连接；模拟连接落盘后回执保存中断，重启恢复没有再交换授权码或另建连接。同账号重新授权沿用连接；换外部账号/应用不能冒充续期。

读取日历列表过滤仅忙闲及不支持类型，分页重复/数量超限明确失败；`instance_view` 映射循环实例、全天和取消状态，通过已有完整窗口同步写入日程。最近一天及未来 30 天按分钟同步，暂未接入供应商增量游标。每窗口少于 1000 个实例、HTTP 响应最多 2 MiB，超过保守上限保留旧快照并显示同步失败。连接或操作授权撤销后提醒和新入会立即失去资格；现有会议会话作为历史记录保留。

真实组合联调发现的两项问题已修正：服务连接查询不应依赖设备清单的额外身份凭据；前端查询参数必须走共享 API 的 `query` 入口。没有放宽设备认证或为 OAuth 增加 `/api` 登录豁免。

验证结果：后端相关 6 文件 46 项测试、前端 5 文件 13 项测试通过；服务端编译、客户端类型检查、相关 ESLint 通过。全量工具类型检查仍报 `tests/native-run-compaction.test.ts:169`、`:201` 的 `content` 属性类型错误，文件不属本轮变更；没有将该检查记为通过。

扩展后的隔离浏览器验收 `passed=true`、`cleaned=true`。真实 Cordis 插件、账号、加密 SQLite 凭据、原生日程项目/共享会议会话和插件页面参与；飞书 token/身份/日历 HTTP、系统日历和 OS 通知均为显式替身。验证了无 KeeCo cookie 的有效回调、日历选择与同步、会议会话项目归属、断开后的提醒撤回。`feishu-calendar.png` 已查看，390px 窄屏中共用容量弹窗及文字操作完整显示。

没有配置真实飞书应用、发起真实授权或读取用户日历。供应商回调登记/许可、真实循环例外与取消数据、真实刷新/撤销行为仍待验收；其余五个平台直连、Windows 日历、跨应用通知采集与安装包入会/系统音频/转写分析全流程也未完成，原目标继续进行。

接口依据：[飞书官方 OAuth 实现](https://github.com/larksuite/lark-openapi-mcp/blob/main/src/auth/provider/oauth.ts)、[飞书官方日程实例请求模型](https://github.com/larksuite/oapi-sdk-python/blob/v2_main/lark_oapi/api/calendar/v4/model/instance_view_calendar_event_request.py)、[飞书日历事件接口](https://open.feishu.cn/document/server-docs/calendar-v4/calendar-event/list)。使用固定官方接口不代表真实账号已接通。

## Google 日历增量

新增 Google Calendar 连接与读取适配，和飞书共用 `calendar-auth.ts` 的账号绑定、一次性 state、PKCE、加密交换状态及恢复机制。前端由插件内同一个 `CalendarConnectionDialog` 提供，两平台独立存储授权状态。Google 当前要求自有 Web 应用 OAuth 凭据、启用 Calendar API，并在控制台登记界面显示的完整本机回调；没有冒充已实现无需配置的 Desktop client 授权。新连接不登录、不合并、不新建 KeeCo 人的账号。

读取 `calendarList.list` 与 `events.list` 的全部分页，包括空页；展开循环实例、包含删除记录并限定 UTC 时间窗口。后端保留实例 ID 与原生会议会话的引用。Google 只含 ID 的取消记录明确取消已有日程，未知删除记录不虚构实体；失败的后续页不覆盖旧快照。全天日期增加独立 date-only 边界，前端按排他结束日显示，不因查看时区变化而显示到前一天。超出 100 页/1000 个日历/5000 条事件或取消记录、单页超过 2 MiB、重复游标/实例均失败。

Google 刷新不强制要求每次返回 refresh token，省略时保留原令牌；暂时失败不错误撤销本地连接，`invalid_grant` 才明确进入重新授权流程。不同外部主体不能覆盖旧连接，同一主体续期保留连接 ID。断开为 KeeCo 本地撤销，后续读取和提醒受拒；不声称已经撤销 Google 侧所有授权。

相关后端 5 文件 35 项测试通过，覆盖 Google 5 项、飞书原有授权回归及系统日历/原生项目流程；前端 5 文件 15 项测试通过。服务端和桌面编译、客户端类型检查、相关 ESLint 通过。全量工具类型检查在本轮仍失败，错误为其他工作区变更 `tests/session-goal-completion.test.ts:557` 的 `purpose` 字段类型不匹配，未修改该文件或将检查记为成功。

隔离浏览器报告最终 `passed=true`、`cleaned=true`。真实插件、加密本地凭据、API、日程项目与会议会话参与，Google 供应商响应仍是显式替身。验证离线 PKCE URL、无应用 cookie 的回调、所选日历同步、同项目共享会议会话、ID-only 取消保留原会话并撤回提醒。`google-calendar.png` 已查看，390px 弹窗完整显示。为避免工作区其他编辑在验收中途重载页面，专用 Vite 关闭文件监听，保留启动时依赖优化所需的开发客户端；日常开发热更新不变。

未使用真实 Google 凭据、授权或数据。真实控制台许可、网络可达性、供应商循环例外与刷新/撤销仍待验收；腾讯会议、企业微信、钉钉与 Outlook 独立接入、Windows 系统日历及安装包完整会议流程仍未完成，目标保持进行中。

协议依据：[Google Web 应用 OAuth 与本机回调](https://developers.google.com/identity/protocols/oauth2/web-server)、[Google 官方 OpenID Connect / UserInfo](https://developers.google.com/identity/openid-connect/openid-connect)、[日历列表](https://developers.google.com/workspace/calendar/api/v3/reference/calendarList/list)、[事件分页与循环实例](https://developers.google.com/workspace/calendar/api/v3/reference/events/list)、[事件取消与日期字段](https://developers.google.com/workspace/calendar/api/v3/reference/events)。

## Outlook 日历增量

Outlook 现在通过共享日历授权管理器、插件弹窗和 ConnectionsService 接入 Microsoft Graph。配置为用户自有、支持个人及组织账号的 Entra Web 应用，固定全球公共云端点及本机回调；只读日历、OpenID 主体与离线访问授权不改变 KeeCo 账号。外部主体通过 Microsoft UserInfo 核验，令牌始终加密保存，同账号重新授权沿用连接 ID。刷新令牌轮换、省略、暂时错误和需要重新同意的错误分别处理。

读取所选日历的完整 calendarView 分页，使用 ImmutableId 保持实例引用；下一页限定同一官方域、账号/日历路径和查询范围，异常地址、重复页或超限不提交快照。全天事件按原时区读取同一 changeKey 的日期边界，解决 UTC 跨日和 Windows 时区表达问题。取消记录保留原生共享会议会话，未知取消不虚构事件。Teams 旧版链接和新版数字 meeting ID 链接都经过共享域名/路径约束；外部打开仍不等于实际入会。

验证：后端及桌面 7 文件 73 项测试、前端 5 文件 16 项测试通过。包括 Outlook 的 12 项隔离测试：授权/加密/主体一致性、空页、循环实例、全天原日期、取消保留会话、后续页失败、重复页、刷新轮换、同主体续期、权限缺失/撤销、跨域/跨账号/跨日历分页及路径段拒绝。服务端和桌面构建、客户端及全量工具类型检查、相关 ESLint 均通过；上一轮记载的其他工作区工具类型错误在本次检查中未再出现，本轮未修改其所属文件。

隔离浏览器报告最终 `passed=true`、`cleaned=true`、`errors=[]`。验证了 Outlook 配置、离线 PKCE 地址、无 KeeCo cookie 的有效回调、选定日历同步、原生「日程」项目下的会议会话、取消后撤回提醒与保留关联。首次运行在验收脚本的来源标题匹配处失败（页面为 Outlook，脚本查找 Outlook 日历），修正选择器后完整重跑通过。`outlook-calendar.png` 已查看，390px 弹窗和文字操作完整显示。

Microsoft OAuth、UserInfo 和 Graph 返回值均为显式 HTTP 替身；没有登记真实应用、使用真实凭据或读取真实邮箱。全球公共云以外的微软部署、共享日历许可、真实循环例外/取消/移动、刷新与组织同意策略仍待验证。腾讯会议、企业微信、钉钉独立接入、Windows 系统日历、跨应用通知采集及安装包入会/录音/转写/分析全流程未完成，原目标保持进行中。

依据：[Microsoft 授权码及刷新](https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-auth-code-flow)、[UserInfo](https://learn.microsoft.com/en-us/entra/identity-platform/userinfo)、[回调限制](https://learn.microsoft.com/en-us/entra/identity-platform/reply-url)、[calendarView](https://learn.microsoft.com/en-us/graph/api/user-list-calendarview?view=graph-rest-1.0)、[事件读取](https://learn.microsoft.com/en-us/graph/api/event-get?view=graph-rest-1.0)、[ImmutableId](https://learn.microsoft.com/en-us/graph/outlook-immutable-id)、[Teams 新链接公告](https://techcommunity.microsoft.com/blog/publicsectorblog/march-2025---microsoft-365-us-public-sector-roadmap-newsletter/4394967)。

## 钉钉主日历增量

钉钉个人授权、加密连接、主日历同步接入同一 Cordis 插件和共享连接弹窗。请求 `openid Calendar.Event.Read`，不申请写入权限；回调只接收官方 `authCode` 字段，拒绝 `code` 别名、混用及重放。官方个人授权说明未提供 PKCE 字段，本适配不发送或宣称 PKCE；一次性 state、账号绑定、固定回调和加密交换恢复继续生效，其他三平台仍使用 PKCE。

令牌返回不含已授予权限清单，安装连接前实际读取一个短窗口证明日程读取权限；主体同时核验 openId 与 unionId，不按邮箱合并或改变 KeeCo 账号。当前只同步 `primary` 主日历，界面明确标注范围；未把单个日历包装为共享/订阅日历全量发现。完整分页读取循环实例，引用由 seriesMasterId 与 originStart 协议元组保持稳定，虚拟实例实体化或改期后保留原生日程及会议会话关联。全天按日期边界显示；明确取消撤回提醒但保留会话，缺失或读取失败不推断取消。

共享连接弹窗为仍标记有效的连接保留「重新授权」文字操作，用于权限或应用密钥变化后的原位续期；后端继续要求同一应用和外部主体，不要求断开再选择日历。前端仍只消费后端标识，会议会话归属原生「日程」项目。

验证：后端 7 文件 55 项测试、前端 5 文件 18 项测试通过。钉钉 8 项隔离测试覆盖授权/主体/加密、空分页、循环实例、全天及取消、后续页失败与重复游标、刷新令牌省略/暂时失败/过期、同主体续期及错误主体拒绝、权限探测/撤销、实例实体化、回调混用/重放和非主日历拒绝。服务端构建、客户端和工具类型检查、相关 ESLint 通过。

增加有效连接的重新授权入口后，隔离浏览器完整重跑通过：`passed=true`、`cleaned=true`、`errors=[]`。真实插件、加密 SQLite、API、日程项目与共享会议会话参与；验证无 KeeCo cookie 的有效回调、主日历选择/同步、取消后的提醒撤回及实体/会话关联保留。已查看 `dingtalk-calendar.png`，390px 下弹窗、主日历范围提示和文字操作完整显示。临时数据库、附件、cookie 与密钥隔离，运行后清理，未写入日常数据。

供应商 HTTP 均使用显式替身，没有配置真实钉钉应用、发起真实授权或读取用户日程。真实应用许可、回调登记、返回字段和刷新行为仍须实测。共享/订阅日历、腾讯会议及企业微信直连、Windows 日历、跨应用通知采集及安装包中的实际入会/录音/转写/分析全流程仍未完成，原目标继续进行。

依据：[钉钉官方个人授权说明](https://github.com/open-dingtalk/developerpedia/blob/main/docs/develop/permission/token/browser/get_user_app_token_browser.md)、[官方发布 SDK 日历接口模型](https://app.unpkg.com/%40alicloud/dingtalk%402.2.35/files/src/calendar_1_0/client.ts)、[官方发布 SDK 令牌接口模型](https://app.unpkg.com/%40alicloud/dingtalk%402.2.35/files/src/oauth2_1_0/client.ts)。

## 企业微信与腾讯会议 CalDAV 增量

两平台的官方日历同步账号已接入 Cordis 插件，复用 ConnectionsService、加密凭据、原生「日程」项目和共享会议会话。企业微信应用 API 的日历范围受应用创建边界限制；本实现使用用户明确提供的专用同步账号和密码，读取供应商授权给该账号的日历。账号和密码表单、选择日历、更新密码与断开均由插件呈现，没有新建平台专属会话或替换全局导航。

服务固定为 `https://caldav.wecom.work` 和 `https://cal.meeting.tencent.com`。从标准 `/.well-known/caldav` 入口发现 DAV 主体与日历根，所有重定向与返回链接保持同源，只发送 PROPFIND/REPORT。匿名公开入口检查观察到腾讯会议返回 301 到 `/caldav/`、企业微信返回带 Basic 挑战的 401；原先根路径分别返回 404/403，已据此修正实现。没有携带真实密码、访问真实日历或进行错误密码尝试；公开响应只证明入口存在。

主体以授权服务返回的 DAV principal 绑定，续期同时核验同步用户名及主体，不按用户名创建或合并 KeeCo 人的账号。重复连接和更新密码保留连接 ID；HTTP 401 明确要求更换专用密码，503 等暂时错误保留授权。断开立即停止 KeeCo 后续读取，更新凭据失败不覆盖旧凭据。每次后续 HTTP 请求和结果应用前复查账号/操作授权。

按完整窗口读取服务端展开的 iCalendar 实例，固定版本 `ical.js` 解析；UID 与 RECURRENCE-ID 的外部元组保持改期前后的原生日程、提醒和会议会话关联。全天保存日期，明确取消保留历史会话，缺失不冒充取消。服务未展开循环、浮动时间、无有效结束时间、部分 DAV 错误、重复资源或实例、跨域 URL、DTD/实体和超限响应均拒绝提交旧快照的替换。当前仍需真实数据验证服务端展开和时区兼容性，不能将标准协议测试等同于两平台真实日程验收。

验证结果：后端 8 文件 70 项测试，前端 6 文件 21 项测试通过；服务端构建、客户端及工具类型检查、相关 ESLint 通过。新增 CalDAV 15 项后端测试涵盖两平台加密连接与完整同步、全天、循环改期/取消保留关联、重复连接序列化、密码更新及主体变化拒绝、暂时错误/401/撤销/账号切换、空窗口恢复、后续授权复查、失败快照保留与协议输入边界。前端 3 项覆盖两平台选择同步、原连接更新密码及错误后的密码清除。

修正标准发现入口后完整重跑隔离浏览器，`passed=true`、`cleaned=true`、`errors=[]`。真实插件、加密 SQLite、API、原生项目和共享会话参与；供应商响应由 `tests/fixtures/agenda-caldav.ts` 明确替代。验证两平台表单、更新密码不换连接、选择/同步、创建项目内会议会话及取消后撤回提醒并保留关联。已查看 `wecom-calendar.png`、`tencent-meeting-calendar.png`，390px 弹窗完整，文字操作简洁。独立数据库、附件、cookie 和密钥均隔离，结束后清理，未改写日常数据。

所有六个平台现在都有读取适配入口，但仍未完成真实供应商授权/数据验证，钉钉共享/订阅日历也未补齐。Windows 日历、跨应用通知读取、跨来源关联及实际安装包的提醒/入会/系统音频录制/转写/分析完整流程仍需推进；原目标保持进行中。

依据：[企业微信日程同步说明](https://open.work.weixin.qq.com/help2/pc/18890?person_id=1)、[腾讯会议同步日历说明](https://meeting.tencent.com/support/topic/393/index.html)、[企业微信应用 API 范围](https://cloud.tencent.com/document/product/1301/88712)、[RFC 6764 服务发现](https://datatracker.ietf.org/doc/html/rfc6764)、[RFC 4791](https://datatracker.ietf.org/doc/html/rfc4791)、[ical.js](https://kewisch.github.io/ical.js/api/)。

## 日程到共享会议产物的贯通验收

新增 `personal-local-asr.mjs --intelligence --agenda`。本轮以当前工作区构建的 API、桌面和独立临时前端运行；未更改日常服务配置。隔离 Electron 使用真实提醒控制器、插件页面、原生日程项目、共享会议组件、录音/转写管线、模型网关和附件 API。操作系统通知显示与点击、外部会议应用打开明确替代，仅允许固定测试 URL；合成麦克风 WAV 与 ASR/模型协议替身提供可重复输入。

完整重跑报告 `.local/meeting-agenda-live/report.json` 为 `passed=true`、`cleaned=true`，19 项检查通过。通知点击进入插件卡片，卡片创建原生「日程」项目下唯一共享会议会话；首次打开应用故意失败，零 PCM、无音频/转写绑定到失败采集；重试后正常录音。持续聊天、实时整理、暂停/继续、结束尾句、最终纪要、音频回放及原文附近定位、导出和刷新恢复均通过。最终保存 4 段原文、2 段可解码录音，整理 `finalized=true`；刷新后日程事件仍绑定原会话，项目仍只有该会话，宿主打开请求仍为两次（失败和重试）。已查看 840px 结果截图，项目导航与工作区会议记录保持共享布局。

首次运行在既有验收假设 `captureIds[0]` 必有录音处失败：打开应用失败时后端已预留采集 ID，但实际音频和原文正确属于后续成功采集。脚本改为按首段真实音频的权威采集 ID 校验，并追加失败采集无音频/原文断言；首轮报告保留为 `first-attempt-capture-assertion.json`。这是验收假设修正，没有删除失败采集或重写数据。客户端类型检查另外发现 CalDAV UI 测试使用 Testing Library 不支持的 `exact` 选项，去除后类型检查及该文件 3 项测试通过；相关 ESLint 通过。

此结果不包含真实系统通知投递/权限、实际会议应用入会、物理麦克风或系统声音、真实供应商授权及转写/模型质量，也不是 DMG/EXE 安装验收。临时 SQLite、附件、cookie/profile 和钥匙串身份已清理；原目标继续进行。

## 钉钉共享与订阅日历增量

补齐个人授权下的日历发现与选择读取。官方文档明确列表接口的 `userId` 参数实际是目标 unionId，支持个人令牌；实现只使用此前由 `/contact/users/me` 验证并加密保存的 unionId，不接收调用者提供的目标用户。公开 API Explorer 的 `ListCalendars` 元数据返回 scope `Calendar.Event.Read`，沿用原有只读授权。日历列表中的主日历继续映射为既有 `primary` 别名，共享和订阅日历使用原协议 ID；不更换原生日程和会话 ID。

只展示详情可读日历（reader/writer/owner，及官方响应示例的 VIEW_DETAIL），闲忙、仅标题和未知权限不用于读取会议内容。每次同步先复查日历可见性和详情权限，再请求该日历的展开视图；身份授权在请求间持续校验。列表为空不虚构主日历，重复 ID、路径注入、超过 128 本日历或无效响应拒绝继续读取；读取失败保留已有快照。按官方视图上限将每页 250 改为 100，并接受 `nextToken: null` 终页，修复先前仅以夹具验证而遗漏的协议兼容问题。

后端钉钉 20 项及原生日程集成 1 项测试通过，覆盖主日历别名兼容、真实列表形状、共享/订阅日历独立同步、同名外部实例不跨来源覆盖、取消保留会话、权限降级、未知/重复/超限列表、分页终止、路径拒绝和发现后撤销权限不再发事件请求。共享日历弹窗 7 项测试、服务端构建、客户端及工具类型检查、相关 ESLint 通过。

完整隔离浏览器报告 `.local/meeting-agenda-acceptance/report.json` 为 `passed=true`、`cleaned=true`、`errors=[]`。供应商 HTTP 仍为明确夹具，真实插件/API/加密 SQLite、原生项目和共享会话运行；浏览器选择钉钉共享日历创建会议、随后取消并保留关联，验证主日历和订阅日历可选择、闲忙日历不显示。已查看 `dingtalk-calendar.png`，390px 弹窗显示三本日历且无横向溢出。未使用真实钉钉凭据或访问用户日历，真实许可与数据、安装包通知和入会录音验收仍待完成。

官方依据：[查询日历](https://open.dingtalk.com/document/orgapp/query-a-calendar)、[查询日程视图](https://open.dingtalk.com/document/orgapp/query-schedule-view)、[API Explorer](https://open-dev.dingtalk.com/apiExplorer#/?devType=personal&api=calendar_1.0%23ListCalendars)。公开文档的页面壳没有正文，本轮从该页面脚本引用的官方 `icms-document.oss-cn-beijing.aliyuncs.com/zh-CN/dingtalk/orgapp/topics/` 正文读取，并核对 Explorer 公共元数据；未登录或调用业务日历端点。

## 完全匹配的多来源会议关联

新增插件内部共用的派生分组逻辑，供前端卡片、后端会议交接和提醒使用。只关联不同可用来源中标题、完整会议链接、明确起止时间全部一致的记录；同来源不同实例、未知时间、全天、取消/缺失、不同已有会话均分开。分组键不持久化为实体 ID，不改写任何来源记录的主键、外部引用、修订或取消状态。前端显示来源并列的一张卡片，后端在账号协调锁内重新校验请求日程及代表日程，优先选择已有会话；只有代表日程持有真实会议绑定。

匹配组只提交一个提醒，宿主确认或已有同内容回执后，将该回执用于组内副本，避免晚到副本及代表来源停用时重复弹窗。延后提醒作用于当前组，晚到副本遵循现存延后时间；内容变化后重新分组。来源取消或失效不传播为其他来源取消，也不让其他来源绕过失效来源继续使用其绑定；历史会话保留。打开的通知卡片保持用户最初选择的日程引用，刷新后该来源改期会跟随新时间，避免仍指向旧代表记录。

验证：后端 9 文件 91 项回归通过（包含六平台读取、系统日历、提醒与原生日程集成），前端 2 文件 9 项通过；服务端构建、客户端及工具类型检查、相关 ESLint 通过。新增检查覆盖并发交接只建一个会话、不同账号不可见、原始 ID/取消独立、晚到副本不重复提醒、延后与来源停用、冲突字段和不同历史不折叠，以及打开卡片期间改期的正确引用。

完整隔离浏览器报告 `.local/meeting-agenda-acceptance/report.json` 为 `passed=true`、`cleaned=true`、`errors=[]`。实际插件、API、SQLite 和原生项目/会话完成双来源创建、任一引用打开同一会话、单张卡片、单次提醒、延后和改期分开；已查看 390px `cross-source.png`，来源并列且操作完整。首次运行因验收脚本使用不存在的中文关闭按钮选择器超时，改为返回日程页后完整重跑；失败报告保留为 `cross-source-first-attempt.json`。日常数据未参与，隔离资源已清理。

这只是明确字段一致的关联，不能证明不同短链接、标题变体或未知时间通知属于同一场会议。真实供应商数据、操作系统通知采集/投递、实际会议应用与系统音频录制仍未完成验收，整体目标保持进行中。

## 当前工作区打包宿主与真实通知回执

旧 beta.7 包缺少日历权限声明，不作为本功能验收包。从当前工作区（含未提交改动）完成服务端／客户端构建及 macOS arm64 独立本地打包，版本 `0.1.0-dev.agenda`，位于 `.local/meeting-agenda-native-package/release/`；未上传、发布或替换日常开发环境。包内后端／Node 与 staging 摘要校验通过，日历辅助程序完成编译并由 afterPack 核对实际封装内容。此包为 ad-hoc 签名，未公证，未完成 DMG 安装验收。

新增 `scripts/acceptance/meeting-agenda-native.mjs`，使用真实打包 Electron／后端／Cordis 定时器／原生通知及日历辅助程序，未替换 Notification 或伪造 click。实测报告 `.local/meeting-agenda-native-acceptance/report.json`：`nativeNotificationAcknowledged=true`、`nativeClickOpenedCard=false`、`passed=false`、`cleaned=true`、`errors=[]`。插件收到并持久化真实 OS show 回执，但 60 秒内未观察到系统通知点击打开卡片，不能推断横幅可见或点击链路通过。CUA 观察到了独立应用和原生「日程」项目，未确认目标通知横幅。

日历辅助程序经私有宿主通道返回 `not-determined`，没有发起授权或读取真实事件；宿主报告 `systemAudioCapture=true` 仅证明打包能力声明，不代表实际采集。临时 SQLite、附件、配置、浏览器 profile、后端及对应钥匙串身份已清理。验收脚本 ESLint 通过。真实入会仍需要可控测试会议与提供方授权；已向用户询问优先测试的平台／会议链接，未要求在聊天中提交凭据。目标保持进行中。

### 系统通知设置与第二次真实尝试

通过 macOS 系统设置 UI 观察到两个同名 KeeCo 通知条目；带产品图标的条目为关闭，另一个条目为开启。临时开启产品图标条目后，使用同一包运行新一轮独立数据验收，报告保存在 `.local/meeting-agenda-native-click-acceptance/report.json`，保留上一轮报告。结果仍为真实 `show` 回执成功、未观察到点击打开卡片，`passed=false`、`cleaned=true`、`errors=[]`。结束后已通过 UI 恢复原有关闭状态并确认，无全局通知设置变更。

系统设置同时显示“当镜像或共享屏幕时：关闭通知”，但未验证其是否是本次横幅未见的决定性原因。自动化读取通知中心只获得天气小组件窗口，访问系统菜单组件超时；工具不支持 Fn 修饰键，不能以脚本 emit click 代替真实点击。已请用户操作系统通知中心。按 [Apple 快捷键说明](https://support.apple.com/en-us/102650)，可点击菜单栏时钟或按 Fn–N 打开通知中心。当前 60 秒窗口已结束，后续需在用户可操作桌面时重新运行隔离验收；不能把过期 handoff 文件当作仍在运行的进程。

本次证据进一步确认：原生 `show` 回执不证明横幅可见，契约注释已明确这一边界。真实通知点击、日历授权、各提供方账号许可与可控会议的入会录音／分析仍缺少实际证据，等待用户提供测试会议和完成相应系统／提供方授权；未从第三方应用中读取私有凭据。

## 真实环境验收阻塞核验

再次读取当前报告并检查 PID：两次原生验收的后端 24845、29195 均已退出，临时数据均已清理，没有仍在运行的验收可以继续等待。隔离插件验收 14 项和录制分析链路 19 项通过，仍分别包含明确的供应商／媒体替身；不能将其提升为真实六平台或会议验收。两次原生尝试均只有 show 回执成功，真实点击为 false，系统日历为 not-determined。

| 用户要求 | 当前权威证据 | 尚缺证据 |
| --- | --- | --- |
| Cordis 插件提供页面，统一归属日程项目 | 插件 service/client、隔离 API/浏览器报告 | 真实来源接入后的使用验收 |
| 六平台日程读取与会议信息识别 | 六个供应商适配及显式协议夹具验收 | 每个平台实际授权、返回数据、循环变化与撤销 |
| 电脑系统日历 | 打包辅助程序经真实宿主返回权限状态 | 用户授权、所选日历的实际读取 |
| 系统通知到会议卡片 | 真实 show 回执；替身点击链路通过 | 真实通知点击打开卡片 |
| 加入会议并录制分析 | 隔离共享会话／真实录音编码，合成输入与协议替身通过 | 可控会议、真实应用入会、系统声音／麦克风、真实转写分析 |

同一真实环境条件在连续三轮工作中仍未具备：用户尚未提供可控测试会议或完成系统／提供方授权与通知点击。前两轮完成了打包、真实回执和系统设置诊断，本轮复核后已无可以替代这些条件的验证。任务标记 blocked，完整目标保留，不能标记完成；收到用户输入后再启动新的隔离验收，不重复伪造供应商响应或 click 事件来消除阻塞。

## 连接自动化：集中发现、授权返回与批量接入

按用户反馈补充原生系统日历及六平台现有日历连接的统一发现服务。插件前端以页面顶部唯一「自动发现日历」入口展示发现结果，不需要重新填已有连接的凭据；新授权成功后自动回到发现界面。批量接入最多 32 本，保留来源 ID，后台立即发起首次同步并继续沿用持久来源及 Cordis 定时任务。旧来源停用不默认恢复，已添加来源不重复配置，部分失败保留其他成功项并明确显示。

后端 4 文件 28 项通过，覆盖发现权限、提供方部分失败、不请求隐式 OS 授权、账号失效、重复批量请求、部分连接失败、自动首次同步与停用后不再同步；其中原生 API 集成新增命令参数及跨站拒绝检查后单独重跑通过。前端 4 文件 19 项通过，包含勾选与部分失败，以及 OAuth／CalDAV 完成后自动返回集中发现。服务端构建、客户端类型检查和相关 ESLint 通过。全局工具类型检查未通过，失败位于其他工作区内容：coding-agents 图标资源声明及 local-project-folders 测试的 ProjectFileRead.text 类型，未修改这些内容。

完整隔离浏览器报告 `.local/meeting-agenda-acceptance/report.json` 为 `passed=true`、`cleaned=true`、15 项检查、`errors=[]`。新增情景通过真实插件／API／SQLite 从统一发现界面批量接入两本系统日历、重新发现持久来源且无重复，无凭据输入；系统与供应商返回仍是显式夹具。390px 截图 `calendar-discovery.png` 已检查，沿用共享容量弹窗，无横向溢出。首轮浏览器发现自动发现按钮误插到每张会议卡片，修正为顶部唯一入口后完整重跑；失败报告保留 `discovery-first-attempt.json`。

本轮解决发现、复用授权、批量设置和自动同步的操作负担，不代表所有平台首次免配置。KeeCo 产品级 OAuth 应用注册、实际用户同意、真实供应商和会议录音仍待完成；没有复制客户端秘密或引入云端业务资源。


## 用户只完成授权的入口调整

用户确认尚未注册产品级应用，并要求此处只处理网页等授权。已删除普通用户侧 OAuth 应用参数／回调地址表单及应用配置按钮，未配置的平台显示「暂不可用」。已配置平台保留官方授权链接、等待／取消／重新授权，集中发现入口发起的新授权完成后返回日历列表。企业微信／腾讯会议当前没有网页授权实现，已移除同步账号／密码输入；已有 CalDAV 连接仍可选择日历、同步和断开。后端既有账号级配置接口继续服务兼容接入和隔离验收，产品级配置供给尚未实现，不能因隐藏表单声称已经完成产品应用接入。

验证：相关前端 4 文件 20 项通过；客户端类型检查、相关 ESLint、脚本语法及 diff 检查通过。隔离浏览器验收 15 项通过，`.local/meeting-agenda-acceptance/report.json` 为 `passed=true`、`cleaned=true`、`errors=[]`。应用配置和 CalDAV 连接在隔离测试服务中预置，浏览器验证用户无需填写凭据以及既有授权回调／同步／会议绑定流程；检查了飞书连接弹窗截图。没有访问日常数据库，供应商响应与系统日历仍使用明确替身，未完成真实六平台授权验收。

## 产品应用注册与公共客户端路径

按用户继续补齐产品应用的要求，新增 [六平台注册与交付清单](../plans/2026-10-22-calendar-product-oauth-onboarding.md)，包含应用类型、只读权限、主体/域名/审核材料、回调及无秘密回传模板。Google/Microsoft 可直接申请公共桌面客户端；飞书需要适用的商店/ISV 资质与保密授权服务，钉钉个人应用还需统一授权套件 SDK 载体。腾讯会议官方会议列表仅允许 OAuth 查询通过 OAuth 创建的有效会议；企业微信目标数据范围尚未核实，不能以网页登录或内部应用替代完整个人日程授权。

Google/Outlook 新增受信产品 Client ID 注入与发布内置公开注册表，注册表当前为空，等待真实登记。配置严格拒绝 Secret 和自定义端点；普通账号无需先保存应用参数，产品管理的配置拒绝用户覆盖。桌面授权/刷新不发送 client_secret，旧 Web 凭据继续兼容；待完成授权使用发起时应用快照，新尝试使用更新后的产品配置。Outlook localhost 别名仅允许精确 GET 回调，其他 API 和 POST 仍拒绝。未更改日常运行配置或读取云端凭据。

依据现行官方文档修正飞书授权域名为 accounts.feishu.cn；钉钉网页登录 scope 改为 openid，Calendar.Event.Read 保持为应用后台 API 权限，不再拼入登录 scope。README 与设计说明同步更新。

验证按变更分组执行：6 个后端回归文件 56 项通过；注册表校验加入后 5 文件 29 项通过；授权中途应用配置变更检查加入后 Google 单文件 7 项通过。最后一项首轮因测试误用了 close 而失败，更正为现有 dispose 生命周期后重跑通过。相关前端 4 文件 19 项通过；服务端构建、客户端类型检查、相关 ESLint 与 diff 检查通过。隔离浏览器 15 项全部通过，报告 passed=true、cleaned=true、errors=[]，临时数据库/附件/cookie 均与日常环境独立。供应商和 OS 响应仍为显式夹具。

尚未实现/部署保密应用授权服务、钉钉个人 SDK 入口、腾讯会议/企业微信 OAuth，尚无真实产品应用 ID，未完成供应商授权/续期/撤销或新安装包验收。当前变化不能标记为六平台产品级接入全部完成，在线 Web 连接也未装配。


## 修复开发桌面系统日历不可用

根因是宿主要求 app.isPackaged 才启用日历，开发启动未编译原生辅助程序、未配置 Electron 日历用途声明。现已让开发宿主使用工作区 dist/native 辅助程序，scripts/dev.ts 在启动前按源码/架构摘要编译并监听变化；签名检查后仅更新未封装 Electron plist，不重签或改动钥匙串身份。安装包路径保留，未添加第三方凭据或云端资源。

服务端构建、相关 ESLint、3 文件 41 项测试通过。新增真实开发宿主隔离验收，.local/meeting-agenda-dev-calendar/report.json 为 passed=true、cleaned=true、errors=[]；实际 EventKit 程序返回 not-determined，后端发现返回 system-calendar / authorize。没有请求系统许可、读取真实日历或创建测试日程；临时数据库/附件/profile/钥匙串条目已清理。

已正常终止旧 scripts/dev.ts 子进程，由既有 launchd 服务重启最新监督进程；桌面与后端 cwd 为当前工作区，8080 页面包含 /@vite/client，实际 API 返回认证边界，开发 Electron 包含日历用途声明。系统日历仍需用户点击授权；第三方平台仍等待产品注册及对应接入。
