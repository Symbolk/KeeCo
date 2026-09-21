# P01b 首轮终态复验与修复交接

2026-09-19 12:13。原首轮正常终态且 PID 58381 消失后，root 独立运行两文件
**69/69 通过**，日志 `/tmp/keeco-p01b-first-root-tests.log`。

接着对终态源码重新执行独立审查的四个真实内存服务探针，全部仍复现：

```text
suspended-actor-role-replacement {"targetRoles":["model_admin"],"audits":1}
invalid-platform-template {"allowed":true,"reason":"allow"}
tenant-permission-in-platform-scope {"allowed":true,"reason":"allow"}
suspended-tenant-role-replacement {"targetRoles":["api_admin"],"audits":2}
```

日志 `/tmp/keeco-p01b-first-root-probe.log`。原 `.ts` 顶层 await 被 tsx
按 CJS 处理的首次运行不是业务结果；root 将同一临时脚本复制为 `.mts` 后
正确加载当前 TS 源文件，以上来自该次有效重跑，没有使用旧 bundled snapshot。

请完整读 [独立审查](P01b-independent-review.md)。它的在途 58/11 测试数字
已由上述终态 69/69 覆盖，HTTP 401 挂起的旧测试现已通过；不要原样宣称仍失败。
但 R1/R2/R3 四项实测问题确实仍在，必须修复并将反例纳入测试。R5/R6 的 PG
投影、事务句柄与并发授权问题仍须按实际最终代码核实，不用“逐句移植”替代。

## 本轮要求

- 停用用户/租户与 actor scope 约束必须在实际治理写入边界生效；无关系、未知
  租户、非法模板和平台/租户身份混淆拒绝，不把 role 名字当平台主体证明。
- 旧平台用户 tenant_id NULL 的受控映射与新用户租户必填存在差异，必须设计
  明确数据库权威和迁移对账。不能自动把历史 JSON roles 中 system_admin 升权。
- 新增真实 `tests/identity-authorization-pg.test.ts`，只在 root 显式提供独占
  测试连接时运行，编码者不得连 PG。使用候选 SQL 与实际迁移前置，包含旧
  identity_tenants.memory/用户/会话保全、绑定与投影一致、alias/unknown 角色、
  audit 失败整体回滚、缺/外部事务拒绝、并发完整替换、撤权与跨作用域负例。
- 主体/tenant/member 状态、角色绑定与权限读取要有可证明的一致性边界；候选
  SQL 中不确定平台权限行必须隔离对账而非默认继承。
- `createUser` 的 42P01 fallback 不可把故障数据库偷偷当正常旧版本；旧模式
  如确需兼容必须显式受控且不能创建第二独立可写授权权威。不要为了先绿测试
  留自动降级。
- 更新 P01b.md 的“全部交付”表述与真实门禁：69 项通过不证明四个反例安全，
  PG未执行、app未注册、成员/服务主体等剩余范围保持明确。

原独占文件窗口不变，另授权上述命名 PG 测试及同前缀辅助 fixture。root 单独
执行 PG/全仓检查；不要改 E01、protocol、Office、Cursor 的文件或根 metadata。
完整权限目录/原前端行为应落实，不通过禁用合法路径或默认允许掩盖原矩阵缺口。
本轮先收口上述权威正确性；服务主体后续卡由 root 协调，不同时抢改其他领域。
