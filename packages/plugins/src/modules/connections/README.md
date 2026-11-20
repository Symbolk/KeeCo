# 统一连接器

公开入口：`@keeco/plugins/builtin/connections`。Cordis 服务：`ctx.connections`。

这个插件统一管理外部服务账号和 KeeCo 设备连接。允许智能体执行某项操作仍由现有 `ctx.approval` 和执行绑定控制；连接服务不替用户打开能力开关，也不增加外部账号本身的资源权限。

## 当前实现

- 外部服务使用 `ctx.credentials` 保存加密凭据；设备复用身份领域的认证记录。两类供应商都通过 `ctx.connections.register(provider)` 注册。
- `createConnectorPlugin(adapter)` 将供应商注册绑定到 Cordis Fiber。卸载会移除目录项、中止调用、拒绝迟到的连接和刷新结果；已保存账号不会随插件卸载删除。
- HTTPS Bearer 与设备连接器的源码、装配入口位于本目录；API、Worker 与个人本地入口复用同一服务。执行端保留账本、任务绑定、审批和会话授权验证，最后调用同一个 `invoke`。
- 连接所有者只记录身份系统验证的 `ownerAccountId`，不保留旧成员字段或兼容解析。不能把用户提交的邮箱、企业或账号 ID 当成身份凭证。
- `connectionId` 是后端生成的标准 UUID v7；凭据存储地址为 `connection/<UUID v7>`。不读取旧格式、旧引用或旧连接器表，也不提供兼容接口。
- 凭据没有出现在目录、连接列表、AgentSpec 或调用绑定里。`invoke` 内部读取当前记录，把秘密交给已注册的受信适配器；不向执行端暴露凭据原文查询。
- 连接多个同类账号是正常情况。`select` 优先验证明确的任务绑定；没有绑定且只有一个可用账号时可以选择它，有多个时返回 `connector_account_selection_required`。不要随机选账号，也不要仅因工具名称相同拒绝已明确绑定的账号。
- `refresh` 和 `disconnect` 只允许所有者操作。断开连接会清空本地密封记录中的凭据，保留断开状态和时间。自动刷新在凭据存储锁内比较版本，另一个实例已经刷新时直接复用；刷新后重新检查撤销和作用范围。
- 超时、取消、插件卸载都会中止适配器信号。只有读取操作，或适配器明确证明尚未执行的失败，才可在 token 过期后刷新重试一次。结果不明的写入不能重发。

`@keeco/connections` 是本目录下的私有编译单元，用于避免执行层与整个插件装配包形成循环依赖；不是第二套连接服务。

## 添加服务插件

```ts
import { createConnectorPlugin } from '@keeco/plugins/builtin/connections';

export const plugin = createConnectorPlugin({
  id: 'example-service',
  title: '示例服务',
  operations: [{ id: 'search', title: '查询资料', effect: 'none' }],
  async connect(accountInput) {
    /* 由宿主安全输入界面取得并验证凭据 */
  },
  async refresh(credential) {
    /* 返回 refreshed 或 expired */
  },
  async invoke(operation, credential, input, { signal }) {
    /* 调用限定服务 */
  }
});
```

同一服务定义注册一次，可以保存多个账号连接。供应商 ID 不是插件安装 ID；同名安装的定位继续由现有插件实例与任务绑定机制负责，不靠覆盖注册表选择实例。

`connect` 是受信宿主接口，不应作为接受任意秘密的模型工具。密码、API Key、授权码和 token 必须通过专用安全输入/认证流程取得，不能让用户贴在对话里。连接器应限制目标服务、重定向和响应内容，不能把授权头或上游异常中的秘密返回给模型。Cordis 同进程插件必须受信，服务注入本身不是恶意代码沙箱。

## 尚未完成的范围

通用注册/调用生命周期、HTTPS Bearer 和下述飞书 OAuth 已接通。其他提供方的 OAuth／设备码流程未统一迁移；模型供应商及 MCP 的既有凭据入口也未全部迁移，不能声称全部外部授权已统一。

设备已经接入同一个注册器，详见下面的设备章节。同步、任务接管与目的端授权仍由现有业务端口校验；连接成功不会自动允许跨设备执行任务。

## API 与任务绑定

- `GET /api/v1/connectors`：插件注册的服务、设备及操作目录。
- `GET /api/v1/connections`：当前账号能使用的连接，返回 `{ connections }`。
- `POST /api/v1/connections`：通过安全输入建立连接，返回 `{ connection }`。
- `POST /api/v1/connections/:connectionId/refresh`：所有者刷新凭据。
- `POST /api/v1/connections/:connectionId/disconnect`：所有者断开连接。
- 任务只保存 `{ connectorId, connectionId, operations }`，执行绑定记录权威 `ownerAccountId`。不接受 `authorizationId`、前缀 ID 或旧所有者字段。

## 设备连接器

公开入口 `@keeco/plugins/builtin/connections/devices`。设备与外部服务共用 `ctx.connections` 注册表、Cordis 生命周期、目录和连接列表；保活源码从 `plugins/edge` 收进 `connections/devices/supervisor.ts`。

本地入口通过同一注册器装配设备和外部服务。外部服务凭据使用本地主库和宿主主密钥；设备认证继续复用身份系统的 DeviceTrustPort，不复制记录、不重新分配设备 ID。没有密钥库时设备仍可运行，但不能保存外部服务凭据。

目录声明 kind（service/device）与 authentication（account/pairing）。设备配对、轮换、状态和租约通过 `managementPort<DeviceTrustPort>('devices')` 调用；卸载插件后缓存的端口也拒绝调用。此端口仅供受信宿主调用，不是接受模型输入的工具。

统一列表返回 `{ connections }`，设备行包含 `device` 传输事实。列举设备必须提供宿主取得的会话证明，并核对证明所属账号；设备在线不代表已获业务操作授权。

设备认证协议入口：

- `POST /api/v1/connectors/devices/pairing/invitations|invitations/revoke|consume`：创建、撤销、消费邀请。
- `POST /api/v1/connectors/devices/credentials/rotate|status`：轮换凭据、检查证明状态。
- `POST /api/v1/connectors/devices/lease|release`：保活与释放。

通用 refresh/disconnect 当前管理外部服务凭据；设备通过配对协议管理身份与连接。释放租约只停止保活，不冒充撤销设备信任。账号合并、资料同步不会成为连接成功的自动副作用。

## 飞书个人日历连接

`connections/feishu` 独立 Cordis 插件负责 网页应用配置、用户设备授权、既有 PKCE 回调兼容、账号身份校验、令牌续期、断开及日历读取。它注入共享 `connections` 和 `credentials`；日程插件只接收 `FeishuCalendarPort`，卸载日程不会注销飞书连接器或清空凭据。

入口为 `/api/v1/connectors/feishu` 和 `/calendars`，请求范围是读取日历、读取日程及离线续期。应用 App Secret、OAuth 尝试、access/refresh token 统一写入加密凭据服务，由桌面宿主密钥库保护主密钥；不读取或搬运官方 CLI 缓存。默认通过飞书网页完成首次应用配置，随后以设备授权读取日历；已有应用配置直接进入设备授权，不依赖桌面随机端口回调。仅主动打开“手动应用配置”时显示安全表单，不回传已保存密钥。设备码、轮询间隔与期限写入同一账号的加密记录；状态读取按提供方间隔推进，取消后不再交换或发布连接，已换取的凭据可在存储失败后恢复落库。v3 设备授权令牌沿用 v3 续期，旧授权保持原路径。

为保留既有引用，回调路径仍为 `/integrations/meeting-agenda/feishu/callback`，应用配置的密封记录地址仍为 `meeting-agenda-feishu/<accountId>`。这些是显式兼容地址，处理实现和生命周期均归连接器。卡片只保存连接／日历引用和标准事件数据。断开只撤销 KeeCo 本地连接，不冒充飞书服务器端撤销。

旧回调流程的个人本机真实授权记录见 `docs/reviews/2026-10-25-feishu-connector.md`。2026-10-26 新网页流程已完成协议夹具下的隔离后端和浏览器验收，以及真实服务授权发起接口连通检查；真实账号网页确认、完整同步、在线 Web、Windows 及安装包未在本轮验收，见 `docs/reviews/2026-10-26-feishu-web-authorization.md`。
