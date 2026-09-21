# P22 首次隔离演练 — 模型四表迁移（2026-09-21）

工具：`scripts/migrate-data/p22-model-catalog-rehearsal.mjs`（双跑 exit 0，
幂等可重复；snapshotDigest 跨跑一致 `1283862d…ae940c`）。本演练不关闭
P22/P23；共享旧库从未接入——源与目标都是本地一次性容器库
（127.0.0.1:55432，`.local/test-database.yaml`）内随机命名的
`p22r_src_*` / `p22r_tgt_*` schema 对，均携带 `p22-rehearsal-<runId>`
所有权标记，清理前逐 schema 核验标记再 `DROP SCHEMA … CASCADE`。

## 范围与夹具

旧形四表（`model_providers`/`models`/`model_routes`/`model_grants`，含
`deleted` 与未映射列 `parameter_policy`/`model_spec_id`）→ 0006 目标形
（含四条唯一索引、无 FK）。夹具覆盖：活跃与软删除 provider/model、长小
数 `inference_pricing`（`1.234567890123456789`，`JSON.parse` 必丢精
度）、互异微秒时间戳（`.123456Z`/`.123999Z`）、模拟密文
`credential_ref`（含 base64 特殊字节，只校验不打印）、catalog_default
与 fallback 路由、两 scope 授权。

## 逐阶段证据（runId p22-rehearsal-85a258d1 / c29bdb75，双跑一致）

| 阶段 | 验证点                                                                                                                                                                                                                                                                                                                             | 结果 |
| ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| A    | 操作 CLI dry-run 签发 planDigest；目标四表计数全 0（零写入）                                                                                                                                                                                                                                                                       | ✅   |
| B    | 无 `--plan-digest` 与错误 digest 的 apply 均 exit 1，目标仍全 0                                                                                                                                                                                                                                                                    | ✅   |
| C    | apply 后逐字段对账：ID 全等；models→providers / routes→models 无悬空 FK；`pricing::text` 含 `1.234567890123456789`；`to_char(US)` 微秒时间戳逐值相等；`credential_ref` 字节相等；软删除行未迁移；`mappedReconcile=true`、`fullReconcile=false` 且 `unmappedSourceFields` 列明三个未映射字段；批次行 `m01b_<digest>` 状态 completed | ✅   |
| D    | 立即二次 apply：写入 0 行，目标计数不变（幂等）                                                                                                                                                                                                                                                                                    | ✅   |
| E    | 全新 schema 对注入 `simulateFailureAfter: 'models'` 崩溃：目标保持全 0（整事务回滚，无半成品）；重跑整批成功收敛（M01b 口径：checkpoint 是事务内标记，恢复=整批重试）                                                                                                                                                              | ✅   |
| F    | 源新增授权行后，旧 planDigest 的 apply 被拒（exit 1，源摘要漂移拒绝）；重新 dry-run 得新 digest，apply 增量收敛（grants 2→3，其余不动）                                                                                                                                                                                            | ✅   |
| G    | 四个 schema 逐一核验所有权标记后 CASCADE 删除                                                                                                                                                                                                                                                                                      | ✅   |

## 口径与边界

- 演练只证明隔离环境下工具链的正确性，不构成共享旧库 apply 的授权；
  真实数据迁移仍需逐字段/decimal/密文/字节对账与断点演练按原授权边
  界另行批准。
- 已知缺口（M01b 账本既有）：`parameter_policy`/`model_spec_id` 未映
  射（fullReconcile=false 是预期而非通过）；目标 UPDATE 语义不存在
  ——同 ID 不同载荷按冲突整体回滚（设计如此，已由 M01b 测试覆盖）。
- 演练凭据：`.local/test-database.yaml` 本地容器库开发凭据，不涉任
  何真实密钥。
