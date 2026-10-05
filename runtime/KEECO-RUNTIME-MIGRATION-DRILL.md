# KeeCo Runtime 迁移演练与存量交接材料（P15）

> 2026-09-29 编写（P15 静态交付）；§7 演练已于同日在 P16 隔离 PG 执行（32/32，见 §7/§8）。本文是迁移资产清单、数据解码规则、存量盘点模板、处置事实条件、维护步骤与旧执行权威退役盘点的**准备材料**。
> **§3 的存量盘点 SQL 模板仍"已编写/未运行"（WRITTEN, NOT RUN (未运行)）**：按迁移 schema 与代码推导，面向维护窗口的真实用户库，执行前须对目标 schema 核对；开发期不连接任何真实用户数据库。
> 已应用迁移历史不可篡改；一切变更只通过新编号迁移；回退只能走经证明的无损映射（当前仅 0154 提供 down 脚本）。

## 1. 新迁移资产清单（0138–0160，全部未应用、未提交）

以下迁移全部为本分支新增（git 未跟踪），按 runner（packages/storage/src/index.ts `migrate`）字典序+四位前缀唯一性约束应用；`--through NNNN` 可应用安全前缀。其中 0159 属并行 D04 工作流（默认助手会话），非本运行时工作包产物，此处仅登记占位以保持编号事实。

| 编号      | 文件                                                                                                                   | 内容                                                                                                                                                                                                                                                                                                                                                                               | 工作包/备注                                          |
| --------- | ---------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| 0138–0142 | plugin_composition_owners / agent_run_composition_scope / owner_drain / static_run_composition_scope / owner_releasing | 组合 owner/租约/排空/释放事实与 run 组合作用域                                                                                                                                                                                                                                                                                                                                     | 分支早期（P08 组合投影依赖）                         |
| 0143      | plugin_composition_owner_roles                                                                                         | owner 角色仅 api/worker（CHECK 结构性排除 monitor 领取）                                                                                                                                                                                                                                                                                                                           | P08                                                  |
| 0144–0145 | plugin_market_selection_requests / workflow_plugin_resolutions                                                         | 市场选择请求；工作流插件解析                                                                                                                                                                                                                                                                                                                                                       | 分支早期                                             |
| 0146–0147 | dsh_harness_foundation / dsh_dispatch_closure                                                                          | harness 基础表（agent_session_mappings、agent_call_correlations 等）与派发闭合                                                                                                                                                                                                                                                                                                     | 分支早期（F01/F02 基础）                             |
| 0148–0150 | management_lifecycle_closure / package_content_digest / cleanup_task_tenancy                                           | 管理生命周期闭合、包内容摘要、清理任务租户化                                                                                                                                                                                                                                                                                                                                       | 分支早期                                             |
| 0151      | dsh_run_execution_authority                                                                                            | agent_runs 执行权威列（execution_kind 词汇 'dsh'，0154 改 'harness'）                                                                                                                                                                                                                                                                                                              | P04/P05 前置                                         |
| 0152      | dsh_session_persistence                                                                                                | agent_session_logs / agent_session_events（header/events 持久化）                                                                                                                                                                                                                                                                                                                  | F01                                                  |
| 0153      | runtime_input_confirmation                                                                                             | agent_run_inputs.input_seq/accepted_at/session_event_seq/processed_at（回填+唯一键）                                                                                                                                                                                                                                                                                               | P05（S01—S03）                                       |
| 0154      | runtime_identity_renames                                                                                               | 三表 dsh_session_id→runtime_session_id、dsh_call_id→runtime_call_id、execution_kind 值 'dsh'→'harness' 原地改写、agent_runs_bridge_adoptable 谓词重建、keeco_metadata `keeco.runtime` identityVersion 1；**割接门**：既有 schema 未带 `--allow-runtime-identity-rename` 拒绝（fresh schema 自由应用）；附唯一 down 脚本 migrations/rollback/0154_runtime_identity_renames.down.sql | P09（A08）                                           |
| 0155      | bridged_tool_approvals                                                                                                 | agent_run_tool_approvals（V94 桥接工具审批）                                                                                                                                                                                                                                                                                                                                       | P11                                                  |
| 0156      | configuration_asset_bytes                                                                                              | plugin_configuration_assets（B02 配置资产字节存储）                                                                                                                                                                                                                                                                                                                                | P12                                                  |
| 0157      | provider_spend_limit                                                                                                   | model_providers.spend_limit_micros（B04 日花费上限）                                                                                                                                                                                                                                                                                                                               | P12                                                  |
| 0158      | mcp_stdio_approvals                                                                                                    | mcp_installed_approvals stdio 审批传输事实（B06；库级拒绝畸形 transport）                                                                                                                                                                                                                                                                                                          | P13                                                  |
| 0159      | assistant_sessions                                                                                                     | 默认助手会话（assistant_* 表族，纯增量）                                                                                                                                                                                                                                                                                                                                           | **并行 D04 工作流，非本工作包**                      |
| 0160      | workflow_execution_runtime                                                                                             | workflow_executions 领取/投递列（input/agent_run_id/claimed_at/claimed_by/output/output_digest/cancel_requested_at/delivery_key）+ delivery_key 部分唯一索引 + 领取/回执索引                                                                                                                                                                                                       | P14（F06/B09）；原拟 0159，因并行工作流占号改为 0160 |

回退资产现状：仅 `migrations/rollback/0154_runtime_identity_renames.down.sql`（含双向操作顺序）。0153/0155–0160 均为纯增量（新列带默认/可空、新表、新索引），按"前向修复优先"原则不提供 down；如需逐项回退，须先证明无新数据依赖（见 §6 步骤 7）。

## 2. 数据解码与升级规则（工具与代码事实）

- **身份词汇探测**：`SELECT value FROM keeco_metadata WHERE key = 'keeco.runtime'` → `identityVersion`（当前 1）、`sessionColumn`/`callColumn`/`executionKind`/`sessionFormatVersion`/`inputConfirmation`。工具以该记录判断 schema 词汇，不嗅探列名。缺失该键且存在 0154 前列名 = 未升级 schema，runner 会拒绝（割接门）。
- **0154 割接门**：对既有 schema 应用 0154 必须显式 `--allow-runtime-identity-rename`（CLI 标志）；`--through 0153` 总是安全前缀。升级演练必须覆盖"拒绝→显式许可→成功"三态。
- **execution_kind 词汇**：NULL 与 'legacy' 保留 0151 语义（legacy 循环领取）；'harness' 为本地内核密封行（bridge 准入）；未知值两循环皆不领取（隔离，解码原样透出，P09.3）。
- **Session header/events 解码**（P09 本地契约）：assertVersion 方向感知拒绝（旧格式读新契约/新格式读旧契约都失败而非猜测）；validateStoredEvents 对未知事件类型 fail-closed；ignorable 类型显式门控。JSON 载荷与键不改写、不依赖旧类。
- **输入确认**（0153）：input_seq 单调（run 行锁 + 唯一键），acknowledgeInputProcessed 为 fence 化删除式回执（markInputDelivered 已删除）；旧 delivered_at 无 Session 关联不得视为持久确认（S08）。
- **旧 header/event/在途记录**：不得为旧在途静默分配新身份或重做效果；无法自动转换的记录阻止相关切换并保留旧证据（见 §4 处置条件）。
- **UUID-v7 重写（0113/0114）**：仍受显式旗标门控，属历史资产；升级演练须确认其与 0154 的先后顺序（编号即顺序，runner 按字典序）。

## 3. 存量盘点清单模板（只读 SQL，未运行；实际盘点在维护/验证准备期执行）

> 模板按迁移 schema 推导；执行前以目标库实际 `\d` 核对列名。全部为 SELECT，绝不写库。每类输出进入交付记录的盘点附录，作为处置决定的输入。

### 3.1 旧发布（组合发布/agent 发布）

```sql
-- 组合发布（P10 偏差：旧发布记录不回铸，新内核下如实拒绝，需重新发布）
SELECT publication_id, status, created_at
FROM plugin_composition_publications
ORDER BY created_at;
-- 引用旧发布的在途 run（切换时须排空或显式拒绝）
SELECT id, tenant_id, status, execution_kind, composition_publication_id, composition_generation
FROM agent_runs
WHERE composition_publication_id IS NOT NULL
  AND status NOT IN ('succeeded', 'failed', 'canceled')
ORDER BY created_at;
-- agent 发布链（agent_releases/agent_revisions/agent_runtime_package_drafts）
SELECT id, tenant_id, created_at FROM agent_releases ORDER BY created_at;
```

事实条件：发布行本身**无损保留为证据**；任何要继续执行的旧发布 → **需重新发布**（新内核身份下重走 verify/publish）；引用旧发布的非终态 run → **需人工对账**（排空或终态拒绝，不得静默改绑）。

### 3.2 未决输入/call

```sql
-- 已接收未处理的持久输入（0153 语义：accepted_at 有值、processed_at 为空）
SELECT run_id, input_id, role, input_seq, accepted_at, processed_at
FROM agent_run_inputs
WHERE processed_at IS NULL
ORDER BY run_id, input_seq;
-- 在途 call（intended/dispatched = 崩溃窗口；unknown = §3.3）
SELECT id, run_id, status, capability_id, created_at, updated_at
FROM agent_calls
WHERE status IN ('intended', 'dispatched')
ORDER BY created_at;
```

事实条件：input 行**无损转换**（0153 列随迁移就位，重启对账 handPersistedInputToLoop 采纳）；intended（未派发）call 可**无损恢复**（重放派发）；dispatched call 依 target 语义：幂等 target **无损收敛**，外部效果不明 → 按未知效果处置（§3.3）。

### 3.3 unknown 效果

```sql
SELECT id, run_id, capability_id, side_effect, updated_at
FROM agent_calls
WHERE status = 'unknown'
ORDER BY updated_at;
```

事实条件：一律**需人工对账**（external-unknown 保留事实，禁止默认盲重试——V51）；对账结论回写为显式终态回执，不得改写 unknown 本身的历史。

### 3.4 待审批/挂起 Run

```sql
-- 桥接工具审批在途（0155）
SELECT id, run_id, digest, status, created_at
FROM agent_run_tool_approvals
WHERE status = 'pending'
ORDER BY created_at;
-- 全部非终态 run（切换窗口清单）
SELECT id, tenant_id, workspace_id, status, execution_kind, claimed_by, lease_expires_at
FROM agent_runs
WHERE status NOT IN ('succeeded', 'failed', 'canceled')
ORDER BY created_at;
-- 工作流执行在途（0160 语义：pending/running 未领或已领未终）
SELECT id, tenant_id, workflow_id, status, agent_run_id, claimed_by, cancel_requested_at
FROM workflow_executions
WHERE status NOT IN ('succeeded', 'failed', 'cancelled')
ORDER BY created_at;
```

事实条件：pending 审批行**无损转换**（digest 幂等，崩溃窗 replay 由下一持有者续接——V94）；非终态 run 若租约可过期 → **无损恢复**（任一存活 worker 认领）；workflow_executions pending 行 → **无损领取**（CAS + `workflow:{executionId}` 幂等键，绝不二 run）；排空窗口无法终态化的 → **需人工对账**并记录交接。

### 3.5 Session header/events

```sql
SELECT id, tenant_id, runtime_session_id, format_version, created_at
FROM agent_session_logs
ORDER BY created_at;
SELECT session_id, event_type, seq, created_at
FROM agent_session_events
WHERE session_id IN (/* 盘点范围 */)
ORDER BY session_id, seq;
-- 会话↔run 映射（断链即对账项）
SELECT runtime_session_id, run_id, created_at FROM agent_session_mappings;
```

事实条件：format_version 可被当前 assertVersion 接受 → **无损转换**（本地契约直读）；方向不匹配或含未知事件类型 → **需人工对账**（fail-closed 拒绝是既定行为，逐条定界后显式迁移或归档）；缺 run 映射的 session 输入事实 → 对账后决定归属，不自动补映射。

### 3.6 pins/授权关联

```sql
-- 密封绑定（模型/skills/plugins/graph pins、composition 事实）
SELECT id, tenant_id, execution_kind, composition_publication_id, binding
FROM agent_runs
WHERE binding IS NOT NULL
ORDER BY created_at;
-- 插件执行 pin 与授权
SELECT * FROM agent_execution_plugin_pins;
SELECT * FROM model_grants;
```

事实条件：绑定 JSON 内引用的身份在新内核下可解析（如 model pin → 目录在册 route）→ **无损转换**；引用已撤回/不存在的发布或模型 → 执行期如实拒绝（fail-closed），历史行**保留证据**、继续执行需**需重新发布/重pin**；授权关联（grants）**无损保留**（身份目录不动）。

### 3.7 内容归档

```sql
-- 配置资产字节（0156）：缺字节的 revision 在 reconcile 中如实 unavailable
SELECT installation_id, asset_digest, length(bytes) AS byte_length, created_at
FROM plugin_configuration_assets;
-- agent 工件修订（blob 实体在 PG 之外：FsBlobStore/S3ArtifactBlobStore）
SELECT * FROM agent_artifact_revisions;
```

事实条件：PG 内字节与摘要**无损迁移**随库升级；外部 blob 存储按部署脚本单独备份/迁移（**需人工对账**目录清单与 digest 全等）；缺字节资产不伪造可用性，reconcile 如实 unavailable。

## 4. 处置规则总表

| 类别                  | 无损转换（迁移即成立）                                                  | 需重新发布                        | 需人工对账                             |
| --------------------- | ----------------------------------------------------------------------- | --------------------------------- | -------------------------------------- |
| 旧发布                | 行保留为证据                                                            | 一切需继续执行者                  | 引用旧发布的非终态 run                 |
| 未决输入/call         | 0153 输入行、intended call、幂等 target 的 dispatched call              | —                                 | 外部效果不明的 dispatched call         |
| unknown 效果          | —                                                                       | —                                 | 全部（禁止盲重试，对账后显式终态回执） |
| 待审批/挂起 Run       | pending 审批（V94 replay）、可过期租约 run、pending workflow_executions | —                                 | 排空窗口无法终态化者                   |
| Session header/events | 版本可直读者                                                            | —                                 | 方向不匹配/未知事件/缺映射             |
| pins/授权关联         | 可解析绑定、grants                                                      | 引用已撤回发布/模型且需继续执行者 | —                                      |
| 内容归档              | PG 内字节/摘要                                                          | —                                 | 外部 blob 目录与 digest 核对           |

通用纪律：**不得为旧在途静默分配新身份或重做效果**；无法自动转换的记录阻止相关切换，保留旧证据与明确处置任务，不得标成"成功迁移"。

## 5. 旧执行权威退役盘点（V98 核对输入）

| 旧权威面                                                          | 退役状态                | 证据                                                                                        |
| ----------------------------------------------------------------- | ----------------------- | ------------------------------------------------------------------------------------------- |
| workflow_executions tracked-pending 标记（观察面伪造 pending 行） | **已退役（P14）**       | apps/api/src/runtime-executions.ts 全部改真实投影；行由 `PgWorkflowRuntime` 领取进 Run 账本 |
| legacy 派发 SQL 误领 harness 密封行                               | 已排除（I-12 单一准入） | claimQueuedRun 单事务排除密封行/有映射行（P05/P11 记录）                                    |
| ACP 直接模型/工具工厂旁路                                         | 已替换（P11/V95）       | acp-runtime.ts catalog 级联 + registerGovernedRoutes                                        |
| imports 可执行旁路                                                | 恒 false                | `imports` 静态检查，executable 永远 false                                                   |
| monitor 作为执行权威                                              | 结构性排除              | 0143 CHECK role ∈ (api,worker)；monitor 仅 L2–L5 诊断                                       |
| 每图节点包装聊天 Agent / 第二图引擎                               | 未建立（负向确认）      | 图执行全复用 agent-runtime/graph（P14 §9）                                                  |

维护窗口执行 §3.4 第二条 SQL 输出为空 + 各入口 readiness 通过，方可声明"确认无旧写者"。

## 6. 维护步骤（runbook，未运行）

1. **停止旧准入/调度**：停旧二进制的 API/Worker/ACP 入口（先停调度面再停进程，HTTP 只读观察可留到最后）。
2. **排空或记录交接**：等待非终态 run 收敛至终态或租约过期；无法终态者按 §3 模板落盘点附录，形成显式交接清单。
3. **确认无旧写者**：`SELECT pg_stat_activity WHERE state = 'active'` 核对无旧进程写事务 + §5 末尾条件。
4. **备份与迁移锁**：物理备份（快照/pg_dump）+ 记录 `keeco_metadata` 现值；runner 自带 advisory 锁与已应用文件 SHA-256 校验，**不重复造锁**。
5. **事务升级**：`npm run db:migrate`（既有 schema 首次过 0154 需 `db migrate --allow-runtime-identity-rename`，或 `--through 0153` 分步）；失败即整事务回滚（A10 演练覆盖）。
6. **新角色恢复/readiness**：先起 Worker 再起 API；核对 0143 角色投影、F01 readiness、installation reconcile、workflow runtime 绑定（`bindService`）日志。
7. **放行**：入口恢复写准入；此后**不得未经证明直接回退旧二进制**——写入过新结构（0160 列非空、0156 字节、0155 审批）的库回退旧版本属未证明操作；优先前向修复，或经 0154 down 脚本这类无损映射回退并重验 §3 盘点。

## 7. P16 演练场景（2026-09-29 已执行，隔离 PG `keeco_p16verify`，32/32 断言通过）

执行脚本 `.local/p16-migration-drill.mjs`（一次性 schema，事后 DROP）；证据 `drill-01.log`、`drill-02.log`（快照 `../` 目录）。演练发现的真实修复：0154 down 脚本现删除 keeco_metadata 的 `keeco.runtime` 探测键（此前回退会在 pre-0154 列上残留探测键）。记录的事实性前提：0154 回退仅在其为账本头时可逆 —— 更晚头部下 runner 正确拒绝历史性重放（"Cannot insert a historical migration"），已写入 down 脚本头注。

| 场景                     | 对应         | 材料                                                                                                   | 结果                                                                                                                    |
| ------------------------ | ------------ | ------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------- |
| 干净新装                 | A01/A10      | 空 schema + 全量 migrate                                                                               | ✅ 通过                                                                                                                 |
| 旧库升级（0154 前→当前） | A08/A10      | 造 0153 止步 schema → 割接门拒绝 → `--allow-runtime-identity-rename` 成功 → keeco.runtime 探测         | ✅ 通过（拒绝与放行两侧均验）                                                                                           |
| 冲突拒绝                 | A10          | 篡改已应用迁移内容 → checksum 拒绝；重号迁移 → runner 前缀唯一性拒绝（0159/0160 占号事实已验证该守卫） | ✅ 通过                                                                                                                 |
| 失败回滚                 | A10          | 迁移中途失败 → 整事务回滚 → 库可重放                                                                   | ✅ 通过                                                                                                                 |
| 可行回退                 | A10/A11      | 0154 down 脚本按序回退 + §3 盘点重验                                                                   | ✅ 通过（down 0154 于头 0154 回退 → 账本止于 0153 → 前滚重放 0154..0160 收敛；另验头 0160 处 retreat 与历史性重放拒绝） |
| 多进程执行               | V71/V98、S09 | tests/runtime-independence.pg.test.ts + 双进程手工链                                                   | ✅ 套件 2/2（test-07-perfile.json runtime-independence.pg 行）                                                          |

## 8. 诚实边界

- §7 演练已于 2026-09-29 在隔离 PG `keeco_p16verify`（一次性 schema，事后 DROP）执行，32/32 断言通过；**§3 的存量盘点 SQL 模板仍未运行** —— 它们面向维护窗口的真实用户库，执行前须对目标 schema 核对列名。
- 全程**未连接任何真实用户数据库**；演练库为本地一次性库，与共享 `keeco` 测试库（P21a throwaway schema 习语）互不触碰。
- 0159（assistant_sessions）非本工作包资产，仅登记编号事实；其内容问题归并行 D04 工作流。
- package-lock 已于 P16 首项再生并冻结（sha256 `6791adb78d40b47fe7ce3a06f67547a3f2277eec759acf03533f7bf4fcd7ca0b`，再生前备份留存）；部署脚本清单见状态总账 K06 行。
