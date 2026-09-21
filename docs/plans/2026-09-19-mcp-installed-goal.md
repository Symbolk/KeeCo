# 标准安装到 MCP 真实调用目标

2026-09-19 13:07。负责人 Codex migration_review。标准安装根 87/87，MCP根
53/53，现接通二者。先读取原目标、README/architecture、P25d-install.md 与
P25d-mcp.md；底层为官方 Cordis，不能创造另一执行/身份权威。

唯一写窗：packages/protocol-mcp/src/**、新 apps/api/src/mcp-invoker.ts、新
tests/mcp-installed\*.test.ts、新 fixtures/mcp-installed/**、验证报告
docs/verification/P25d-mcp-installed.md 与候选 SQL。不改 plugin-platform、
imports、skills/artifacts、runtime/identity/其他协议、app.ts、根metadata。
依赖/公开端口缺口给 root 精确声明，root串行补。现MCP已冻结无其他writer。

实现可注入 StandardResourceOwner 的实际 MCP owner，持久绑定 acquisitionKey、
安装 revision/controlVersion/组件/Artifact digest；配置必须从已登记且核验
真实字节的标准组件派生，命令/地址/凭据声明不自动成为平台批准。复用实际
StandardPluginService.authorizeComponent 逐次复查，release先持久围住late
acquire，再确认 owned IO 释放；未知释放/跨进程未能确认不能假成功。

MCP连接批准配置与本部署入站身份分别建模，复用 SecretsBox 及既有认证
领域。对端凭据必须数据库密封绑定 scope/installation/component/origin，
不能从 gateway_api_keys hash 取出出站secret，不建第二用户/服务账号库。
组件激活、重复启用、禁用/升级/撤销和重开保持确定性，失败无可执行半状态。

提供实际 PluginToolInvoker/MCP 连接的薄适配与当前 InvocationContext 传递。
E01正在实现 unknown receipt R：读取具体接口，给缺口精确签名；不得将MCP
unknown塞进普通output报成功，不修改runtime。Cursor正在修P07隔离缺陷，
未验收前不接其版本作为生产安全边界；可独立完成真实受控HTTP官方SDK调用、
持久权限及恢复测试，隔离stdio生产接线明确等待真实安全宿主，不静默降级。

用真实 StandardPluginService + ArtifactService + MCP官方SDK loopback server
验证安装→授权激活→工具调用→撤销拒绝→真实close；并测late acquire/release、
重启恢复、跨tenant/主体/组件/版本、凭据泄漏、并发相同key、unknown不重发。
只运行memory/自有loopback及包级检查，编写随机独占schema PG交root运行。
禁止PG/全仓check/共享runtime tsc-b/真实配置秘密/提交发布。自主完成业务实现、
回归和交付，不止于新接口或继续罗列缺口。资源拥有者需证明实际释放。
