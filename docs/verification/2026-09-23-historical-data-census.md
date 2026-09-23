# 2026-09-23 旧库历史数据只读盘点

范围：`config/local.yaml` 指向的 `tlaic-dev` PostgreSQL，同库旧 schema `public` 与新 schema `keeco`。查询均为只读；以下数字是盘点时点，不是切换水位。`keeco` 有新系统及测试记录，不能简单把两侧总数相减视为丢失量。

| 领域                       | 旧 `public` | 新 `keeco` | 判断                                                                                                                                   |
| -------------------------- | ----------: | ---------: | -------------------------------------------------------------------------------------------------------------------------------------- |
| `users` / `identity_users` |         109 |        132 | 身份映射 99 行已迁、10 行因重复账号合并；新表总数含独立测试账号。旧用户尚未逐一验证登录。                                              |
| `models`                   |          37 |         56 | 旧 37 个模型 ID 均能在新目录找到；旧 4 个供应商、37 路由、37 grant 的导入批次已对账。目标总数含新增/测试记录；凭据可真实调用仍待验收。 |
| `collaborations`           |          96 |         35 | 新侧主要是新实现/测试数据，旧协作历史未成批导入。                                                                                      |
| `collaboration_messages`   |         292 |         14 | 旧消息未成批导入。                                                                                                                     |
| `collaboration_events`     |      42,803 |        165 | 旧事件序列、actor 与目标结构不同；不能直接复制。                                                                                       |
| `collaboration_runs`       |         225 |          6 | 旧运行含加密载荷、状态及旧密钥版本；需单独保真映射。                                                                                   |
| `document_revisions`       |         237 |          0 | 旧版本内容在源表；目标空。                                                                                                             |
| `document_proposals`       |           9 |          0 | 旧提案在源表；目标空。                                                                                                                 |
| `document_receipts`        |         389 |          0 | 旧幂等回执在源表；目标空。                                                                                                             |
| `plugin_market_offers`     |          53 |          0 | 旧 offer 与新表字段/修订模型不同，尚未迁入。                                                                                           |

旧 37 条模型授权均为旧租户级 grant；目标模型授权归 `local` 租户，不是按旧用户 ID 授权。因此合成测试账号处于另一个租户时看不到目录，不能据此判定旧模型丢失。

另有旧 `collaboration_threads` 96 行、`collaboration_run_events` 42,239 行、`agent_runtimes`/`agent_deployments` 各 113 行、`audit_logs` 46,004 行、`model_usage_events` 1,932 行、`gateway_request_traces` 2,183 行；新侧无对应同名表，必须按新领域模型另做映射/归档决策，不能因无同名表就视为可丢弃。

Document 的旧 `office_revisions`/`office_proposals`/`office_receipts` 分别有 117/4/209 行；全字段 `EXCEPT` 校验均已包含在旧 `document_*` 三表，无需二次导入。旧 237 个版本所属 5 个旧用户 ID 都有目标身份映射，映射结果均归目标 `local` 租户，其中 2 行是 `skipped-duplicate` 映射。内容字节与源版本 SHA-256 核对为 0 个不匹配；提案摘要不等于提案内容 SHA-256，按旧业务语义保留而不擅自重算。

本轮新增的 `import-legacy-documents.mjs` 默认仅 dry-run。共享库 dry-run 报告源 237/9/389，目标相关主键已存在数 0，写入数 0。只在专用测试数据库的随机 schema 中验证了实际写入、回滚与幂等；未向共享 `keeco` 导入 Document 历史。旧系统仍可能持续写入，最终切换需冻结/增量窗口、备份、跨域对账和业务验收。

结论：现有证据不支持“旧数据库记录被删除”，但明确支持“迁移尚未完成，新系统未呈现大量旧业务记录”。用户看到的空列表可能是租户/账号上下文不一致或该领域尚未导入；不能用新侧空列表断言旧侧数据已丢失。
