# 无云局域网配对、有限授权与 TLS 实施记录

日期：2026-10-24。

基线：[协议设计](../plans/2026-10-24-device-interconnection-protocol-design.md)、[实施计划 P1](../plans/2026-10-24-device-interconnection-delivery-plan.md#3-p1无云发现配对与有限授权)。本批落实 Node 受信宿主的独立主体互信、一次性邀请、单向限时授权和受限 HTTPS 入口，不改变 D04—D07 的身份、配对和授权逻辑。

**状态：Node 个人本机端已实现并完成隔离双实例验收。真实双物理设备、Windows 和手机尚未验收，P1 全平台退出条件仍未完成。** 本批唯一资源操作是 `device.status.read`；文件、材料、任务分别继续由 P2/P3 推进，不因配对自动开放。

## 1. Cordis 装配及原所有者复用

| 责任               | 实现与复用                                                                 | 本批边界                                                                                              |
| ------------------ | -------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| 网卡与地址         | 原 `hostNetwork`、Node 网卡适配                                            | 显式选择一个非内部 IPv4 地址；接口消失停止监听，不自动换网卡                                          |
| DNS-SD             | 原 `deviceDiscovery` 浏览；`createPeerAdvertisement` 发布                  | 只发布获选地址及受限 TLS 端口，PTR/SRV/TXT/A；无账号、密钥、授权广播；停止发送 TTL 0 并关闭 socket    |
| 连接生命周期       | `personalLocalProfile` 中的 `keeco-peer-connections` / `peerConnections`   | 依赖 `hostNetwork`；启动恢复已保存监听，卸载释放监听、广播、定时器及在途请求；云端不装配此本地入口    |
| 独立设备互信       | `@keeco/identity` 中 `SqlitePeerTrustStore`                                | 扩展原 SQLite 身份所有者，使用其会话、统一账号、迁移、审计、信任时钟；新关系不调用旧账号绑定/认领流程 |
| 资源批准与执行校验 | 同一 identity 所有者中的 `SqlitePeerAuthorizationStore`                    | 保存具体资源、动作、用途、期限与代次；连接插件不拥有权限数据库，不替代原任务/文件授权领域             |
| 私钥保护           | 原 `OutboundCredentialSealer` → `SecretsAccessOutboundSealer` → 宿主密钥环 | AES-256-GCM 密封私钥及未决请求，AAD 绑定实体；主密钥仍由宿主 OS 密钥库管理。无宿主密钥通道不装配能力  |
| 受限传输           | `peer-tls.ts`                                                              | Node HTTPS/TLS 1.3；只路由固定互联操作，未挂载本机业务 API，无代理或任意命令入口                      |
| 本地管理与页面     | `apps/api/src/peer-connections.ts`、共享设置中的 `LocalPeerConnections`    | 既有本机会话 cookie + 同源校验；不接收调用方自报 accountId；页面只有必要标题、字段、状态和操作        |

原 `DeviceTrustPort` / 设备连接插件继续负责已有账号绑定、登记和云连接，原 `ConnectionSupervisor` 的会话租约没有被解释成新的独立主体配对。新增 identity 表保存的是原领域此前缺少的独立设备互信事实，并非第二套账号、任务或文件主库。P1 用短请求查询原事务恢复；WSS 事件和跨云路由未在本批实现。

源码：

- [契约](../../packages/contracts/src/peer-connections.ts)
- [互信所有者](../../packages/identity/src/peer-trust-sqlite.ts)、[资源授权所有者](../../packages/identity/src/peer-authorization-sqlite.ts)
- [Cordis 服务](../../packages/plugins/src/builtin/connections/service/src/peer-connections.ts)、[TLS](../../packages/plugins/src/builtin/connections/service/src/peer-tls.ts)、[发布](../../packages/plugins/src/builtin/connections/service/src/peer-advertisement.ts)
- [本地路由](../../apps/api/src/peer-connections.ts)、[页面](../../src/client/app/pages/LocalPeerConnections.tsx)

## 2. 身份、配对与有限授权流程

1. 用户保存设备名、网卡、IPv4 和端口。后端为本机设备分配 UUID v7；生成 P-256/SHA-256 自签名证书，私钥经原密钥环密封。证书 CN 绑定设备 ID。设置落盘，端口 0 的实际分配值也保存，重启从该配置恢复。
2. 开启专用 TLS 监听后才发布 DNS-SD。发现结果仍是未验证候选，不授信；组播失败明确显示，但可使用配对码中经带外核对的地址。
3. 本机生成十分钟一次性邀请：随机 32 字节秘密仅以摘要保存，前端拿到二维码/可复制配对码。新邀请撤销此前尚未消费的邀请，不改写已经消费的配对事务。
4. 另一端粘贴配对码，先核对设备名、地址、证书指纹和到期时间。预览不联网、不消费邀请、不生成配对关系。点击“确认连接”是发起端的明确确认；后端先保存事务及固定请求，再通过严格证书固定的 TLS 发出请求。
5. 邀请端核验 TLS 私钥持有证明、邀请秘密、目标和期限；同一邀请只能消费一次。界面显示请求设备及完整指纹，由资源所属端点击“确认配对”或“拒绝”。请求载荷不含账号绑定或账号合并字段。
6. 发起端查询原 `pairingId` 的回执，再确认收讫。若此前请求根本未送达，使用已密封的原请求重投，设备名/回复端口不随设置变更重新解释；若对端已处理，只读原回执。重启、超时都不另发等价授权掩盖未知结果。
7. 配对后仍无资源权限。资源端另行批准“允许对方读取本机设备状态”，绑定本机资源 ID、对端配对关系、动作、用途和期限。页面提供 15 分钟 / 1 小时 / 24 小时；协议上限 24 小时。反向授权独立。
8. 读取时先检查对端版本及能力，再查询对当前设备可见的 Grant，领取最多五分钟、且不超过 Grant 到期时间的随机使用凭据。服务端只存摘要，并绑定设备证书指纹及授权代次。
9. 每次操作重新检查本机密钥可用、设备配对、凭据、当前 Grant、期限、代次、资源和动作。泄露的凭据无法由其他证书使用；Grant ID 本身不能访问资源。允许/拒绝写入原身份审计，不记录秘密。
10. 撤销授权立即阻断后续请求；撤销配对先在本机生效，再通知对端。断网时保留“撤销待送达”，点击刷新按原事务重试；对端确认为已撤销才消除此状态。数据和两端 accountId 不发生合并、替换或删除。

## 3. 协议字段映射

所有 LAN 请求均为 `POST application/json`，固定操作与严格 Zod DTO。没有二次通用信封包裹既有 DTO。路径承担 `protocol/operation` 映射，`version: 1` 是该互联适配器版本，TLS 固定证书承担目标证明及调用设备上下文。

| 路径                   | 请求字段（除说明外均必需）                                            | 响应及校验                                                                                                                                                                    |
| ---------------------- | --------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/v1/hello`            | `version`                                                             | `version, deviceId, transport, capabilities, limits`；当前 TLSv1.3、device.status.read，32 KiB 请求/64 KiB 响应/32 连接；不支持的版本返回 `peer_version_unsupported` 和 `[1]` |
| `/v1/pair/request`     | `version, pairingId, invitationId, secret, label, replyPort, purpose` | purpose 固定 device-connect；replyPort 可为空；回复 IP 只取实际 TLS 来源，不能由正文指定任意目标；返回配对回执                                                                |
| `/v1/pair/receipt`     | `version, pairingId`                                                  | `version, pairingId, deviceId, peerDeviceId, state, acknowledged`；原 ID 关联、当前双端证书匹配                                                                               |
| `/v1/pair/ack`         | 同上                                                                  | 只确认已配对事务的回执收讫，不替代本机确认                                                                                                                                    |
| `/v1/pair/revoke`      | 同上                                                                  | 对已验证关系持久撤销；返回同一回执；重复不会恢复关系                                                                                                                          |
| `/v1/grants`           | 同上                                                                  | 当前设备可见的定向有效 Grant；字段见下文                                                                                                                                      |
| `/v1/credentials`      | `version, pairingId, grantId`                                         | `version, token, expiresAt, grantId, resourceId, action`；随机凭据与当前证书/Grant 代次绑定                                                                                   |
| `/v1/resources/status` | `version, resourceId, action`；Authorization Bearer 使用凭据          | action 固定 device.status.read；返回 `version, deviceId, label, transport`；不返回账号、文件、模型配置或任务数据                                                              |

邀请字段：`version, invitationId, secret, deviceId, certificate, endpoint, expiresAt, label`。配对码只是该结构的 base64url 编码，编码不是加密；通过用户控制的带外通道传递，不写 URL、日志或前端持久存储。

Grant 字段：`id, pairingId, resourceId, action, purpose, expiresAt, revision, revoked`。授权人由当前本机会话解析，不信任正文。相同有效批准重试返回原 Grant，不延长期限；调整范围/期限须先撤销。使用凭据 ID、Grant ID、配对 ID 均由受信后端生成 UUID v7；token/secret 是独立随机秘密，指纹为证书摘要。

`requestKey/correlationKey` 在配对命令映射为原 `pairingId`；`admissionWindow/deadline` 对应邀请及批准期限；`authorizationRef` 对应已验证凭据关联的 `grantId`；`expectedRevision` 由凭据绑定的 Grant revision 校验。配对幂等固定内容保存在原事务中逐字段比较，不虚称已采用 JCS；通用材料摘要与权威迁移代次留在后续适用协议中。

本地管理前缀 `/api/v1/connectors/devices/lan/`：`status, configure, invite, cancel-invite, preview, join, sync, decide, revoke, grant, revoke-grant, inspect`。这些接口不在 LAN 监听端注册。

## 4. 状态与恢复

| 事实     | 状态及迁移                                                            | 禁止的推断                                                                   |
| -------- | --------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| 监听     | off → listening；失败/网卡消失 → unavailable；关闭 → off              | 不自动切换网络或降级 HTTP；开启并不代表某对端在线                            |
| 配对     | pending → paired / rejected；期限超出投影 expired；明确撤销 → revoked | incoming 请求只能由本机确认；对端回执不能替本机批准；拒绝/撤销不被旧回执恢复 |
| 回执     | acknowledged=false → true                                             | 已配对与双端回执完成分别显示                                                 |
| 撤销通知 | 本机 revoked + revocationPending → 对端确认 → pending=false           | 本机生效不冒充对端已接收；请求发出不等于已确认                               |
| Grant    | 有限批准 → 到期/撤销；使用时按当前事实重验                            | 配对不是默认授权；本机授权不自动反向授权                                     |
| 可达性   | 具体检查操作成功/失败                                                 | 断网不删除配对或 Grant；已保存关系不冒充在线                                 |

身份领域沿用持久信任时钟下限；曾观察到过期的凭据不能通过回拨时钟复活。迁移使用现有版本化迁移工具，重启不重复执行旧步骤，遇到更高版本拒绝打开。

## 5. TLS 与资源约束

- 使用 Node TLS 1.3 和成熟 X.509 生成依赖 `selfsigned@5.5.0`，明确 P-256 / SHA-256 参数；证书有效期一年。不静默更换已配对证书或接受新指纹，当前到期/变更须明确重新配对。
- 出站 `rejectUnauthorized: true`，只接受带外固定证书，握手期间核对自签名、设备 ID、用途所需曲线、有效期及 SHA-256 指纹，校验成功后才发送邀请秘密和 HTTP 正文；无 DNS、重定向或代理目标。
- 入站为了首次未知设备配对请求证书，但不使用公共 CA 自动授信（Node `requestCert: true, rejectUnauthorized: false`）。TLS 验证私钥持有；应用层逐次检查证书，再以固定的活跃关系门控操作。未知设备只能握手能力查询/携带有效邀请申请配对，不能访问资源。缺证书、旧证书和其他设备冒用凭据均拒绝。这是受限入口的设备固定策略，不对全应用关闭 TLS 校验。
- 只连接明确选择的 IPv4 网卡子网；已关闭时不继续出站访问。TLS 最低/最高均为 1.3；未知路径与多余字段拒绝。
- 握手五秒、出站请求五秒、服务端请求十秒；最多 32 连接、8 KiB 请求头、16 个头字段、32 KiB 请求体；客户端最多接收 64 KiB 响应。每 IP 每分钟 60 次请求，最多保留 128 个限流条目，每 Grant 最多 128 个未过期使用凭据。

## 6. 隔离验收与实际边界

隔离入口：[peer-lan.mjs](../../scripts/acceptance/peer-lan.mjs)。使用 OS 临时目录下两个完整 personal-local 实例、各自 SQLite/附件目录/cookie/随机测试密钥。两个 Chromium context 使用当前工作区 Vite 页面；只注入 loopback 网卡事实及不发广播的发布适配器，TLS、证书、HTTP、身份、授权、存储和页面均为实际实现。验收结束关闭服务/浏览器并删除临时目录。

```sh
node node_modules/typescript/bin/tsc -b apps/api
node scripts/acceptance/peer-lan.mjs .local/peer-lan-acceptance http://127.0.0.1:5173
```

已通过的浏览器检查：选择接口并保存开启；生成二维码/粘贴配对码；预览不消费；双方确认；未授权拒绝；限时单向授权；真实 TLS 读取；授权刷新仍在；撤权后拒绝；撤销送达；账号 ID 各自保持；无 cookie / 跨源拒绝；1440 / 390 宽度无横向溢出；无页面异常。二维码生成已显示，未用真实相机扫码。

测试中的非 loopback 页面网络请求全部阻断。共享页面尝试加载 jsDelivr 静态资源，阻断后上述流程仍通过；没有将这些资源描述为已完成离线打包。P1 TLS 请求使用获选回环子网，不需要公网发现、令牌、账号或云业务服务。未在操作系统层断开整机公网。

证据保存在 `.local/peer-lan-acceptance/report.json`、`desktop.png`、`narrow.png`；report 必须同时为 `passed: true`、`cleaned: true`。最终检查：

- 后台 8 个测试文件共 120 项通过：本批真实 TLS / 身份授权测试 14 项、广播生命周期 3 项，以及发现 API、原设备信任、连接监督器、本地完整装配与 device-host 回归。
- 现有连接页面回归 1 项通过；上述完整浏览器验收 14 项检查通过，`pageErrors=[]`。
- API TypeScript 项目构建、前端 TypeScript 检查、新增测试的独立严格类型检查及新增源码/测试 ESLint 通过。
- 当前日常工作区 4310 本地管理路由已可响应，匿名请求返回 401；没有用日常账号创建验收实体，也没有修改本地运行配置。
- 未运行整个仓库全部测试或安装包验收；以上只代表所列范围。

未完成或未验收：两台物理设备的真实 LAN/DNS-SD、防火墙/OS 权限提示、VPN/IPv6/跨子网、Windows、Android/iOS 原生密钥/网络适配、真实相机扫码、证书轮换流程、WSS 事件、多云中继及 P2/P3 的资源与任务协议。不得用此处两个 loopback 实例替代这些验收。
