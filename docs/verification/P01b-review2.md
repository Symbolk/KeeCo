# P01b review1 独立终态验证与 P01c 接续

2026-09-19 12:42。原 Claude review1 正常终态且 PID 已消失。root 实际执行
两内存文件 82/82；另 authorization + PG 文件共 36 项，34 通过/2 失败，
其中 PG 16 项有 14 通过/2 失败。命令第一次含不存在的 authorization-api
路径，Vitest 实际只运行两文件；没有把未匹配文件算通过。

日志 `/tmp/keeco-p01b-review1-root-memory.log` 与
`/tmp/keeco-p01b-review1-root-tests.log`。随机独占 schema 测后已由用例清理。
停用 actor/tenant 与平台scope独立探针已正确拒绝；原非法模板探针缺新tx参数，
其 transaction-required 结果仅证明端口拒绝，不冒充模板验证。PG 实际合法tx
路径对非法 system_admin 模板的服务拒绝已通过。

## 修复后顺序完成服务主体目标

1. `authorization-pg.ts` 中 `'client' in tx` 在 tx=undefined 时抛原生 TypeError，
   而非明确事务句柄拒绝；真实 PG 用例 :413 失败。覆盖 null/undefined/外部
   句柄且零 SQL，所有写端口一致。不能只改期望去接受实现偶然异常。
2. PG 用例 :630 的 raw invalid-template INSERT 缺必需字段，收到 23502
   而非 CHECK 23514。补全有效基线字段，仅让 permission_template 非法；
   不删 CHECK 断言、不改SQL约束迁就错误fixture。保留合法define/assign链。
3. `PgIdentityStore.createUser` 仍自动在 42P01 且消息含 identity_user_roles 时
   写 projection-only。无论注释叫 controlled，运行时没有显式已批准旧模式，
   生产缺表/故障可触发同降级，违背 review1 要求。默认严格失败；若迁移
   fixture/受控旧schema必须支持，提供显式窄模式且只在已审查迁移入口选择，
   正常应用不得默认启用。不要借平台role JSON制造另一可写授权权威。

完成以上后不必只交小轮报告，继续
[服务主体完整目标](../plans/2026-09-19-service-principal-integration.md)。
现正式分配原会话 C1、C2、C5 可独立部分：

- 原 identity/review 文件范围继续保留；新增 service-accounts 域、命名测试、
  P01c报告/候选SQL。
- 明确释放 `packages/model-gateway/src/access/**` 给此会话，允许必要包index
  的显式导出与 `tests/gateway-service-accounts*.test.ts`；Cursor 已转 P07-L，
  不再持有模型迁移窗口。仍不能修改 catalog/dispatch/计量或其他模型文件。
- 新薄适配 `apps/api/src/service-accounts.ts`、`protocol-authentication.ts`
  与命名测试可写；不改 app.ts/bootstrap/运行时绑定/协议包/根metadata。
- 真实六路由按 api.manage 合同，实现数据库服务主体 + 既有 gateway_api_keys
  签发/轮换/撤销、hashscheme准确区分与scope交集。owner不是运行用户替身。
  C3由E01、C4由协议writer消费你冻结端口；先交可用接口事实并继续独立实现，
  不因跨域接线未完成停在空接口。依赖需求给root，不安装新依赖。

Node24。禁止 PG/全仓check/真实配置秘密/生产导入/提交发布，root 串行实际
PG 验证。候选SQL交root编号，不改历史迁移。完整 P01 企业权限/组织等范围
保留；局部服务主体目标不替代总目标。
