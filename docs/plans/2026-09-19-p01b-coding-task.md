# P01b：身份权限权威与角色治理

状态：2026-09-19 11:30 已分派 Claude Code（zai/GLM-5.3），日志
`/tmp/keeco-p01b-claude.jsonl`。E01 第五轮已结束；第六轮明确排除 identity，
本任务独占以下写入范围。不得与 E01、P21a 同改公共文件。

本任务推进总计划 S2/P01 的真实权限闭环，保留现有密码、会话、迁移和原前端。
不是替换登录实现，也不以本切片完成代表组织同步/OAuth/OTP/服务账号/多租户
迁移全部完成。后续这些能力仍保留总范围，必须分别落实。

## 已确认的缺口与依据

- 当前 `IdentityStore` 只有单租户 UserRecord.roles 与 session CRUD；没有
  角色/权限目录、角色绑定、有效权限查询或治理事务。
- `app.ts` 多处用 system_admin/tenant_admin/model_admin 的一个共同布尔值
  传给不同领域。此映射不能证明领域要求的权限码，也不能代表平台共享目录授权。
- P21a 需要 tenant.manage、workspace.access、platform.catalog.manage 的
  真实授权来源；E01 服务主体目前无真实身份权威应保持拒绝。
- `migrations/0032_core_memory.sql` 已创建 `identity_tenants` 并保存 memory。
  新迁移应扩展已有租户表并保留数据，不再创建第二份租户权威。

旧仓库仅作只读来源：
`/Users/zhpeng/workspace/projects/code/company/TongminLAIC-AI-Platform/backend/`。
至少对照以下实际实现及其相关测试：

- `internal/modules/identity/domain/identity.go` 的角色分类、employee→member、
  ValidateRoleAssignment，以及 tenant/user 状态。
- `internal/modules/identity/service/roles.go`、`membership.go`、
  `tenant_administration.go`、`authorization_matrix_test.go`、`runtime_context.go`。
- `internal/modules/identity/repository/postgres/role.go`：直接角色与有效的租户
  自定义角色 permission_template 合并；scope/active/tenant 过滤；平台用户
  与租户用户路径不同。不得只复制初始 seed，忽略后续迁移中的撤销/新增规则。
- `migrations/0002_seed_dev_data.sql`、`0082_platform_catalog_permission_expand.sql`
  及全部后续 role_permissions/tenant_role 变更。0082 明确共享目录变更权限
  只授予 system_admin，tenant_admin/model_admin 不得因此自动获得。
- 原 identity HTTP 路由与前端 roles/permissions/effective/角色修改契约，
  从当前 API ledger 定位文件行证据，不发明替代前端 DTO。

## 写入窗口（需领取后生效）

`packages/identity/src/**` 的权限/角色/成员权威增量，保留既有 API；
新 `apps/api/src/identity-authorization.ts` 薄适配器与域路由注册器；
`tests/identity-authorization*.test.ts`、`tests/identity-roles*.test.ts`；
`docs/verification/P01b.md`、`P01b-schema.sql`。
根 metadata、迁移编号、bootstrap/app 注册由 Codex 协调；不改 E01 的 runtime、
collaboration、model-gateway 或 P21a 域源码，不改前端和历史迁移。

## 必须实现的行为

1. 在 identity 内提供一致的有效权限读取/判断服务。输入来自经过认证的主体
   和明确资源范围，不能信任 body 的 roles/permissions/admin/tenantId。
   每次判断核实用户、租户及成员关系/角色绑定状态；跨租户、停用、缺依赖、
   未知权限、非法模板必须明确拒绝。平台作用域与租户作用域不能互相混淆。
2. 权限目录、角色目录、绑定及自定义角色模板的有效权威在数据库；内存版仅供
   行为测试。不得新增 YAML 权限清单或把角色名判断散落到业务插件中。
   先从旧迁移顺序导出最终权限矩阵并用来源证据核实，再实现/种子化。
   既有 UserRecord.roles 与新角色绑定必须明确唯一权威和受控迁移策略，
   不允许两套独立可写目录长期并存；任何兼容投影需可核对、不能授予额外权限。
3. 迁移角色目录查询、权限目录查询、用户有效角色/权限查询和角色替换。
   保留旧自赋角色禁止、tenant_admin 只能分配租户角色、未知/空角色集合拒绝、
   有效资源范围检查等规则。权限修改与持久审计同事务，失败不能留下部分授权。
   并发角色替换及“最后管理员”规则以旧行为和既有治理约束为准，不凭空删规则。
4. Session 仍是认证权威；角色/成员/租户撤销后的下一次请求/订阅复验读取最新
   权限，不能依赖登录时缓存的 roles。退出会话不取消持久 Run；禁用账号/撤权
   会影响后续准入/派发，消费接线与 E01 的职责分开。
5. 用窄端口适配 P21a 三个权限码，并给出其他现有领域需要替换的布尔映射清单。
   adapter 不 default allow。生产 API 注册等待公共文件窗口，不把只写 adapter
   算作已接通；最终必须以真实权限服务驱动 HTTP 正反例。
6. 官方 Cordis Service/plugin 提供 identity 权限能力；组合根创建 Context。
   不造新 runtime/DI；dispose 停止准入并等待拥有的调用，借用 pool 归所有者。

## 数据与验收

- 先准备 forward-only 候选 SQL，不改已应用迁移、不直接运行共享 PG。
  保留 identity_users/password/session、identity_tenants.memory 与现有引用。
  显式记录单租户既有数据到平台/租户/成员作用域的转换；无法确认的平台角色
  绑定不得自动升级权限，应报告需要对账的行。
- 表驱动测试必须来自旧最终权限矩阵，覆盖每个角色的正/反授权、平台目录三类
  管理员差异、跨租户/工作区、成员停用、租户停用、自定义模板 scope/撤销、
  缺依赖拒绝、角色替换事务回滚与并发；不是只给 permission port 一个 allow 桩。
- PG 测试支持显式独占测试配置与临时 schema，不读 config/local.yaml，
  不依赖环境变量提供服务配置；执行由 Codex 串行负责。
- 用真正的 identity + permission + branding/tags 服务做组合约测试，证明
  成员能按旧规则读、无权不能改、system_admin 的合法修改可成功并有持久审计。
  E01/协议 service-account 仍需独立后续权威，不能把服务主体变成用户。
- 定向 typecheck/lint/format/内存与回环测试；不给其他在途文件修补或跑全仓
  check。报告明确代码、接线、真实数据库与旧前端验证各自证据及剩余项。

本任务之后继续 P01 登录主机/服务账号、组织与成员全契约、企业认证与数据迁移；
这些不是被本任务排除，而是后续有独立写入窗口的原目标工作。
