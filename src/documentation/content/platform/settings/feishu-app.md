# 飞书应用

## 页面目标

在平台 **登录 Host** 中统一配置飞书 OAuth 应用（App ID / App Secret / 回调地址），供对应域名登录使用；各工作区只绑定自己的飞书机构（Tenant Key），不再各自填写应用凭证。

> 管理入口已迁移：请使用 [登录 Host](./login-hosts.md)（`/center/login-hosts`）。原 `/center/feishu-app` 会重定向到登录 Host 列表。

## 功能入口

- 菜单：<a class="docs-product-jump" href="/center/login-hosts" target="_top" rel="noopener">平台设置 → 登录 Host → 选择 Host → 飞书 OAuth</a>
- 路由：`/center/login-hosts`、`/center/login-hosts/{hostId}`
- 文档中心：中心管理台 → 平台设置 → 登录 Host
- 权限：工作区管理权限（`tenant.manage`）

## 职责边界

| 配置项                                                | 谁配置       | 在哪里                                |
| ----------------------------------------------------- | ------------ | ------------------------------------- |
| App ID、App Secret、OAuth 回调地址、登录启用开关      | 平台管理员   | 登录 Host 详情 → 飞书 OAuth           |
| 消息接入开关；Webhook 回退使用的 Token 与 Encrypt Key | 平台管理员   | 登录 Host 详情 → 飞书消息渠道         |
| 飞书 Tenant Key（机构与消息准入）                     | 工作区管理员 | 工作区 → 组织与访问 → 企业集成 → 飞书 |

登录页「飞书」按钮是否可点，取决于当前访问 Host 是否启用飞书且 OAuth 凭证配齐。工作区是否允许该飞书企业的人进来，取决于是否已绑定对应 Tenant Key。

---

## 一、在飞书开放平台获取 App ID / App Secret

官方入口：[飞书开放平台开发者后台](https://open.feishu.cn/app/)

### 1. 创建企业自建应用

1. 使用具备开放平台权限的飞书账号登录开发者后台。
2. 点击「创建企业自建应用」（或进入已有自建应用）。
3. 填写应用名称、描述、图标等基础信息并创建。

说明：通明湖使用**一套**平台级自建应用服务全部工作区，不要为每个工作区各建一个 App（除非有特殊合同要求）。

### 2. 复制应用凭证

1. 进入应用详情。
2. 打开左侧 **基础信息 → 凭证与基础信息**（或「凭证」区域）。
3. 记录：
   - **App ID**：形如 `cli_xxxxxxxx`
   - **App Secret**：点击显示/重置后复制（只在飞书后台完整可见）

安全注意：App Secret 等同密钥。只粘贴到通明湖平台「飞书应用」页，不要写入公开文档或前端仓库。通明湖保存后接口不会回传明文，再次保存时可留空表示不更换。

### 3. 配置重定向 URL（必做）

1. 在应用中打开 **开发配置 → 安全设置**。
2. 在「重定向 URL」中新增与通明湖一致的回调地址，例如：

   ```text
   https://<你的通明湖域名>/auth/callback?provider=feishu
   ```

   本地联调示例：

   ```text
   https://localhost/auth/callback?provider=feishu
   ```

3. 保存。未配置或与平台填写的「OAuth 回调地址」不一致时，飞书会报重定向非法，登录无法完成。

回调地址必须与平台控制台「飞书应用」里的 **OAuth 回调地址** 字段**完全一致**（含协议、域名、路径，注意有无尾斜杠）。

### 4. 开通登录所需权限

1. 打开 **开发配置 → 权限管理**。
2. 申请并开通与用户基础信息相关的权限，至少覆盖平台默认授权范围：

   ```text
   contact:user.base:readonly
   contact:user.email:readonly
   ```

3. 按飞书要求完成权限审核 / 发布（自建应用以当前企业后台提示为准）。

若授权页提示「应用未申请权限」，回到权限管理核对 scope 是否已开通，并与平台「授权范围」字段保持一致。

### 5. 限制应用可用范围（强烈建议）

1. 在应用的版本/可用性或发布设置中，将可用范围设为 **仅已安装该应用的企业**（不要对全网或任意企业公开）。
2. 需要接入的客户飞书企业，由其管理员**安装**该通明湖应用后，再在通明湖工作区绑定 Tenant Key。

这是减少「无关飞书企业误入通明湖授权页」的主要手段。详见 [飞书登录接入运维](./feishu-login-runbook.md)。

### 6. 创建并发布版本

按飞书后台提示创建版本并发布，使权限与可用性配置对真实用户生效。未发布时，部分环境仅开发者可测。

---

## 二、在通明湖平台填写参数

打开 <a class="docs-product-jump" href="/center/login-hosts" target="_top" rel="noopener">平台设置 → 登录 Host</a>，进入目标 Host 详情的 **OAuth → 飞书** 区块。页面按「应用凭证 → 飞书登录 → 机器人消息」展示进度；App ID 与 App Secret 只需填写一次，由登录和消息能力共用。

| 平台字段       | 对应飞书项                  | 填写说明                                                                    |
| -------------- | --------------------------- | --------------------------------------------------------------------------- |
| 启用飞书登录   | —                           | 打开后，登录页在凭证齐全时显示可点的飞书入口                                |
| App ID         | 凭证与基础信息 → App ID     | 粘贴 `cli_…`                                                                |
| App Secret     | 凭证与基础信息 → App Secret | 首次必填；已保存后留空表示不更换                                            |
| OAuth 回调地址 | 安全设置 → 重定向 URL       | 必须与飞书后台条目一致，格式为 `https://域名/auth/callback?provider=feishu` |

只需要机器人消息时，可以不启用飞书登录，也不需要填写 OAuth 回调地址。消息默认使用长连接；除非明确需要 Webhook 回退，否则无需填写 Verification Token 或 Encrypt Key。

平台固定使用公网飞书的标准 OAuth 端点，普通配置不开放修改：

| 参数         | 默认值                                                   |
| ------------ | -------------------------------------------------------- |
| 授权地址     | `https://open.feishu.cn/open-apis/authen/v1/authorize`   |
| 换票地址     | `https://open.feishu.cn/open-apis/authen/v2/oauth/token` |
| 用户信息地址 | `https://open.feishu.cn/open-apis/authen/v1/user_info`   |

保存成功后：用无会话浏览器打开登录页，确认飞书按钮可点；完成一次授权冒烟（可先在测试工作区绑定 Tenant Key）。

---

## 三、工作区绑定飞书机构（Tenant Key）

平台 App 配好后，每个要使用飞书登录的工作区还需绑定机构。

1. 进入该工作区 → **组织与访问 → 企业集成 → 飞书**。
2. 填写 **飞书 Tenant Key** 并保存（有绑定即准入；清空并保存即取消准入）。

### Tenant Key 如何获得

`tenant_key` 是飞书侧**企业唯一标识**，不是 App ID。常见来源：

1. **客户企业安装应用时**：飞书可通过「首次启用应用」等事件把 `tenant_key` 推给应用（适合自动化接入）。
2. **用户完成一次登录授权后**：飞书在用户身份信息中返回 `tenant_key`（可在联调日志或临时诊断中查看后，再由管理员写入工作区）。
3. **企业信息类接口**：在具备相应权限时，可通过飞书「获取企业信息」等接口读取（以飞书当前文档为准）。

官方说明可参考飞书文档中的 [通用参数 · tenant_key](https://open.feishu.cn/document/server-docs/api-call-guide/terminology)。

工作区侧操作细节见 [企业集成](../../admin/organization/enterprise-integration.md)。

---

## 四、联调检查清单

1. 飞书后台：重定向 URL、权限、版本已发布，可用范围已限制。
2. 通明湖平台：App ID / Secret / `/auth/callback?provider=feishu` 回调地址已保存并启用。
3. 目标工作区：已绑定正确 Tenant Key。
4. 客户飞书企业：已安装该通明湖应用。
5. 登录页飞书可点；授权后进入正确工作区；未绑定企业看到「尚未接入」类提示。

## 五、消息事件接入与 Agent 回复

平台复用同一个 Host 级飞书应用配置接收消息事件。进入 **登录 Host →
飞书 OAuth → 飞书消息渠道**，打开「启用消息接入」并保存 App ID / App Secret。

### 接入方式一：长连接（推荐默认）

在飞书开发者后台 **事件与回调 → 事件配置** 中，将订阅方式选为
**「使用长连接接收事件」** 并保存（保存时平台进程需在线，否则飞书会校验失败）。
此方式由官方 SDK 建立 WebSocket 长连接：

- **无需公网回调地址、Verification Token、Encrypt Key 与 challenge 验证**——
  SDK 用 App ID + App Secret 完成鉴权，本地与内网环境可直接接入；
- 平台按启用配置自动为每个应用维持一条长连接（官方每应用上限 50 条，
  多连接为随机单播语义，一条即足够），断线由 SDK 自动重连，配置变更在
  `MESSAGING_FEISHU_STREAM_REFRESH`（默认 30s）内自动生效；
- 事件处理失败时飞书按 15 秒/5 分钟/1 小时/6 小时重推最多 4 次，平台的
  命令幂等会吸收重复事件。

前提：仅企业自建应用支持长连接（商店应用需 webhook）；应用需开通**机器人**能力、
订阅 `im.message.receive_v1`，并开通 `im:message` 发送权限（用于 Agent 回复）。

### 接入方式二：Webhook 回退

商店应用形态或客户网络不允许出站长连接时，使用回调地址（专用与通用路由等价）：

```text
https://<登录 Host>/api/center/v1/integrations/feishu/events
https://<登录 Host>/api/center/v1/integrations/{provider}/events   # 通用通道入口
```

此时需要额外填写两个只写字段（均通过平台 Secrets 加密保存，查询只返回掩码）：

- `eventVerificationToken`：飞书「事件与回调 → 加密策略」中的 Verification Token；
- `eventEncryptKey`：同页的 Encrypt Key，推荐配置；未配置时仅能使用较弱的明文 Token 校验。

两种方式可以并存：同一事件经两条通道重复到达时，平台的命令幂等保证只生成一次协作运行。

### 机器人分享链接（用户扫码开聊）

渠道面板提供「机器人分享链接」：点击生成后复制
`https://applink.feishu.cn/client/bot/open?appId=<App ID>`，企业内用户在飞书中
打开即可与机器人开聊（飞书客户端 3.40.0+）。在飞书客户端内点击机器人名片
右上角「分享」也可生成二维码分发；群聊中将机器人拉入群后 @机器人 即可触发处理。

### 处理的消息面与闭环行为

订阅 `im.message.receive_v1`，处理两类文本消息：

1. **单聊**：已经通过飞书登录绑定到平台用户的用户消息。
2. **群聊**：绑定用户在群里 **@机器人** 的消息。群准入策略为「人即权限」——
   发送者已绑定且显式 @机器人 即触发，无群白名单；回复发回原群。
   图片/文件消息仍忽略。

闭环行为：消息被验证后会立即驱动智能体运行时执行（无需打开网页），
可选发送「已收到，正在处理……」过程提示（`MESSAGING_STATUS_NOTICE_ENABLED`，
默认开启），终态后把最终答复（或失败/引导提示）作为一条消息回复到原会话。
回复经持久化 Outbox 投递，具备重试与死信保护，不会因事件重投而重复回复。

详细契约见 [Messaging Channel Ingress v2](../messaging-channel-ingress-v2.md)。

消息接入开关与 OAuth 登录开关相互独立：可以关闭新的飞书登录入口而继续服务
已经绑定的用户，也可以只配置登录而暂不开通消息接入。页面的「配置就绪」表示
本地 App ID 与 App Secret 齐全，不代表飞书已经成功投递过事件。只有主动启用
Webhook 回退时，页面才会额外校验 Verification Token。

## 常见问题

| 现象                     | 排查                                                                                                                                |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------- |
| 登录页飞书按钮灰色       | 平台未启用，或 App ID / Secret / 回调地址缺一                                                                                       |
| 飞书报 redirect_uri 非法 | 飞书「重定向 URL」与平台「OAuth 回调地址」不一致                                                                                    |
| 授权页提示未申请权限     | 权限管理未开通与「授权范围」一致的 scope，或版本未发布                                                                              |
| 授权成功但提示企业未接入 | 工作区未绑 Tenant Key，或 Key 与当前飞书企业不一致，或企业未安装应用                                                                |
| 换票 / 用户信息失败      | 检查是否误改了私有化端点；公网应使用上表默认地址                                                                                    |
| 消息渠道显示配置未完成   | 检查消息开关、App ID 与 App Secret；仅启用 Webhook 回退时再检查 Verification Token                                                  |
| 消息回调成功但未进入会话 | 检查 Tenant Key 是否匹配，以及用户是否已通过飞书登录绑定 open_id                                                                    |
| 收到消息但没有回复       | 确认已开通机器人能力与 `im:message` 权限，且 App Secret 已保存；查看 Outbox 死信（`sender_unavailable` / `feishu_send_rejected_*`） |
| 群里 @机器人无响应       | Bot 身份解析依赖 `bot/v3/info`；确认机器人能力已开通且 token 有效，解析失败时群聊自动忽略                                           |

## 相关功能

- [飞书登录接入运维](./feishu-login-runbook.md)
- [企业集成](../../admin/organization/enterprise-integration.md)
- [品牌管理](./branding.md)
- [中心管理台文档](../index.md)
