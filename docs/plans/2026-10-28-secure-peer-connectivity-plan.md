# KeeCo 跨网络安全互联实施计划

**Goal:** 在原设备身份和资源授权边界内，完成异地首次配对、端到端加密中继及 P2P 优先连接。

**Architecture:** 原 `peerConnections` 和 identity 所有者继续负责设备信任与授权。Cordis `peerConnectivity` 服务装配 LAN、WebRTC 和已批准中继，新增受限远程配对引导，不提供全机网络代理。

**Tech Stack:** TypeScript、现有 Cordis、Node TLS 1.3、ws、现有 werift、Zod、SQLite/原 PostgreSQL 服务鉴权、共享 React 组件。

---

设计依据：[跨网络安全互联设计](2026-10-28-secure-peer-connectivity-design.md)。用户已确认方向；本文件为实施安排，以下为完整目标。首轮实现与实际验证状态见文末，不能将局部通过当作整体验收。

执行使用当前工作区，先核对相关 diff，保留其他任务未提交修改。按 `CLAUDE.md` 的开发后统一验证约定，先完成代码与测试用例，再进行统一验证；不在每一小步启动服务或运行测试。无需另建平行账号、会话、任务或资源体系。

## Task 1：契约与原身份所有者扩展

**Files:**

- 修改 `packages/contracts/src/peer-connections.ts`。
- 修改 `packages/identity/src/peer-trust.ts`、`packages/identity/src/peer-trust-sqlite.ts`。
- 新增 `tests/peer-remote-invitation.test.ts`。

**步骤：**

1. 定义 v2 远程邀请判别联合及服务、策略、路由状态 DTO；保留 LAN v1 解析，不修改 v1 的 LAN 语义。
2. 为原 identity 域追加迁移：远程邀请绑定、待确认事务、策略代次、恢复材料及过期/撤销信息。实施时读取最新迁移版本后分配下一个版本，不重写已应用迁移。
3. 扩展原邀请/配对命令，保证本机会话主体解析、UUID v7、原事务去重、单次消费、秘密摘要/密封和审计。
4. 编写过期、并发消费、跨账号、证书替换、重放及崩溃恢复测试。测试不调用模型。

**验收：** S05、S06、S10、S12；新字段缺省不能开启公网能力或扩大旧 Grant。

## Task 2：受限远程引导通道

**Files:**

- 修改 `packages/plugins/src/builtin/connections/service/src/peer-relay.ts`。
- 修改 `apps/api/src/peer-relay.ts`、`apps/api/src/local-peer-relay.ts`。
- 新增 `packages/plugins/src/builtin/connections/service/src/peer-bootstrap.ts`。
- 新增 `tests/peer-bootstrap.test.ts`、`tests/peer-bootstrap-cloud.pg.test.ts`。

**步骤：**

1. 复用服务设备凭据与实例核验，为引导协议增加显式版本/能力协商；旧服务不支持时返回不兼容。
2. 增加有界临时会合通道；票据约束实例、角色、邀请、主体、期限和配额。使用原服务准入，不引入匿名任意转发。
3. 在引导通道内接入原证书固定 TLS，仅开放配对所需操作；保留正常 `acceptTransport()` 的首次配对拒绝。
4. 实现邀请秘密只在内层发送、申请端证书人工确认、回执恢复和邀请端撤销清理。
5. 验证服务路由与已认证端点的绑定；配对后关闭引导通道，正常中继用途仍需当前批准。
6. 编写双独立账号、恶意中继换目标、票据跨通道、引导请求资源接口及取消竞态测试。

**验收：** S01、S04—S06、S09—S11、S16。没有共同获准服务时明确不可用。

## Task 3：Cordis 连接服务与恢复

**Files:**

- 新增 `packages/plugins/src/builtin/connections/service/src/peer-connectivity.ts`。
- 修改 `packages/plugins/src/builtin/connections/service/src/peer-connections-core.ts`、`peer-connections.ts`、`index.ts`。
- 修改 `apps/api/src/local-entry.ts`、`apps/api/src/local-peer-relay.ts`。
- 新增 `tests/peer-connectivity.test.ts`。

**步骤：**

1. 注册 `keeco-peer-connectivity` 和 `peerConnectivity`，原生命周期只创建一份中继客户端。
2. 将替代传输返回值扩展为字节流及实际路径事实；保留 LAN 适配的子网限制。
3. 实现 `lan-only / direct-preferred / relay-only`、有效期、配置保存和恢复；旧用户缺省继续 LAN。
4. 区分网络不可达、安全失败、权限拒绝及结果未知。仅可达性失败允许切换已批准路径。
5. 接入取消、退避重连、网络变化、卸载释放以及原业务回执查询；禁止换路产生新业务提交。
6. 编写请求成功但回执丢失、重启恢复、配置撤销和连接泄漏测试。

**验收：** S03、S08—S11、S13、S14。

## Task 4：公网 WebRTC 适配

**Files:**

- 修改 `packages/plugins/src/builtin/connections/service/src/peer-webrtc.ts`。
- 新增 `packages/plugins/src/builtin/connections/service/src/peer-ice-policy.ts`。
- 修改 `tests/peer-webrtc.test.ts`。
- 新增 `tests/peer-ice-policy.test.ts`。

**步骤：**

1. 核实已安装 werift 的配置、候选过滤、默认 STUN 和取消端口；不能落实目的地与接口约束时拒绝启用。
2. 保留无授权时清除公共 STUN/TURN 的行为，仅消费本机批准的 STUN 配置；本期公网兜底采用 WSS。
3. 在实际探测前检查候选类型/IP/范围/数量，处理未授权私网、loopback、元数据地址及 DNS 重绑定。
4. 将 SDP 协商绑定配对与策略代次，经原加密信令发送；拒绝非数据媒体与不可靠通道。
5. 提供实际所选 ICE 路径证据，禁止将中继候选标为直连。
6. 编写真实 DataChannel + TLS、未授权网络访问阻断、过期协商、取消清理与仅中继零候选测试。

**验收：** S02—S04、S07、S13、S14。真实异地成功需 Task 7 的物理网络证据。

## Task 5：身份错误、撤销和受控换钥

**Files:**

- 修改 `packages/plugins/src/builtin/connections/service/src/peer-tls.ts`、`peer-connections-core.ts`。
- 修改 `packages/identity/src/peer-trust-sqlite.ts`、`peer-authorization-sqlite.ts`。
- 扩展 `tests/peer-lan.test.ts`、`tests/peer-relay.test.ts`。
- 新增 `tests/peer-key-renewal.test.ts`。

**步骤：**

1. 拆分 TLS 目标证书异常与网络失败，所有传输使用相同固定证书验证，不允许安全失败换路。
2. 保证所有资源访问重验 Grant，并将撤销事件/代次接入在途通道和后台心跳检查。
3. 增加到期检测和受控换钥命令：本机授权、保留账号/设备实体 ID、原配对停用、旧 Grant 不继承、密钥密封和审计。
4. 处理换钥落盘失败/重启恢复，核对历史密文依赖，不提前删除解密所需材料。
5. 编写旧证书复用、过期证书、轮换中断、时钟回拨、撤权期间请求与存量连接终止测试。

**验收：** S04、S08、S09、S12。任何透明轮换实现超出本期，需要更新设计后再实施。

## Task 6：共享连接界面闭环

**Files:**

- 修改 `apps/api/src/peer-connections.ts`。
- 修改 `src/client/app/pages/LocalPeerConnections.tsx`、`LocalPeerConnections.css`。
- 新增 `src/client/app/pages/LocalPeerConnections.test.tsx`。
- 新增 `scripts/acceptance/peer-connectivity.mjs`。

**步骤：**

1. 同一本地管理入口增加远程邀请、服务选择、网络策略、轮换和路径状态；继续验证本机会话与同源，不挂载到远端资源入口。
2. 同一页面完成 LAN/跨网络选择、邀请预览、双方确认、连接状态、资源授权和撤销；不另建会话界面。
3. 取消手填远端云设备 ID 的普通路径，改用内层认证后的路由绑定；显示服务来源和必要授权后果。
4. 保存与重开读取同一后端事实；失败保留输入，恢复原事务，键盘取消/重试/焦点可用。
5. 编写状态与恢复行为测试，隔离浏览器验证桌面、390px、键盘与主题；不靠文本匹配测试冒充真实保存消费。

**验收：** S01、S09—S13、S15；旧 LAN 用户路径保持可用。

## Task 7：统一验证、真实网络与发布依据

**Files:**

- 新增 `tests/peer-connectivity-cloud.pg.test.ts`。
- 新增 `scripts/acceptance/peer-connectivity-network.mjs`。
- 更新 `scripts/acceptance/README.md`。
- 新增 `docs/reviews/2026-10-28-secure-peer-connectivity.md`（实施后记录实际证据，不预填通过）。

**步骤：**

1. 完成全部代码与测试静态交接后，运行构建、相关类型/边界检查及测试；以下命令仅为届时执行入口。
2. 检查每个 `.pg.test.ts` 都使用独立 schema、明确失败/跳过原因及清理，禁止共享库写入和静默跳过后计为通过。
3. 在获准公网服务与两处独立网络上执行首次配对、P2P、禁 UDP 中继、断网恢复、撤销和轮换；记录版本、网络条件及实际路径。
4. 验证原文件读取与会话继续；若触发智能体，通过真实模型网关并核对授权与计量，未配置实际模型则如实记录未验证。
5. 分别记录 macOS/Windows，手机与在线 Web 单列支持范围。运行库测试不能替代安装包和物理设备验收。
6. 记录 S01—S16 的证据、失败及未验证项，并核对临时数据库/附件/cookie/服务/票据均清理；发布继续遵循既有发布流程。

统一验证命令（其中新测试和脚本需按以上任务实现，不能将当前不存在的入口当作可运行能力）：

```sh
node node_modules/typescript/bin/tsc -b apps/api
node_modules/.bin/vitest run tests/peer-lan.test.ts tests/peer-relay.test.ts tests/peer-webrtc.test.ts tests/peer-network-selection.test.ts tests/peer-remote-invitation.test.ts tests/peer-bootstrap.test.ts tests/peer-connectivity.test.ts tests/peer-ice-policy.test.ts tests/peer-key-renewal.test.ts
node_modules/.bin/vitest run tests/peer-bootstrap-cloud.pg.test.ts tests/peer-connectivity-cloud.pg.test.ts tests/peer-relay-cloud.pg.test.ts
npm run typecheck -w @keeco/client
npm run test -w @keeco/client -- app/pages/LocalPeerConnections.test.tsx
node scripts/acceptance/peer-connectivity.mjs
node scripts/acceptance/peer-connectivity-network.mjs
```

新增脚本须提供使用说明和 `--help`，缺少获准服务、第二网络或隔离配置时失败关闭，不默认连接公共服务或日常库。报告同时包含 `passed`、`cleaned`、实际执行项和未验证项；总体验收不能仅凭单个布尔值判断。

## 完成条件

用户能在两个不同网络下首次配对并使用明确授权的 KeeCo 资源；实际连接路径可核验，安全失败不会降级，撤销和重启恢复有证据，旧 LAN 行为与原账号/数据归属不变。S01—S16 的适用项全部执行通过后才能声明本期跨网络安全互联完成。

2026-10-28 首轮研发已实现远程邀请、受限引导、Cordis 宿主装配、服务选择与有效期、核对码、同一身份重启恢复及产品入口重整。当前没有完成 S01—S16 全矩阵，不能声明跨网络方案整体验收完成。

- 身份存储沿用原表，追加 peer 迁移 7；没有改写已执行迁移。
- 协议支持通过 `keeco.device-relay.v2` 子协议显式协商；保留旧中继 v1 的业务连接。旧服务不具备远程首次配对时明确报错。
- 现有设备首次跨网配对通过已授权服务的加密中继完成，业务 TLS 在中继流内；不启用系统 VPN。
- `tests/peer-remote-connectivity.test.ts` 使用独立 SQLite、真实 TLS/WebSocket 验证，复用已有 LAN/relay/WebRTC 测试。它不代表物理公网或完整云端注册链路验收。
- 普通设备页已移除网卡、端口、远端云设备 ID 的手工输入。资源授权与连接授权独立。
- 模型设置已改用 `PersonalModelSettings`，旧 MaaS 个人管理表单入口统一转入同一组件；真实模型验收经现有授权与计量链路完成。
- 待完成：公网 STUN/P2P 与候选安全约束、完整受控换钥流程、首次配对过程中各崩溃点和回执丢失矩阵、双物理网络与受控服务发布。用户当前反馈要求先修复产品入口，以上未完成项不在 UI 声称可用。

实际证据见 `docs/reviews/2026-10-28-peer-connectivity-and-model-settings.md`。

## 2026-10-29 完整连接实现跟进

已补齐公网 ICE 候选限制及 STUN 装配、连接策略持久化和代次、实际路径观察、撤销控制通道、回执丢失不重发、退避恢复与卸载边界；复用并补正了工作区现有受控证书更新。真实云端准入与浏览器保存/恢复已在隔离环境验证，Mac 与远端 Linux 的真实公网直连也已成功。部署配置入口是 `peerRelay.stunServers`，没有默认第三方服务器。

本轮完整实现的代码和分项证据见 [10 月 29 日记录](../reviews/2026-10-29-peer-connectivity.md)。未将源码完成等同于公开服务/安装包发布，未推定 Windows、手机或全部运营商组合通过；各验收边界以该记录为准。
