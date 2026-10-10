# 项目文件工作区与可靠修改 — 实现范围与验收记录（2026-10-09）

依据：[统一入口与项目设计 §8 第三阶段](../plans/2026-10-09-project-unified-entry-design.md)、[Coding 差距评估 §4 工作包 2/§6](../research/2026-10-09-coding-agent-gap-analysis.md)。本文记录第三阶段首片（工作包 2：文件检索与可靠修改）；未验证项如实标注，不冒充完成。代码先按开发规则静态交接；2026-10-09 晚间经用户明确要求执行验证轮（构建 + lint + 隔离测试），结果见「测试」。

## 交付内容（代码完成，静态交接）

### 1. 项目文件工作区实体

- 迁移 `0221_project_files.sql`：`project_files` 每项目每路径唯一行（`project_files_path` 唯一索引），`version` 单调、`content` bytea（≤1 MiB CHECK）、`deleted_at` 软删除墓碑（删除后版本继续递增，重建不重置历史）。仅一个表——文件写入的可靠性由 per-path 版本 CAS 保证，不引入命令账本。
- `packages/session/src/project-files.ts`：`PgProjectFiles`（list/read/search/write/edit/remove）、`applyFileEdit`（纯函数锚点替换语义）、`ownedSessionProjectFile`（会话→属主项目解析，工具每次调用复核）。边界：路径 1–512 字符、≤16 段、拒绝 `..`/反斜杠/控制字符/首尾斜杠（`projectFilePathSchema` 契约）；单文件 1 MiB、单项目 2000 文件 / 32 MiB，写入事务内检查。
- 契约 `packages/contracts/src/projects.ts`：路径/写入/编辑/删除 schema 与 `ProjectFileView`/`ProjectFileEntry`/`ProjectFileRead`/`ProjectFileSearchHit`。

### 2. 条件写入与冲突反馈（工作包 2 核心）

- `write`：`expectedVersion 0` = 必须是新文件（存在 → `project_file_exists`）；N = 必须等于当前版本（否则 `project_file_version_conflict`，错误信息带当前版本号，模型重读后重写，绝不静默覆盖）。事务内 `FOR UPDATE` 锁行 + 项目行 `FOR SHARE`，并发创建恰好一个成功。
- `edit`：锚点替换——`oldString` 必须唯一出现（否则 `project_file_edit_ambiguous`，报告出现次数）或 `replaceAll`；未命中 → `project_file_edit_no_match`；先版本 CAS 后写入。
- `remove`：墓碑 + 版本 +1；重复删除幂等成功；重建（`expectedVersion 0`）版本继续而非重置。
- 归档项目拒绝写入/编辑（`project_archived` 403，信息含“归档”），读取/列表/搜索保留；读取分页 20k 字符（与资料正文一致），二进制内容如实降级为元数据。

### 3. 原生工具（按 §6.2 规则的实现位置）

- `project.files.list`（单层目录 + 隐式目录项 + truncated）、`project.files.read`（分页 + 版本/摘要）、`project.files.search`（大小写不敏感、行/列定位、prefix 作用域、每文件 ≤3 处、扫描 ≤200 文件如实截断）、`project.files.write/edit/remove`。
- 实现位于 `execution-plane/src/project-file-tools.ts`（能力端口），`native-agent-tools.ts` 仅薄委托；`NativeSessionCapabilities.projectFiles` 缺席即失败关闭。域错误以 `code: message` 形式抛给模型（冲突信息含当前版本）。API（app.ts）与 worker 都接线 `createProjectFileToolsAccess(pool)`——文件工具不依赖 DocumentStore。
- 每次调用解析：会话 → `project_sessions` → 属主项目（个人账号 + owner 校验）。共享会话的其他参与者、未关联会话、第二账号一律 `project_session_required`/拒绝；无缓存工作区句柄。

### 4. 属主 API（真实实体投影）

- `apps/api/src/projects.ts`：`GET /api/v1/projects/:id/files`（列表）、`GET …/files/entry`（分页读）、`GET …/files/search`、`POST …/files/write|edit|remove`。状态码：401 未登录、403 属主/归档、404 不存在、400 非法路径、409 版本/编辑冲突、413 超限、503 表未就绪。
- 本片不含 UI（文件树与 Diff 面板属工作包 6）；不为未实现能力展示按钮。

## 测试（2026-10-09 验证轮已运行，全部通过）

- `tests/project-files-isolated.pg.test.ts`（1 用例，独立 schema 全链路：API + 工具端口 + 真实迁移）——路径矩阵、嵌套目录列表、CAS 全部分支（exists/not_found/并发创建/陈旧版本含“当前版本 N”信息）、大小上限 413、edit 唯一/歧义/replaceAll/未命中/陈旧、search 行列与 prefix 与字面 `%`、分页 nextOffset、墓碑幂等与重建版本延续、工具会话作用域与跨身份拒绝、跨账号 403、归档写入拒绝读取保留、账户注销清空 `project_files`。
- `tests/project-file-edit.test.ts`（2 用例）：`applyFileEdit` 纯函数语义（重叠计数、多行锚点、unicode）与 `projectFilePathSchema` 合法/非法矩阵。
- 验证轮发现并已修复：并发创建同路径文件曾以唯一索引冲突 500 裸露（属主校验与 FOR UPDATE 合并为单语句，竞态收敛为 200/409，且避免 FOR SHARE→FOR UPDATE 锁升级死锁）；`applyFileEdit` replaceAll 计数按重叠出现数而非实际替换数；`apps/api/src/projects.ts` 文件路由 operation 未透传 `reply`；新文件约 24 处 `exactOptionalPropertyTypes`/Record 兼容类型错误。

## 明确未交付

- **patch 格式应用**（unified diff / 补丁写入）：本片交付全量 write 与锚点 edit；补丁格式随 Diff 展示（工作包 6）一并考虑。
- **执行环境物化**（2026-10-09 追加：已随工作包 3 落地——`ProjectWorkspaceManager` 懒物化/回写与 `store()` Buffer 写入收敛到同一数据库权威，见[工作区验收](2026-10-09-project-workspace.md)）。
- **文件树/Diff UI、命令面板**（2026-10-09 追加：文件浏览器与 Diff/历史面板已随工作区片交付，见[工作区验收](2026-10-09-project-workspace.md)；完整命令面板仍未交付）。
- **大文件/二进制写入**（2026-10-09 追加：进程产物的二进制字节经同步回写以 `is_text=false` 入库，读取降级、search 过滤；>1 MiB 文件仍不入库，如实跳过）。
- 隔离测试与 lint 已于 2026-10-09 验证轮运行通过；真实模型编码闭环验收仍未运行，留待统一验证（K07/F08 约定）。全量 `npm test` 本轮未运行。

## 工作包对照（差距评估 §4）

| 工作包 2 要求 | 状态 |
|---|---|
| 目录/搜索/分段读取 | 已实现（单层列表 + 行列搜索 + 20k 分页）+ 测试 |
| create/edit/patch | create/edit/remove 已实现；patch 格式未交付 |
| 内容版本与条件写入 | 已实现（per-path 版本 CAS，事务锁 + 并发安全）+ 测试 |
| 冲突反馈 | 已实现（exists/version_conflict/edit_ambiguous/edit_no_match，均带当前版本或次数）+ 测试 |
