# 切换手册（cutover runbook）——初版

状态：M01a 交付的**初版骨架**。所有生产时间、执行人、阈值均为占位（`[待冻结]`），在 P23 切换演练前必须逐项冻结；本文件描述流程与证据要求，不构成任何执行授权。旧写入方清单以 `docs/migration/writer-coverage.json` 为机器可读权威，本手册只做流程编排。

## 0. 前置条件（全部满足才可进入切换窗口）

1. 迁移账本状态门槛：待迁移表在 `table-coverage.json` 中至少 `isolated-rehearsed`；本 M01a 批次内所有条目均为 `discovered/mapped`，**不满足**该门槛——这是预期的，批次目标是登记而非验收。
2. 隔离副本演练记录（dry-run 零写入、断点续跑、幂等重入、源摘要漂移拒绝）已归档于 `docs/verification/`。
3. 全量逻辑备份（pg_dump）+ 文件卷快照完成并校验可恢复，备份时间戳记录在切换单。
4. 回滚目标（旧栈保持可启动）验证过一次冷启动。
5. 停写清单（`writer-coverage.json` 全部 `writer:` 条目）逐条指派了销账负责人 `[待冻结]`。

## 1. 单写者原则（single-writer invariant)

- 切换的定义：对每张权威表，旧写入方全部停用且**可证明已停**，新写入方（Node）唯一。不存在双写过渡期。
- 顺序强制：**先停旧、验证停、后开新**。任何「先开新再停旧」的顺序都违反单写者，禁止。
- 停用证据分层（写入方形态不同，证明方法不同，见 `writer-coverage.json` 的 `writer.form`）：

| writer.form                                                                                     | 停用方法                                                              | 停用证明（销账证据）                                                                                     |
| ----------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `bootstrap-background-task`（bundle.go 16 处注册，含 6 处条件注册）                             | 停止 tlaic-api 进程（或按条件注册逐项 feature-off，但首选整进程停止） | 进程退出 + `pg_stat_activity` 无该应用名连接；条件注册不能只关开关——进程内代码路径仍在，须以进程停止为准 |
| `module-ticker-loop`（30 处 NewTicker 循环）                                                    | 随所属进程停止                                                        | 同上；另外对每个循环的权威表观察一个完整 tick 周期无新行                                                 |
| `async-capture-flush`（AsyncLLMPayloadCapture）                                                 | 停止 tlaic-gateway                                                    | 进程退出 + `gateway_trace_llm_payloads` 计数在观察窗口内零增长                                           |
| `platform-store-write`（control_store.go：runtime_mode_controls / runtime_mode_control_leases） | 停止 tlaic-api                                                        | 租约表 `expires_at` 不再续期（观察 ≥ 最长租约周期）`[待冻结：租约时长]`                                  |
| `wake-signal`（pg_notify，4 处）                                                                | 随进程停止；NOTIFY 不持久，无需数据迁移                               | LISTEN 探针在观察窗口内零消息；注意它只是唤醒传输，不是持久写入方                                        |

- 请求级同步写入（不在 writer 账本中逐条登记的普通 API 写路径）：以「入口流量归零」证明——edge/网关层停止对外服务后，`pg_stat_activity` 中旧应用连接数归零。

## 2. 切换窗口流程（stop-receive → drain → verify → cut over）

每一步都有**中止条件**；任一触发即走第 4 节中止/回滚。

1. **公告与冻结** `[待冻结：T-24h，执行人]`：冻结旧系统变更（部署、配置、后台任务参数）。
2. **停止接收（stop-receive）** `[待冻结：T0]`：edge 层停止对外服务（Caddy/nginx 摘除），API 返回维护公告。验证：外部拨测返回维护页；WS 连接数归零。
3. **排空（drain）** `[待冻结：最长等待阈值，建议 ≥ max(SIGTERM 排空, 消息 dispatcher outbox 清空周期)]`：
   - tlaic-gateway：SIGTERM 后等待其无限排空逻辑结束或超时强杀；
   - tlaic-api：等待消息外发 dispatcher、usage 投递失败重试队列排空（outbox/重试表计数归零）；
   - 前台请求全部返回后停止两个进程。
4. **停写验证**：按第 1 节表格逐 writer-form 取证并记录到切换单；对全部权威表记录 `count(*)` 基线（按租户分组）+ 关键序列/游标值。
5. **终量迁移（catch-up）**：以幂等迁移工具从备份点之后的位置追平增量（进度账本续跑，不重建已成功批次）；输出追平报告。
6. **对账（reconciliation）**：按 `data-mapping.md` 第 4 节执行——数量对账、关键 ID 抽样、业务正反例、计量对账、摘要对账。差异零解释不改数，逐条登记。
7. **切换（cut over）**：新栈写入方启动；DNS/edge 指向新入口；观察期开始 `[待冻结：时长，建议 ≥ 72h]`。

## 3. 对账差异登记模板（Node 写入数据专用）

Node 侧新写入的数据与旧库对账出现差异时，逐条用以下模板登记（不放数值结论，只放取证路径）：

```yaml
- id: DIV-[日期]-[序号]
  表: <table-coverage.json 中的稳定 ID，如 table:users>
  差异类型: count-mismatch | missing-rows | extra-rows | field-mismatch | id-mapping-break | decimal-drift | digest-mismatch
  旧侧取证: 'psql count/sample 查询与输出摘要（脱敏）'
  新侧取证: 'Node 侧等价查询与输出摘要（脱敏）'
  判定: 待解释 | 旧侧脏数据(附依据) | 迁移缺陷(附工单) | 新侧正常写入(附依据)
  处置: 接受并记录 | 修复后重对账 | 回滚该域
  决策人: '[待冻结]'
```

注意：ID 映射断裂（旧短 ID → 新资源 ID）与 decimal 精度漂移是已知的两类高发差异，模板里单列类型，不允许归并为「字段不一致」。

## 4. 中止与回滚（abort / rollback）

**中止（切换尚未完成，新栈未接管）**：

- 触发条件：drain 超时；停写验证失败；catch-up 报告出现源摘要漂移拒绝；对账差异无法解释。
- 动作：保持旧栈停止状态，不启动新写入方；恢复 edge 指向旧栈；旧栈冷启动恢复服务；差异登记后择期重试。旧数据未被修改，无数据回滚需求。

**回滚（新栈已接管）**：

- 触发条件：观察期内发现迁移缺陷且影响面 `[待冻结：阈值]` 以上。
- 动作顺序：停新写入方（与停旧同等级别的证明要求）→ 停止新入口 → 旧栈恢复（数据回退到切换前基线 + 重新追平旧栈停写后的少量写入 `[待冻结：是否允许，取决于旧栈是否保留双栈 ingest]`）→ 公告与差异复盘。
- 回滚演练：观察期结束前必须至少一次桌面推演 + 一次隔离环境实演，记录于 `docs/verification/`。

## 5. 与机器账本的联动

- 切换单生成：以 `writer-coverage.json` / `table-coverage.json` 为源导出当次清单（`scripts/migrate-data/scan-ledger.ts` 重新扫描后 diff，确保账本与源码同步）。
- **表账本按迁移集分离**（2026-09-19 第二轮审查起）：只有裸 id `table:<name>` 是 `backend/migrations` 生产序列条目；`table:<setDir>::<name>`（release-snapshot / local-scratch 等）是其他 migrations 序列的独立候选，**不得**当作生产表纳入切换单或销账——生产对账以 `table.migrationSet === 'backend/migrations'` 为准。
- 销账更新：切换完成后，相关条目状态推进到 `production-verified`，退役条目推进到 `retired`——**由有批准权的人/流程更新 manual-overrides 并重新生成账本**，不手改 JSON（校验器会拒绝手改：REPRODUCIBILITY violation）。
- 本手册初版不包含：具体生产主机名、连接串、执行人名单、精确阈值——冻结时补充并评审。
