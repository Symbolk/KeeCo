# 协作数据库退役

`0203_retire_collaboration_tables.sql` 删除 `collaborations` 及全部 15 张 `collaboration_*` 业务表。应用不再挂载旧协作聚合、运行插件、观察、资源、默认设置和 WebSocket 兼容入口，也不再从文档保存路径回写旧资源表。

## 数据归属

- `0164`、`0179`、`0193`、`0196` 的既有迁移分别承接会话身份、历史消息、成员、记忆和资源。历史权限不会因删表而扩大。
- `session_aliases` 保留旧链接映射。新的协作别名被数据库拒绝；已有映射的精确重放保持无写入行为。
- 旧表所有原始行按租户封存进 `retired_product_records`。它只有迁移证据用途，无产品 API；触发器禁止常规增删改，账号删除的事务可按租户清理。
- `session_matter_bindings.session_id` 取代旧列名；事项关闭检查统一 `agent_runs`，有未完成运行时仍拒绝关闭。
- 工作空间搜索使用 `sessions` 分类、`/session/:id` 链接和当前 Session 成员、audience、历史范围授权。
- `document_collaboration_states` 是文档共同编辑能力的状态，与旧协作聚合无关，继续保留。

## 升级与验证

使用正常迁移入口执行完整迁移集，再启动同一工作区的 `scripts/dev.ts`。0203 对旧表加锁，归档和删表在同一迁移事务中完成，不使用 `DROP ... CASCADE`；存在未知依赖时应整体失败，不能跳过约束。

数据库就绪检查以完整迁移清单和 Session 表结构为准，不再要求 `collaboration_initial_requests`。不得在升级后运行仍依赖旧表的应用版本；原始档案不是兼容表，也不能作为在线读取的兜底。

回归覆盖见 `tests/collaboration-retirement.pg.test.ts`：从 0163 数据升级、历史保留、旧表消失、别名防复活、归档只读与账号清理、会话搜索权限、事项运行阻塞。存储就绪与公开 schema 隔离见 `tests/storage.integration.test.ts`。

此次退役针对数据库模型和旧聚合运行入口。代码库里复用 UI 组件、历史协议类型及会话支撑接口仍有 `Collaboration` 命名；这些名称不意味着旧聚合仍是数据权威，后续改名应跟随各自调用方一起处理。
