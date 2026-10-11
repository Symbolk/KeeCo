# Scope、个人空间及资源归属全场景排查

日期：2026-10-11。对象：当前工作区（包含已有未提交改动）；这是排查记录，不代表整体能力已完成验收。

## 结论

当前不存在一套统一的“Scope 空间模型”。同一术语分别用于账号身份选择、租户隔离、资源所有权、可见范围、机器授权上限、会话分区和进程内生命周期。把它们都称为“个人空间/企业空间”，会掩盖真实差异。

“个人空间”在当前实现中是真实存在的个人类型租户，而不是所有个人能力共用的账号级资源容器：

- 独立账号：`identity_accounts`，有独立凭据与登录会话。
- 个人空间：`identity_tenants.kind='personal'`，及其个人工作身份 `identity_users`。
- 企业/团队成员关系：`identity_account_memberships` 关联账号与不同租户内身份。
- 个人记忆：按 accountId 归属，独立于个人租户生命周期。
- “我的模型”“个人知识”“用户插件”“我的项目”：主要仍按 tenantId + userId 归属，并不因文案含“个人”而成为跨身份资源。
- 人先是自己是产品原则；要求用户理解并手动切换技术租户，不是该原则本身的必然要求。当前实现的个人类型租户也不应被描述成全站已经完成个人优先。

发现并实证了 **2 项高优先级授权问题**，另有全局记忆权限、工作身份切换、模型团队授权、无个人空间时账号级记忆访问等缺口。未修改业务实现、迁移和本地运行配置。

## 1. Scope 词义与权威来源

| 语境 | 当前表示 | 实际含义 | 不能据此推导 |
| --- | --- | --- | --- |
| 独立账号 | accountId | 同一个人及其独立登录权威 | 关联的每个企业资源都已完成认证 |
| 工作身份 | contextId = identity_users.id；tenantId | 一个账号在某个个人/企业/团队租户内的身份 | contextId 等于 tenantId |
| 角色授权 | AuthorizationScope: platform / tenant | 平台权限锚点或具体租户权限锚点 | 有 system_admin 字符串就一定有平台权限 |
| 管理台路由 | tid → tenantId 查询参数 | 页面筛选/目标提示 | 已切换认证身份 |
| 模型目录 | platform / own | 当前租户共享目录 / 当前租户内本人目录 | platform 是全部署、own 是跨企业账号级 |
| 模型授权 | tenant / team / user | 指定模型的授权对象 | 所有枚举都已经实现消费判断 |
| 知识库 | tenant / self | 当前租户共享库 / 当前身份私有库 | self = accountId 的个人知识 |
| 插件安装 | tenant / workspace / user | 安装可见性及使用上下文 | scope 是版本策略，或安装就授权所有操作 |
| Session / Run | tenantId + workspaceId；成员身份 | 存储/执行分区，另需会话成员与资源授权 | workspaceId 是项目或个人空间 ID |
| 记忆 | global / team / personal / agent / project | 五种资源所有者 | 一个从全局到个人逐级继承、覆盖的权限树 |
| 重点 | session / project / personal | 标记内容的展示与聚合范围 | 聚合权限可替代原始内容的权限 |
| 网关 Key | endpoints / models / workspaces | 机器凭据允许调用的维度 | Key 等价于网页登录身份 |
| 服务账号 | scopes + endpointScope/modelScope/workspaceScope/ipAllowlist | 机器主体及封存的权限上限 | 可直接复用网关 Key 的空数组语义 |
| 文档调用 | InvocationScope | 文档、版本、附件和操作的封存授权 | 任意同租户文件都可访问 |
| Office ReviewScope | 表格/文档选区 | 用户审阅的具体范围 | 身份认证范围 |
| Cordis/Harness Scope | opaque object、父子链、generation/install/session/run/call | 注册可见性、事件路由和释放生命周期 | 租户安全沙箱 |
| 历史协作 Scope | collaboration / plan / task | 旧协作参与对象层级 | 新增身份或企业空间 |
| UI ApplicationScope | work / tenant / platform / personal / system | 菜单分类 | 后端权限事实 |

证据：[packages/identity/src/account-participation.ts:5](/Users/zhpeng/workspace/projects/code/company/KeeCo/packages/identity/src/account-participation.ts:5)、[packages/identity/src/authorization-service.ts:43](/Users/zhpeng/workspace/projects/code/company/KeeCo/packages/identity/src/authorization-service.ts:43)、[src/client/shared/api/tenantScope.ts:45](/Users/zhpeng/workspace/projects/code/company/KeeCo/src/client/shared/api/tenantScope.ts:45)、[packages/model-gateway/src/catalog/service.ts:19](/Users/zhpeng/workspace/projects/code/company/KeeCo/packages/model-gateway/src/catalog/service.ts:19)、[packages/plugin-platform/src/types.ts:12](/Users/zhpeng/workspace/projects/code/company/KeeCo/packages/plugin-platform/src/types.ts:12)、[packages/session/src/ports.ts:21](/Users/zhpeng/workspace/projects/code/company/KeeCo/packages/session/src/ports.ts:21)、[packages/contracts/src/scoped-memory.ts:3](/Users/zhpeng/workspace/projects/code/company/KeeCo/packages/contracts/src/scoped-memory.ts:3)、[packages/harness/src/runtime/scope.ts:1](/Users/zhpeng/workspace/projects/code/company/KeeCo/packages/harness/src/runtime/scope.ts:1)。

`runtime.workspaceId` 默认值为 `default`，由服务配置提供；不是“每个人有一个 workspace UUID”的实现。见 [packages/config/src/index.ts:163](/Users/zhpeng/workspace/projects/code/company/KeeCo/packages/config/src/index.ts:163) 和 [apps/api/src/app.ts:855](/Users/zhpeng/workspace/projects/code/company/KeeCo/apps/api/src/app.ts:855)。

网关维度缺省/null 表示不限制，显式空数组不允许任何值；执行绑定里的服务账号 scope ceiling 使用空数组表示该维度无限制。两者不能互相复制解释。见 [packages/model-gateway/src/access/gateway-auth.ts:77](/Users/zhpeng/workspace/projects/code/company/KeeCo/packages/model-gateway/src/access/gateway-auth.ts:77)、[packages/agent-runtime/src/execution/authority.ts:2545](/Users/zhpeng/workspace/projects/code/company/KeeCo/packages/agent-runtime/src/execution/authority.ts:2545)。

## 2. 已复现的授权问题

### F1 — P1：组织登录可通过“重点”读取账号级个人记忆摘要

**场景**：同一个独立账号关联个人身份与组织身份；只使用组织身份的登录凭据，并没有独立账号会话证明。

**实际结果**：

| 请求 | 返回 |
| --- | --- |
| GET /api/v1/memory/document?kind=personal&id=<accountId> | 403 |
| GET /api/v1/highlights | 200，包含个人记忆摘要 |
| GET /api/v1/highlights/<个人重点ID> | 200，包含个人记忆摘要 |
| POST /api/v1/highlights，从 personal memory_record 创建重点 | 200，返回个人记忆摘要 |

这意味着不仅已存在的摘要可见，也能借新建重点读取原始记忆的前 400 个字符。本次个人记忆还设置了 `private=true`。

**根因**：Highlights 只根据 userId 查到账号关联就允许 personal 范围，没有沿用记忆域的独立账号认证要求。请求入口只传 tenantId/userId，丢失了认证强度信息。

**边界说明**：这不是“任意企业用户可以读取任意人的记忆”；需要该组织身份与目标个人账号已有真实关联。但组织凭据本应不能升级成独立账号权限，直接记忆接口也明确拒绝。

**建议**：重点的列表、详情、创建及管理操作都通过原资源权威校验；个人记忆读取必须保留并验证独立账号认证事实。不能仅在 UI 隐藏个人重点。

证据：[apps/api/src/highlights.ts:66](/Users/zhpeng/workspace/projects/code/company/KeeCo/apps/api/src/highlights.ts:66)、[packages/highlights/src/service.ts:146](/Users/zhpeng/workspace/projects/code/company/KeeCo/packages/highlights/src/service.ts:146)、[packages/highlights/src/service.ts:201](/Users/zhpeng/workspace/projects/code/company/KeeCo/packages/highlights/src/service.ts:201)、[packages/highlights/src/service.ts:329](/Users/zhpeng/workspace/projects/code/company/KeeCo/packages/highlights/src/service.ts:329)、[packages/highlights/src/service.ts:731](/Users/zhpeng/workspace/projects/code/company/KeeCo/packages/highlights/src/service.ts:731)。

### F2 — P1：个人登录可绕过企业补认证要求读写企业项目记忆

**场景**：独立账号关联一个有效组织成员，组织配置 `sso_required=true`；账号以个人身份登录。

**实际结果**：

| 请求 | 返回 |
| --- | --- |
| 显式选择组织身份读取该组织项目 | 403 enterprise_authentication_required |
| 不选择组织身份，GET /api/v1/projects/<组织项目ID>/memory | 200，返回企业项目记忆 |
| 不选择组织身份，POST 同一路径更新记忆 | 200，实际写入 |

**根因**：记忆 API 优先选择 account principal，再由 PgMemoryScopeAuthority 枚举账号的全部活跃成员关系。该查询检查 linked/active，却没有检查目标企业的 SSO 要求，也没有调用工作身份授权逻辑。选择个人身份通过外层登录门禁后，具体资源的企业认证条件被遗漏。

相同枚举路径还覆盖关联企业内自己创建或以管理员身份可见的 Agent 记忆；本次动态复现精确覆盖项目记忆，Agent 路径为静态同源风险。

**建议**：账号可聚合目录，但每个目标资源仍必须验证其归属企业的认证、成员资格与操作权限；不得靠强制切换 UI 或关闭全部跨身份读取来替代资源授权。

证据：[apps/api/src/core-memory.ts:17](/Users/zhpeng/workspace/projects/code/company/KeeCo/apps/api/src/core-memory.ts:17)、[packages/execution-plane/src/scoped-memory-authority.ts:36](/Users/zhpeng/workspace/projects/code/company/KeeCo/packages/execution-plane/src/scoped-memory-authority.ts:36)、[packages/identity/src/account-participation.ts:96](/Users/zhpeng/workspace/projects/code/company/KeeCo/packages/identity/src/account-participation.ts:96)。

## 3. 功能与语义缺口

### F3 — P2：真正的平台管理员无法维护全局记忆

平台身份的 tenantId 为 `''`，授权服务专门支持这一平台锚点；记忆权限查询却 INNER JOIN identity_tenants，平台身份因此被过滤。

隔离实测：真实 tenantId=''、system_admin 身份调用 scopes 和全局记忆写入均返回 403 memory_denied。

现有全局记忆测试直接把 system_admin 角色插到个人租户身份上，因此通过的是另一种身份结构，不能证明平台管理员闭环。记忆实现也没有使用统一的平台锚点检查。

**建议**：全局写入走平台权限权威，测试使用真实平台身份；账号下的企业/个人成员角色不能替代平台认证。

证据：[packages/execution-plane/src/scoped-memory-authority.ts:47](/Users/zhpeng/workspace/projects/code/company/KeeCo/packages/execution-plane/src/scoped-memory-authority.ts:47)、[packages/execution-plane/src/scoped-memory-authority.ts:83](/Users/zhpeng/workspace/projects/code/company/KeeCo/packages/execution-plane/src/scoped-memory-authority.ts:83)、[packages/identity/src/authorization-service.ts:225](/Users/zhpeng/workspace/projects/code/company/KeeCo/packages/identity/src/authorization-service.ts:225)、[tests/core-memory.pg.test.ts:309](/Users/zhpeng/workspace/projects/code/company/KeeCo/tests/core-memory.pg.test.ts:309)。

### F4 — P2：后端工作身份选择与前端没有接通

后端读取 `x-keeco-context` 或 `workContextId`；在当前客户端源码中没有找到发送这两个字段的实现。AccountWorkContexts 明确为展示列表。PersonalSpaceEntry 是创建/进入个人登录并全页跳转，不是通用多工作身份选择器。

管理台 `tid` 则被客户端转换为 `tenantId`；它不是认证 context。实测同一个独立账号请求组织项目：

- 个人默认身份：组织项目详情 403；
- 只加 `tenantId=<组织ID>`：列表仍不包含组织项目；
- 显式 `x-keeco-context=<组织成员ID>`：列表包含组织项目。

**建议**：将登录账号、当前工作身份、管理目标租户分开表示；HTTP、SSE、WebSocket、缓存、草稿及后台操作统一传递/保留正确身份。不能把 tid 或 tenantId 直接当 contextId。

证据：[apps/api/src/session-auth.ts:205](/Users/zhpeng/workspace/projects/code/company/KeeCo/apps/api/src/session-auth.ts:205)、[src/client/shared/api/client.ts:6](/Users/zhpeng/workspace/projects/code/company/KeeCo/src/client/shared/api/client.ts:6)、[src/client/shared/auth/AccountWorkContexts.tsx:9](/Users/zhpeng/workspace/projects/code/company/KeeCo/src/client/shared/auth/AccountWorkContexts.tsx:9)、[src/client/shared/auth/workContextNavigation.ts:6](/Users/zhpeng/workspace/projects/code/company/KeeCo/src/client/shared/auth/workContextNavigation.ts:6)。

### F5 — P2：模型 team grant 可创建，但执行策略不处理

模型契约和 createGrant 接受 `team`，实际装配的 TenantScopeModelAccessPolicy 只匹配 tenant/user，并且先要求 model.tenantId 等于 principal.tenantId。该策略没有团队成员查询入口。

使用真实 ModelCatalogService + InMemoryModelCatalogStore + 实际 policy 的定向验证：

- team grant 保存成功；
- 只有 team grant 时，非所有者调用者授权为 false；
- 再加同一调用者的 user grant 后变成 true。

没有把该验证描述为真实团队成员端到端验收；关键事实是当前 team 分支完全不参与授权计算。共享模型 ownerUserId=null 又默认允许本租户用户，不靠 team grant 缩小范围。

**建议**：明确 team 指独立团队租户还是企业内群组，再实现对应授权解析，或者暂时拒绝不支持的 team grant。避免接口接受“授权成功”，运行时却忽略。

证据：[packages/model-gateway/src/catalog/service.ts:587](/Users/zhpeng/workspace/projects/code/company/KeeCo/packages/model-gateway/src/catalog/service.ts:587)、[packages/model-gateway/src/resolver.ts:43](/Users/zhpeng/workspace/projects/code/company/KeeCo/packages/model-gateway/src/resolver.ts:43)、[apps/api/src/app.ts:1103](/Users/zhpeng/workspace/projects/code/company/KeeCo/apps/api/src/app.ts:1103)。

### F6 — P2：账号级个人记忆仍被个人空间生命周期卡住

删除个人空间后：

- account/profile 返回 200，独立账号仍有效；
- 个人记忆记录仍存在（实测 1 条），符合“空间删除不等于账号注销”；
- memory/scopes 返回 409，因为业务路由认证默认先找 personalContext，找不到即要求身份选择。

数据没有丢失，但没有个人工作身份时，账号级记忆无法通过默认接口管理。显式账号注销另有按 owner_account_id 清理记忆的逻辑，应保留两种动作的区别。

**建议**：把账号所有的个人记忆接口与“必须有当前工作身份”的业务路由门禁分开；账号认证后再按目标资源权威授权。

证据：[apps/api/src/session-auth.ts:93](/Users/zhpeng/workspace/projects/code/company/KeeCo/apps/api/src/session-auth.ts:93)、[apps/api/src/session-auth.ts:136](/Users/zhpeng/workspace/projects/code/company/KeeCo/apps/api/src/session-auth.ts:136)、[packages/identity/src/account-closure.ts:147](/Users/zhpeng/workspace/projects/code/company/KeeCo/packages/identity/src/account-closure.ts:147)。

### F7 — P2：紧凑记忆面板静默选择同类第一个资源

完整记忆页允许选择团队/Agent/项目；工作台紧凑面板使用 `find(item.kind===section)`，只展示服务返回的第一个资源。它既不以当前项目为锚点，也没有多个资源的选择或明确来源，管理链接只传 section。

多个项目、团队或 Agent 同时存在时，“项目记忆”可能不是用户正在工作的项目记忆。这是选择与展示问题，不能等同于已证明的越权。

**建议**：项目内绑定当前项目；全局浏览提供选择并显示所属对象；跳转携带相同目标资源引用。

证据：[src/client/app/workspace/ResourcePanels.tsx:126](/Users/zhpeng/workspace/projects/code/company/KeeCo/src/client/app/workspace/ResourcePanels.tsx:126)、[src/client/app/pages/memory/MemoryPage.tsx:52](/Users/zhpeng/workspace/projects/code/company/KeeCo/src/client/app/pages/memory/MemoryPage.tsx:52)。

## 4. 五层记忆的实际行为

| 层 | ID 指向 | 页面可见/可写 | 执行时采用 |
| --- | --- | --- | --- |
| global | public 固定别名 | 已认证且通过记忆门禁的身份可读；写入存在 F3 | 所有允许的当前执行读取；作为参考资料，不是高优先级系统策略 |
| personal | accountId | 独立账号认证；已激活个人身份也可解析；组织凭据不能直接读取 | 个人类型租户、本人独占会话/符合条件的直接运行；委托不带入 |
| team | kind=team 的 tenantId | 团队成员读，tenant_admin/system_admin 角色写 | 当前团队、会话受众满足团队边界 |
| agent | agentId | 创建者或该租户管理员可见可写 | 同时须是当前运行绑定/会话参与的 Agent |
| project | projectId | 同一权威账号与身份拥有的项目；归档后只读 | 当前挂接的活跃项目；本人独占、非委托任务 |

重要差异：

1. `organization` 租户没有对应 team memory 选项。“已加入企业”不意味着记忆页“团队”一定有内容。
2. 账号认证的记忆编辑页汇总多身份，普通运行却只按当前 user/tenant 计算；页面可管理不等于任何会话自动采用。
3. 同一人在企业普通会话中不会自动获得账号级个人记忆；当前这是明确的边界行为，不应直接认定应当全量放开。
4. Agent 使用者通过其他授权可运行 Agent，并不自动进入记忆页的“创建者/管理员”范围。需要明确区分 Agent 私有治理记忆与给使用者共享的知识，不能隐式等同。
5. 五层是可组合参考材料，不是“personal 覆盖 team、team 覆盖 global”的已实现优先级树。
6. 自动记忆写入仅对当前可用 personal 范围开放；项目、团队、Agent、global 仍需显式意图及权限。交心开关属于交心；普通会话的 automatic 还由是否存在 companion 上下文分别判断，不能描述成账号全局自动记忆总开关。

证据：[packages/execution-plane/src/scoped-memory-authority.ts:86](/Users/zhpeng/workspace/projects/code/company/KeeCo/packages/execution-plane/src/scoped-memory-authority.ts:86)、[packages/execution-plane/src/core-memory-provider.ts:63](/Users/zhpeng/workspace/projects/code/company/KeeCo/packages/execution-plane/src/core-memory-provider.ts:63)、[packages/execution-plane/src/core-memory-provider.ts:101](/Users/zhpeng/workspace/projects/code/company/KeeCo/packages/execution-plane/src/core-memory-provider.ts:101)、[packages/execution-plane/src/core-memory-provider.ts:213](/Users/zhpeng/workspace/projects/code/company/KeeCo/packages/execution-plane/src/core-memory-provider.ts:213)、[packages/execution-plane/src/memory-write-context.ts:4](/Users/zhpeng/workspace/projects/code/company/KeeCo/packages/execution-plane/src/memory-write-context.ts:4)。

## 5. 个人/企业全场景覆盖矩阵

“静态”表示本轮跟踪了代码边界；不等于已做该场景的真实供应商/浏览器/并发验收。

| 场景 | 当前判定 | 证据级别 |
| --- | --- | --- |
| 无企业注册、独立账号、个人租户 | 注册形成独立账号与个人工作身份 | 隔离 API |
| 个人配置模型 | own 是当前租户内本人连接；不自动跨企业 | 静态 |
| 普通会话、交心、项目采用记忆 | 有各自目的地过滤；五层不是一概全部注入 | 隔离集成测试通过 |
| 组织身份直接建项目 | 不要求先创建个人空间；项目仍归该组织身份 | 隔离 API及集成测试 |
| 账号关联多个成员身份 | 后端支持显式解析，但前端切换未闭环 | 静态 + 隔离 API |
| 加入企业 | 企业身份关联账号，不应覆盖个人资源 | 身份/成员源码；本轮未重跑兑换全流程 |
| 独立团队 | kind=team 独立租户，与企业内 group/teamId 不是同一个概念 | 源码 |
| 团队附属企业治理 | organization_id 有字段/展示，但没有查到对应附属治理操作和策略消费闭环 | 静态缺口，不能宣称已实现 |
| 企业 SSO 要求 | 工作身份路径拒绝；账号汇总记忆可绕过 | 已复现 F2 |
| 只持有组织凭据 | 直接个人记忆拒绝；重点摘要可绕过 | 已复现 F1 |
| 成员撤销/停用 | 撤销组织成员后项目记忆 403，个人记忆仍 200 | 隔离 API；本次撤销状态由测试 SQL设置 |
| 正常退出企业 | leave 更新成员状态、暂停企业身份并撤销其登录；最后管理员须交接 | 静态，不冒充本轮完整退出旅程 |
| 删除个人空间 | 账号和个人记忆仍保留；默认记忆入口 409 | 已复现 F6 |
| 注销独立账号 | 先处理成员/最后管理员阻塞，再撤凭据，另清账号记忆 | 静态 |
| 会话详情/事件/SSE | tenant 分区后再查 session membership/读位置 | 静态 + runs scope 测试；未做实时连接撤权浏览器验收 |
| 项目/文件/资料 | tenant + owner_user + owner_account；项目归属不等于会话共享授权 | 静态 + 项目记忆集成测试 |
| 文档/附件调用 | 单独 InvocationScope 封存文档、版本及附件操作 | 静态，未重跑全部文档协议 |
| 知识/技能/Agent/Workflow | 各自 tenant 与 owner/visibility/grant 规则；“个人库”并非统一 accountId 规则 | 静态，未逐操作重跑全部商店链路 |
| 插件选择与运行 | 安装 scope、版本绑定和操作权限不同；进程 scope 不提供权限 | 静态 + execution-plugin-scope 测试 |
| 模型 team 授权 | 可保存但策略未处理 | 实际服务/策略内存验证 |
| 网关/API Key/服务账号 | 凭据固定 tenant；endpoint/model/workspace 限制与用户会话分离 | 静态 + gateway-auth 测试 |
| 渠道、ACP/A2A、自动化/委托 | 使用 ExecutionPrincipal 的不同 source 与已绑定执行身份；不是浏览器个人空间切换 | 类型/执行权威静态；未做外部渠道实测 |
| 平台全局记忆治理 | 真正平台身份 403 | 已复现 F3 |
| 搜索/重点等内容派生视图 | 搜索个人记忆有 personal 身份过滤；重点使用更弱账号关联判断 | 静态 + F1 动态 |

关联代码：[packages/identity/src/team-spaces.ts:66](/Users/zhpeng/workspace/projects/code/company/KeeCo/packages/identity/src/team-spaces.ts:66)、[packages/identity/src/account-participation.ts:119](/Users/zhpeng/workspace/projects/code/company/KeeCo/packages/identity/src/account-participation.ts:119)、[packages/session/src/projects-pg.ts:50](/Users/zhpeng/workspace/projects/code/company/KeeCo/packages/session/src/projects-pg.ts:50)、[apps/api/src/session-events.ts:103](/Users/zhpeng/workspace/projects/code/company/KeeCo/apps/api/src/session-events.ts:103)、[apps/api/src/workspace-search.ts:170](/Users/zhpeng/workspace/projects/code/company/KeeCo/apps/api/src/workspace-search.ts:170)、[packages/agent-protocol/src/invocation.ts:22](/Users/zhpeng/workspace/projects/code/company/KeeCo/packages/agent-protocol/src/invocation.ts:22)、[packages/document/src/host-token.ts:359](/Users/zhpeng/workspace/projects/code/company/KeeCo/packages/document/src/host-token.ts:359)、[packages/execution-plane/src/execution-plugin-scope.ts:11](/Users/zhpeng/workspace/projects/code/company/KeeCo/packages/execution-plane/src/execution-plugin-scope.ts:11)。

## 6. 验证结果与限制

### 本轮执行

- 当前 API TypeScript 增量构建通过。
- 专用隔离诊断：独立 TEST 配置、随机 schema、独立附件目录及 cookie；不访问真实供应商；结束已清理 schema/目录。
- 后端选择运行 9 个测试文件：**8 个文件通过，1 个失败；39 个用例通过，1 个失败**。
- 前端选择运行 4 个测试文件：**15 个用例全部通过**。
- 模型授权服务/策略内存诊断：team grant 写入成功，但不参与实际用户授权；user grant 对照成功。

后端测试文件：

`identity-authorization.test.ts`、`api-runs-scope.test.ts`、`execution-plugin-scope.test.ts`、`gateway-auth.test.ts`、`memory-write-context.test.ts`、`project-memory-isolated.pg.test.ts`、`memory-session-following-isolated.pg.test.ts`、`highlights-isolated.pg.test.ts`、`personal-companion-isolated.pg.test.ts`。

前端测试文件：

`tenantScope.test.ts`、`AccountWorkContexts.test.tsx`、`PersonalSpaceEntry.test.tsx`、`MemoryPage.test.tsx`。

### 未通过项

- Highlights 隔离测试在“遗忘个人记忆”后仍保留旧重点标题（实际“发布策略”，期望“个人记忆已遗忘”）；excerpt 已清空。说明派生内容的遗忘处理尚未通过既有验收。
- 后端测试还捕获一次未处理拒绝：HighlightsDiscovery 在连接池关闭后继续查询，报 `Cannot use a pool after calling end on the pool`。stop() 只清定时器，不等待正在执行的 tick。测试总体不能报告为全绿。
- 测试通过不覆盖 F1/F2：现有用例没有覆盖“仅组织凭据访问个人重点”及“账号聚合读取要求 SSO 的企业项目记忆”这两个身份组合。
- 工作区同时有其他未提交功能改动，本报告描述本轮读取/执行时的状态，不代表发布版本或生产数据已审计。
- 没有进行共享数据库写入、真实用户数据查询、模型付费调用或日常服务切换。
- 没有做全站浏览器逐页操作、真实 SSO 登录回调、所有外部协议、并发撤权及全部后台任务的端到端验收；这些仍须列入后续验证，不能用“全场景排查”表述为全部已通过。

诊断脚本：[.local/scope-audit-2026-10-11.mjs](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/scope-audit-2026-10-11.mjs)。

原始结果：[.local/scope-audit-2026-10-11.json](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/scope-audit-2026-10-11.json)、[.local/scope-audit-model-policy.json](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/scope-audit-model-policy.json)。

测试日志：[.local/scope-audit-backend-tests.log](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/scope-audit-backend-tests.log)、[.local/scope-audit-client-tests.log](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/scope-audit-client-tests.log)。

## 7. 收敛建议

1. **先修授权一致性**：F1/F2 都属于“派生/聚合接口绕开原资源权威”。统一认证事实与资源授权入口，让记忆正文、重点摘要、历史和搜索不能各自猜权限。
2. **再补基础身份闭环**：区分 AccountAuthentication、WorkContext、管理目标 tenant；处理无个人空间账号，并使用真实平台身份治理全局记忆。
3. **再统一产品语义**：个人是主体，企业是成员关系和有归属的资源。文案中的“我的”应说明是当前身份内私有还是账号所有；已有项目不强制迁移，企业资源不因切换而改变归属。
4. **修复无效能力承诺**：team grant 未实现就不能返回看似可用；企业附属团队治理字段不能当成治理能力已完成。
5. **保留合理的专用 scope**：进程生命周期、选区、权限上限各有职责。不应建立一个无所不包的 Scope 类型，也不应为统一术语重造另一套空间/ID/资源存储。

验收顺序应保持：无企业的个人闭环 → 同一账号关联企业 → 企业认证与资源限制 → 切换/委托/摘要等派生链路 → 撤权与退出后个人继续可用。每一步都要验证同一内容在所有读写入口的权限一致。
