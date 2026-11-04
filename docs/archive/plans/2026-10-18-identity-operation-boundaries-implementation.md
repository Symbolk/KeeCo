# 身份与操作边界分阶段实施方案

状态：2026-10-18 已实施 P1，限本地身份授权服务的操作上限及前端产品形态投影。P2–P5 尚未实施；不代表全部管理 API、云端会话和 Agent 工具已经隔离。验证与已知失败见 [P1 实施记录](../reviews/2026-10-18-identity-operation-boundaries-p1.md)。

**Goal:** 将已确认的身份关系架构分阶段实现，首先完成使用端与管理操作的可测试隔离。

**Architecture:** 账号关联身份，企业成员、资源授权、费用授权分别由所属领域维护。应用端只消费使用能力，Web 支持使用和管理；产品形态不由角色、URL、localStorage 或调用方请求声明授予。执行主体、Agent 定义和任务委托分别表达。

**Tech Stack:** 复用 TypeScript、Fastify、React、identity/contracts 包及现有 SQLite/PostgreSQL 适配器，不引入新身份供应商或独立微服务。

---

## 授权与工作区

用户本轮明确要求开始研发，承接已确认设计。统一验收会话已结束；本轮在现有工作区继续增量开发，既有验收快照只代表此前代码，不覆盖本轮变更。保留所有原有未提交改动、日常桌面宿主及 SQLite 配置；不恢复其他会话，不发布或迁移生产数据。

## 已确认的架构及操作分类

- 使用：任务、会话、资源读取与调用、本人获准的内容编辑、个人工作流、个人定时任务、本人用量。
- 个人自助（使用侧）：本人身份连接、个人配置、个人渠道、个人 Agent 委托及撤销、接受邀请/退出。不得修改企业政策或扩大其他人的权限。
- 管理（Web）：成员和角色、共享资源发布与配置、企业供应商/共享凭据、预算分配、跨成员用量、审计、企业运行与策略。只读管理也是管理。
- 应用端不展示管理员角色，不提供管理导航、搜索结果、深链接页面或 Agent 管理工具。个人中心不能因与管理台共用壳而被误删。
- 本地直接使用没有独立账号开户要求；现有 default/账号记录先作为兼容实现保留，禁止仅更名或删除记录假装完成迁移。
- 一个 accountId 对应多个经验证的身份绑定和企业关系。外部身份按实际作用域唯一绑定；成员创建不隐式开户。企业认证不能自动解锁所有个人敏感资源。
- 资源所有权、提供方、治理方、费用来源分别表达；企业额度不合并，不静默转扣。
- AgentCatalog/AgentGrant 表达定义与调用授权；运行主体、执行实例和 Delegation 表达实际行为与责任。委托不能超过来源授权，子任务预算累计受限。
- 本地/云端只是运行位置。跨域执行交付必要输入和受限委托，不默认上传个人完整记忆或长期凭据。

## ADR 与阶段边界

| 决策                                               | 理由与代价                                                                         |
| -------------------------------------------------- | ---------------------------------------------------------------------------------- |
| P1 保留已有角色授权，在其前增加使用端操作上限      | 先封闭管理能力；旧 permission 含混的个人操作需后续逐项拆分，不能靠名称后缀自动分类 |
| 服务端声明产品能力，前端只据此投影且缺省不开放管理 | 避免角色变化增加入口；该字段本身不作为服务端鉴权证据                               |
| 不以本次 UI 隔离宣称远端会话隔离已完成             | 桌面连接云端后的独立凭据受众和管理授权会话需在 P2 闭环                             |
| 本地身份迁移单独实施                               | 必须先盘点资源、会话、密钥、审计和账本引用，保留历史及回滚映射                     |

## Task 1：操作目录和使用端授权上限（P1）

Files:

- Create `packages/identity/src/operation-policy.ts`
- Modify `packages/identity/src/authorization-service.ts`, `packages/identity/src/index.ts`
- Test `tests/identity-authorization.test.ts`, `tests/identity-operation-policy.test.ts`

步骤：登记现有权限的使用/自助/管理分类；未知权限在使用端拒绝。授权服务由受信装配选择 use-only 或 web，不能接受请求自报模式。目录角色和服务主体都不能越过使用端上限；会话资源授权仅可补充 not_granted，不能覆盖停用、范围冲突和操作上限等拒绝。角色治理方法同样检查使用端上限。

验证：管理员在 use-only 下仍可读本人用量、编写本人工作流，但不能查看全员用量、分配权限、修改预算；资源会话不能恢复被停用主体；未知扩展权限不能默认放行。

## Task 2：产品形态与界面隔离（P1）

Files:

- Modify `packages/contracts/src/identity.ts`, `apps/api/src/auth.ts`, `apps/api/src/local-entry.ts`
- Modify `src/client/shared/api/types.ts`, `src/client/shared/auth/AuthContext.tsx`
- Create `src/client/shared/auth/productSurface.tsx`
- Modify menu types/visibility、ApplicationsWindow、WorkspaceSearch、managementWindowRoutes、routes、ProfilePage、UserTaskDefaultsSettings。

步骤：服务端 /me 返回产品形态；个人本地声明 application，Web 服务声明 web。前端管理能力必须同时满足 Web 形态、无桌面宿主和现有权限；未知形态、加载中、旧菜单偏好、预览和深链接不能开放管理。保留个人中心、使用页面和自助设置；去掉使用侧角色显示。

验证：菜单/搜索/深链接，管理角色与普通角色下应用端均无管理内容；Web 保留原管理权限校验，个人中心不受管理入口限制。

## Task 3：实际装配、回归和记录（P1）

本地身份授权实例装配 use-only；测试验证实际装配及 /me 形态，不向日常库写入测试数据。执行定向 Vitest、服务端构建、前端类型检查和定向 lint；必要时补隔离浏览器测试。记录已完成范围与尚未接通边界。

命令（Node 24 PATH）：

```sh
npx tsc -b packages/identity packages/contracts apps/api
npx vitest run tests/identity-operation-policy.test.ts tests/identity-authorization.test.ts
npm run typecheck -w @keeco/client
npm run test -w @keeco/client -- shared/menu/menu.test.ts shared/auth/productSurface.test.tsx app/routes.test.tsx
```

## 后续阶段（未实施，不随 P1 自动标为完成）

P2：逐接口、工具登记操作语义；个人编写和企业发布分离；云端签发独立使用/管理会话，验证受众与管理授权，不以产品字段替代。完整覆盖管理 API、WebSocket、后台任务和 Agent 工具。

P3：盘点并迁移本地主体与统一账号关系。保持现有权威 accountId、原数据引用及历史费用归属，验证连接/断开/换账号不串数据，不能自动按名称合并或上传。

P4：统一资源授权契约、多企业身份与认证强度；各系统保留授权权威，资源发现、数据出域、衍生结果与撤权一致。

P5：Agent 运行主体、受限委托与端云继续执行；父子撤权、累计预算、执行互斥、幂等和迟到结算闭环。

各阶段完成后分别记录验收证据。测试使用隔离数据；性能与容量指标基于测量，不虚设承诺。已有端云 145/160 的验收不作为本次身份架构全量通过的依据。

## 2026-10-18 P2 凭据阶段进展

云端使用/管理凭据基础已进入实施与隔离验证，详见 `2026-10-18-cloud-credential-separation.md`。这不将本节以上全部 P2 操作目录、Agent 编写/企业发布及后台作业拆分自动标为完成。P3–P5 仍按独立验收推进。
