# M01b 独立复核：真实约束、并发覆盖与对账

2026-09-19。本轮只读审查；Cursor 正在修改精度转换代码，以下记录是审查窗口快照，不是最终交付结论。未运行 PostgreSQL、全仓检查，未修改业务源码或读取真实配置。读取 README、architecture、M01b 任务卡/报告、导入器、两份测试和 `migrations/0006_model_catalog.sql`。

## 可复现证据

纯内存/模拟查询 probe：`/tmp/keeco-m01b-independent-probe.mjs`；最终日志：`/tmp/keeco-m01b-independent-recheck.log`。脚本将当前 `legacy-import*.ts` 复制并仅在 `/tmp` 转译，避免改写共享 dist；最后执行快照为 `/tmp/keeco-m01b-snapshot-X3pG1H`。用 Node 24 执行：

```sh
PATH=/Users/zhpeng/.nvm/versions/node/v24.18.0/bin:$PATH node /tmp/keeco-m01b-independent-probe.mjs
```

实际结果：

```text
deleted_target {"applyBlocked":false,"rules":["already_present","unmapped_source_field","unmapped_source_field","unmapped_source_field"],"fullReconcile":true}
duplicate_active_key {"applyBlocked":false,"selected":2}
completed_reread_deleted {"status":"completed","selected":1,"verified":0,"fullReconcile":true}
pg_verify_altered_nonsecret {"accepted":true,"name":"CORRUPTED"}
apply_concurrent_conflict {"completed":"completed","targetName":"original"}
```

`pg_verify_altered_nonsecret` 直接调用转译后 PgLegacyImportStore 的 verify，并提供模拟 query；证明比较逻辑遗漏字段，**不是 PostgreSQL 实测**。其他四项通过真实 InMemoryLegacyImportStore 与公开 runLegacyModelCatalogImport 入口复现。

## 1. P1：目标检查与写入之间的并发冲突会被无条件覆盖

`legacy-import.ts:73–97` 先读源/目标、检查计划，再调用 findCompletedBatch/applyPlan。PG `applyPlan` 自己开启另一个事务，四表写入均为 `ON CONFLICT (id) DO UPDATE`，没有事务内重新核对目标内容、锁定目标表或带预期值的条件更新。

Probe 在 plan 已检查完、findCompletedBatch 返回 null 前插入同 ID 的不同 name；apply 返回 completed，并把并发写入的 `concurrent-owner-edit` 覆盖成 `original`。这与报告的“冲突不覆盖”承诺矛盾。源码 SQL 同样无条件覆盖；本轮未在 PG 并发跑此例。

建议：在同一目标事务里重新验证所有受影响行和业务唯一键，并用可证明排除竞态的隔离/锁或条件写入；冲突须整体回滚。只用导入器之间的 advisory lock 不会阻止正常业务写入。

## 2. P1：目标 deleted 与真实 protocol 不参与匹配，可能将不可用目录认作完整迁移

`legacy-import-pg.ts` 的四表 target SELECT 不选择 deleted；`legacy-import-plan.ts` 的 transformed/comparable 形状也不保留 deleted。目标 route 的比较又调用 transformRoute，按 capabilities 重新推导 protocol，忽略目标已存 protocol。

Probe：源 live provider 与目标同 ID、同字段但 `deleted: true`，dry-run 返回 `already_present`、`applyBlocked: false`、`fullReconcile: true`。PG upsert 不更新 deleted，因此实际目标仍是软删除状态；重复 completed 分支也不会修复。模型、路由、grant 存在同类漏项。

建议：单独定义 target 比较形状，显式比较 deleted=false 及目标 protocol；不同状态作为冲突呈现，不悄悄恢复或忽略。增加已软删目标 provider/model/grant 和被修改 protocol 的回归用例。

## 3. P1：重读并非完整内容对账，缺行也可返回 completed

`legacy-import.ts:81–85,147` 的已有完成批次分支仅按 ID 存在计数，没有断言 verified 等于 selected，也不比较内容。Probe 在首次 inventory 检查后、findCompletedBatch 期间删掉目标 provider，结果仍返回 batch completed / selected=1 / verified=0 / fullReconcile=true。

PG verify 在本轮编辑中已增加 provider 时间戳和 model pricing/时间戳比较，但仍未比较全部字段。Probe 保持 cipher/时间不变，仅让目标重读 name=`CORRUPTED`，verify 仍接受；route/grant 主要只证明行存在。当前 report 的 rowDigests/fieldDigests 来自源变换结果，并非独立计算的目标摘要。

建议：统一比较完整规范化行摘要，在新 apply 和 completed 重读两条路径都拒绝缺失/不同值；报告返回真实目标摘要及等价证明。将目标一致性窗口与第 1 项一起解决，避免多次 pool.query 读到不同时间的混合视图。

## 4. P2：PG fixture 遗漏真实业务唯一索引，演练并未覆盖完整目标结构

**0006 本身没有 FOREIGN KEY 约束。** 因此不能把 fixture 缺少 FK 列为相对 0006 的差异；当前 providers → models → routes → grants 写入顺序也没有发现顺序错误。

真实迁移有以下四个唯一索引，`tests/model-catalog-legacy-import.pg.test.ts` 的 TARGET_DDL 均未包含：

- model_providers_active_key_idx：tenant_id/provider_key/COALESCE(owner_user_id,'')，WHERE NOT deleted。
- models_active_tenant_model_idx：tenant_id/model_id/COALESCE(owner_user_id,'')，WHERE NOT deleted。
- model_routes_single_default_idx：tenant_id/model_catalog_id，WHERE route_kind='catalog_default' AND NOT deleted。
- model_grants_active_idx：tenant_id/model_catalog_id/scope/subject_id，WHERE NOT deleted。

Probe 构造不同 ID 但同 active provider key 的两个源行，计划依然 applyBlocked=false。fixture 会允许复制，真实结构则触发唯一冲突。目标额外行占用相同唯一键也没有预检规则。虽然真实事务可以回滚，这仍使 dry-run 不能完整预报 apply，且当前 PG 通过证据不足以证明真实约束兼容。

建议：隔离 target 直接执行受控的真实 0006 SQL，并增补四种唯一键冲突测试；冲突失败后四表和批次/checkpoint 都应保持原样。FK 的 tenant 一致性另需明确业务规则：现在 dangling 检查仅按全局 ID 集合判断，不检查关联租户。

## 已确认的正向边界与未覆盖事项

- 默认 dry-run 在任何 findCompletedBatch/ensureLedger/applyPlan 之前返回；当前 PG capture 是 REPEATABLE READ READ ONLY，目标 inventory 是 SELECT。源码路径上 dry-run 不执行 DDL/DML。
- apply 需要 planDigest，摘要绑定源快照、变换版本、源/目标 schema、所选行摘要。源漂移会拒绝；目标变化没有纳入 digest，但应在 apply 时验证，不能由此推导可覆盖目标。
- 四表写入、批次与 checkpoint 在一个事务；throw 后整体 ROLLBACK。失败后 checkpoint 也回滚，所以当前“恢复”是重新执行整批，不是持久中间进度续跑。应精确标注这一边界；大批次、进程崩溃和提交确认丢失尚待测试。
- apply 的 findCompletedBatch 会先提交候选账本 DDL；因此失败后的“零业务行”不等于目标 schema 完全零变更。正式编号迁移尚待根智能体集成。
- fullReconcile 未纳入 unmappedSourceFields，即使 models.parameter_policy/model_spec_id 或 route.parameter_policy 有值也可能为 true。应区分四表所选映射列一致与完整字段对账，后者不能宣称完成。
- fixture cleanup 创建 ownership 标记但没有读取核验，且创建 schema 失败时变量已赋值，afterEach 仍无条件 DROP IF EXISTS。随机名字降低碰撞概率，却不是确认创建成功/所有权的证明；建议只记录成功创建的 schema，并核验自己的 marker 后清理。
- 未执行任何真实 PG 或旧库 apply；精度修复由 Cursor 继续，本报告不与其写入竞争。交付前需在稳定源码上重新执行 probe 和根智能体批准的隔离 PG 验证。
