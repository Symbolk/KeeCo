# KeeCo 日历产品应用注册与交付清单

核查日期：2026-10-22。本文用于产品负责人注册、开发接入及验收，不是已上线能力声明。

## 交付目标与当前状态

普通用户只需「选择平台 → 在官方网页或官方客户端同意授权 → 返回 KeeCo」，默认发现可读取的日历，由用户决定同步范围，随后自动同步到原生「日程」项目。页面由插件贡献，会议继续使用共享会话。用户不填写 App ID、Secret、回调地址或日历同步密码。

读取日历、创建 KeeCo 原生日程和会议会话，不需要申请外部平台日历写入权限；以后若要向外部平台发邀请，再单独申请和说明写入权限。连接外部日历不注册、合并或切换 KeeCo 账号。

| 平台 | 应用选择 | 现在可以做什么 | 当前实现与限制 |
| --- | --- | --- | --- |
| Google | Google Cloud 项目 + OAuth Desktop app | 直接注册，申请日历只读权限及公开发布验证 | 公共客户端、产品配置、PKCE、刷新路径已实现；真实注册 ID 和供应商验收未完成 |
| Microsoft / Outlook | Entra 应用，Mobile and desktop applications，支持组织及个人 Microsoft 账号 | 直接注册 | 公共客户端、产品配置、PKCE、localhost 回调、刷新路径已实现；真实注册 ID 和供应商验收未完成 |
| 飞书 | 面向其他租户的商店应用（ISV）；自建应用仅适合内部测试 | 先完成开发者/服务商资质，再创建商店应用 | 现有用户令牌适配可复用；产品密钥托管、服务端授权及商店发布未完成 |
| 钉钉 | 优先第三方个人应用；企业应用另有管理员及组织授权条件 | 确认个人应用申请入口、日历权限、授权套件支持范围，再注册 | 个人应用文档要求统一授权套件 SDK；现有网页登录适配不能视为个人产品接入完成 |
| 腾讯会议 | 第三方 OAuth 应用，按个人用户授权 | 可申请开发者资格；先确认所需会议数据范围再投入接入 | 已有 CalDAV 读取；没有产品 OAuth 连接。官方会议列表接口限制见下文 |
| 企业微信 | 如平台确认支持目标数据范围，再采用服务商第三方应用/套件 | 先确认本人已有、受邀日程的只读接口和授权模式 | 已有 CalDAV 读取；尚未验证可替代其同步密码的完整网页授权方案 |

Google/Microsoft 的这里是桌面客户端通过系统浏览器授权。在线 Web 的服务端回调与部署尚未装配，不能把桌面授权通过当成在线 Web 已通过；以后可在同一产品下另注册 Web 客户端并接入共享账号、连接和插件，不另建业务界面。Microsoft 当前限全球公共云，飞书限中国版飞书，其他云或 Lark 须另验收。

## 一次准备的公共材料

由产品负责人准备一套，经各平台控制台按要求提交：

1. 应用展示名 KeeCo、Logo、产品简介、官网，以及公开可访问的隐私政策、服务条款、撤销授权与删除连接数据说明。
2. 运营主体、营业执照/组织证明、管理员与审核联系人、支持邮箱；具体资质及证件原件直接提交平台，不在聊天、源码或测试夹具留存。
3. 自有域名及 DNS 验证能力。选定授权服务 HTTPS 主机名、测试环境主机名、部署负责人；注册主体和域名归属保持一致。域名必须由团队控制，本文不擅自选定现有服务器或接入云端业务资源。
4. 审核演示与说明：用户授权 → 读取本人可见日历 → 展示日程 → 创建 KeeCo 会议会话 → 断开连接；解释离线刷新、同步范围、存储位置、保留/删除规则。文案必须按实际实现填写，不能提前宣称六平台均可用。
5. 可控测试账号/测试租户和测试日历：包含普通个人账号、非本企业用户、周期事件、受邀会议、取消和改期。仅提供账号类型、测试参与者及可配合时段；密码、验证码由本人在官方界面输入。
6. 秘密管理位置及部署读取方式：密钥管理服务/操作系统密钥库中的条目路径、版本、到期时间和轮换负责人。App Secret、Suite Secret、事件校验 Token/加密密钥均不发到聊天，不写普通配置、前端或桌面安装包。

如同时提供生产及预发布环境，优先分开应用与回调，避免测试授权混入生产；测试版不得使用第三方产品或个人工具的 OAuth 应用冒充 KeeCo。

## Google：直接注册

- 入口：[Google Cloud Console](https://console.cloud.google.com/)。建立 KeeCo 项目，启用 Google Calendar API。
- Google Auth Platform 配置品牌、支持邮箱、受众和数据访问；对公众提供服务选择 External，而非仅本 Workspace 的 Internal。
- 创建 OAuth 客户端，类型 **Desktop app**。本方案不需要产品保密 Secret；若控制台导出的原生客户端文件含同名字段，也不要将其当成安装包能保守的产品秘密。
- 当前请求：`openid`、`email`、`https://www.googleapis.com/auth/calendar.readonly`。不申请 Gmail、Drive 或 Calendar 写权限。
- 授权采用系统浏览器、PKCE S256 和动态 loopback 回调：`http://127.0.0.1:<运行端口>/integrations/meeting-agenda/google/callback`。Desktop 类型不按 Web 类型登记每个用户的端口。
- 先设置测试用户并验证；对公众发布按实际 scope 完成敏感权限审核，提交品牌/域名验证、隐私说明、用途及演示。测试可用不等于已获公开发布资格。
- **交付**：Project ID、OAuth Client ID、客户端类型、受众、已启用 API、权限清单、测试/生产及验证状态、已验证域名。无需提供 Secret。

依据：[桌面 OAuth](https://developers.google.com/identity/protocols/oauth2/native-app)、[敏感权限验证](https://developers.google.com/identity/protocols/oauth2/production-readiness/sensitive-scope-verification)。Workspace 管理员仍可能限制第三方应用。

## Microsoft / Outlook：直接注册

- 入口：[Microsoft Entra 管理中心](https://entra.microsoft.com/)，创建 App registration。
- 账号类型选择 **任何组织目录中的账号和个人 Microsoft 账号**。登记租户是应用所有者，不应把全部用户强制限制在该租户。
- 添加 **Mobile and desktop applications** 平台，公共客户端授权码 + PKCE，不创建客户端 Secret。按控制台的原生客户端要求配置公共客户端选项，不启用密码代填。
- 登记回调：`http://localhost/integrations/meeting-agenda/outlook/callback`。实际请求带本机端口，Microsoft 对 localhost 匹配忽略端口，路径必须一致；不要重复登记仅端口不同的地址。
- Microsoft Graph 选择 **Delegated permissions / Calendars.Read**；授权请求还包含 `openid profile offline_access`。不选择 Application permissions，不申请整个企业邮箱访问、Mail.Read 或 Calendars.ReadWrite。
- 配置发布者信息、域名和适用的发布者验证；个人邮箱与其他组织普通成员均需测试。租户策略可能要求管理员同意，产品必须显示这一真实限制。
- **交付**：Application (client) ID、Directory (tenant) ID（登记归属）、账号类型、平台类型、完整回调、Delegated 权限、发布者/验证状态。无需 Secret；不要把 Object ID 当 Client ID。

依据：[桌面应用注册](https://learn.microsoft.com/en-us/entra/identity-platform/scenario-desktop-app-registration)、[回调规则](https://learn.microsoft.com/en-us/entra/identity-platform/reply-url)、[Calendars.Read](https://learn.microsoft.com/en-us/graph/permissions-reference#calendarsread)。

## 飞书：商店应用及服务端授权

- 入口：[飞书开放平台](https://open.feishu.cn/)。面向外部用户采用商店应用及相应 ISV 资质；仅企业自建应用不能代表所有用户均可直接使用。
- 先核对服务商入驻资格及主体认证，再创建 KeeCo 商店应用；按平台要求完成灰度、审核与发布。是否公开上架与用户可授权范围应以审核结果为准。
- 申请 `calendar:calendar:readonly`，并启用 `offline_access`；基础用户身份接口所需权限按控制台当前映射核对，避免额外申请通讯录、手机号或邮箱读取。
- 当前官方授权端点为 `https://accounts.feishu.cn/open-apis/authen/v1/authorize`；v2 token 交换需要 App Secret，保存在 KeeCo 授权服务端。现有本机保存自有应用的兼容路径不作为产品 Secret 分发方案。
- **交付**：App ID、应用类型、应用所属主体、审核/发布状态、已批准 scope、登记回调及安全域、App Secret 的秘密管理条目。商店安装/卸载及凭据生命周期涉及的事件配置按所选应用要求交付，不能直接忽略撤销；需要事件 Token/加密密钥时同样仅交付条目位置。
- HTTPS 回调见下节，服务尚未部署。不能在每个用户机器上要求重新登记回调。

依据：[获取授权码](https://open.feishu.cn/document/authentication-management/access-token/obtain-oauth-code)、[网页授权接入](https://open.feishu.cn/document/common-capabilities/sso/web-application-end-user-consent/guide)、[服务商入驻](https://open.feishu.cn/document/isv-guides/publish-your-app/step1-complete-the-entry)、[商店应用发布](https://open.feishu.cn/document/isv-guides/publish-your-app/step7-publish-the-store-application)。

## 钉钉：优先个人应用，确认授权载体

- 入口：[钉钉开放平台](https://open.dingtalk.com/)。申请面向外部用户的第三方个人应用，并确认当前主体能申请该类型及其日历接口。企业内部应用只用于内部测试；第三方企业应用需另明确管理员授权与用户范围。
- 个人应用文档使用 **统一授权套件 SDK** 取得用户 authCode；须确认可发布的 H5/小程序载体、支持的钉钉客户端版本及外部浏览器到客户端的进入方式，不能把已有网页登录按钮当成这条路径已完成。
- 申请 API 权限 `Calendar.Event.Read`，身份查询按需申请 `Contact.User.Read`；不需要手机号等字段权限。最终以所选应用类型的控制台授权清单及实际返回为准。
- 普通网页 OAuth 文档的 scope 是 `openid`（组织场景可为 `openid corpid`）；`Calendar.Event.Read` 是接口权限，不应直接拼入该登录 scope。个人 SDK 的 `rpcScope` 与普通网页登录 scope 也不是同一参数。
- **交付**：AppId（若选企业类型，按其实际 AppKey/SuiteKey 字段提供并标注类型）、应用类型、主体、API 权限、授权套件载体/安全域/发布入口、审核/发布状态、AppSecret/SuiteSecret 的秘密管理条目。不要只注册机器人。
- 若平台不开放所需个人日历权限，提供平台回复及可用替代应用类型，再决定组织版范围；不能承诺无组织授权条件的个人闭环。

依据：[个人应用接入流程](https://open.dingtalk.com/document/personalapp/access-process)、[统一授权套件 SDK](https://open.dingtalk.com/document/personalapp/unified-licensing-suite-sdk)、[网页身份授权](https://open.dingtalk.com/document/isvapp/obtain-identity-credentials)、[日历查询](https://open.dingtalk.com/document/orgapp/query-a-calendar)。

## 腾讯会议：第三方 OAuth 可以申请，但先确认数据范围

- 入口：[腾讯会议开放平台](https://meeting.tencent.com/)。申请开发者资格及第三方 OAuth 应用，选择个人用户授权场景；内部应用 AK/SK 不能替代面向外部用户的授权。
- 按接口申请「查看您的会议」及必要的基础身份权限；KeeCo 本地录音不因此申请云录制、历史录制文件或会议写权限。
- **关键限制**：官方「查询用户的会议列表」明确 OAuth 只能查询通过 OAuth 鉴权创建的有效会议。因此现有 `/v1/meetings` 不能证明能汇聚用户从客户端创建或被邀请的全部已有会议。
- 注册前提交以下问题：**“第三方 OAuth 应用，经普通个人用户同意后，能否读取该用户已有及受邀的全部待开始会议，包括非本应用创建的会议？请提供接口、scope、账号类型、审核资质和数据范围说明。”**
- **交付**：平台回复及适用 API 文档、应用类型、AppID/SDKID/OAuth Client ID 等控制台实际标识（保留字段原名）、批准权限、HTTPS 回调/安全配置、审核状态、产品秘密的托管位置；若实际 API 还要求签名凭据，按批准接口补齐其托管条目，不能猜测为 OAuth Secret 的同一个值。
- 未确认覆盖目标数据前，只能标示受限连接。既有 CalDAV 连接继续可读；新用户不能被迫填同步密码。用户已经同步进 OS 日历的会议可经 OS 授权读取，但这不等于腾讯会议独立 OAuth 全量接通。

依据：[第三方应用](https://cloud.tencent.com/document/product/1095/84320)、[创建第三方应用](https://cloud.tencent.com/document/product/1095/83621)、[应用配置](https://meeting.tencent.com/support/topic/2162/index.html)、[会议列表范围](https://cloud.tencent.com/document/product/1095/42421)。

## 企业微信：先确认第三方日程权限，再选应用

当前没有核实到能以网页用户同意替代 CalDAV 同步密码、并读取本人全部已有/受邀日程的完整方案。不要先注册自建应用并假定网页登录即授予个人日历权限。

向企业微信开放平台提交：**“KeeCo 是面向个人用户的第三方产品，希望普通用户授权后只读本人已有及受邀日程，包括非 KeeCo 创建的日程。支持哪一种第三方应用/套件、哪些 API 和 scope？是否要求所在企业管理员先安装、授权可见范围？是否支持没有管理员参与的个人用户？”**

平台确认支持后，再按要求申请服务商及第三方应用/套件，交付主体、CorpID/SuiteID 等实际标识、获准 API/权限和数据范围、安全域及回调、安装/发布范围、SuiteSecret 和事件 Token/EncodingAESKey 的秘密管理条目。此清单是确认后可能需要的字段，不表示当前所有字段或 API 已获得平台核实。

当前方案仅保留既有 CalDAV 连接及系统日历授权来源；网页登录身份认证不能冒充日程授权。若平台仅支持企业管理员授权，界面应显示真实条件，不能要求用户自行填写企业应用密钥来伪装免配置。

## HTTPS 授权服务与回调交付

Google/Microsoft 桌面公共客户端不依赖此服务。飞书、钉钉及获准的腾讯会议/企业微信保密应用需要 KeeCo 服务端保管产品秘密、执行交换和续期。**该服务尚未实现/部署，以下是待落地的地址约定，不是可立即使用的链接。**

产品负责人提供 `AUTH_ORIGIN=https://<团队控制的授权主机名>`；域名选定、端点实现并可用后，登记实际完整地址：

| 平台 | 拟定地址/用途 |
| --- | --- |
| 飞书 | `${AUTH_ORIGIN}/integrations/meeting-agenda/feishu/callback` |
| 钉钉 | `${AUTH_ORIGIN}/integrations/meeting-agenda/dingtalk/callback`；个人 SDK 还需注册实际 H5/小程序入口与安全域，不能仅填回调 |
| 腾讯会议 | `${AUTH_ORIGIN}/integrations/meeting-agenda/tencent-meeting/callback`，仅在确认其可用数据范围后实现 |
| 企业微信 | 回调/事件路径按获准套件模式确定；不能把其他平台标准 OAuth 回调照搬到企业微信 |

服务端实现要求：每次授权与当前 KeeCo 账号和设备尝试绑定，使用短期单次 state，支持时采用 PKCE；浏览器返回仅表示授权结果，不在 URL 或页面返回访问/刷新令牌、产品秘密；桌面通过受认证的一次性领取流程完成连接。服务端负责保密客户端的刷新和撤销边界，桌面不能拿到产品 Secret。所有凭据按用户和应用隔离，经受控密钥管理加密，具备过期、轮换、取消、失败及重启恢复路径；不可退化为任意 URL 的 token 代理。

此服务会处理授权信息，必须在隐私说明中如实说明；不因此上传本地日程、会议录音、全部个人数据或启用云端工作空间。具体令牌存放/刷新协议和用户数据删除路径需在实现时确定并验收，不能将本文当成已完成安全审计。

## 回传模板（不含秘密）

```text
公共材料
运营主体：
产品官网 / 隐私政策 / 服务条款 / 删除与撤销说明 URL：
支持邮箱、审核联系人：
授权服务 HTTPS 域名 / 测试域名 / 部署负责人：
秘密管理系统及可供部署读取的条目命名方式：

每个平台各一份
平台、区域和环境（测试/生产）：
应用名称 / 应用类型 / 控制台管理链接：
公开标识（按平台原字段填写）：
已启用 API / 已批准权限：
已登记回调、应用入口及安全域：
审核/发布/验证状态、允许的用户范围：
秘密条目路径、版本、到期时间（Google/MS 桌面填“不需要”）：
测试账号类型、配合人员及时间（不含密码）：
平台关于已有/受邀日程范围、管理员要求的回复：
```

## 开发交付与验收门槛

已完成：Google/Microsoft 产品公共客户端配置解析、后端注入、免用户应用表单的新账号授权、PKCE/刷新及隔离回调；公开 ID 的发布配置入口在 `packages/config/src/calendar-product-apps.ts`，随后端分发，已安装用户不需逐一修改配置。注册表目前为空，等待真实应用登记，不能写入测试 ID 冒充可用。部署级 `calendarConnections` 仅为受信运维覆盖，不是用户设置。飞书授权端点与钉钉网页登录 scope 已按官方文档修正。

待完成：填入真实公共客户端 ID；保密应用授权服务、钉钉个人 SDK 载体、相关连接适配及应用生命周期；平台审核；真实账号与安装包验收。当前腾讯会议/企业微信 OAuth 尚无实现，在线 Web 连接未装配。

每个平台至少验证：全新 KeeCo 本地账号无企业、无需开发者表单即可授权；本人已有/受邀与循环例外覆盖实际承诺范围；用户同意后自动发现与同步；退出/重启后续期；取消、拒绝、过期、平台撤销和 KeeCo 断开不再继续读取；同一来源保留日程与会议会话引用；企业管理员策略不会被静默绕过。所有验证使用独立数据目录、数据库、附件及 cookie，结束清理。

通过夹具测试只能证明代码与接口契约；通过应用注册只能证明获有应用标识；只有真实授权、同步、续期和撤销验收通过的平台才能向用户展示可用。
