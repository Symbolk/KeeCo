# 日程与会议发现插件

受信内置 Cordis 插件 `keeco-meeting-agenda`，固定版本 `0.1.0`。目标是汇聚飞书、腾讯会议、企业微信、钉钉、Outlook 和 Google 的日程与通知，将会议卡片交接给既有会议插件。目标尚未全部完成。

## 已有实现

- 服务入口 `index.ts` 提供 `meetingAgenda`，由个人本地组合根装配；SQLite 适配以权威 accountId 隔离来源和日程。卸载后旧服务引用拒绝调用。
- `client/index.tsx` 创建独立 Cordis UI 生命周期；页面、来源管理、邀请表单、提醒卡片、入会确认、导航贡献和样式全部属于本插件。宿主提供项目视图的通用贡献槽及共享会议控制挂载点。`/session/agenda` 打开后端绑定的原生「日程」项目，项目已有后隐藏重复发现入口；项目/会话导航保留。在线未装配插件时隐藏日程入口。
- 当前可添加带平台标签的手动来源、整理邀请、提取受限 HTTPS 入会链接、按外部实例编号更新、取消或改期、延后提醒、停用来源。多个入会链接不擅自选择，未知时间不推断为通知时间。
- 来源和日程实体由后端 `newEntityId()` 分配；外部编号仅作该来源内的更新依据。修订按带时区的时间比较，旧更新不能覆盖新状态；周期会议实例保持独立。
- HTTP 只允许手动证据，不能通过请求伪装成原生通知或授权连接。macOS 系统日历采集经受信宿主的 EventKit 辅助程序实现；前端不能自行提交日历证据。其他平台自动采集仍待接入。
- 加入前复查账号、来源、取消和结束状态以及链接白名单。通过受信 `meeting-port.ts` 调用原生项目/会话服务，创建与项目关联使用同一事务；先持久预留会话 UUID，再创建并标记 ready。账号、归档、会话成员及项目关联每次复查。重试/重启复用项目与会话，不按展示名关联。

- 卡片直接进入共享会议会话，线下无链接日程也可创建会话。会话中的插件交接卡片通过私有宿主控制通道请求 `meeting.open`，宿主再次验证 HTTPS 域名/路径白名单。收到确认后调用既有会议录制入口；只记录“请求打开”，不能冒充实际入会或录音已开始。共享录音工具提供“系统声音＋麦克风”选择，支持情况由桌面宿主声明；旧宿主、Web 与未声明权限的 macOS 开发宿主仍仅有麦克风。混音、保存与 ASR 使用同一条音轨；缺少系统音轨明确失败，不静默退回麦克风。真实系统回环及外部会议仍待安装环境验收。
- 邀请表单不要求用户填写外部 ID；`create-event` 使用前端非 UUID 请求幂等标记，后端分配事件 ID。自动来源继续按外部实例标识增量更新。

- `reminder-pump.ts` 随 Cordis 插件启停，向受信宿主同步到期提醒；桌面 `agenda-notifications.ts` 负责原生通知句柄和点击事件。原生显示回执按内容摘要持久去重，取消/停用/延后后在下一次 15 秒同步撤回；失联 60 秒关闭旧提醒，失败以 5 分钟间隔重试。收到回执不等于用户已阅读。
- 通知点击经宿主导航到日程项目，插件显示对应会议卡片并重新使用当前数据；不会自动入会或录音。宿主先协商能力，旧版客户端不接收新通知操作。系统提醒发送与第三方通知采集是不同能力，后者尚未实现。

## 仍需实现与验收

飞书、Google 与 Outlook 独立授权/同步的真实供应商验收及增量优化，腾讯会议与企业微信 CalDAV 的真实同步密码、日历内容及服务端循环展开兼容性验收，钉钉主日历、共享及订阅日历的真实授权/数据验收；macOS 系统日历的真实安装授权验收、Windows 系统日历与跨应用通知采集；原生提醒的真实签名安装包验收；跨来源关联的真实数据验证及不同链接/未知时间的证据匹配；来源同步状态、数据保留/删除和历史分页；真实桌面入会、系统音频＋麦克风录制、转写及分析全流程。会话关联和原生启动端口已实现，不能据此宣称真实安装包入会/录制验收通过。平台名称在页面可见不等于已连接，对特定链接的解析测试也不等于真实客户端入会验证。

秘密应走现有受信宿主/凭据服务，不扩展为任意 HTTP 请求、任意本地文件读取或任意协议启动接口。录制接入继续复用会议插件与统一会话，不在本插件另建录音或模型实现。

## 验证

- `npm run build:server`
- `npx vitest run tests/meeting-agenda.test.ts tests/local-meeting-agenda.test.ts tests/desktop-control.test.ts tests/desktop-menu.test.ts`
- `npm run test -w @keeco/client -- app/session/MeetingAgendaPlugin.test.tsx app/session/MeetingAgendaHandoff.test.tsx app/session/ProjectViews.test.tsx app/session/SessionLayout.test.tsx`
- `npm run typecheck -w @keeco/client`
- `node --import tsx scripts/acceptance/meeting-agenda.mjs`

浏览器验收使用独立临时 SQLite、独立附件目录和登录 cookie，临时 Vite 页面挂载原生项目概览与真实插件页面，调用本地原生项目/会话 API；会话导航由测试回调观察，结束清理；报告及截图位于 `.local/meeting-agenda-acceptance/`。不会打开真实外部会议，不调用模型，不写日常数据库。检查 `passed` 和 `cleaned`，不能将其视为系统扫描或录制分析验收。

通知链路验证另包含 `tests/agenda-notifications.test.ts` 和 `app/session/MeetingAgendaFocus.test.tsx`。浏览器验收中的原生显示/点击为显式替身，未证明操作系统真实显示、用户读取或真实会议录音。


## macOS 系统日历

日程来源中的“连接日历”列出 OS 已授权的日历；尚未授权时由用户选择“授权读取日历”再触发系统许可。选择后保留来源 ID，每分钟同步最近一天至未来 30 天，来源停用后停止采集。数据仍归统一账号及原生日程项目，不按系统账号标题推断 Google、Outlook 或企业身份。接入系统日历不代表六个平台的独立接口已接通。

主进程只执行随包构建的只读 EventKit 程序，通过私有宿主通道传递受限状态、列表和不可变分页；不开放路径、脚本、任意 URL 或日历写操作。分页完整且权限复查通过后才写入，跨账号、停用/重启用或插件撤销后的迟到结果拒绝导入。缺失实例标记暂不可用，不冒充供应商取消；恢复时复用同一事件和会话 ID。全天事件不在午夜弹出会议提醒。

macOS 安装包与工作区开发宿主均可提供原生入口；开发流程编译当前工作区辅助程序并补齐未封装 Electron 的日历用途声明，保留原有二进制签名及钥匙串身份。Windows 和未连接桌面宿主的 Web 仍不可用。真实开发宿主隔离验证返回未授权并提供授权入口，未发起许可或读取真实日历。列表最多 128 个日历，每次最多 5000 个实例、辅助进程输出最多 8 MiB，文本保留前 4000 字符；超限明确失败，不把不完整结果当作空日历。真实许可、签名安装包及日历内容仍需验收。

## 飞书独立连接

插件的「日程来源 → 飞书 → 连接飞书」提供显式 OAuth 授权、日历选择及同步，不再向普通用户展示应用配置表单。现有账号级 App ID / App Secret 配置仅保留兼容接入与隔离测试；产品商店应用的秘密托管及 HTTPS 授权服务尚待实现。请求 `calendar:calendar:readonly`、`offline_access`，使用官方 `accounts.feishu.cn` 授权端点；不借用 KeeCo 登录授权，不合并或创建人的账号。

后端生成一次性随机 state 和 PKCE S256，密钥、校验串及授权中间态由共享凭据服务加密。回调固定在受信本机 origin，独立校验状态、有效期及当前账号，无 `/api` 登录豁免；禁止记录回调查询串。连接 ID 在交换前由后端预留，存储中断重试复用同一连接。重新授权仅允许原外部账号及应用，保留连接、来源和日程 ID；断开只撤销 KeeCo 的资源访问，不宣称撤销供应商全部授权。

共享 ConnectionsService 负责账号归属、操作授权、凭据轮换和撤销。服务连接读取与需要额外凭据的设备清单分开，不能跳过设备认证。插件只暴露读取日历和日程两种操作，固定官方 HTTPS 地址且不跟随重定向。选择 primary/shared/resource 且有 reader/writer/owner 权限的日历；循环实例通过 `instance_view` 获取，最近一天至未来 30 天每分钟刷新，不把母事件当所有实例。此版本没有供应商增量游标；每窗口保守限制少于 1000 个实例，超限、响应超过 2 MiB、无效数据或分页异常均失败并保留上次快照。缺失不推断取消，全天不发会议提醒。

代码与隔离供应商响应可验证链路；真实飞书应用发布/权限、回调登记与本机浏览器授权、真实循环例外/取消数据和令牌刷新仍需供应商环境验收。其余平台不能因本路径完成而标记已接通。

## Google 日历连接

「日程来源 → Google 日历 → 连接 Google」复用插件授权、选择、同步和断开流程。产品采用 Google **Desktop app** 公开 Client ID，由受信产品配置提供，用户无需填写应用参数；使用系统浏览器、PKCE 和动态 IPv4 loopback 回调，不分发产品 Secret。真实产品 ID 尚未注册。旧 Web 客户端凭据仍可解析用于既有连接，不能据此要求新用户配置。

请求 `openid`、`email` 和 `https://www.googleapis.com/auth/calendar.readonly`，同时要求离线访问与显式同意。Google 用户标识由固定官方 UserInfo 端点核实，只用于连接的外部主体，不按邮箱合并 KeeCo 账号。state、PKCE、加密存储、连接预留与恢复、插件卸载、账号变化及重新授权限制和飞书共用；provider 独立的凭据记录及回调防止跨平台混用授权状态。

适配 `calendarList.list` 和 `events.list`。列表/事件最多 100 页，最多 1000 个日历、5000 个事件/取消记录，每页响应最多 2 MiB；空页仍跟随 `nextPageToken`，重复游标或重复实例拒绝应用。读取窗口展开重复会议并包含删除记录；只剩 ID 的取消记录更新已存在日程，不虚构未知会议的标题或时间。完整快照之后才更新缺失状态，失败保留原快照。全天日期独立保存，结束日期按排他边界展示；日期不会随查看时区漂移。

刷新响应未再次返回 refresh token 时保留原令牌；明确 `invalid_grant` 标记过期，暂时网络错误保留连接供下次重试。同一 Google 外部账号重新授权保留连接及日程/会话 ID；断开撤销 KeeCo 本地连接，后续读取与提醒资格被拒绝，不宣称撤销该 Google 应用的全部远端授权。当前是时间窗口分页快照，没有持久 `syncToken` 增量协议。

真实控制台配置、用户同意、应用验证/测试用户状态、Google 网络访问、供应商循环例外和刷新/撤销仍须实际账号验收；测试使用明确的 HTTP 响应替身，没有访问真实 Google 数据。

## Outlook 日历连接

「日程来源 → Outlook → 连接 Outlook」使用同一插件弹窗、加密凭据与账号授权流程。产品采用支持个人及组织账号的 Entra **Mobile and desktop applications** 公共客户端，由受信产品配置提供 Client ID，无需产品 Secret。回调登记 `http://localhost/integrations/meeting-agenda/outlook/callback`，运行时端口由宿主提供；localhost 只放行该 GET 回调，不成为其他 UI/API 的入口。旧 Web 客户端凭据保持兼容。当前限 Microsoft 全球公共云，不支持 IPv6 回调、中国世纪互联或政府云；真实产品 ID 尚未注册。

仅请求 `openid profile offline_access https://graph.microsoft.com/Calendars.Read`。日历正文用于识别会议链接，因此使用 `Calendars.Read`，没有申请写入权限。固定 Microsoft UserInfo 服务核实外部主体，不读取不透明令牌内容，也不按邮箱创建或合并 KeeCo 账号。刷新响应返回新 refresh token 时由共享凭据服务加密替换；省略时保留原令牌。暂时失败保留连接，`invalid_grant`、`interaction_required` 或 `consent_required` 要求重新授权。断开仅撤销 KeeCo 侧连接。

使用 `/me/calendars` 和所选日历的 `calendarView` 读取最近一天至未来 30 天的循环实例与例外。每页携带 `IdType="ImmutableId"`，避免普通 Outlook 事件 ID 因移动而变化；外部 ID 仍按来源隔离。分页链接保持不透明，但限定同一官方域、路径和查询范围，拒绝跨账号、跨日历和异常查询。上限为 100 页、1000 个日历、5000 条记录及单响应 2 MiB；读取操作最多 60 秒。失败不覆盖原快照，窗口缺失不冒充取消；明确取消记录保留原生会议会话并撤回提醒。

普通事件转换为 UTC。全天事件另按 `originalStartTimeZone` 读取同一实例，并确认 `changeKey` 未变、边界为当地零点，再保存排他结束日期；无法确认时整次同步失败，避免日期错移。识别 Teams 旧版及新版 `/meet/<meeting_id>` HTTPS 链接，仍由宿主检查打开边界，打开回执不代表实际入会。

当前已做显式 HTTP 替身及隔离应用验收；真实应用登记、组织同意策略、Microsoft 邮箱、共享日历权限、循环取消/移动和真实刷新行为仍待实际账号验证。未实现 Graph delta 或远端 webhook。

协议依据：[授权码与刷新](https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-auth-code-flow)、[本机回调限制](https://learn.microsoft.com/en-us/entra/identity-platform/reply-url)、[UserInfo](https://learn.microsoft.com/en-us/entra/identity-platform/userinfo)、[calendarView](https://learn.microsoft.com/en-us/graph/api/user-list-calendarview?view=graph-rest-1.0)、[稳定事件 ID](https://learn.microsoft.com/en-us/graph/outlook-immutable-id)、[新版 Teams 链接](https://techcommunity.microsoft.com/blog/publicsectorblog/march-2025---microsoft-365-us-public-sector-roadmap-newsletter/4394967)。

## 多来源关联

标题、完整会议链接、起止时间完全一致的可用记录显示为一张卡片，来源并列；后端优先打开其中已有的原生会议会话。各来源日程 ID、修订及取消状态保持独立，其他来源的记录不复制会话绑定。改期、链接变化、来源停用/授权失效后重新拆分；同一来源的不同实例、全天、时间未知和已有不同会话的记录不自动归组。历史记录始终保留在日程项目。

同一匹配组只发送一次原生提醒，并共享已确认的显示回执与延后提醒时间。新到的相同副本不会绕过延后设置；收到新内容或重新到达延后时间才重新提醒。此能力只处理明确字段一致的记录，不推断不同短链接、标题变体或未知时间的通知必属同一场会议。

## 钉钉日历连接

「日程来源 → 钉钉 → 连接钉钉」复用插件弹窗、原生日程项目与共享会议会话。用服务端已核验的 unionId 查询个人令牌可见日历，提供主日历、共享及订阅日历中具备详情读取权限的项目。只可查看闲忙或标题的日历不作为会议内容来源。主日历沿用 `primary` 协议别名，已有来源和会议会话无需重新建立；其他日历保留供应商日历 ID。读取范围取决于用户授权，不宣称已扫描全部客户端私有日程。

现有账号级应用配置仅供兼容与隔离验收，不向普通用户展示。网页登录端点为 `https://login.dingtalk.com/oauth2/auth`，登录 scope 为 `openid`；`Calendar.Event.Read` 在应用后台申请，不拼入登录 scope。回调参数是 `authCode`，令牌交换使用 JSON 与 `grantType`。该流程未声明 PKCE；一次性 state、固定回调、账号绑定、有效期和加密状态继续生效。第三方个人应用文档另要求统一授权套件 SDK，本适配尚不能代表个人应用产品授权完成；需要注册合适类型、实现 SDK 入口及服务端秘密托管。

通过固定 `/v1.0/contact/users/me` 校验外部 openId、unionId，两者都不成为 KeeCo 账号 ID。令牌响应未提供已授予 scope 清单，因此安装连接前还会实际只读探测主日历；只收到身份令牌不视为已有日历权限。刷新响应省略 refreshToken 时保留原值，返回新值时由共享凭据服务加密替换；暂时失败不冒充撤销，明确 HTTP 401 则要求重新授权。未知供应商错误保留为读取失败，不猜测其含义。

日历通过 `/v1.0/calendar/users/{unionId}/calendars` 列举；每次读取先复核所选日历仍可读取详情，再通过同一已验证用户下的 `/calendars/{calendarId}/eventsview` 展开循环实例并逐页读取。日历列表上限 128，事件每页最多 100，读取上限 100 页、5000 条事件/取消记录、单响应 2 MiB、单次连接操作 60 秒；支持 `nextToken: null` 终页。循环实例外部引用使用序列 ID 与原始发生时间的元组，避免虚拟实例落地或改期后换掉 KeeCo 事件/会话；单次日程使用事件引用。元组只是外部协议引用，KeeCo 实体仍由后端分配 UUID v7。缺少原始发生时间、未知状态、重复实例、分页循环或后续页失败不提交快照。日历缺失、权限降级、重复/无效列表同样保留旧快照并报告同步失败。

全天日程保存独立日期及排他结束日；明确取消只更新该来源既有事件并保留会议会话，未知取消不构造实体。窗口缺失仍只表示缺失，不冒充供应商取消。此路径不读取钉钉客户端私有缓存、凭据或通知数据库，也不转为应用身份读取他人数据。

列表及视图依据：[查询日历](https://open.dingtalk.com/document/orgapp/query-a-calendar)、[查询日程视图](https://open.dingtalk.com/document/orgapp/query-schedule-view)、[日历列表 API Explorer](https://open-dev.dingtalk.com/apiExplorer#/?devType=personal&api=calendar_1.0%23ListCalendars)。API Explorer 元数据确认列表同样使用 `Calendar.Event.Read`；未请求新增写权限。

依据：[钉钉官方个人委托授权流程源码](https://github.com/open-dingtalk/developerpedia/blob/main/docs/develop/permission/token/browser/get_user_app_token_browser.md)、[官方 SDK 日历接口](https://app.unpkg.com/%40alicloud/dingtalk%402.2.35/files/src/calendar_1_0/client.ts)、[官方 SDK 令牌模型](https://app.unpkg.com/%40alicloud/dingtalk%402.2.35/files/src/oauth2_1_0/client.ts)、[官方 Workspace CLI 日历概念](https://github.com/DingTalk-Real-AI/dingtalk-workspace-cli/blob/main/skills/multi/dingtalk-calendar/references/calendar.md)。这里只使用协议说明，没有安装、调用该 CLI 或读取其登录状态。

## 企业微信与腾讯会议 CalDAV

已有连接由 ConnectionsService 加密保存专用同步密码并继续提供读取、日历选择与断开。普通用户侧已移除同步账号/密码输入，不再将手动填写作为产品新用户接入方案。腾讯会议第三方 OAuth 的现有会议列表有数据范围限制，企业微信的目标日程权限尚待平台确认；两者产品网页授权未完成。不会读取其他客户端私有凭据，也不改变统一账号 ID。

后端仅访问固定 HTTPS 服务 `caldav.wecom.work` 和 `cal.meeting.tencent.com`，从 `/.well-known/caldav` 发现入口，再读取 `current-user-principal`、`calendar-home-set` 和可读 VEVENT 日历。仅有 PROPFIND/REPORT 只读操作；重定向及服务器返回的链接限定同一来源，不向任意域名发送凭据。界面不要求填写服务器 URL。更新密码验证原同步用户名和 DAV 主体，保留连接、来源、日程及会议会话关联；重复连接同账号也复用原连接。断开是 KeeCo 本地撤销，不冒充删除供应商账号或撤销所有外部授权。

读取所选日历最近一天及未来 30 天，要求服务端按 RFC 4791 展开循环日程。用 UID 与 RECURRENCE-ID 的协议元组区分实例，改期不重建 KeeCo 实体；全天保存原始日期与排他结束日期。STATUS:CANCELLED 撤回已有事件提醒并保留会话；窗口缺失只标记暂不可用。未展开的 RRULE/RDATE、浮动时间、缺少有效结束时间或未知状态明确报错，不能凭本机时区猜测实际会议时间。UTC 和全天日期已验证，其他实际服务器时间表达仍待真实数据确认。

每次操作最多 60 秒，单 HTTP 请求 15 秒，最多 3 次同源跳转、16 个日历根、128 个日历、5000 个实例，响应最多 8 MiB、单个 iCalendar 资源最多 2 MiB。XML 按命名空间解析，拒绝 DTD/实体声明、异常深度、部分失败、重复资源和跨域地址。iCalendar 由固定版本 `ical.js` 解析，不执行提醒动作，不下载附件或远端时区文件。每次后续 HTTP 请求前及写入前复查授权，取消或来源变化不能被迟到结果覆盖。

匿名只读入口检查：腾讯会议 `/.well-known/caldav` 返回 301 指向 `/caldav/`，企业微信同入口返回 Basic 认证的 401。该检查证明公开服务入口响应，不证明凭据有效或用户日程已接通。供应商数据仍只做显式 HTTP 替身及隔离应用验收，真实专用密码、完整日历范围、循环例外/删除和真实入会录制待验收。

依据：[企业微信日程同步说明](https://open.work.weixin.qq.com/help2/pc/18890?person_id=1)、[腾讯会议同步日历说明](https://meeting.tencent.com/support/topic/393/index.html)、[企业微信应用日程 API 范围](https://cloud.tencent.com/document/product/1301/88712)、[RFC 6764 服务发现](https://datatracker.ietf.org/doc/html/rfc6764)、[RFC 4791 日历读取与循环展开](https://datatracker.ietf.org/doc/html/rfc4791)、[ical.js 官方文档](https://kewisch.github.io/ical.js/api/)。

## 自动发现与批量连接

页面顶部「自动发现日历」集中读取系统日历和六平台已授权连接的日历列表，无需重复填写已有账号的凭据。选择多本后统一接入并立即开始后台同步；插件原有定时器在后续运行和重启后继续同步持久来源。系统授权、第三方登录同意仍由用户明确操作，新授权完成后自动回到统一发现界面。

`discover-calendars` 返回各来源状态及日历元数据，单个平台失败不遮蔽其他来源；`connect-calendars` 每次接收 1–32 个外部日历引用，逐项复查权限、去重并返回结果。部分失败不会声称全部成功。停用过的来源不默认选中，已添加来源保持同一后端 UUID v7。系统日历取决于宿主能力及实际 OS 权限，不代表读取第三方客户端私有缓存。

首次使用且未配置 OAuth 应用的平台仍需要产品应用注册，这一产品级连接准备尚未交付；不能将本入口称为六平台首次免配置登录。普通用户入口已移除应用配置和 CalDAV 同步密码表单；后端原有配置能力仅作为现有接入与隔离验收基础，不代表产品级配置管理已完成。


## 用户授权入口（2026-10-22 补充）

按用户最新要求，日历连接只让用户完成网页或系统授权，不再收集 App ID、Client ID、Secret、回调地址和同步密码。OAuth 平台已配置时提供原有官方授权链接、等待状态、取消和重新授权，成功后返回统一发现列表。未配置时显示「暂不可用」，不展示配置向导。

企业微信与腾讯会议当前只有 CalDAV 适配，没有网页授权实现；新连接显示「网页授权暂不可用」，已有连接的同步、选择和断开继续可用。可复用系统已经接入的日历，但不承诺系统自动拥有这些账号。产品级应用尚未注册，产品配置供给、真实供应商授权及回调验证仍未完成；本次收敛用户入口不能视为这些能力已交付。


## 产品应用注册与分发

完整应用类型、权限、回调、秘密托管及交付模板见 [产品应用注册清单](../../../../../docs/plans/2026-10-22-calendar-product-oauth-onboarding.md)。Google/Outlook 公开 ID 通过 `@keeco/config` 的发布内置注册表与受信部署覆盖注入；注册表当前为空。新账号无需保存应用配置即可发起已配置产品的授权；令牌交换和刷新不需要产品 Secret，既有授权尝试保留其发起时的应用配置。飞书/钉钉的保密产品应用仍待服务端授权路径，不能把本机账号级秘密当作产品分发方案。
