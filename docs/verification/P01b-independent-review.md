# P01b 独立审查（在途实现快照）

2026-09-19 12:00 左右。依据 `docs/plans/2026-09-19-p01b-coding-task.md`，审查者只读当前业务源码、原仓库与原前端，运行限定内存测试和 `/tmp` probe。外部 Claude 为唯一业务 writer；本报告是实现过程中发现的问题，不是最终验收。未运行 PostgreSQL、全仓 check 或读取运营 secrets。

源码根目录：`/Users/zhpeng/workspace/projects/code/company/KeeCo`。下文相对文件均在此目录。原仓库只读目录：`/Users/zhpeng/workspace/projects/code/company/TongminLAIC-AI-Platform/backend`。

## 实测结果

```sh
PATH=/Users/zhpeng/.nvm/versions/node/v24.18.0/bin:$PATH node node_modules/vitest/vitest.mjs run tests/identity-roles.test.ts tests/identity-authorization.test.ts
```

退出码 1：**69 项中 58 通过、11 失败**。日志 `/tmp/keeco-p01b-independent-memory.log`。两文件本次不探测 PG。writer 后续修改须重新验证，不能沿用本快照当最终状态。

另用当前 `src` 实现（esbuild 打包直接源文件，避免旧 dist 掩盖问题）创建真实 `InMemoryIdentityStore`、`InMemoryRoleDirectoryStore`、`MemoryIdentityTransactor`、`InMemoryIdentityAuditLog` 和 `IdentityAuthorizationService`，没有 allow 权限桩。源码 `/tmp/keeco-p01b-independent-probe.ts`，产物 `/tmp/keeco-p01b-independent-probe.mjs`，日志 `/tmp/keeco-p01b-independent-probe.log`。输出：

```text
suspended-actor-role-replacement {"targetRoles":["model_admin"],"audits":1}
invalid-platform-template {"allowed":true,"reason":"allow"}
tenant-permission-in-platform-scope {"allowed":true,"reason":"allow"}
suspended-tenant-role-replacement {"targetRoles":["api_admin"],"audits":2}
```

## 必修问题

### R1：角色修改绕过用户/租户停用检查（实测）

文件：`packages/identity/src/authorization-service.ts`，`replaceUserRoles`。

`authorize` 和 `actorAccess` 有用户状态检查，但 `replaceUserRoles` 直接读取 `directory.effectiveAccess(actor.tenantId, actor.userId)`，没有经过它们，也不检查 actor 是否存在/归属匹配/active、tenant 是否存在/active。上方 probe 已证明停用管理员、停用租户仍能改角色并落成功审计。HTTP 层先 authorize 能挡住部分路径，不能替代领域服务保证：Cordis/其他宿主可直接调用服务，且检查与写入之间还存在撤权窗口。

要求：所有治理入口使用同一最新主体/租户/成员事实检查；actorAccess 也须拒绝未知 tenant 并核对 `actor.tenantId === subject.tenantId`。授权、角色替换、审计的事务边界须防止角色读取后撤权再提交；补真实服务的停用/不存在/跨租户及受控并发撤权测试。

### R2：非法自定义模板可升级平台权限（实测；PG约束待验证）

文件：`authorization-memory.ts` 的 `defineTenantRole` / `effectiveAccess`，`authorization-pg.ts` 的模板 UNION，`role-directory.ts`。

当前已经声明 `TENANT_ROLE_PERMISSION_TEMPLATES` 与 `isTenantRoleTemplate`，但 memory 写入/读取没有使用。只按“是否已知内置角色”过滤，允许 tenant-owned role.permissionTemplate = `system_admin`。probe 给普通 member 绑定这样的 tenant role 后，platform.catalog.manage 返回 allow。

原库 `migrations/0279*` 中 CHECK 只允许 `none/member/team_owner/usage_admin/model_admin/api_admin/tenant_admin`，没有任何平台角色。PG SQL 本身也没有限定 mapped_role.scope/template allowlist，不能依赖未经检查的迁移/导入永远正确。本快照 `docs/verification/P01b-schema.sql` 尚不存在，不能声称 PG已受 CHECK 保护。

要求：写入验证 + 有效权限读取时 fail closed + 候选数据库约束保持一致；scope、tenant、状态及非法模板都要正反测试，不以 memory 与 PG 行为不同接受风险。须覆盖 system_admin/platform_operator/license_admin/platform_auditor 和未知模板。

### R3：platform / tenant 权限作用域被折叠（实测和源码）

`AuthorizationScope.kind === 'platform'` 仅跳过 tenantId 比较，之后仍调用同一个 tenant-bound `effectiveAccess`，没有平台主体来源、独立平台角色绑定或明确跨作用域规则。probe 中 tenant model_admin 在 platform scope 的 model.manage 也返回 allow。无论是否由当前 HTTP 消费，这个 advertised scope 不是已经实现的 authority 边界。

原 `identity/repository/postgres/role.go` 明确有 `rolesForSystemUserSQL` / `permissionsForSystemUserSQL`，要求 `users.tenant_id IS NULL`；当前 UserRecord.tenantId 必需 string，服务对所有主体都要求 tenant anchor，原平台用户无法原样表达。task 已要求受控转换，不能把租户 user.roles 中 system_admin直接当成平台身份对账结果。

要求：先确定平台主体/租户成员的真实数据库映射，清晰限定每个 scope 消费哪些绑定；无法证明的 legacy 平台权限必须拒绝并列对账，不用双重角色名代替迁移。P21a permission port 当前所有请求固定 tenant scope，包括 platform.catalog.manage；需要与上述标准化 scope 共同调整，不能各自造解释。

### R4：未登录 HTTP 不返回 401，而是悬挂（已有测试实测）

文件：`apps/api/src/identity-authorization.ts`。GET roles-governance 和 POST users/roles/update 都写成：

```ts
if (!actor || !(await requirePermission(...))) return reply;
```

actor 为 null 时短路，不调用 requirePermission 发 401，返回未发送 reply。现有两项 HTTP 测试分别 15 秒超时。应确保无主体路径确实发送旧契约 401，复测 unauthenticated/denied/allowed/dependency failure；不要提升 testTimeout 掩盖。

### R5：PG 用户创建的 roles 投影没有从绑定权威重建（源码证据）

文件：`packages/identity/src/pg.ts`，`createUserWithBindings`。

先 INSERT 原 input.roles 到 identity_users.roles，再把 canonicalRoleCode 去重后的 roles 做目录 SELECT INSERT；不检查插入行数，不重新写 projection，返回第一次 INSERT 的 row。于是 employee 可以投影为 employee、binding为member；unknown code可以留在 projection却没有binding，与“projection 只能是绑定投影”的注释和task不符。其他既有 API/E01仍可能读此投影，不能以权限service忽略projection作为一致性证明。

另有 schema缺失时自动 `createUserProjectionOnly` fallback。受控升级前兼容需要明确状态和迁移审计，不能把数据库破损/missing relation正常化成长期第二 authority。候选SQL必须区分租户角色安全回填、平台角色隔离对账和未知code处理。

要求：同事务校验所有roles并写binding，projection从真实binding得到；规范 alias/duplicate/unknown 行为，测试create/find/get/list一致性。只读source发现，尚未跑PG验证。

### R6：治理事务与并发仍不足以声称验收（源码证据）

- PG directory.replaceUserRoles 的 tx可选，缺tx会直接在pool上DELETE→INSERT→projection；中途失败可留下部分授权。至少生产mutation入口必须强制有效同库事务句柄，持久审计也不能偷偷fallback其他连接。
- PgIdentityAuditWriter 对非PG tx不报错而fallback pool，导致错装配时审计不与角色修改原子。Memory版拒绝foreign tx，语义不一致。
- PG替换未先锁定 user/membership anchor；原来没有binding时，并发两个替换各自DELETE空后INSERT不同role，可能留下并集而非一次完整替换。此项目前只有SQL证据，需root用独占schema实测；不能写成已复现PG事故。
- authorization/effective roles 与 permissions为不同读语句，治理授权判断都在transaction外；需要明确一致性窗口并补并发变更与审计失败测试。
- MemoryDirectoryTx先置committed再逐个执行stage closure，遇到commit时closure异常没有rollback。只测试audit.record在stage前throw不足以证明全部fallible commit都原子。close测试本轮也失败，错误被二次discard覆盖。
- 未见独立 membership status/workspace 身份authority；UserRecord.status不能代表停用单个成员关系。task要求此边界，需列明确实现或依赖，不宣称已支持。

## 契约与测试需要纠正的地方

原前端只读核对：`src/client/shared/api/endpoints.ts:601` 使用 GET `/api/v1/identity/roles-governance`；`:721` 使用 POST `/api/v1/users/roles/update` 加 id query。旧路由 `backend/internal/bootstrap/apihttp/router.go:297/308` 分别 gate `workspace.access` / `user.create`。目前新adapter的两条路径和总体DTO方向吻合。

旧 `transport/http/governance.go` 本身就返回 permissions/dataScopes/members等空数组，所以新adapter保留该形状不是凭空造UI成功。但它不能作为“有效角色/权限成员治理已经完整”的证据；task第3项还要求有效角色/权限查询，当前仅有未接线的 `effectiveForUser`。

11 项现有失败不能简单通过放宽矩阵修掉：

- 两项 Cordis 测试误在 dispose 后通过 ctx取已注销service、调用不存在的 ctx.dispose；应在卸载前保留引用并用官方API证明真实 drain和关闭。
- tenant_admin的tenant.manage正例与本文件/原最终矩阵相冲突；当前ROLE_PERMISSION_GRANTS不含该grant，P21a测试不能为了通过给tenant_admin增加平台租户管理权限。
- 原 `RoleCatalogService.Effective` 确实要求 role.read；现有最终目录不含role.read，而测试又期望tenant_admin通过。需指出原产品路径/契约缺口并明确安全迁移决定，不悄悄添加权限或default allow。
- unknown code的旧ValidateRoleAssignment会先拒绝，测试期望invalid_roles是否正确须按原domain/HTTP实证修正，不能单凭测试红而改变原错误语义。
- tags组合正例使用当前tags不合法输入，提前invalid导致成功/撤权路径未真正执行；改合法fixture并测试真实授权/持久审计，禁止改tags域validation迁就身份测试。

矩阵常量已经列出迁移来源并有独立table形状测试；本轮没有顺序执行原全部迁移，因此**尚未独立证明43项最终矩阵完全正确**。已核对0082的平台目录限制与0279模板限制，以及原角色/治理读取源码。最终SQL种子必须逐迁移核对，不用新版注释作为来源本身。

## 尚未完成的交付边界

- 本快照候选 `P01b-schema.sql` 和最终 `P01b.md` 尚不存在，数据库迁移/存量平台角色对账/PG审计原子性均未验收。
- app/bootstrap生产注册未在此写入窗口完成；两个独立Fastify路由/组合memory服务不代表原页面已接线。
- 动态roles撤销有每次读取的正向结构，但用户/tenant替换漏洞、membership缺口、订阅复验、E01消费者和原`isCatalogAdmin`布尔映射仍需整体落地。
- 服务主体、完整组织/成员契约、OAuth/OTP/多登录主机保留后续原目标；不能借P01b缩小范围。

优先顺序：先修R1/R2/R3权限边界和R4悬挂；再完成唯一角色authority/候选SQL/事务并发；最后用正确矩阵fixture跑69项及新增负例，交root安排隔离PG与生产装配。审查者没有修改任何业务代码、根依赖或前端。
