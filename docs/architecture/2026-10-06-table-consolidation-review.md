# 数据表整合评审（提案，未实施）

日期：2026-10-06。使用 architecture-designer 工作流，依据当前工作区源码、线上 keeco schema 字段及第一轮数据清单。目标是减少重复持久化模型和维护逻辑，保持现有功能、历史可见性、并发控制和事务原子性。

## 基线

实际数据库仍有 293 张表，迁移头为 0190；前两轮提出的 24 张清理候选尚未删除。269 是执行该清理后的假设基线。以下数量以此基线测算，不把“有相似字段”当作可立即上线合并的结论。

尚未应用的 0191–0198 会新增 plugin_trusted_content、plugin_harness_owners、session_matter_bindings 三张表。因此若同时上线这些迁移，下面的对应表数需加 3。不得把尚未实施的净减数量表述为当前实测数量。

## 候选与收益

| 优先级 | 现有表                                                                                                                                                    | 建议                                      | 理论净减 | 代价                                       |
| ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- | -------- | ------------------------------------------ |
| 1      | branding_audit_log、tags_audit_log、capability_conversion_audit_log、websearch_audit                                                                      | 4→1，统一业务审计事件存储                 | 3        | 中：四个适配器、事务和权限验证             |
| 1      | agent_drafts、workflow_drafts                                                                                                                             | 2→1，共用创作草稿存储，保留各自规格验证器 | 1        | 中：归属外键、租户约束、并发更新           |
| 1      | agent_editor_documents、workflow_editor_documents                                                                                                         | 2→1，共用编辑器文档存储                   | 1        | 中：草稿关联、视图版本及适配器             |
| 2      | 两套 authoring_snapshots、candidates、debug_runtime_revisions、admission_decisions、release_revocations，以及 agent_releases/workflow_production_releases | 每个职责合并 Agent/Workflow 对应表，12→6  | 最多 6   | 高：字段及准入语义并不完全相同，逐组设计   |
| 3      | 清理候选之外的 12 张 collaboration 表                                                                                                                     | 历史读取迁入 Session，逐步退役旧模型      | 未承诺   | 高：历史授权、事件来源、资源版本、兼容接口 |

第一批理论净减 5：269→264。第二批全部可行并完成时再净减 6：264→258。若同时完成待上线迁移，分别为 267、261。过渡期可能新旧表并存，短期表数会增加。迁移、校验、切换完成并删除旧物理表后才计入净减；永久保留两套写入不能算完成。

## ADR-01：统一业务审计存储

状态：建议优先实施，未批准执行。

证据：四表都记录租户、操作者、动作、资源、payload 和时间。branding 另有 IP/user-agent/resource_type，websearch 使用 subject_kind/subject_id。四个 Pg*AuditWriter 均支持复用业务事务连接；PgWebSearchAudit 的注释已明确允许替换为平台 audit port。

提议：引入一张 business_audit_events，固定字段包括 domain、tenant_id、actor_kind、actor_id、action、resource_type/resource_id、occurred_at，保留 IP/user-agent，payload 仅存领域差异。每个领域保留动作/载荷验证器和权限过滤；统一持久层不统一访问权限。

必须保持：审计与业务修改在同一事务，回滚业务不能留下成功审计；主体类型、空租户的平台范围、脱敏与保留策略不丢失；旧 ID 若跨表冲突须保留 domain+source_id 映射。先检查每域保留策略及授权是否允许共表；若差异要求物理隔离，则只统一接口，取消该项物理表净减。

暂不纳入 identity_audit_log、plugin_standard_audits、ops_audit_trail、login_events：它们具有不同主体、安全/平台范围或结构，当前证据不足以要求一并合表。outbox 是待投递状态，不能替代审计事实表。

源码：packages/branding/src/pg.ts:349；packages/tags/src/pg.ts:346；packages/conversion/src/pg.ts:528；packages/websearch/src/pg.ts:149。

## ADR-02：共用 Agent/Workflow 创作持久层

状态：建议优先实施，未批准执行。

实测字段对比：将 agent_id/workflow_id 归一为归属字段后，drafts 和 editor_documents 两组的字段名、类型和可空性相同；release_revocations 也相同。草稿更新均对 version 做条件更新；编辑器文档对独立 view_version 做条件更新。两套逻辑在同一 PgAgentPlatformStore 中重复。

提议：authoring_drafts 与 authoring_editor_documents 各自容纳两种资产。AgentSpec/WorkflowSpec 的领域校验保留，数据库访问、版本冲突处理和公共元数据共用。

不把草稿与编辑器文档压成一张表：两者分别代表行为规格和编辑视图，使用独立版本号及写入路径。保留职责分离，只消除不同资产类型之间的重复。

归属约束方案需在实施时固定：可保留 nullable agent_id/workflow_id 两列，以 CHECK 限定恰有一个非空，并建立对应真实外键和各自租户唯一约束；文档关联草稿还需保证同租户、同归属。不能用无约束的 kind+id 替换现有外键。若改为新增资产父表，净减数量要扣除新增表，不能照搬上述测算。

源码：packages/agent-platform/src/pg.ts:456–531、1204–1280；结构来自 output/db-table-audit/columns.json。

## ADR-03：生命周期共用模型需分阶段

状态：候选，需进一步逐方法验证。

每组相同职责可以共表，但不同阶段仍独立：草稿、不可变快照、候选、准入决定、发布、撤销不是同一条记录随意改 status 即可替代的事实。

已发现的差异：

- Agent authoring snapshot 有 authority_digest、workflow_bindings。
- Workflow candidate 要求 snapshot_id、schema_version。
- Agent admission decision 有 evidence_set_digest、waiver_set_digest、policy_revision、attestation_key_id 和 attestation，Workflow 对应表没有。
- Debug revision：Agent 有 execution_mode、memory_configured；Workflow 有 candidate_id、plugin_resolution_digests。
- Workflow production release 带 environment_id、execution_mode、provider_id、external_route_ref。

如果实施，必须按资产类型建立约束，保持签名输入、摘要算法、历史 ID、幂等键及不可变事实。不能因新统一表允许 NULL 而削弱原 Agent 准入证据要求。六组合并是上限估算，不能作为已完成设计。

依据：migrations/0016_agent_lifecycle.sql、0018_workflow_lifecycle.sql 及线上列结构；0018 自身明确说明镜像 Agent 生命周期不变量。

## ADR-04：完成 Session 迁移后才能退役旧协作模型

状态：长期方向，未认定 12 张均可直接移除。

12 张：collaborations、collaboration_defaults、collaboration_events、collaboration_initial_requests、collaboration_matter_bindings、collaboration_messages、collaboration_participants、collaboration_resource_commands、collaboration_resource_projection_jobs、collaboration_resource_revisions、collaboration_resources、collaboration_runs。

存在实际历史数据：49 个 collaborations、4480 个 events、14 个 messages、51 个 participants、87 个 runs，以及资源和修订。PgCollaborationLegacyReader 和历史兼容入口仍直接读取旧表，成员/audience/原始 owner 决定历史可见性。0179 只导入部分历史会话事实，不能据此认定所有旧语义已迁移。0196 是事项绑定转入 Session 的一个步骤。

此外，skill_upgrade_requests 仍有指向 collaborations 的普通及租户复合外键；退役根表必须改造依赖。外部读取、权限映射、原始事件证据、ID 映射和资源字节需逐项对账；数据搬进归档 schema 只减少业务 schema 表数，不减少数据库物理表总数。

依据：packages/execution-plane/src/collaboration-legacy-reader.ts；docs/compatibility/legacy-collaboration-read-access.md；migrations/0179_session_historical_timeline.sql、0193_historical_session_members.sql、0196_session_matter_memory_resources.sql。

## 建议保留的职责边界

- session_submissions 与 session_inputs：前者保存幂等接受/拒绝结果及原始 receipt，后者负责排队、claim、执行状态；拒绝提交可以没有 input。
- session_events 与 session_items：事实日志和可重建显示投影不同，不能以内容相似认定重复。
- agent_runs / attempts / calls：一次运行可能重试多次，每次有多个模型/工具调用，关系不是 1:1。
- identity_accounts / identity_users / memberships：全局账号、租户用户及参与关系不能因当前记录数相同而合并。
- plugin packages / installations / owners：不可变包、安装配置及运行租约拥有者有不同生命周期。
- current head 与 revision/history：同一对象的当前指针与不可变版本历史不等同。

## 目标结构示意

```mermaid
flowchart LR
  Branding[品牌/标签/转换/搜索] --> Audit[统一业务审计存储]
  Agent[Agent 创作服务] --> Drafts[共用草稿表]
  Workflow[Workflow 创作服务] --> Drafts
  Agent --> Editors[共用编辑器文档表]
  Workflow --> Editors
  Legacy[旧协作历史] -. 逐项迁移与权限对账 .-> Session[Session 历史读取]
```

## 实施与验收

先固定每组目标 schema 和约束，再增加前向迁移与兼容适配，核对行数/ID/字段/摘要及权限结果，验证并发版本冲突、跨租户拒绝、事务回滚和重复请求。切换所有实际部署的 API/Worker 后停止旧写者，再删除旧表并清除兼容路径。迁移批次独立可回退；新表接受新写入后，恢复旧表还需反向同步新增事实，不能只恢复迁移前备份。

本轮只完成结构评审，没有合表、上线代码或删除数据库对象。优先验证前两项收益，不以降到某个任意表数为设计目标。
