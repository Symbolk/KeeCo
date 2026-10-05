# US14 验收 ID → 证据映射工作底稿（2026-09-30）

为 `runtime/UNIFIED-SESSION-VERIFICATION.md` §2 的 93 行矩阵提供权威底稿。方法：只统计测试文件**头注释或 describe/it 标题**中对新矩阵（UNIFIED-SESSION-ACCEPTANCE.md，2026-09-29）编号的声明；旧基座同名编号（dsh-*/agent-runtime-service/a2a-api 等文件中的 S/R/P/E/B 引用）按"不能与旧基座的同名编号混用"一律排除；US02/US03 等是工作包编号，不是验收 ID。

## 结论摘要

- **36/93 有显式编号声明**（S 7/14；R 6/12；W 6/6；B 10/10；E 1/8；M 1/6；DC 2/10；P/G/X/SC 0）。
- **57 条无编号声明**，其中：X01–X06 = 实机基准/HA 项（bench 脚本 + 演练覆盖 X01–X04，X05/X06 未验收）；SC01–SC08 的建议资产文件未创建；E/G/P/M/DC 多数存在**行为覆盖但测试不带编号**（按场景映射，判定时如实注明"行为覆盖（无编号声明）"或"未验收"）。
- 所有声明文件头注释均为 "WRITTEN, NOT RUN — US14 统一执行"，本表判定以 US14 实际运行结果为准。

## 显式声明映射（36 条）

| ID      | 证据文件（tests/ 下）与用例                                                                                                                                                                                                 |
| ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| S01     | unified-session-admission.test.ts — "S01: first accept creates the session, binds the root run and records evidence"                                                                                                        |
| S02     | unified-session-admission.test.ts — "S02: a preflight refusal consumes nothing — the draft stays usable"                                                                                                                    |
| S03     | unified-session-admission.test.ts — "S03: a live mainline queues the next input; terminal frees the slot via resume"；unified-session-scheduler.test.ts — "resumes the queue once the mainline settles (S03 via the pump)"  |
| S04/S13 | unified-session-admission.test.ts — 头注释 "S04/S13 queued inputs keep their original actor" + 用例内注释（合并声明）                                                                                                       |
| S06     | unified-session-admission.test.ts — "S06: steer targets the exact run…"；unified-session-scheduler.test.ts — "rejects steer-pending inputs whose target settled (S06 convergence)"                                          |
| S07     | unified-session-admission.test.ts — "S07: one token replays the exact receipt; divergent payloads conflict"                                                                                                                 |
| R01/R02 | unified-session-recovery-processes.pg.test.ts — describe "US04 restart durability (R01/R02/R04/R05)"；unified-session-scheduler.test.ts / .pg.test.ts 头注释 R02/R03/R05                                                    |
| R03     | unified-session-scheduler.test.ts — 头注释 "(R02/R03/R05)"（仅头注释）                                                                                                                                                      |
| R04     | unified-session-recovery-processes.pg.test.ts — "R04: queue and control facts survive a restart and still converge"                                                                                                         |
| R05     | unified-session-recovery-processes.pg.test.ts — "R05: a crash between durable accept and bind converges onto the SAME run"；unified-session-scheduler.test.ts/.pg.test.ts — "re-queues a crashed scheduled delivery (R05…)" |
| R10     | unified-session-graph.pg.test.ts — "R10: exclusive resource claims serialize through refusal and release on settle"                                                                                                         |
| W01     | unified-session-graph.pg.test.ts — "W01: collects LOCATED structural diagnostics, never dispatches" + "W01: a semantic scope error lands one located diagnostic"                                                            |
| W02     | unified-session-graph.pg.test.ts — "W02: same source compiles to identical fixed digests…" + "W02: verifyGraphPlanMatches rejects tampered in-flight IR" + "W02: plain Q&A never enters the graph lane"                     |
| W03     | unified-session-graph.pg.test.ts — 头注释 "W03/B09 child runs live in the ONE ledger…"（断言落在 B09 标题用例）                                                                                                             |
| W04     | unified-session-graph.pg.test.ts — "W04: schema validation gates settlement — exit 0 is not acceptance"                                                                                                                     |
| W05     | session-delivery.pg.test.ts + session-resources.pg.test.ts — 头注释区间 "W05/B03–B08"                                                                                                                                       |
| W06     | session-surface-actions.pg.test.ts — 头注释 "Scenario map: W06/B04–B06"                                                                                                                                                     |
| B01     | unified-session-collaboration.pg.test.ts — "B01: a bound collaboration joins the session; the session identity never changes"                                                                                               |
| B02     | unified-session-collaboration.pg.test.ts — "B02: the reading-position floor…" ×3 用例                                                                                                                                       |
| B03     | unified-session-collaboration.pg.test.ts — "B03: summaries inherit the strictest audience and the highest floor"；另 B03–B08 区间                                                                                           |
| B04–B06 | session-surface-actions.pg.test.ts（"B04–B06"）+ delivery/resources（"B03–B08"）区间                                                                                                                                        |
| B05/B07 | session-delivery.pg.test.ts + session-resources.pg.test.ts — 区间声明                                                                                                                                                       |
| B08     | 区间声明 + unified-session-a2a-entry.pg.test.ts "fires the composed B08 route hook…"（间接）+ unified-session-channel-entry.pg.test.ts 头注释 "(B08/G4)"                                                                    |
| B09     | unified-session-collaboration.pg.test.ts + unified-session-graph.pg.test.ts — "B09: depth ladder…" "B09: authority widening…"                                                                                               |
| B10     | unified-session-collaboration.pg.test.ts — "B10: work items carry no session-side prerequisite…"                                                                                                                            |
| E02     | unified-session-events.pg.test.ts 头注释 "ACL gap-free filtering (E02)"；unified-session-collaboration.pg.test.ts — "E02: revoking collaboration participation…"                                                            |
| M01     | unified-session-migration.pg.test.ts — 头注释 "US02/M01 … legacy-root alias backfill"                                                                                                                                       |
| DC03    | unified-session-graph.pg.test.ts — "DC03: blocking scopes, option validation, answer binding, durable follow-up input"；unified-session-member-routes.test.ts 头注释提及                                                    |
| DC06    | unified-session-graph.pg.test.ts — "DC06: recovery converges…" + "DC06: a port without runStatus reports honestly…"；unified-session-delegation-pump.test.ts 头注释/注释                                                    |

## 无编号声明条目的处置（57 条）

| 族                          | 条目 | 处置方向（判定时逐条落实）                                                                                                                                                                                                                        |
| --------------------------- | ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| S05/S08/S09/S10/S11/S12/S14 | 7    | S09/DC05 行为在 src/client/app/session/submission.test.ts（凭据找回，仅标 US14）；S05 CAS 竞争、S08 页面生命周期、S10 停止未决、S11 中断、S12 首输事务回滚、S14 alias 同名 —— 逐条对 admission/scheduler/effects 套件按场景映射，映射不上即未验收 |
| R06/R07/R08/R09/R11/R12     | 6    | effects/scheduler 套件行为覆盖候选（R06 外部回执、R07 stop 竞争、R09 stopEpoch×唤醒、R11 等人时 Worker 退出、R12 degraded）；按场景映射或 HC24 演练/静态审查补                                                                                    |
| P01–P09                     | 9    | unified-session-capabilities.* 只引 US05 条款；Cordis completion/publication/owner 复跑用例不带新编号 —— 以既有 Cordis 套件复跑结果 + 静态审查登记，如实标"行为覆盖（无编号声明）"或未验收                                                        |
| E01/E03–E08                 | 7    | 客户端 session 套件（sessionReducer/Composer/Timeline/SurfaceRenderer/DesktopHome，US10/US14 标注）行为覆盖 —— 按场景映射；E07 长列表/可访问性需实操或明示未验收                                                                                  |
| G01–G04                     | 4    | session-goal-continuation.pg.test.ts（唤醒/stopEpoch/quota）+ session-context-projection.test.ts（快照/压缩）行为覆盖，无编号                                                                                                                     |
| M02–M06                     | 5    | M02–M04 由隔离迁移演练（US14 交付物四）+ 盘点脚本覆盖；M05/M06 由入口套件 + 冻结审查 §5/§7 静态映射                                                                                                                                               |
| X01–X06                     | 6    | 基准/HA 项：scripts/us14/us14-bench.mjs（X01–X04）+ 双 Worker 恢复；X05/X06 未验收（无基础设施）                                                                                                                                                  |
| DC01/02/04/05/07/08/09/10   | 8    | DC09 = HC24 四链本体；DC05 客户端 submission 行为；其余逐条对 admission/capabilities/effects/graph 套件按场景映射，映射不上即未验收                                                                                                               |
| SC01–SC08                   | 8    | 建议资产（session-content-projection/dependencies、context-compaction、multimodal-evidence、fork-adoption、work-scenario）未创建 —— 仅 resources/surfaces/context-projection 既有行为可映射部分条；其余如实未验收                                 |

## 声明文件全集（头注释均 "WRITTEN, NOT RUN — US14 执行"）

tests/unified-session-{admission,scheduler,scheduler.pg,recovery-processes.pg,graph.pg,collaboration.pg,events,migration,delegation-pump,member-routes,a2a-entry.pg,channel-entry.pg}.test.ts、tests/session-{delivery,resources,surface-actions}.pg.test.ts。
