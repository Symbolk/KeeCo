# 企业管理（身份/角色/权限域）复杂度评估与简化方案

> **已被取代**：本文档的 P0—P2 保守分期已由目标模型设计
> `2026-09-20-identity-rbac-target-design.md` 取代（所有者指示一次性理清）。

2026-09-20 · root=Kimi · 应所有者要求评估「企业管理部分太复杂、用户不友好」。
约束：前端页面不重设计（AGENTS.md）；已应用迁移不可改；角色矩阵是对旧系统
migration 序列的兼容回放（pin 测试锁定）；当前 profile = 本地后端基座，不是
已认证的企业产品。

## 1. 现状盘点（数字）

| 层             | 数量                                                                       | 出处                               |
| -------------- | -------------------------------------------------------------------------- | ---------------------------------- |
| 内置角色       | **10**（platform 4 + tenant 6）                                            | role-directory.ts ROLE_DEFINITIONS |
| 权限码         | **53**（legacy 43 + r22 资源 10）                                          | 0040 + 0050 seed                   |
| 租户自定义角色 | 第二套平行体系（identity_tenant_roles + permission_template + 分配 scope） | 0040                               |
| 机器主体       | 服务账号（scopes[] + owner）+ 网关密钥 + 治理密钥                          | P01c r19                           |
| 前端暴露       | 租户侧 6 角色下拉（成员/团队负责人/用量/模型/API/租户管理员）              | UserManagementPage.tsx             |

## 2. 复杂性的具体来源（不是数量本身，是结构）

1. **细分角色是 tenant_admin 的微小真子集**：api_admin 3 码、model_admin 4 码、
   usage_admin 5 码、team_owner 4 码——而 tenant_admin 是 37 码超集。用户要做
   「让某甲能管模型」这个决定，必须先理解六个角色的边界；99% 的场景只需要
   管理员/成员两档。
2. **矩阵有两处反直觉**（legacy 逐 migration 回放带来的真bug语义）：
   - `member` **没有 `workspace.access`**（0238 member-minimalism）：最常见的
     角色按矩阵进不了工作台；member 只有 usage.view_self + workflow.author
     （+ r22 的 plugin.read/invoke）。
   - `system_admin` **没有 `workflow.author`**（0238 只给了 member/employee）：
     最高角色反而不能编排工作流。
3. **两套角色体系并存**：内置角色 + 租户自定义角色（模板 + 作用域分配），
   自定义体系要求管理员理解全部 53+ 权限码才能用——这是专家模式，不应该是
   默认路径。
4. **权限码粒度混杂**：用户概念（team.manage）与基础设施（sandbox.* 8 码、
   tenant.skill.* 12 码、agent.runtime.*）平铺在同一目录里，对企业管理员
   全部可见。
5. **机器主体复制了人的模型**：服务账号 scopes 是平行于角色授予的第二套
   权限集，加上网关密钥、治理密钥，三套凭据叙事并存。

## 3. 不可动与可动

- **不可动**：已应用的 0040/0050 迁移、53 码目录本身、角色码枚举（pin 测试 +
  生态兼容契约）、前端页面结构。
- **可动**：默认授予矩阵的**新播种值**（对新环境/新租户生效的迁移）、角色的
  产品暴露策略、自定义角色体系的默认开关、文档与 API 叙事。

## 4. 简化方案（分层，按风险升序）

**P0 叙事与默认路径（无 schema 风险，建议立即做）**

- 产品语义收敛为 **2+1 档**：管理员（tenant_admin）/ 成员（member）为默认
  路径；api/model/usage/team_owner 四个细分角色归入「高级分工」——保留可授予，
  但文档、引导与默认值不再要求用户理解它们。
- 服务账号与密钥统一归入「集成/API」叙事：一个入口（集成页），而不是与人
  平行的管理体系。
- 本地 foundation profile 下平台侧三角色（platform_operator/license_admin/
  platform_auditor）标记为「平台运营保留」，不出现在任何默认叙事。

**P1 矩阵修正（改新播种值 + pin 测试，需所有者点头）**

- `member += workspace.access`：让默认角色能进工作台。这修正的是 legacy
  回放带来的语义 bug，但会改变 pin 测试与 0040 之后新建环境的授予——
  以新迁移（改变的是"新播种"，存量 DB 行不动，想要一致可附一次性 UPDATE）。
- `system_admin += workflow.author`：同理。
- member 的 r22 资源授予（plugin.read/invoke）维持不变。

**P2 自定义角色体系降级为专家模式（中风险）**

- identity_tenant_roles 体系保留在 DB（兼容），其管理 API 默认不挂载
  （config 开关，默认关），文档标注「实验性，需要理解权限码目录」。
- 配套：permissions 目录 API 的 listPermissionCatalog 对非平台主体隐藏
  sandbox._/agent.runtime._ 等基础设施码（按前缀过滤的呈现层，不删行）。

**P3（暂不动）**

- 不动前端 6 角色下拉（AGENTS.md 前端约束）；若 P0/P1 落地后仍觉得选项
  过多，再单独评估前端微调（那是一个选项数组，不是页面重设计）。

## 5. 与在途工作的依赖

- r23 目录同步（provisioning↔directory）落地前，任何「以目录为唯一权威」
  的收编都阻塞——P1 的矩阵修正可以与 r23 同轮或紧随其后，共用一次迁移编号。
- MCP 管理面落地轮需要 member/角色的 mcp.* 语义已定：当前设计 mcp.* 不给
  member（操作员批准事项），与 P0 的 2+1 档叙事一致，无需调整。

## 6. 建议决定

请所有者选择执行面（可多选）：
A. P0 叙事收敛（文档/默认值/挂载策略，root 直接做）；
B. P1 矩阵两处修正（member workspace.access、system_admin workflow.author，
走 0051 之后的迁移编号，pin 测试随动）；
C. P2 自定义角色专家模式开关（config 新增 identity.customRoles 开关，默认关）。
