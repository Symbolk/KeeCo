# 项目资料与跨会话检索 — 实现范围与验收记录（2026-10-09）

依据：[统一入口与项目设计 §5/§8/§10](../plans/2026-10-09-project-unified-entry-design.md)、[Coding 差距评估 §4/§6](../research/2026-10-09-coding-agent-gap-analysis.md)、[个人项目验收记录](2026-10-09-personal-projects.md)。本文记录第二阶段首片；未验证项如实标注，不冒充完成。

## 交付内容（代码完成，静态交接）

### 1. 版本固定资料实体

- 迁移 `0220_project_materials.sql`：`project_materials`（每项目每文档唯一行，`pinned_version`/`pinned_digest`/`format`/`title`，`removed_at` 软移除，FK 约束项目与租户）与 `project_material_commands`（幂等命令账本）。
- `packages/session/src/project-materials.ts`：`PgProjectMaterials`（list/add/remove）、`projectContextSnapshot`（有界索引）、`projectMaterialForRead`（运行时复核）、`searchProjectSessions`（跨会话检索）。
- 契约 `packages/contracts/src/projects.ts`：`ProjectMaterialView`、`ProjectContextMaterial`、`ProjectContextSnapshot`、`projectMaterialAddSchema`。
- API `apps/api/src/projects.ts`：`GET/POST /api/v1/projects/:id/materials`、`POST …/:materialId/remove`；文档事实经由已挂载的 DocumentStore 解析，未挂载时诚实 503。
- UI：项目页资料区（状态徽标：当前版本/已有新版本/来源已删除/已移除）、从文件工作区 `/api/v1/files?type=document` 选择文档的添加弹窗、移除操作；`ProjectViews.tsx` 中“尚不会自动提供给助手”的过期文案已更正。

### 2. 项目说明 + 资料索引进入模型上下文

- `packages/execution-plane/src/project-context.ts`：`projectContextContributor`（id `keeco.project-context`，order -90）经真实 composer（`agentContext.addContributor`）注册 — API（app.ts `project-context` effect）与 worker（`worker-project-context` effect）共用同一 `pgProjectContextSource`，调度位置不改变可见性。
- 仅会话属主解析：贡献器内按当前 principal + 属主校验解析项目，共享会话的其他参与者得到空贡献——私人项目资料不会因分享会话而泄露。
- 索引只含 id/标题/格式/固定版本/来源状态，正文永不内联。`validate` 区分身份漂移（projectId、lifecycle、资料集合、固定版本 → 硬错误）与内容漂移（说明、名称、来源状态 → `ReferenceMaterialChangedError` 单次重组）。

### 3. 原生工具（按需读取与跨会话检索）

- `project.material.read`：读**固定版本**，校验版本+摘要；来源修订 → `source: 'revised'`，删除 → `material_source_missing`，摘要有漂移 → `material_source_changed`，绝不静默替换。文本 20k 字符分页；office 二进制如实返回元数据+说明，不伪造正文。
- `project.sessions.search`：ILIKE 转义检索项目内**其他**会话的成员可见 user/agent 消息，返回带 sessionId/itemId 的可定位摘录（360 字符窗口），非合并“项目记忆”。
- 实现位于 `project-tools.ts`（能力端口），`native-agent-tools.ts` 仅薄委托 — 遵守差距评估 §6.2 的“不塞进 native-agent-tools.ts”规则。`NativeSessionCapabilities.projects` 缺席时工具失败关闭；API 与 worker 均在 documentStore 存在时接线。

### 4. 生命周期与清理

- 归档项目拒绝新增资料（可读历史保留）；移除幂等；重新添加在同一行上重固定当前头版本。
- 账户注销的通用清理自动覆盖新表（tenant_id 发现机制），测试断言 `project_materials` / `project_material_commands` 清空。

## 测试（2026-10-09 验证轮已运行，全部通过）

- `tests/project-materials-isolated.pg.test.ts`（1 用例，独立 schema 全链路：API + 真实 DocumentStore + 工具端口）— 并发幂等、命令冲突 409、跨账户 403、固定版本不漂移、`revised`/`missing` 状态、context 索引与正文排除、检索范围与转义、移除/重加、归档拒绝、账户清理。
- `tests/project-context.test.ts`（4 用例）：贡献器 — 属主/非用户主体为空、scope 替换拒绝、身份漂移 vs 内容漂移、空集语义。
- `tests/project-tools.test.ts`（4 用例）：工具访问 — 失败关闭矩阵、固定版本读取、摘要漂移、分页与越界钳制、二进制诚实降级、检索映射。验证轮发现该套件三处夹具把资料行固定摘要写成短文本摘要而文档桩返回长文/二进制内容（摘要漂移防线正确拒绝），已修正夹具。
- `src/client/app/session/ProjectViews.test.tsx`（8 用例，含资料区）：资料区渲染、状态徽标、添加/移除流。

## 明确未交付

- **真实模型请求验证**（设计 §10“通过真实模型请求验证资料的进入与排除”）：按“开发期间不运行测试/服务”的用户指令，留待统一验证阶段，与既有 K07/F08 约定一致。
- 资料来源目前限个人文件工作区文档；附件（artifact 载荷）与 office 二进制正文抽取（现为诚实元数据）不在本片。
- 差距评估工作包 2/3/4（文件修改、执行环境、Git）与工作包 5 其余部分（AGENTS.md 目录作用域、分支/环境事实）未开始；工作包 5 不能整体标成完成。
- 跨会话检索为 ILIKE 短语匹配；语义检索与更细的受众区分（editors-only 条目）留待后续片。

## 验收对照（设计 §10）

| 要求 | 状态 |
|---|---|
| 项目说明及明确资料可在后续会话使用 | 已实现（contributor + 工具），真实验证待统一验证 |
| 未选资料和无关历史不会默认注入 | 已实现（索引边界 + 正文按需）+ 测试 |
| 资料失权、修订或删除后有明确结果；旧摘要不能绕过 | 已实现（revised/missing/removed 状态 + 固定版本拒绝静默替换）+ 测试 |
| 第二个用户/其他项目/离开成员不能越权 | 已实现（属主解析 + 每次调用复核）+ 测试 |
| 真实模型评测与模拟接线测试分开报告 | 隔离 PG 测试与单测已于 2026-10-09 验证轮运行通过；真实模型评测仍未运行 |
