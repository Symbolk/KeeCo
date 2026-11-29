# 跨网络连接服务

桌面宿主使用同一套配对、证书和资源授权。服务端与两端宿主须包含 `keeco.device-relay.v3`；v1/v2 仍可处理已有中继/远程配对，不能作为完整 v3 能力。`keeco.device-relay.v4` 在 v3 之上增加 TURN 中继通告；未配置 TURN 的部署与旧客户端自动回落 v3。

## 服务配置

服务端 YAML 可指定运营方实际提供的 UDP STUN 服务。不开启该项时没有隐式第三方服务器，公网地址可直接建立连接的设备仍可尝试直连；其他情况通过加密中继连接。

```yaml
peerRelay:
  stunServers:
    - stun:connect.example.com:3478
  iceServers:
    - url: turn:turn.example.com:3478
      username: relay
      credential: <oper shared secret>
```

将示例替换为已部署、获准使用的服务。STUN 与 TURN 域名的全部 IPv4 解析结果必须为公网地址，端口为 1024–65535。客户端在建立连接前解析并固定数字地址；不接受对端 SDP 提供的发现服务。配置通过原设备凭据认证的 WSS 握手交付（TURN 凭据仅在 v4 子协议的 ready 消息中出现）。关闭直连后不使用 STUN/TURN。

TURN 条目要求 username 与 credential 成对提供（共享密钥认证），最多 2 条。凭据只在认证控制通道中下发、仅保存在设备内存，不写入数据库或日志。仅有 TURN（无 STUN）时直连协商也只使用该 TURN。受限网络在未部署 TURN 时的兜底通道仍是 WSS 中继。UDP 3478 的入站规则仅在运营方部署自己的 STUN/TURN 服务时需要；设备本机无需开放公网 TCP 业务端口。STUN/TURN 服务需要独立限速、日志和资源预算，不向客户端分发其管理凭据。

任何配置 PostgreSQL 与设备信任的 KeeCo Web 部署都可以作为连接服务。登录该部署的网页版，在设备授权中打开本机桌面应用，或用另一台设备的 KeeCo 应用扫码并确认。两端设备须选择同一个服务实例。

原 HTTPS 网关需转发 `/api/v1/device-relay` 及其 `/channel/` 路径的 WebSocket Upgrade，保留协议协商头（含 v4）；使用有效服务证书，不关闭 TLS 校验。中继只保留短期通道，每方向限 2 MiB，每通道 30 秒；文件仍按原有分块和回执契约传输。

## 发布与回滚

遵循本目录 README 的测试、发布和下载流程。此功能开发不自动修改正在使用的服务配置，不发布安装包。先部署支持 v3/v4 的测试服务，再让两台设备更新；旧服务会明确提示升级。v4 为增量协商：服务端先升级是安全的（旧客户端继续使用 v3）；客户端先升级同样安全（旧服务端选择 v3）。关闭 `peerRelay.stunServers` 只停止新协商的发现服务；需要立即停用时，由各设备停止跨网络连接或撤销服务凭据。移除 TURN 条目后，进行中的 TURN 会话在各自策略有效期后不再续期，新协商回落 STUN/WSS 中继。

身份迁移 9 只新增连接策略列；运行时会拒绝读取比自身更新的身份 schema。回滚到迁移 8 的旧二进制前必须使用升级前的独立备份恢复，不能删列或改迁移记录。升级不重新分配账号或设备 ID。

## 验证

- `tests/peer-connectivity-cloud.pg.test.ts`：独立 PostgreSQL schema 的真实注册、设备凭据与远程首次配对，无模型替身。
- `tests/peer-remote-connectivity.test.ts`：远程配对、中继、授权期限、撤销、重启及回执恢复。
- `tests/peer-relay.test.ts`：v4 子协议协商、TURN 条目仅在 v4 下发、旧客户端回落 v3。
- `tests/peer-ice-policy.test.ts`：relayed 候选仅在显式配置 TURN 且地址匹配时接受；`resolvePeerIceServer` 公网与凭据成对校验。
- `scripts/acceptance/peer-connectivity-network.mjs --help`：两台物理网络设备上的真实公网 ICE + 固定证书 TLS。仅操作显式指定的接口、STUN/TURN 服务和 SSH 测试主机；报告不包含 SDP、秘密或业务内容。

传输测试、完整云端鉴权测试、桌面安装验收分别记录，不能相互替代。公网直连失败不代表安全连接失败，应继续核验同一授权下的中继与资源访问；证书错误、权限拒绝或操作结果未知不能作为自动重发的理由。
