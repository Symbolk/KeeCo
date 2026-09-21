# P16 分批计划 — 知识、记忆与 Matter

日期：2026-09-18。任务卡：`docs/plans/2026-09-17-parallel-refactoring-worklist.md` §4 P16（S3；依赖 P01/P03/P04/P05/P13——均已交付并有验证记录）。来源：旧仓 `backend/internal/modules/` 的 knowledge（26 文件 / 3,377 行）、memory（11 文件 / 475 行）、memoryworkbench（16 文件 / 1,583 行），及 orchestration 内的协作 Matter 面（matter\* 非测试约 10,651 行：domain 1,517 + service 约 2,300 + repository/postgres 约 3,500 + transport/http 1,019 + 其余桥接）。

## 1. 调研结论（只读，旧仓事实）

### 1.1 knowledge（文档/分块/检索）

- **HTTP 面**（`transport/http/handler.go`，20 个 handler）：base CRUD（ListTenant/ListSelf/Create/Get/Update/Delete）+ 文档（ListDocuments/GetDocument/RefreshDocument/UploadDocument/DeleteDocument，上传上限 30MB、请求体 64KB、MIME 白名单）+ 检索（Retrieve）+ 分块（ListChunks/AddChunk/UpdateChunk/DeleteChunk）+ ListWorkflowUsage。
- **引擎端口**（`service/ports.go` + `integration/`）：三实现——embedded（275 行，内嵌引擎）、fake（236 行，测试）、**ragflow（483 行，外部 RAGFlow 服务 HTTP 客户端）**；`engine.go`/`poller.go` 承担索引生命周期与恢复（`lifecycle_recovery_test.go`、`retrieval_authority_test.go` 提示检索权威语义）。
- **迁移**：0256（documents+ownership）、0264（native capability）、0361（lifecycle recovery）、0392（embedded engine）。
- 验收关键：bytea/文件摘要对账、按租户检索不泄露、删除后不再召回、**外部服务不可用不得伪造召回结果**。

### 1.2 memory（记忆读写/撤销/归属）

调研发现旧仓「记忆」实为四个独立面，前端只消费其中三个：

- **memory 模块**（475 行）：`memory_stores` CRUD（List/Get/Create/Update/Delete，tenant 作用域，limit 默认 50/上限 200，name 必填去空白、scope 默认 tenant、UNIQUE(tenant_id,name)），路由 `/api/v1/memory`、`/memory/detail`、`/memory/update`、`/memory/delete`（requirePerm workspace.access / workspace.content.manage）。**当前前端未消费此面**（疑似遗留配置面），仍按任务卡迁移但标注。
- **core-memory**（orchestration 内，约 1,570 行：service/core_memory.go 786 + options 16 + repository 159 + http 182 + integration/corememorymcp/server.go 428）：`/api/self/v1/core-memory[/update]` **前端在用**，另有 MCP 面 `POST /api/v1/mcp/core-memory`（runtime.mcp.core-memory）。
- **matter-memory / collaboration-memory**（orchestration matter 系）：`/api/self/v1/matter-memory[/update]`、`/api/self/v1/collaboration-memory[/update]` **前端在用**——归批五/批六随 Matter 迁移。
- **planning_memory_operation**（324 行，迁移 0273）：编排规划记忆操作，随批六评估归属。
- 迁移：0046/0047（bindings 显式启用、runtime sessions）、0174（event authority）、0262（retire v1 runtime authority）、0336（平台插件化）、0363（matter_memory）、0365（workbench persistence）。

### 1.3 memoryworkbench（工作台查询/图谱/导入）

- 1,583 行：Query/Get/Import/Graph/Health/Sessions/ListDirectory/ReadFile/Search/Push 十端点；含 integration 目录（外部记忆服务引用）。

### 1.4 协作 Matter（orchestration 内的独立子域）

- **domain**（1,517 行）：matter.go（391，事实/证据核心）、matter_relation.go（162）、matter_state.go（265）、matter_workspace.go（172）。
- **service**（约 2,300 行）：matter.go（1,455）、matter_event_wait.go（321）、matter_workspace_fields.go（301）、matter_run_documents.go（287）。
- **repository/postgres**（约 3,500 行）：matter.go（749）、matter_goal.go（415）、matter_event_wait.go（350）、matter_state.go（304）、matter_evidence/capture/collaboration_entry/query/goal_checkpoint 等。
- **transport/http/matter.go**（1,019 行）。
- **迁移**：0362（domain names）、0363、0364（capture requests）、0376（message assignments）/0388（history）、0377（state records）、0378（relations）、0379（reentry cursors）、0380–0382（event waits 三件套：去重/receipt fanout/host checkpoint）、0383（workspace fields）。
- 验收关键：document_version/test_result 等待事件**去重恢复**；事实来源可追溯；与 P05 协作绑定。

### 1.5 新仓现状

`packages/` 无 knowledge/memory/matter 任何覆盖（grep 仅命中无关词）。P13 制品面已就绪（文档 bytea/附件摘要用 P13 artifacts）；P05 协作与 P12 运行账本已交付，Matter 协作绑定/等待事件恢复的消费侧端口可对接。

## 2. 分批计划

按任务卡子域顺序交付，互不建立重复存储：

- **批一：memory_stores 配置面（最小面先行）**。`packages/memory/`：域（name 必填去空白/scope 三值默认 tenant/limit 50–200 钳制/UNIQUE(tenant,name)）+ memory+pg 双仓储 + service；迁移 0031（memory_stores 最终形态，无 FK）；`apps/api` `/api/v1/memory*` 五端点（requirePerm 沿用 isCatalogAdmin 过渡之外的读/写二分：list/get=登录即可，create/update/delete=admin 过渡，如实记录偏差）。契约测试：归属隔离、名称唯一冲突、limit 钳制、指针语义部分更新。
- **批二：core-memory（self 记忆读写/撤销/归属）**。orchestration 移植：sharedkernel/corememory（255 行：Document/UpdateRequest/ValidUpdate/Guide/Section/MaxTextRunes）+ service/core_memory.go（786 行：Snapshot/SelfMemory/Update/Write 初始化语义/revision CAS/私有层权限矩阵/Contributions 统计）+ IdentityStore/AgentStore/CollaborationMemoryStore 三仓储端口与 PG 实现 + `GET/POST /api/self/v1/core-memory[/update]` + `/api/self/v1/collaboration-memory[/update]`；ConsolidatePlanningContext（整合摘要 digest CAS）与 MCP 面（428 行 server）随批二评估，无真实 consolidator 时端口+有界失败。开工前先补调研 IdentityStore/AgentStore 的旧仓实现位置。
- **批三：knowledge 域核心 + 存储**。`packages/knowledge/`：domain（Base/Document/Chunk 校验、MIME 白名单、可见性）+ memory+pg 双仓储（bytea 摘要 SHA-256 对账）+ service CRUD/文档/分块；迁移（0256/0264/0361/0392 净效应）。引擎端口就位但本批不接引擎——Retrieve 在无引擎时有界失败（knowledge_engine_unavailable），**绝不伪造召回**。
- **批四：knowledge 检索引擎 + HTTP 面**。Engine 端口 + embedded 引擎移植 + ragflow 客户端端口（外部服务不可用的失败语义）+ 索引 poller/生命周期恢复 + 20 端点 REST + app.ts 接线。测试：按租户检索隔离、删除后不再召回、引擎不可用的有界错误。
- **批五：memoryworkbench**。`packages/memoryworkbench/`：十端点 + Graph/Import/Sessions/文件树（ListDirectory/ReadFile/Search/Push）+ 迁移 0365 净效应；外部记忆服务引用走端口注入，缺席有界失败。
- **批六：Matter 域核心 + 存储**。`packages/matter/`：domain 四文件移植（事实/证据/关系/状态/工作区字段）+ memory+pg 双仓储（迁移 0362/0363/0364/0376/0377/0378/0383 净效应）；幂等/摘要对齐批一模式。
- **批七：Matter 事件等待与协作绑定 + HTTP 面**。event wait 三件套（0380–0382：去重/receipt fanout/host checkpoint）+ reentry cursors（0379）+ service.matter（1,455 行）/event_wait/run_documents + transport 1,019 行路由；与 P05 协作、P12 运行账本端口对接。测试重点：document_version/test_result 等待事件去重恢复、杀进程后可恢复、重复回执不重复推进。

每批收尾：`tsc -b` + vitest + prettier + `npm run check` exit 0 + 追加 `docs/verification/P16.md` 小节（格式照 P15）。

## 3. 验收映射（worklist P16 验收逐条）

- bytea/文件摘要对账 → 批三（SHA-256 digest 列 + 测试对账）。
- 按租户检索不泄露内容 → 批四（tenant 作用域强制 + 跨租户负例测试）。
- 删除后不再召回 → 批四（删除语义 + 引擎同步删除）。
- 记忆来源可追溯 → 批二（来源字段域校验）。
- document_version/test_result 等待事件去重恢复 → 批七（0380–0382 三件套 + 恢复测试）。
- 外部服务不可用不得伪造召回结果 → 批三/批四/批五（全部外部依赖走端口+有界失败）。

## 4. 依赖确认与风险

- P01（身份）/P05（协作）/P12（运行）/P13（制品）已交付；P03/P04 模型接口已交付。
- Matter 与 orchestration 其余部分（plan/schedule/strategy/budget/goal 非 matter 文件）的边界：P16 只取 matter\* 文件与协作绑定点；orchestration 其余归属按 worklist 资产表另行核对，批六开工前先精确划界。
- 大规模索引和容量按任务卡要求另列实测，不把样本检索等同全量迁移（批三记录中注明）。
