-- E01 H1 历史候选核验 SQL（forward-only；只读核验，不是新迁移）
--
-- 结论先行：principal 与 accepted history 存于既有 agent_runs.input jsonb 内部
-- （`input.principal` / `input.history`），幂等域复用既有唯一索引 —— 无需任何
-- 新迁移即可上线第八轮语义。本文件是 DBA/root 的核验清单：确认既有对象满足
-- 规则 25 的两个硬需求（唯一幂等域、精确查询可达），并给出验收查询样例。

-- 1) 幂等唯一域（既有迁移 0002 的 CONSTRAINT agent_runs_idempotency；必须存在且
--    恰好覆盖 (tenant, workspace, key)，其后台索引即精确查询的索引扫描对象）
SELECT indexname, indexdef
FROM pg_indexes
WHERE tablename = 'agent_runs'
  AND indexdef ILIKE '%(tenant_id, workspace_id, idempotency_key)%'
  AND indexdef ILIKE 'CREATE UNIQUE%';

-- 2) 精确崩溃窗口查询（getRunByIdempotency 的等价 SQL；应走唯一索引，无列表扫描）
--    注意：空表/极小表上规划器会选择 Seq Scan（已在本机核验过此现象）——索引存在性
--    以查询 1) 的结果为准；有数据量的库上此查询应显示 Index Scan using agent_runs_idempotency。
EXPLAIN (COSTS OFF)
SELECT * FROM agent_runs
WHERE tenant_id = 'tenant-a' AND workspace_id = 'ws-1' AND idempotency_key = 'op-42';

-- 3) 验收抽查：历史行（H1 之前创建）读作 null/空 —— 查询不报错、语义兼容
SELECT id,
       input ? 'principal' AS has_principal_key,
       input ? 'history'   AS has_history_key
FROM agent_runs
ORDER BY created_at
LIMIT 20;

-- 4) 引用校验等价只读查询（validate/readRunProjection 对单个引用钉的核心读取；
--    运行时经 RunStore.getRun，此处仅供人工核对行内容）
--    r = 被引用 run 的期望钉：
--    必须: status ∈ {succeeded, failed, canceled}
--          tenant_id / workspace_id = 提交 scope
--          input->>'principal' 的 subject.kind/subject.id = 当前主体
--          lease_generation / driver_version 与钉全等
--          driver_state 的 transcriptDigest 与钉全等（摘要计算在应用层）
SELECT id, status, tenant_id, workspace_id,
       input->'principal'->'subject' AS owner_subject,
       lease_generation, driver_version,
       driver_state->'transcript'     AS transcript
FROM agent_runs
WHERE id = '<referenced-run-id>';

-- 5) 迟到回执归档的事件核验（规则 26：事实只增事件，不改已结算状态）
SELECT event_seq, type, payload
FROM agent_run_events
WHERE type IN ('attempt.late_receipt_archived', 'attempt.receipt-archived')
ORDER BY run_id, event_seq;
