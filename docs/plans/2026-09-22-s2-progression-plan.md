# S2 推进计划：ToB/ToC 分形与身份治理（2026-09-22）

## 背景

S1（运行时可靠性收口）已于 2026-09-22 完成并归档（docs/verification/2026-09-22-s1-closeout.md，
账本第三十八轮）。S2 范围取自 `docs/plans/2026-09-20-identity-rbac-target-design.md` 的
未落地决策与 S1 收口遗留的目录治理项：

- **D7 租户分形**：`identity_tenants.kind` = `personal | organization`。personal = 单人空间，
  创建者即 tenant_admin，成员/角色/团队面整面隐藏，可整体 purge 删除；判定管线完全不变。
- **D8 注册供给分形**：默认 ToC——自助注册是原子事务（建 personal tenant + 用户
  （tenant_admin）+ 目录绑定）；ToB 经企业识别码开通（组织租户创建仍是平台运营动作）。
- **D10**：per-tenant 身份拓扑不动（(tenant_id, email) 复合身份）。
- **目录治理**：deepseek 直连路由登记的 `openai.responses` API 与厂商实际不匹配（HTTP 400），
  S1 验证中实证，需修正目录数据。

## 已完成（S2 内）

| 切片               | 内容                                                                                                                                                                                                                | 证据                                                       |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| RBAC 阶段 2 首切片 | D3 呈现分层（`permissionDomain()` / `isInfrastructurePermission()`，租户主体目录视图 43→31）；L2 专家模式（`identity.customRoles.enabled` 默认关，`defineTenantRole`/`assignTenantRole` 走 withinTenantGovernance） | tests/identity-d3-expert-mode.test.ts 8 项；账本第三十九轮 |

## 切片规划与进度锚点

每个切片的完成定义：代码/迁移落地 + 定向测试绿 + 全量门禁（vitest 后端/前端、lint、tsc、
build、prettier、check-boundaries）绿 + 账本追加校正节。前端冻结：本轮只交后端契约，
管控面 UI 裁剪是前端后续工作，不新增前端必填契约。

| 切片 | 内容                                                                                                                                                                                      | 状态                  |
| ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------- |
| A    | `0073_tenant_kind.sql` 迁移（kind 列，存量='organization'，CHECK 约束）；center tenants 面读出 kind（additive，不破现有契约）；identity 包导出 `TenantKind` 类型                          | ✅ 完成（第四十轮）   |
| B    | 自助注册原子事务：`IdentityService.registerPersonalAccount`（建 personal tenant + 用户 tenant_admin + 目录绑定，单事务）；公开注册端点（无前置条件，D8 默认 ToC）；重复邮箱 409           | ✅ 完成（第四十一轮） |
| C    | kind 驱动管控面裁剪的后端契约：personal 租户的成员/角色/团队/自定义角色面返回 kind 裁剪信号（整面隐藏语义 = 概念不存在，不是 403）；personal 租主的自我保护（不可退出自己、不可降级自己） | ✅ 完成（第四十二轮） |
| D    | 企业识别码面（D8 ToB 入口）：识别码颁发/吊销/换发（运营面，留审计）；凭码加入组织的原子事务（personal → organization 成员，personal 空间保留或合并按设计）                                | ✅ 完成（第四十三轮） |
| E    | personal 空间整体删除（purge 级联，消费者删除权）                                                                                                                                         | ✅ 完成（第四十四轮） |
| G    | 目录治理：deepseek 直连路由 API 修正（openai.responses → 厂商实际支持的 API）                                                                                                             | ✅ 完成（第四十五轮） |

## 现状盘点（2026-09-22，切片 A 前）

- `identity_tenants`：0032 建表，0061 加治理字段（status/plan/region/…）；锚点 upsert 在
  `PgIdentityStore.createUserWithBindings`（ON CONFLICT DO NOTHING，不写 kind——personal
  租户的 kind='personal' 必须由注册路径显式指定，锚点 upsert 不许覆盖）。
- `IdentityService` 是 tenant-scoped（`this.tenantId`），`createUser` 服务 CLI/admin 面；
  **当前无自助注册 HTTP 端点**（注册供给 = CLI `users create` / 身份管理面）。
- center 租户面在 `apps/api/src/tenants.ts`（直查 pool，SELECT *），wire 函数 additive
  扩展即可。
- 判定管线（RoleDirectoryStore/authorize）按 D7 原则不感知 kind，不为其扩接口。
- 迁移编号：0069–0072 已被并行会话占用，本线从 0073 起。

## 环境注意

- 改 packages 后必须 `npx tsc -b <pkg>` 重建 dist，apps 才认新 API。
- PG 测试真实跑（127.0.0.1:55432，schema keeco）；vitest fileParallelism:false，全量约 3 分钟。
- 工作区有并行会话活跃（agent-debug 线）：全量测试遇 PG 死锁/行消失先 `ps aux | grep vitest`
  确认并行干扰再复跑；check-api-coverage 台账行号漂移用 `--write` 重同步。
