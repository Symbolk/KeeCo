# UNIFIED-SESSION-MIGRATION-DRILL — 统一 Session 切换交付材料（US12）

> 2026-09-30 编写（US12 静态交付，开发期禁跑规则适用）。本文是统一 Session 切换的**准备材料**：盘点脚本与不变量、无法迁移记录的明细与阻塞规则、单次维护窗口程序、旧写者彻底停止的证明方式、撤回与前滚恢复程序。全部内容**已编写/未运行（WRITTEN, NOT RUN）**，SQL 与脚本按 migrations 0002–0167 与当前代码推导，执行前须对目标 schema 复核。
>
> 关联文档：迁移映射 = [`UNIFIED-SESSION-MIGRATION-MAP.md`](UNIFIED-SESSION-MIGRATION-MAP.md)（§8 残留清单已闭版）；契约 = [`UNIFIED-SESSION-CONTRACTS.md`](UNIFIED-SESSION-CONTRACTS.md)；验收 = [`UNIFIED-SESSION-ACCEPTANCE.md`](UNIFIED-SESSION-ACCEPTANCE.md) M01—M06。早期运行时迁移（0138–0160）的演练材料见 [`KEECO-RUNTIME-MIGRATION-DRILL.md`](KEECO-RUNTIME-MIGRATION-DRILL.md)——本文只覆盖统一 Session 增量（0164–0167），两文不重叠。
>
> 已应用迁移历史不可篡改；一切变更只通过新编号迁移；本文不提供 down 脚本（0164 的原地 UPDATE 语义见 §6）。

## 1. 迁移资产清单（0164–0167）

| 编号 | 文件                                                      | 内容                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | 回退姿态                                   |
| ---- | --------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| 0164 | `migrations/0164_unified_sessions.sql`                    | 统一 Session 域 17 表（sessions/aliases/memberships/drafts/submissions/controls/inputs/events/items/projection_offsets/interactions/goals/work_items/resource_links/content_relations/surfaces/surface_actions/delivery_manifests）+ agent_runs 扩列（session_id/parent_run_id/run_role/sealed_strategy/session_stop_epoch）+ 单活根部分唯一索引 + **旧根别名回填**（assistant_sessions→会话+别名+owner membership；collaborations→assistant 引用者归并到该 assistant 会话、独立者自成会话、无参与者者不建不别名）+ 历史活动 run 绑定回填（run_role 保持 NULL） | 纯增量 + 一条幂等 UPDATE（见 §6）；无 down |
| 0165 | `migrations/0165_session_delegations.sql`                 | session_delegations / 独占资源 claims / session_questions（无 deadline 列——审批不超时自动通过）                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | 纯增量；无 down                            |
| 0166 | `migrations/0166_collaboration_session_binding.sql`       | collaborations.session_id 可空 FK + 部分索引（bindSession 过渡门材料，§8-A9）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | 纯增量；无 down                            |
| 0167 | `migrations/0167_session_resources_surfaces_delivery.sql` | session 资源/表面/交付 5 表（含 resource_links 去重唯一索引、surface_action_executions PK、manifests executing_targets）                                                                                                                                                                                                                                                                                                                                                                                                                                        | 纯增量；无 down                            |

应用顺序即编号顺序（runner 字典序），`db migrate --through 0167` 可作为安全前缀；0164 回填内嵌于迁移本身（原子于同一事务），没有独立的"事后回填脚本"。

## 2. 盘点（M01）——只读脚本与不变量

脚本：[`scripts/migrate-data/inventory-unified-session-cutover.mjs`](../scripts/migrate-data/inventory-unified-session-cutover.mjs)（纯 SELECT；缺失表计 null 不计 0；只输出计数与不变量，不输出行值/凭据；不变量失败退出码 1，供维护窗口门禁）。

```
node scripts/migrate-data/inventory-unified-session-cutover.mjs \
  --config config/local.yaml [--schema keeco] [--json]
```

七节输出：§1 旧根计数（assistant/collaboration/引用归并数/无参与者数/agent_conversations/agent_runtime_sessions）、§2 统一面计数（sessions/别名按 kind/成员按类型/未消费草稿）、§3 别名不变量、§4 run 台账（按 execution_kind、非终态、会话绑定数、绑定且带 run_role 数、未领取 outbox）、§5 未决效果（非终态协作外层 run/工作流执行/队列输入/开放委托/待决交互/待答问题）、§6 资源字节（artifacts 计数与字节和/文档修订/协作资源/会话资源链接）、§7 无法迁移明细计数。

**摘要不变量（PASS/FAIL）：**

1. 每个 assistant_sessions 恰有一个 `source_kind='assistant'` 别名（同租户）。
2. 每个有参与者的 collaboration 恰有一个 `source_kind='collaboration'` 别名。
3. 无参与者的 collaboration **不得**有别名（只读归档，见 §3）。
4. assistant 引用的 collaboration 的别名必须落在该 assistant 会话上（`assistant_sessions.collaboration_id UNIQUE` 保证至多一个引用者；发散即数据伤）。
5. 零悬空别名（别名指向不存在的 session）。
6. 回填的历史 run 保持 `run_role IS NULL`（单活根索引只治理统一路径新 run）。

切换后基线对比：§1 与 §2 的计数关系（assistant 数 + 有参与者 collaboration 数 − 引用归并数 = sessions 中来自回填的行数）是"影子投影核对"的等式，脚本 §3 不变量 1/2/4 已内涵该等式。

## 3. 无法迁移记录：明细与阻塞规则（M02）

原则：**不回填假事实、不相似度合并、不静默丢弃**。每类给出计数来源（脚本 §7/§5）、明细导出查询与处置。

| 类别                                              | 计数来源                              | 明细导出                                                                                                                                                                | 处置与阻塞规则                                                                                                                                                                                                                                                                                                                       |
| ------------------------------------------------- | ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 无参与者 collaboration                            | §7 participantlessCollaborations      | `SELECT id, tenant_id, created_at FROM collaborations WHERE NOT EXISTS (SELECT 1 FROM collaboration_participants p WHERE p.collaboration_id = collaborations.id)`       | **不阻塞切换**：不建 session、不建别名，永久只读归档（§8-A4）。登记进切换报告附表                                                                                                                                                                                                                                                    |
| 非终态 collaboration 外层 run（含 waiting_input） | §5 nonTerminalCollaborationRuns       | `SELECT id, collaboration_id, status, created_at FROM collaboration_runs WHERE status NOT IN ('succeeded','partial','failed','cancelled')`                              | **阻塞 drain 步骤直至清零或显式接受**：切换前由存量进程跑 settle/reconcile 至终态；窗口内无法清零的，逐行登记后接受"外层权威已退役"的诚实终态（内层 run 由共享台账收敛，重校验缺上下文读者者以 missing_service 诚实终态——非重试毒丸）。waiting_input 且有人待答的：随表面退役冻结为只读，问题不再可答（已接受的后果，§8-B4/B5 同源） |
| assistant_activity 指向不存在 run                 | §7 assistantActivitiesWithDanglingRun | `SELECT id, session_id, run_id FROM assistant_activities WHERE run_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM agent_runs r WHERE r.id = assistant_activities.run_id)` | **不阻塞**：活动行保留只读，0164 的 run 绑定 UPDATE 天然跳过（JOIN 不中）；明细进切换报告                                                                                                                                                                                                                                            |
| 非终态 agent_runs（内层/桥接）                    | §5（§4 nonTerminalRuns*）             | 按 execution_kind 分组导出 id 列表                                                                                                                                      | **不阻塞**：执行权威是同一 run 台账与同一引擎（execution_kind 封印区分车道）；新进程重启后由 recovery 扫描（`scanBridgeRecoverableRuns`/pump）按原语义继续。只有出现未知 execution_kind 词汇才阻塞（隔离不动，与既有 P09.3 纪律一致）                                                                                                |
| 未领取 agent_outbox                               | §4 unclaimedOutbox                    | `SELECT run_id, count(*) FROM agent_outbox WHERE NOT claimed GROUP BY 1`                                                                                                | **阻塞 drain 步骤直至清零**：outbox 语义是先于 finish 的回执（不可破坏清单），切换前必须由存量进程排空                                                                                                                                                                                                                               |

不存在"重建全部数据即可"的路径：sessions 及其族表由回填与统一路径共同写入，删除重放会丢统一路径已产生的新事实（drafts/inputs/events/interactions 均无旧表对应物）。

## 4. 单次维护窗口程序

顺序不可调换；每步有门禁与中止条件（中止 → §5 撤回）。

1. **冻结与盘点**：停止前端入口公告（维护页）；运行盘点脚本，要求全部不变量 PASS 且 §3 阻塞项计数为窗口策略接受的值（零或已登记）。失败 → 中止，不进入迁移。
2. **新增 schema（含内嵌回填）**：`npm run db:migrate`（或 `db migrate --through 0167`）。runner 事务性 + advisory lock + 校验和，已应用历史不动。
3. **只读影子投影核对**：再次运行盘点脚本；§2/§3 与步骤 1 的 §1 计数满足 §2 末尾的等式；抽样比对（维护手册模板行）若干 assistant/collaboration 句柄能经别名解析到会话（`SELECT` 直查，只读）。
4. **停止旧写入口（彻底停止，非开关）**：见 §5.5 的证明清单——旧版本 API/worker 进程全部退出并核实；旧 Go 后端（若仍指向同库）同样必须停止。**不得**以"新程序不读旧表"作为旧写者被挡住的证据。
5. **排空/检查点**：按 §3 阻塞项处置——outbox 清零、非终态协作外层 run settle 或登记接受；记录排空前后的 §5 计数差作为证据。
6. **最终回填核对**：0164 回填在步骤 2 已原子完成；本步是盘点脚本最终跑——全部不变量 PASS、§4 run 台账计数与排空证据一致。
7. **writer epoch 切换**：启动新版本 API + worker（同一 schema；Cordis 组合与 publication 校验在启动期完成）。部署单元此后**不再回启旧版本二进制**——这是 epoch 的语义：不是数据里的开关，是"旧写者进程不再存在"的事实（M03）。
8. **切换后验证**：六条真实入口冒烟（§8-A 表门禁：US14 走六条真实入口证明的预演）；盘点脚本再跑一次作为切换后基线存档。

## 5. 切换前撤回（M04 前半）

步骤 1–3 任意失败：中止即可——0164–0167 对旧程序是纯增量（旧二进制不读新表；唯一原地改写是 0164 的 `agent_runs.session_id` NULL→值，旧程序不消费该列），撤回 = 旧版本进程恢复服务，schema 保留（已应用迁移历史不可篡改，也不需要回滚）。

步骤 4 之后的撤回：窗口内允许回到步骤 4 之前的状态仅当**统一路径尚未产生新事实**（盘点 §2 的 drafts/inputs/events 与步骤 1 基线持平）；否则一律走 §6 前滚。

## 5.5 旧写者彻底停止的证明（M03）

切换报告必须包含（模板行，全部为**进程与库层证据**）：

1. 进程清单：`ps`/systemd/k8s pod 列表显示旧版本 API/worker 已退出（含启动时间戳对比）。
2. 连接证据：`pg_stat_activity` 中无旧版本 application_name/client addr 的存活连接（静止观察窗口 ≥ 一个心跳周期）。
3. 写入冻结证据：legacy 表族（assistant_*、collaborations、collaboration_runs、collaboration_messages、collaboration_participants、collaboration_defaults）的 `max(updated_at)`/`max(created_at)` 在静止窗口内不前进。
4. 端口/入口证据：旧入口（含旧 WS 面）无监听或由新版本占用。

仅在新代码里加"忽略旧表"的开关**不构成**证明。

## 6. 切换后向前修复与备份恢复（M04 后半）

- **原则**：切换后一旦统一路径产生新事实（drafts/inputs/events/interactions/delegations/resources），禁止旧二进制回写，一律向前修复——用新版本的恢复面（recovery 扫描、delegation recoverPending、workflow stale-claim 治愈环、goal-continuation 醒来令牌）收敛。
- **0164 原地 UPDATE 的前滚语义**：`UPDATE agent_runs SET session_id = m.session_id WHERE session_id IS NULL` 幂等且单向（只填 NULL）；若需理论回退，`SET session_id = NULL WHERE ... AND run_role IS NULL` 不破坏任何统一路径事实（run_role 非 NULL 的行是统一路径新 run，绝不触碰）——仅作为备份恢复分析的工具性说明，**不作为发布的 down 脚本**（与仓库前向修复原则一致）。
- **备份恢复程序**：PITR 到切换前检查点 → 重放维护窗口（§4 全步骤）。代价 = 备份点之后的新事实丢失；该代价写入部署授权材料，由变更流程显式接受。恢复后必须重跑盘点脚本并以新基线存档。
- **共享 artifact 一致性**：资源字节在 artifacts/documents 权威（§6 计数），迁移不搬字节；恢复演练须核对 artifact 字节和与对象存储清单一致（US14 第 4 项实际验证）。

## 7. 旧表保留与延期清理

- assistant__/collaboration_ 表族与 agent_conversations 切换后**只读审计保留**（§8-A3/A4/A7 源材料）：不删除、不回填、不重建写路径。0164 之后的新迁移若触碰这些表，只允许只读形态（0164 自身的别名回填即该形态）。
- 清理时机：前端统一 Session 面全量上线且 §8-A1/A2 退役窗口关闭后，另立经审阅的清理迁移（新编号），不在本窗口内。

## 8. M01—M06 对照

| 验收                                         | 本文覆盖                                                                                                  |
| -------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| M01 存量映射/计数/摘要核对、不相似度合并     | §2 盘点脚本七节 + 不变量 1–4（别名=唯一映射机制，S14）                                                    |
| M02 缺证据/未知 schema/活跃旧 Run 的隔离阻塞 | §3 明细表（逐类明细查询 + 阻塞/不阻塞规则 + 未知 execution_kind 隔离纪律）                                |
| M03 切换时旧 binary/长事务、writer epoch     | §4 步骤 4/7 + §5.5 四项进程层证明（开关不算）                                                             |
| M04 切换前故障/切换后新事实                  | §5（前半撤回）+ §6（前滚/PITR/UPDATE 语义/artifact 一致性）                                               |
| M05 旧 URL/WS/DTO、默认入口                  | 切换本体不改 URL 面——旧面经 compat/WS 译者服务（§8-A1/A2，退役期已登记）；本文 §4 步骤 8 冒烟覆盖统一入口 |
| M06 旧实体/包/服务/入口退役                  | 代码事实（US11 四切片）+ §8 闭版残留清单；本文 §7 旧表只读保留与延期清理                                  |

## 9. 状态

- 盘点脚本：**已运行（US14，2026-09-30，隔离演练）**；本文程序：**已按 §4 步骤 1–3/6 与 §6 前滚语义实际演练通过**。生产维护窗口执行（含 §5.5 四项进程层证据留存、PITR 演练）仍属部署授权流程，不在开发期执行。
- **US14 隔离演练记录（2026-09-30）**：本地测试库（`.local/test-database.yaml` → keeco_us14）独立 schema `us14_drill_*`；0163 起种入全部回填分支（共享身份/归档/独立/Agent 负责/无参与者）+ §3 阻塞项（非终态外层 run、未领取 outbox、悬空 assistant_activity）+ 资源字节（2 个 document_revisions 真字节 bytea + 1 个 available artifacts 行）→ 基线盘点（步骤 1，全不变量 PASS）→ 迁移至 0168（步骤 2）→ 盘点全不变量 PASS + 影子等式 4=2+3−1（步骤 3/6）→ 别名/身份折叠/lifecycle/孤儿/run 绑定（run_role NULL）SQL 证明 → 文档字节逐字节回读 + 摘要重算一致 + 版本序保留；artifact 行权威事实不变（blob 字节在 ObjectStore 端口之外，边界如实登记）→ 旧表冻结（计数与 max(updated_at) 前后一致）→ 0164 回填逐字重跑幂等（UPDATE 0 行、INSERT 0 行，§6 前滚语义）→ 旧写者连接普查（隔离范围预演）→ 清理。完整日志与脚本（存档）：`runtime/evidence/us14-migration-drill-20260930.log`、`runtime/evidence/us14-migration-drill-20260930.mjs`（60/60 断言 PASS，schema 已清理）。
- 演练发现并修复盘点脚本两处潜伏缺陷（此前 WRITTEN NOT RUN 未暴露）：`to_regclass($1::cstring)` 无此重载（改为 `::text`）；§3 别名不变量与 §4 run_role 计数在 0164 前 schema 上直接查询新表/新列会 42P01 崩溃——真实窗口步骤 1 必然中止。已改为"统一面缺失 → 不变量空真 PASS（附 surface absent 说明）、§4 计数计 null 不计 0"，与"缺表计 null 不猜零"的既定纪律一致。
- 进度只登记于 `KEECO-RUNTIME-STATUS.md`。
