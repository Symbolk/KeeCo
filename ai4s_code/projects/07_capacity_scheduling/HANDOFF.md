# 赛道 07（S6 有限产能排产）交接文档

> 生成时间：2026-10-29 ｜ 项目路径：`projects/07_capacity_scheduling/`
> 用途：供下一个智能体接手继续开发。所有数字均为**本机实跑**结果，不是估算。

---

## 0. 一句话现状

数据已从自造 fixture 迁移到官方 S6 真实数据包，全链路可实跑：**验收 31/31 PASS、18 项冒烟测试全绿、
10/10 事件重排成功且 0 违反、最大被变更工序占比 15.5%**；但**排产质量指标显著落后官方基线 B0**
（准交率 0.475 vs 0.85，总延期 ≈13,898 订单·小时 vs 96，最大完工约 D33 vs D20，换模 217 vs 34）。
下一步的工作重点是**提升排产质量**，而不是修 bug。

---

## 1. 30 秒上手

```powershell
# 工作目录：d:\lel_work\AI4S比赛\projects\07_capacity_scheduling
python run.py                              # 全链路：初始排产 + 10 事件重排 + 三视图，约 85 s
python eval.py                             # 复算 + 验收判定，输出 reports/eval_report.{json,md}
python -m unittest tests.test_smoke -v     # 18 项冒烟测试，约 7 min（setUpClass 里会跑一次完整求解）
python serve.py                            # HTTP 演示服务 127.0.0.1:8077
```

环境：Python 3.12+（本机 3.14.4），**零第三方依赖**（只允许标准库）。`fixtures/` 已含生成好的数据，
无需重建；如需重建：`python fixtures/_build.py`（会用 `data/orders.csv` 重新生成三份 JSON）。

---

## 2. 数据与口径（最容易踩坑的部分，务必先读）

### 2.1 数据链路

```
data/orders.csv（官方 120 订单）
        │
fixtures/_build.py   ← 追加：工艺路线 4.1 节参数、事件定义、结构不变量
        │
        ├── fixtures/dataset.json        标准数据集（120 母单 → 165 流转批 → 1,155 工序 / 23 设备 / 8 镀槽模具）
        ├── fixtures/events.json         E1—E10（E1 插单 / E2 TX-02 停机为官方场景事件）
        └── fixtures/ground_truth.json   结构不变量 + 事件预期（**仅 eval.py 与 tests 可读**）
```

**硬规则：推理链路（run/serve/src）禁止读 `ground_truth.json`。**

### 2.2 关键常量（`fixtures/_build.py` 顶部）

| 项 | 值 | 位置 |
|---|---|---|
| 单班 | 08:30—16:00（名义 480 min，扣班前会/保养 30 min → 有效 450 min） | `SHIFT_START=510` / `SHIFT_END=960` |
| 工作日 | D1—D20 → 日历天 `[0,1,2,3,4,7,8,9,10,11,14,15,16,17,18,21,22,23,24,25]` | `WORK_DAY_IDX` |
| 流转批上限 | `LOT_MAX = 30` 件/批（165 批由此而来） | `_build.py:65` |
| E1 插单 | 80 件，**专用 `lot_max=5`**（16 批 × 5 件），否则赶不上 D6 18:00 | `_build.py:272` |
| 设备 | LAT×6（12 min/件）、TX×4（9 min/件，瓶颈）、MC×3（7）、DR×2（4）、DB×3（5）、PL-A/PL-B（4，批处理 ≤120）、QC×3（3） | `MACHINES` / `ELIGIBLE` |
| 换型 | 车削壳体号 30 min、三头螺纹 20（设备本地换型组）、铣削 15、镀层体系清槽 60 | `SETUP_*` / `setup_groups` |
| 镀槽 | 每条线 W/F/K/S 各一槽 → 模具号 `BATH-PL-A-W` 等 8 个；跨线不互斥 | `molds` |
| 槽液化验 | D5/D12/D19/D26 10:00—12:00 禁止排产（维护窗） | `BATH_CHECK_WINDOWS` |

### 2.3 语义约定（改代码前必须理解，否则会写出错解）

1. **跨班连续加工**：工序整批不可中断，可跨夜，**班外停表**，有效占用恰为 `proc_min`。
   见 `src/calendar.py` 的 `end_of / next_start / busy_minutes_between / finish_after_setup`，
   测试 `test_calendar_alignment` 会校验这一点。
2. **流转批（lot streaming）**：每个流转批是独立订单实体（`order_id=ORD-001-L1`、`parent_id=ORD-001`），
   交付指标（准交率/延期/P0 红线/换模）在 `metrics.py`、`validator.py` 中按 `parent_id` 汇总回官方订单。
3. **两阶段排产**：先只排 P0 红线单（`sgs(..., p0_only=True)`）并锁死为 `fixed_ops`，再排其余订单。
4. **重排冻结**：`start < occurred_at` 的任务冻结不得动；但见 §5 的 E2 特殊处理。
5. **总延期双口径**：分钟（内部）与「订单·小时」（官方，1 订单·小时 = 60 有效分钟）。
6. **变更占比双口径**：
   - 官方口径 `changed_ratio_total`：分母 = 事件后计划工序总数（含新增插单工序），验收用这个；
   - 严格口径 `changed_ratio`：分母 = 原计划未完成任务数，仅供稳定性分析。

---

## 3. 当前实测结果

### 3.1 初始排产

| 指标 | 基线（P0→EDD→SPT+FCFS） | 本方案（lns） |
|---|---|---|
| 准交率 | 0.1333 | **0.4750** |
| 总延期 | 1,631,864 min | **833,868 min**（≈13,898 订单·小时），降 48.9% |
| makespan | — | 46,913 min（约 D33） |
| 换模 | 415 | 217 |
| 瓶颈利用率 | MC-03 67.68% | MC-01 68.41% |
| TX / 镀线利用率 | — | 65.5% / 60.9% |
| 硬约束违反 | 0 | 0 |
| 耗时 | — | 20.2 s |

### 3.2 事件重排（`run.py` 输出，10/10 成功）

| 事件 | 类型 | 策略 | 变更占比（官方/严格） | 违反 | 耗时 |
|---|---|---|---|---|---|
| E1 | urgent_order_insert（D4 08:00，80 件，D6 18:00 前） | L2 | 15.5% / 19.0% | 0 | 60.5 s |
| E2 | machine_breakdown（D8 14:00 TX-02 停机 8h） | L1 | 0.8% / 1.2% | 0 | 0.17 s |
| E3—E10 | 恢复/取消/改期/物料/模具/班次/返工/批量 | L1 | 0.0%—1.2% | 0 | ≤0.2 s |

全链路 84.5 s（≤600 s），单次最长 60.5 s（≤120 s）。

### 3.3 与 B0 差距（信息性，不计入验收）

| 指标 | 本方案 | B0 | 目标 |
|---|---|---|---|
| 准交率 | 0.475 | 0.85 | ≥85% |
| 总延期 | 13,898 订单·小时 | 96 | ≤86 |
| 换模 | 217 | 34 | ≤34 |
| TX 利用率 | 65.5% | 78% | 70%—85% |
| 镀线利用率 | 60.9% | 68% | ≥60% ✅ |
| 最大完工 | 约 D33 | D20 | ≤D20 |

---

## 4. 代码地图（按职责）

| 文件 | 职责 | 关键点 |
|---|---|---|
| `config.py` | 唯一配置入口 | `MAX_CHANGED_RATIO=0.20`（L55）、官方口径常量块（L58—66）、`SOLVER_TIME_LIMIT_S=20`、`LNS_MAX_ITER=3000` |
| `src/models.py` | 数据模型 + schema 校验 | `Dataset.setup_for_ops` / `parents()` / `parse_dataset` |
| `src/calendar.py` | 设备日历（跨班） | `end_of` / `next_start` / `busy_minutes_between` |
| `src/placement.py` | 放置引擎 | `find_slot`（间隙插入）/ `find_slot_tail`（队尾）/ `_mold_push_start` |
| `src/baseline.py` | F-05 基线 | 排序键 = (`-priority`, `due_min`, `proc_min`, `op_id`) |
| `src/solver.py` | F-06/F-07 求解器 | `RULES` 12 规则（L26）、`_tie_key` 准交率优先（L58—64）、两阶段 `run_rule`、LNS、`change_cap`（L275/L298—304） |
| `src/metrics.py` | F-08 指标 | `count_changed`（L50—59，变更分子）、`compute_metrics` 输出 `on_time_rate / total_tardiness / total_tardiness_order_hours / p0_late_orders / group_utilization` |
| `src/validator.py` | F-04 独立校验 | 与 placer 完全独立；`_machine_windows` 已并入 `extra_windows`（L50） |
| `src/events.py` | F-09 事件 | `apply_event_to_raw` / `impact_analysis` / `_lots_of`（parent 展开） |
| `src/replanner.py` | F-10 分级重排 | 冻结与端时刻重算（L104—120）、`move_set`（L135—140）、L2 带 `change_cap`（L158—180）、`_changed` 双口径（L48—66） |
| `src/explainer.py` | F-11 解释 | `explain_schedule` / `explain_replan` / `self_check_explanations` |
| `src/views.py` | F-12 三视图 | 甘特 / 热力 / 差异（内嵌 SVG） |
| `run.py` / `eval.py` / `serve.py` | 入口 | `run.py` 产出 `out/`，`eval.py` 产出 `reports/`，`serve.py` 提供 5 个接口 |

---

## 5. 已修 bug 与设计决策（**不要回退**）

1. **E2 停机：在制任务端时刻重算 + 下游级联重插**（`replanner.py:104—120`）。
   停机新增维修窗会吃掉在制任务的有效工时，其 `end` 会后移；若仍按原 `end` 冻结，下游保持原开工
   时刻就会违反 PRECEDENCE。做法：按事件后日历重算冻结任务 `end`（start 不动），并把同订单下游
   全部纳入 `move_set`。
2. **重排占比硬约束 `change_cap`**（`solver.py:275/298—304/315—340/384`）。
   候选池与 LNS 只接受占比 ≤20% 的方案；若无候选达标则退化并如实 `success=False`。
   这条把 E1 从 25.5% 压到 15.5%。
3. **候选选优以准交率优先**（`solver.py:58—64`）。若先按加权目标排序，会选出「总延期略低但大量订单
   整体迟到」的方案，导致准交率大幅下降。
4. **基线改为 P0 优先 → EDD → SPT**（`baseline.py:38`）。原 EDD 基线会压 P0，出现 3 条 DUE_RULE 违反。
5. **校验器并入加班窗**（`validator.py:50`）。否则 E8 班次调整会误报 MACHINE_CAP。
6. **E1 插单用细流转批 `lot_max=5`**（`_build.py:272`）。80 件按 30 拆 3 批会赶不上 D6 交期。
7. **镀槽模具号带线号**（`BATH-PL-A-*` / `BATH-PL-B-*`）。否则跨线被误判为工装互斥。
8. **三头螺纹换型按设备本地组**（`TX-SHELL-<size>`）。分度工装随机床配置，不做跨设备互斥。
9. **测试口径**：可复现性测试必须固定 `max_iter` 双跑比对（墙钟限时是兜底，会导致迭代数漂移）；
   本体 `node_Order` 按流转批计（165），官方订单数按 `parent_id` 另算（120）。

---

## 6. 质量差距的根因（量化）

各能力总工时 vs D1—D20 可用产能（23 台 × 450 min × 20 天）：

| 能力 | 工序数 | 总工时(min) | 可用(min) | 负荷 |
|---|---|---|---|---|
| turn（LAT ×6） | 165 | 38,880 | 54,000 | 72% |
| thread（TX ×4，瓶颈） | 165 | 29,160 | 36,000 | **81%** |
| mill（MC ×3） | 165 | 22,680 | 27,000 | **84%** |
| drill（DR ×2） | 165 | 12,960 | 18,000 | 72% |
| deburr（DB ×3） | 165 | 16,200 | 27,000 | 60% |
| plate（PL ×2） | 165 | 12,960 | 18,000 | 72% |
| inspect（QC ×3） | 165 | 9,720 | 27,000 | 36% |
| 合计 | 1,155 | 142,560 | — | — |

结论：**理论上 D20 内可完成**（TX 需 81% 负荷、MC 需 84%），但当前方案把同样的工作量摊到 D33，
TX 利用率只有 65.5%（隐含约 49% 的日历占用），说明问题在**排产结构**，不是产能不足：

- 每个流转批 7 道工序串行，批间等待长（WIP 控制差、各工位空转）；
- 换型 217 次（每次 15—60 min），大量产能被换型吃掉；
- 单班口径 + 每批都要按壳体号换型，导致「同族合批」机会被 EDD 顺序打散。

另外两个口径因素会让指标显得更差：
- 官方描述 620 道工序，本数据集 1,155 道（流转批 + 镀线分槽显式建模），换模次数/周期不可直接横比；
- B0 的排产前提（是否含加班窗、批量粒度）未核实。

---

## 7. 下一步优化建议（按性价比排序）

### 7.1 先做「批量/流转批」参数扫描（成本最低，可能收益最大）

B0 只有 34 次换型，说明官方批量粒度远大于 30 件/批。做一组实验：

```powershell
# 改 fixtures/_build.py 的 LOT_MAX（建议试 60 / 120），重建后跑 run.py + eval.py
python fixtures/_build.py
python run.py
python eval.py
```

注意：镀槽单批 ≤120 件（H5），单挂具 ≤60 件；`lot_max > 60` 需要确认是否违反 H5 挂具约束。
同时观察：换型次数、makespan、准交率三者的权衡（批大 → 换型少但周期长；批小 → 周期短但换型多）。

### 7.2 瓶颈节拍 + 日切片排产（结构性问题的主要解法）

当前 `sgs` 是「按规则逐个工序找最早空位」，缺少 WIP 与节拍控制。建议新增一个规则族
（在 `solver.py` 的 `RULES` 与 `key_of` 里加分支即可）：

- **按交期日切片（day-bucket）**：先把订单按 `due_day` 分桶，每天只释放「未来 N 天到期」的订单，
  限制在制品；桶内按壳体号/镀层族合批（减少换型），桶间按瓶颈节拍（TX 每批 9 min/件）投放。
- **关键比 CR 与瓶颈优先**：瓶颈工序（thread/mill）优先派工，非瓶颈工序尽量贴紧其下游开工时刻（拉动式）。

### 7.3 求解预算与目标函数

- `config.SOLVER_TIME_LIMIT_S` 20 → 120（验收允许整集 ≤600 s；当前 LNS 20 s 内只迭代 8—12 次，
  `LNS_MAX_ITER=3000` 远未触达）。
- 目标函数改为「订单级准交率 + 总延期（订单·小时）」，并加 **makespan ≤ D20 的软期限罚项**；
  `_tie_key` 目前是准交率优先，可改为「(P0 全按期, 准交率, 总延期)」字典序。
- LNS 毁坏集加入「瓶颈设备上的关键任务」，而不是只随机抽延期订单。

### 7.4 评估脚手架（建议沉淀，避免每次手写临时脚本）

原 `%TEMP%` 下的临时诊断脚本已被清理（见 §9），建议在 `tools/` 下固化：

- `tools/eval_rules.py`：12 条规则逐条输出「违反数 / 准交率 / 总延期 / makespan / 换型 / TX 利用率」，
  用于规则对比（对判断「规则重建是否比 LNS 更稳」很关键）；
- `tools/eval_lotmax.py`：批量参数扫描（改 `LOT_MAX` → 重建 → 跑初始排产 → 只打印指标）；
- `tools/eval_events.py`：单个事件的重排诊断（打印策略、变更明细、违反明细）。

---

## 8. 验证清单（改动后必须全部通过）

```powershell
python run.py                              # 期望：10/10 成功、单次 ≤120 s、最大占比 ≤20%
python eval.py                             # 期望：31/31 项通过
python -m unittest tests.test_smoke -v     # 期望：18 项 OK
```

关键断言（回归红线）：
- H1—H9 违反必须为 0（初始计划、每个事件都要 0）；
- E1/E2 必须 `success=True` 且变更占比 ≤20%（E1 依赖 `lot_max=5` 与 `change_cap`，改动时注意）；
- 准交率必须 ≥ 基线、总延期降幅 ≥15%、瓶颈利用率 ≥ 基线（测试 `test_improvement` / `test_bottleneck_guard`）；
- `test_deterministic` 必须在固定 `max_iter` 下双跑一致（LNS 内不要引入 `time` 或无序集合迭代）。

---

## 9. 踩坑清单（Windows / 本仓库专属）

1. **PowerShell 不支持 `&&`**：用 `;` 串联；命令失败也会继续执行，需要看输出判断。
2. **`powershell-profile` 被策略禁用**，每条命令都会附一段 `<Objs CLIXML>` 报错噪音，属正常，忽略即可。
3. **`python -c "..."` 的引号会被 PowerShell 吃掉**：把脚本写到临时 `.py` 文件再执行。
4. **后台任务 stdout 块缓冲**：日志长时间为空；用 `Wait-Process -Id <pid>` 阻塞等待后再读日志。
5. **冒烟测试很慢（约 7 min）**：`setUpClass` 跑一次完整求解（20 s）+ `test_deterministic` 双跑（约 60 s）
   + `test_all_events_replan`（约 60 s E1 重排）。只想验单个用例时直接指定用例名：
   `python -m unittest tests.test_smoke.TestSmoke.test_ontology_counts -v`。
6. **重建 fixtures 会重写三份 JSON**：改 `_build.py` 后务必核对 `ground_truth.json` 的
   `structural.orders=120 / lots=165 / changed_ratio_max=0.2`。
7. **`validator.py` 不得 import `placement.py`**：F-04 要求独立代码路径，否则「独立校验」不成立。
8. **推理链路禁读 `ground_truth.json`**：只有 `eval.py` 和 `tests/` 可以读。
9. **诊断脚本已清理**：此前在 `%TEMP%` 下的临时诊断脚本（`opc_diag.py` / `opc_e1rules.py` /
   `opc_e2.py` / `opc_stats.py` 等）已被删除。后续调参请按 §7.4 在 `tools/` 下固化评估脚手架，
   思路：12 规则逐条指标对比、批量参数扫描、单事件重排诊断（复用 `replan` + `validate_plan` +
   `_changed` 即可重写）。

---

## 10. 交接资产

| 资产 | 路径 |
|---|---|
| 赛道说明 | `projects/07_capacity_scheduling/README.md`（已按官方数据更新，含实测表、口径、局限） |
| 远端数据核查与就绪度 | `分析文档/11_远端官方数据核查与就绪度重评.md` §4.2（S6 差距表已更新为实测值） |
| 官方原始数据 | `data/orders.csv`；场景/工艺要求原件在远端 `/data/opc赛事/` 与本机临时解包 `C:\Users\joshe\AppData\Local\Temp\opc_req\`（`S6_scene.txt`、`route.txt`） |
| 运行产物 | `out/`（`schedule_result.json`、`replan_E*.json`、`views/*.html`）、`reports/eval_report.md` |
| 评测真值 | `fixtures/ground_truth.json`（仅 eval/tests 读） |

**远端设备**：`192.168.110.70` / `tmhzx-agx-64-004` / `tmhzx`，`/data` 下有 opc 赛事文件夹（数据与要求原件）。
