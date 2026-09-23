# 数据映射（data mapping）

盘点日期：2026-09-17。依据：旧系统 416 个迁移（357 张表）与领域代码的只读核查。本文件是 S0 交付的逐实体映射框架与已确认的映射决策；具体字段级映射在各域迁移切片（S2/S3）开工前补齐并附核对样本。**“KeeCo 与旧库没有连接”只描述本文件初稿时点，不是当前状态。** 2026-09-23 已确认本地 `config/local.yaml` 指向旧系统 PostgreSQL 的同一 `tongminglaic` 数据库，KeeCo 表隔离在 `keeco` schema；身份及模型四表已有部分导入，实时对账见 [迁移与浏览器审计](../verification/2026-09-23-migration-browser-collaboration-plugin-audit.md)。其他领域不得据此推定已迁移。

> **2026-09-19 M01a 更新（准确登记的已知缺口，均为待办、非既成事实）**：
>
> 1. **身份迁移部分覆盖**：现有身份迁移 CLI 只覆盖部分表/字段，且租户绑定与跨租户 email 唯一性策略未冻结；外部身份/服务账号取舍未决（多数按设计裁剪）。`table:users` 等条目以 `key:users` 规则登记于 `table-coverage.json`（migrate/mapped，openQuestions 载明上述缺口）。
> 2. **模型四表导入缺陷**：现有 legacy-import 缺统一快照、批次 checkpoint 与 schema 标识符校验——隔离演练必须先补齐这三项（M01b 范围）。
> 3. **入口风险**：默认模型导入脚本读取 `local.yaml` 并直接 apply，不得对共享旧数据运行；其修改须等 E01 释放 model-gateway 写入窗口后分派。
> 4. **节奏**：M01b 在 E01 之后进行首个隔离演练切片（测试 source/target、dry-run 零写入、断点续跑、幂等、源摘要漂移拒绝、ID/FK/decimal/模拟密文字节对账），不运行共享旧库迁移。

## 1. 总原则

- 旧库为唯一事实来源；KeeCo 迁移工具支持 dry-run、幂等重入、进度记录、逐批对账；先在隔离副本演练。
- 每实体只有一个权威写入方；切换前停用旧写入方（清单见 `asset-inventory.md` 第 4 节）。
- ID 策略：旧文本短 ID（`gen_short_id()` 12 字符）导入时保留为外部引用 `legacyId`，KeeCo 主键使用新稳定资源 ID；映射表可对账。
- 凭据（AES-256-GCM 密文，主密钥 `security.encryption_key`）：经受控迁移工具解密重加密，不进入日志/文档/样本库；主密钥单独移交。
- 密码：PBKDF2-SHA256 600k 迭代格式 `$pbkdf2-sha256$<iters>$<salt>$<key>$` 直接兼容校验；legacy peppered SHA256（pepper `tongminglaic-v1`）只读兼容或强制重置。
- 会话/令牌：不迁移（新系统重发）；gateway API key 哈希 v1/v2 与恢复密文按 S2 网关方案决定轮换或映射。

## 2. 逐域映射

| 域          | 旧实体                                                                                                                                                                        | KeeCo 目标                | 转换要点                                                                     | 阶段                          |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------- | ---------------------------------------------------------------------------- | ----------------------------- |
| 租户        | tenants、tenant_settings、tenant_quotas                                                                                                                                       | 租户/配额模型             | 归属字段从首批模型固定（tenantId/workspaceId）                               | S2                            |
| 身份        | users、roles/permissions/role_permissions、user_roles、tenant_roles、user_external_identities、service_accounts                                                               | 身份域                    | RBAC 9 角色/20 权限码语义保留；跨租户系统账号（tenant_id NULL）单独策略      | S2                            |
| 组织        | teams、team_members、org_user_links、org_sync_runs                                                                                                                            | 组织域                    | 同步任务不迁移历史，保留最终结构                                             | S2                            |
| 模型        | model_providers、model_catalog、model_price(+versions)、model_specs(+sources)、model_grants、model_provider_routes、model_protocol_specs/route_edges/probe_results            | 模型网关域                | 凭据重加密；三层授权（租户/团队/用户）合并语义保留                           | S2                            |
| 计量        | model_usage_events、agent_usage、usage_delivery_failures、gateway_request_traces(+llm_payloads)、provider_bills、billing_exchange_rates、billing_calibrations、monthly_quotas | 计量账本                  | 权威记录原样保留；金额 decimal 精度不变                                      | S2—S3                         |
| 协作        | collaborations、threads/messages/events/collaborators/resources、runtime_*（30+）                                                                                             | 原生 Run/任务/调用模型    | 事件序列与终态语义按 collaboration-baseline 映射；历史 run 分类「迁移/只读」 | S1 起新模型，S2—S3 补历史导入 |
| Matter      | matter_*（matters/facts/memories/assignments/event waits/relations/goal bindings）                                                                                            | Matter 域                 | 结构保留；事件等待类型 document_version/test_result 保留                     | 后续                          |
| Agent 资产  | agent_lifecycle__（45+）、aaas__、agent_instances（遗留）                                                                                                                     | 新 Agent 生命周期         | 草稿/修订/准入/发布语义重建；遗留 OpenClaw 实例分类退役                      | S1—S2                         |
| 插件/技能   | plugin_projects/revisions、plugin_market__、plugin_enterprise__、plugin_runtime_*、skill_projects/drafts/revisions/assets                                                     | 插件平台                  | 导入报告记录来源/版本/能力/权限差异；安装与激活历史保留关联                  | S1—S2                         |
| 知识        | knowledge_documents、embedded_knowledge_*（bytea）                                                                                                                            | 知识域（元数据/字节分离） | bytea 内容迁制品存储，元数据入库；分块与摘要对账                             | S3                            |
| Document    | document 修订/提案/回执（bytea ≤20MB）                                                                                                                                        | Document 域               | 提案/回执语义必须保留（见 collaboration-baseline 第 7 节）                   | S3                            |
| 文件卷      | /var/lib/tlaic/runtime、plugin-code、code-workspace、artifacts                                                                                                                | 制品存储适配              | 稳定资源 ID + 摘要替代本机路径                                               | S3                            |
| 沙箱        | sandbox__（90+）、tl_claw__                                                                                                                                                   | 沙箱域                    | 多数可退役；保留需对账的运维事实                                             | S3                            |
| 审计/自动化 | audit_logs、automation_tasks/runs/run_work                                                                                                                                    | 审计/调度                 | 定时任务幂等 (task, occurrence) 去重保留                                     | S3                            |

## 3. 备份与恢复

- 迁移前对旧库做全量逻辑备份（pg_dump）+ 文件卷快照；备份包含元数据与字节两侧（知识 bytea、文档 bytea、插件制品）。
- 恢复演练：隔离副本上验证「全量迁移 → 增量追平 → 重启恢复」三步；最终停写窗口与写入方清单进入 `cutover-runbook.md`（S4）。
- 部分失败处理：数据库与文件卷分别失败时，以迁移进度账本（幂等重入）续跑，不重建已成功批次。

## 4. 对账方法（每域迁移验收）

1. 数量对账：每表 count 按租户分组比对，差异逐条解释。
2. 关键 ID 抽样：每域抽固定样本（含边界：最早/最新/最大/已删除/跨租户）核对字段与关联完整性。
3. 业务正反例：权限正反例、真实认证流程、协作场景回放（按 collaboration-baseline 第 8 节）。
4. 计量对账：总量、边界区间、重复请求去重。
5. 摘要对账：文档/知识/插件制品逐文件 SHA-256 与源一致。

## 5. 待确认项（迁移切片开工前必须回答）

- 遗留 OpenClaw/TL-Claw 资产（agent_instances、tl_claw_*）中是否有需保留的用户可见数据。
- gateway_request_traces 与 llm_payloads 的保留窗口（体量大，是否全量迁移）。
- matter_memories 与 OpenViking 外部记忆服务的数据归属边界。
- 各渠道（Feishu 等）绑定与签名密钥的轮换窗口。
