# A2A 生产适配首次架构复核

2026-09-19 13:05。原生产会话已正常结束，root 确认其命令退出 0。
新生产套件与新增 PG 尚待 root 验收；下述架构错误须先修。

`apps/api/src/a2a.ts` 和 P25b 报告把 `unsealPeerCredential` 绑定到既有
gateway_api_keys 的“密钥库读取器”，这是错误接点。该表存储不可逆 tokenHash，
plaintext 只在 create/rotate 返回一次。它验证外部客户端进入本部署的机器
凭据，不存外部 A2A 对端可解密的 bearer credential。不能从 hash 解密、转发
本部署入站凭据给对端，也不能因此修改 P01c 保留 plaintext。

生产入站机器认证仍消费 P01c 真实认证端口；出站凭据需由已批准 peer 所属的
数据库加密配置引用提供，复用 packages/secrets 的 SecretsBox，不自建加密算法
或第二身份权威。采用 tenant/workspace/peer/origin/credentialRevision 的密封
绑定、当前批准和主体授权复验；缺记录拒绝，不降级匿名。密钥来自显式管理
输入/授权导入，不从 YAML inventory、环境变量或真实秘密读取。

保持原 protocol-a2a、新API a2a.ts、命名测试及候选SQL独占范围，实际实现该
出站数据库凭据接点（memory/PG、旋转/撤销/跨scope和origin拒绝），明确管理
授权窄端口，给 root 真实 SecretsBox+loopback 两端互操作验证。P01c 尚在途，
未就绪的入站服务账号接点给出精确消费位置，不编辑其文件。审核当前用户
出站权限也不能仅以“同部署租户”代替针对 approved peer 的当前授权。

继续完成原生产目标；保持真实 Run/发布链、未知结果与取消语义。无 PG、
全仓check、app.ts、其他包或共享 runtime build 修改。依赖变更先报root；
包级 -p/noEmit 可用，不在共享依赖错误上无限 tsc -b 重试。
