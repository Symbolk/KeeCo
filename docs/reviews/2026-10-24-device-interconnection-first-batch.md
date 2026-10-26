# 设备互联首批实施记录

日期：2026-10-24。

依据：[协议设计](../plans/2026-10-24-device-interconnection-protocol-design.md)、[实施计划](../plans/2026-10-24-device-interconnection-delivery-plan.md)。本批推进 P0 契约映射及 P1 的 Node 宿主网卡与 DNS-SD 浏览基础；P0、P1 均未整体验收，不代表无云配对与委托闭环完成。

## 1. 已落地范围

| 设计责任              | 实现                                                                                                                                      | 状态与边界                                                                                     |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| D05、D13 宿主网络适配 | [host-network.ts](../../packages/plugins/src/builtin/connections/service/src/host-network.ts)，Cordis `hostNetwork`                       | 读取 Node 实际接口；不读取或返回 MAC，不生成设备身份；当前只支持非内部 IPv4 接口扫描           |
| D04、D05 DNS-SD 浏览  | [device-discovery-mdns.ts](../../packages/plugins/src/builtin/connections/service/src/device-discovery-mdns.ts)，Cordis `deviceDiscovery` | 明确选择接口后进行一次有界扫描；不会在启动时扫描，不发布服务                                   |
| 生命周期与观察        | [device-discovery.ts](../../packages/plugins/src/builtin/connections/service/src/device-discovery.ts)                                     | 同时只允许一次扫描；取消、接口消失、驱动失败、卸载都关闭套接字；卸载后缓存的服务引用拒绝新操作 |
| 严格输入及候选投影    | [共享契约](../../packages/contracts/src/device-discovery.ts)                                                                              | 输入不接受 accountId、deviceId、grant、云地址等额外字段；所有结果固定 `verified: false`        |
| 本地调用入口          | [API](../../apps/api/src/device-discovery.ts)、[local-entry 装配](../../apps/api/src/local-entry.ts)                                      | 本地会话与同源校验；不装配到在线云端 app，不对外开放现有本机全 API                             |

插件复用现有 `@keeco/connections` 包，网络与发现分别注册、依赖注入和清理；没有新增身份、授权、任务或持久连接库。网卡选择仅授权本次扫描，不是持久网络设置。未新增前端配置选项或无消费路径的保存按钮。

## 2. 本批实际协议映射

### 2.1 本机 API

均为 POST，路径前缀 `/api/v1/connectors/devices/discovery`。选择 POST 使浏览器同源调用带上 Origin；由现有本地会话解析主体，Origin 必须与当前请求 origin 一致。此 API 只供本地宿主应用使用，不是设备间已认证协议。

| 操作          | 输入                                                                              | 输出                                                                              |
| ------------- | --------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `/interfaces` | 无业务输入                                                                        | `addresses[]`：interfaceName、address、family、cidr、internal、discoveryAvailable |
| `/scan`       | 严格对象 `{ interfaceName, address }`，address 必须是 IPv4 且仍存在于本机接口列表 | `candidates[]`、completedAt                                                       |

候选字段：serviceName、interfaceName、localAddress、address、port、discoveryVersion、supportedDiscoveryVersion、verified、expiresAt。`serviceName` 是外部 DNS 协议名称，不是 KeeCo 实体 ID；网卡名和 IP 也不是设备 ID。版本支持标记只针对发现编码，不代表任务协议、身份或能力协商成功。

错误：未认证 401、非同源 403、输入无效 400、已有扫描 409；插件未装配、接口不可用、取消、网络失败、超限返回 503 与具体错误码。错误不伪装成“扫描完成但没有设备”。结果不缓存；断开请求会取消本次扫描。

### 2.2 DNS-SD 编码与接收约束

本批具体编码为 `_keeco._tcp.local` 的 PTR，以及实例的 SRV、TXT、目标的 A。TXT `v=1` 表示发现编码版本；其他版本明确投影为不支持，缺失/重复版本不产生候选。其他 TXT 内容不进入候选投影。该编码具体化 D05，不改变后续 HTTPS/WSS、身份与资源授权边界。

PTR、SRV、TXT、A 可分包到达；以发送方地址、DNS 名称、记录类型区分观察。只组合来自同一发送方的记录，A 必须等于实际发送方地址，发送方必须在所选接口子网中。仅针对 `.local` 名称发 mDNS 补充查询，不进行公共 DNS 查询、HTTP 探测或连接广告端口。不以同名设备归并身份。TTL=0 撤回，过期记录不出现在结果中。

固定运行保护：3 秒扫描、256 条保留记录、256 个补充问题、4096 个响应包、单包最多 128 条 answer/additional、TTL 最多保留 120 秒，接口每 250 毫秒复核。这些是当前驱动的资源保护值，不是端到端性能承诺，也不替代将来通道协商。

组播成员关系和发送接口限定为显式选择的 IPv4 地址；UDP 接收绑定为 wildcard，并额外按发送方子网过滤。Node UDP 回调不能证明实际入站网卡，同网段多网卡仍须平台实测；`interfaceName` 表示本次扫描选择，不是身份或入站网卡证明。尚不承诺 IPv6、跨子网发现或代理 mDNS。

### 2.3 本批状态与清理

`idle → scanning → idle`：成功返回未过期候选；失败、调用取消或接口消失返回明确错误。`idle/scanning → closed`：Cordis 卸载先禁止新扫描，再取消并等待驱动释放资源；closed 不恢复，重装由新实例承接。

驱动只浏览。尚无受限 TLS 服务入口，因此不广播 KeeCo 服务，也不能通过本批代码实际完成两台 KeeCo 设备的自动发现闭环。后续受限入口就绪后补发布，并验收两端、真实网卡和防火墙行为。

## 3. P0 已核对的复用差异与迁移清单

| 现有所有者/事实                                                                                         | 核对结论                                                                              | 后续实施要求                                                                                   |
| ------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| [DeviceTrustPort](../../packages/identity/src/device-trust.ts)                                          | 邀请消费把新设备加入邀请人的 accountId，现有 purpose 只覆盖设备连接                   | 不能将此入口冒充独立本地主体互信；在 identity 原所有者扩展双方证明、确认与关系，不重分配原账号 |
| [AccountConnections](../../packages/identity/src/account-connections-sqlite.ts)                         | 记录本地/远端账号、deviceId、baseUrl、targetScope；begin 限制不同远端账号混入当前关联 | 独立云实例、独立主体关系不能靠删除此校验实现；清点连接、账号和资源引用后迁移                   |
| [出站授权](../../packages/execution-plane/src/device-authorization.ts)                                  | 当前生成 `cloud:<tenantId>`                                                           | 需要系统实例限定；两个云 tenant 文本相同不能复用凭据或路由                                     |
| [目标目录](../../apps/api/src/local-entry.ts)                                                           | `device:<id>`、`cloud:<tenantId>`、enrollment endpoint 与 cloudOrigin 后备并存        | 保留旧订单目标及绑定事实，逐项映射新实例；不能直接替换字符串或把重连变成重新派发               |
| [出站凭据密封端口](../../packages/identity/src/device-trust.ts)                                         | targetScope 参与 AAD 和密钥轮换判定                                                   | 路由 key 改名同时涉及重封装、旧密钥保留、回滚与撤销；不能原地只改 scope                        |
| [RemoteDelegationService](../../packages/plugins/src/builtin/sessions/service/src/delegation-remote.ts) | inbox 接收 → 原执行端幂等提交 → accept CAS；不假定跨服务事务，预算未准备/未知分别处理 | 新通道复用原 orderKey、取消屏障、Run 与持久回执；进一步清点 outbox、材料和预算恢复点后接入     |

本批没有迁移数据、修改旧凭据、合并账号、重写 task key 或改变旧配对用途。上述为已核对入口，并非 P0 全部字段及事务清点完成。

依赖使用固定 `multicast-dns@7.2.5` 和类型声明 `@types/multicast-dns@7.2.4`；DNS 编解码由现有成熟依赖承担。选型依据为[依赖公开接口](https://github.com/mafintosh/multicast-dns)及本地安装源码。未采用 Bonjour 发布接口，因为当前实现枚举全部本机接口地址，不满足批准接口范围。未进行新的 TLS 或密码学实现。

## 4. 验证与未验收范围

- TypeScript：connections 及 API 项目构建、两个新增测试文件的严格类型检查通过；新增源码与测试 ESLint 检查通过。
- [发现测试](../../tests/device-discovery.test.ts)、[API 测试](../../tests/device-discovery-api.test.ts)：26 项通过，包括严格 DTO、身份/同源门禁、跨发送方隔离、过期/撤回、版本歧义、资源上限、取消、接口变化、组播加入失败清理及 Cordis 卸载。
- 实际 UDP 用例：两只独立 loopback 临时端口，真实 multicast-dns 编解码及 PTR 查询，确认取消后关闭。显式禁用组播，只验回环传输；没有冒充真实局域网验收。
- 既有连接插件和连接监督器：26 项回归通过。
- [本地完整装配回归](../../tests/personal-local-composition.test.ts)：7 项通过，包含真实本地入口读取网卡、拒绝不存在的接口；使用 OS 临时目录内的 SQLite 与附件、独立 cookie 名称，关闭宿主后清理目录。不在真实网卡发起扫描。
- 合计 59 项测试通过。发现单测不创建数据库；完整装配回归使用上述隔离库，不访问日常业务数据，不使用云连接或真实凭据；临时 UDP 资源退出清理。

未验收：真实两设备 LAN、Windows、Android/iOS、IPv6、VPN/多网卡路由、OS 局域网权限提示、配对/持久授权、受限 TLS、扫码/手动地址、多云、材料传输和任务委托。A02—A08 等端到端用例不能据本批单测标记完成。

后续仍按 P0/P1 推进：完成独立主体互信与受限 TLS 的原所有者映射，再实现邀请、双向身份确认、定向有限授权、持久恢复及发布；随后开展无公网双设备隔离验收。P2—P6 顺序不变。

## 5. 前端约束

沿用用户本次要求：页面只保留必要标题、次级标题、标签和正文，不增加介绍段落、功能说明或意图说明；状态、错误、授权范围及操作后果仅在相关位置呈现关键事实。继续使用共享会话、设置及基础组件。本批未新增前端页面。
