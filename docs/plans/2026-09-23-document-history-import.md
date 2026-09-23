# Document 历史数据迁移（实施计划）

## 现状与目标

2026-09-23 对 `tlaic-dev` 的只读盘点：旧 `public.document_revisions` 237 行、`document_proposals` 9 行、`document_receipts` 389 行；新 `keeco` 三表均为 0 行。旧 `office_*` 的 117/4/209 行均已逐字段包含在旧 `document_*` 中，不能重复导入。237 个版本归属 5 个旧用户 ID，均能通过 `keeco.identity_migration_map` 指向现有 `identity_users`，但旧 ID 与新 ID 不同；其中 2 行属于 `skipped-duplicate` 合并用户。仅复制同名表会使历史数据不可见。

本增量建立只复制这三张 Document 权威表的可复演导入工具，不碰旧表，先只在独立测试数据库中实际写入。协作事件、运行、附件/制品、插件市场和计量历史不在本增量范围，仍在迁移缺口清单中。

## 映射与安全约束

1. 显式提供配置 YAML、源/目标 schema；二者不能相同，目标不能是 `public`。默认只读 dry-run；apply 需要匹配 dry-run 的计划摘要。
2. 用目标 `identity_migration_map.legacy_user_id` 和 `identity_users.id` 映射旧 `owner_user_id`；新 `tenant_id` 取目标身份主体所在租户。所有源 owner 必须有目标身份，映射后的三个表主键不得碰撞。保留原始内容字节、摘要、提案元数据、回执响应与时间；旧版本缺少的 `format`/`source_name` 使用目标表历史兼容默认空串。
3. 计划摘要绑定源数据、映射结果与目标相关行状态；内容只传 SHA-256，不向工具输出原始字节或回执正文。apply 在单个事务中重新计算并匹配计划，锁定目标三表，拒绝与现有不同的同键行；相同行允许幂等重试。插入后逐字段对账，失败回滚。
4. 不把旧 `office_*` 另行插入，不清空目标，不覆盖新数据，不在开发过程中 apply 到共享 `tlaic-dev`。真实切换须在写入冻结/最终增量与跨域核对之后另行操作。

## 实施与验证

- 在 `packages/document` 增加独立 PG 导入模块与 CLI 参数解析；`scripts/import-legacy-documents.mjs` 只装配 YAML/连接与输出报告。
- 用专属随机源/目标 schema 的 PG 集成测试覆盖 dry-run 零写入、身份映射、原始字节与时间保留、幂等重放、计划变更拒绝、同键冲突回滚、缺失身份和映射碰撞。测试库只使用 `.local/test-database.yaml`，按所有权标记删除自己的 schema。
- 用共享库只读 dry-run 对照 237/9/389 行，运行 `npm run check`，验证后提交代码。共享库 apply 不属于本次验证。

只读计划命令：

```sh
npm run build:server
node scripts/import-legacy-documents.mjs --config config/local.yaml --source public --target keeco
```

`--apply --plan-digest <dry-run 输出>` 仅供完成备份、旧端写入冻结和跨域核对后的受控切换使用；运行前必须重新审查当次计划，不要复用验证记录里的摘要。
