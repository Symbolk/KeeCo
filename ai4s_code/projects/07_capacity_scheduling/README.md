# 赛道 07 · 有限产能智能排产与动态重排

零第三方依赖（仅 Python 3.12+ 标准库）的排产求解器：读取订单/工序/设备/模具/日历数据，
时刻表仍由求解器计算。四类智能体协同完成：生产条件理解把约束交给排产优化，排产优化调用求解器，异常调度调用重排器，结果解释只收前三岗的交接。`python agent.py`。模型地址在 `ai4s_code/agentkit/llm.json`。`eval.py` 不调用网关。
生成可行且优化的初始排产计划，在 10 类现场事件下做滚动重排，输出可校验、可解释的三视图。

> **数据现状**：数据集改为官方 1.2 / V2.8（`ai4s_code/data/有限产能智能排产与动态重排智能体1.2版本/上报文件1030`）。
> 计划期 D1—D31，交期按延长后的四个窗口。`fixtures/_build.py` 展开为 120 官方订单 / 214 流转批 /
> 1,498 道工序 / 23 台设备 / 20 个模具（8 个镀槽 + 6 个螺纹工装 + 6 个铣削工装）/ 3,240 件。
> 同壳体螺纹工装和铣削工装各 1 套，跨设备互斥。化验窗取自生产日历（每周三 10:00—12:00）。
> 10 个事件里 E1、E2 是官方场景，E3—E10 仍是其余事件类型的覆盖。
>
> **与 1.2 官方 B0 的差距**：2026-11-04 在远端用这套数据复算，`eval.py` 31/31 通过。
> 合格档：准交率 0.700（≥70%），总延期 563.2 订单·小时（≤835，B0 为 1,192.4）。
> 红线单 4/4 准交。换型 410 次，仍高于 B0 的 223。最大完工 D24。85% 准交还没有到。

## 1. 快速开始

```bash
python run.py        # 一键：初始排产 + 10 事件重排 + 三视图导出（out/）
python eval.py       # 评测：复算结果并对照 11 项验收指标（reports/）
python -m unittest tests.test_smoke -v   # 18 项冒烟测试
python serve.py      # HTTP 服务（默认 127.0.0.1:8077）
```

运行环境：Python 3.12+（实测 3.14.4），无任何第三方包。

## 2. 功能对照（开发文档 F-01 ~ F-12）

| 编号 | 功能 | 实现位置 | 说明 |
|---|---|---|---|
| F-01 | 数据读入 + schema 校验 | `src/models.py` | 字段级错误输出 `{path, message}`（如 `$.orders[3].operations[1].proc_min`）；同时校验能力匹配、模具适用性、交期早于物料到达等语义错误 |
| F-02 | 本体建模 | `src/ontology.py` | 节点 = 订单/工序/设备/模具/日历；边 = contains / precedes / uses_machine / uses_mold / mutex / has_calendar / has_due / capacity |
| F-03 | 硬约束注入 | `src/constraints.py` + `src/calendar.py` + `src/placement.py` | 11 条规则统一 `rule_id` 注册表；放置引擎按日历窗口、设备互斥、换模、模具互斥逐条裁剪 |
| F-04 | 独立校验器 | `src/validator.py` | 与求解器完全独立的代码路径，日历窗口逐日展开独立实现，不 import 放置引擎 |
| F-05 | 基线排产 | `src/baseline.py` | 红线单（P0）优先 → EDD → SPT + 队尾追加（FCFS），用于证明相对改善 |
| F-06 | 排产求解器 | `src/solver.py` | 12 种优先规则 SGS 候选池 + 两阶段（先锁死 P0）+ 大邻域搜索（LNS）改进；限时 + 迭代硬上限双保险 |
| F-07 | 可调权重目标 | `config.py` / `src/solver.py` | `w_tardiness / w_makespan / w_setup / w_change` 四项均可在 config 调整；候选选优以准交率优先 |
| F-08 | 指标与预警 | `src/metrics.py` | 准时率、总延期（分钟 / 订单·小时双口径）、makespan、换模次数、设备利用率、TX/镀线分组利用率、瓶颈设备、交期不可达清单 |
| F-09 | 事件注入与影响分析 | `src/events.py` | 10 类事件（故障/恢复/插单/取消/交期变更/物料延期/模具维修/班次调整/返工/批量变更）；影响范围沿本体边推导 |
| F-10 | 滚动动态重排 | `src/replanner.py` | 三级策略 L1 局部修复 → L2 求解器（带占比上限）→ L3 保底右移；冻结历史任务；被变更工序占比 ≤20% |
| F-11 | 双智能体解释 | `src/explainer.py` | 排产解释（瓶颈/关键链/换模合并/牺牲项）+ 重排解释（结论→主因→影响量→备选），全部数字取自结构化输出并附 `evidence_refs` |
| F-12 | 三视图导出 | `src/views.py` | 纯标准库内嵌 SVG 的 HTML：甘特图（按设备分行、按订单着色、维护/加班窗标注）、设备×日负荷热力、重排差异（新增绿/移动黄/删除红） |

## 3. 实测指标（1.2 数据集，2026-11-04 远端 `python run.py` + `python eval.py`）

初始排产（120 单 / 214 流转批 / 1,498 道工序 / 23 台设备 / 20 个模具）：

| 指标 | 基线（P0→EDD→SPT+FCFS） | 本方案（lns，1023 次） | 判定 |
|---|---|---|---|
| 准交率（按官方订单汇总） | 0.2167 | **0.7000** | 合格档 ≥70%；85% 未到 |
| 总延期（有效工时） | 266,821 分钟 | **33,793 分钟**（563.2 订单·小时） | 降幅 87.3%；合格档 ≤835 |
| 瓶颈设备利用率 | 68.7%（TX-02） | **82.6%（TX-01）** | 达标（≥ 基线，且 ≤90%） |
| 换型次数 | 387 | 410 | 高于 B0 的 223 |
| 硬约束违反 | 0 | **0** | 达标；红线单 4/4 准交 |
| 最大完工 | — | D24 | 在 D31 内，早于 B0 的 D30 |
| 排产耗时 | — | 151.2 s | 达标（≤600 s） |

动态重排（官方 E1 插单 + E2 TX-02 停机 + 其余 8 类事件）：

| 事件 | 类型 | 策略 | 变更占比（官方口径/严格口径） | 违反 | 耗时 | 影响订单 |
|---|---|---|---|---|---|---|
| E1 | urgent_order_insert（D4 08:00，自产 40 件，另借用成品 40 件） | L1-preempt | 12.7% / 14.4% | 0 | 0.78 s | 214 |
| E2 | machine_breakdown（D8 14:00 TX-02 停机 8h） | L1 | 0.4% / 0.6% | 0 | 0.22 s | 54 |
| E3 | machine_recovery | L1 | 0.0% / 0.0% | 0 | 0.17 s | 111 |
| E4 | order_cancel | L1 | 0.0% / 0.0% | 0 | 0.18 s | 3 |
| E5 | due_change | L1 | 0.0% / 0.0% | 0 | 0.21 s | 4 |
| E6 | material_delay | L1 | 0.0% / 0.0% | 0 | 0.22 s | 4 |
| E7 | mold_maintenance | L1 | 0.7% / 0.8% | 0 | 0.21 s | 54 |
| E8 | shift_adjustment | L1 | 0.0% / 0.0% | 0 | 0.19 s | 36 |
| E9 | rework | L1 | 0.3% / 0.4% | 0 | 0.19 s | 1 |
| E10 | batch_change | L1 | 1.4% / 1.7% | 0 | 0.27 s | 3 |

汇总：重排成功率 **10/10**，最大被变更工序占比 **12.7%**（≤20%），单次最长 **0.78 s**（≤120 s），
初始排产 + 10 事件全链路 **155.3 s**。`eval.py` **31/31 项 PASS**。

### 3.1 与 1.2 官方 B0 的对照（信息性，不计入验收）

1.2 说明的合格档是准交 ≥70% 且总延期 ≤835 订单·小时（相对 B0 的 1,192.4 至少降 30%）。良好档要 ≥77% 且 ≤596。85% 是更后面的拉伸目标。B0 实测准交 **60.8%**、总延期 **1,192.4** 订单·小时、换型 **223**、最大完工 **D30**。

| 指标 | 本方案 | B0 | 目标 | 结论 |
|---|---|---|---|---|
| 准交率 | 0.7000 | 0.608 | 合格 ≥70% | 到合格档，未到 85% |
| 总延期 | 563.2 订单·小时 | 1,192.4 | 合格 ≤835 | 到合格档 |
| 换型次数 | 410 | 223 | ≤ B0 | 未低于 B0 |
| TX 利用率 | 68.0% | 56% | 不低于 B0，单机 ≤90% | 组均值高于 B0；四台极差 30.9 个百分点，大于 25 |
| 镀线利用率 | 64.0% | 53.4% | 不低于 B0 | 高于 B0 |
| 最大完工日 | D24 | D30 | ≤ D31 | 达标 |

## 4. 关键口径（与实现一致，便于复核）

1. **时间**：内部一律「相对 `horizon_start` 的整数分钟」，ISO 字符串仅出现在输入输出层。
2. **班次与跨班**：单班 08:30—16:00（名义 480 min，扣班前会/日保养 30 min 后有效 450 min），
   周一至周五；工序整批不可中断，允许跨班连续占用，**班外停表**，有效占用恰为 `proc_min`。
3. **换模**：车削壳体号 30 min、三头螺纹 20 min（设备本地换型组）、铣削 15 min、
   镀层体系切换 60 min（清槽，同线才计）；换模只占用设备间隔，不占用模具。
4. **冻结**：`start < occurred_at` 的任务一律冻结（包括在制任务）。若事件新增维修窗使在制任务
   的有效完工被推迟，则按事件后日历重算该任务 `end`（决策不变、mtime 顺延），并把其同订单
   下游全部任务纳入重插集合，避免下游保持原开工时刻而违反 PRECEDENCE。
5. **变更占比（双口径）**：官方口径（`changed_ratio_total`）分母 = 事件后计划工序总数，
   分子 = `machine_id` 或 `start` 变化者（新增插单工序不计入分子）；严格口径（`changed_ratio`）
   分母 = 原计划未完成任务数，仅供稳定性分析。验收按官方口径 ≤20%。
6. **E06 物料延期**：订单 `release_min` 上调后，仅「首道未完成工序」受新物料时点约束；
   已开工/完工的冻结工序由校验器 `skip_release_ops` 豁免（冻结历史不可改）。
7. **E09 返工**：在目标工序后插入 `OP-xxx-R`，工时 = 原工时 × ratio（四舍五入），后续工序 `seq` 顺移。
8. **E10 批量变更**：订单全部工序工时 × factor（四舍五入），`quantity` 同步放大。
9. **流转批（lot streaming）**：官方订单按 ≤20 件拆为流转批（与 1.2 转移批一致；E1 红线插单按 ≤5 件拆细），
   子订单 `parent_id` 归属官方订单；准交率/延期/P0 红线在 `metrics`、`validator` 层按 `parent_id` 汇总。
10. **可复现**：固定随机种子 + LNS 迭代硬上限 3000 次；墙钟限时仅作兜底，故「同输入同输出」
    以固定迭代次数为前提（冒烟测试 `test_deterministic` 用 `max_iter` 固定后双跑比对）。

## 5. 求解器说明（为什么不是 OR-Tools）

赛题硬约束为「零额外第三方依赖」，因此不能引入 OR-Tools CP-SAT。本实现自研：

- **候选池**：`edd / edd_seq / est / campaign / family / edd_fam / p0_edd / prio_edd /
  prio_fam_day / spt / cr / mwr` 12 种优先规则各生成一个可行解，外加基线副本作为候选
  （保证结果不劣于基线）；
- **两阶段排产**：先按规则只排红线单 P0 并锁死为 `fixed_ops`，再排其余订单，保证 P0 不被挤占；
- **选优口径**：以官方硬达标线「准交率」优先（`_tie_key`），其后才比较加权目标；
- **改进**：毁坏-修复 LNS，每次毁坏 2 个订单（60% 概率聚焦延期订单）+ 最多 6 个散点任务，
  按 EDD 顺序间隙重插；LNS 期间 P0 整体冻结；
- **护栏**：候选解必须满足「准时率 ≥ 基线 且 瓶颈利用率 ≥ 基线」，否则淘汰；
- **重排占比硬约束**：重排时 `solve(..., change_cap=0.20)` 只接受被变更工序占比 ≤20% 的候选，
  若全部超限则退化为不限占比并如实置 `success=False`；
- **LNS 修复级联**：某工序被毁坏后，同订单下游工序一并重插，避免重插变晚后与原位
  下游任务违反 PRECEDENCE。

## 6. 如实局限

1. **合格档到了，满分线没有**：准交率 0.700，总延期 563.2 订单·小时。红线单 4/4 准交。85% 准交、良好档的 77%，以及换型压到 223，都还没有到。四台车铣中心利用率 82.6% / 71.2% / 66.5% / 51.7%，极差 30.9 个百分点，大于说明里的 25。
2. **工序展开比 B0 的 732 行更细**：120 单按 20 件流转批展开成 214 批、1,498 道工序，并给螺纹和铣削加上壳体工装互斥。换型次数因此不能和 B0 的 223 次逐次对比，但准交率和完工日是订单层指标，可以对比。
3. **搜索预算**：远端初始排产 151 秒、LNS 1,023 次。迭代再加长会把总延期压到大约 427 订单·小时，但准交率掉到 0.675，合格档的两项不能同时成立，所以迭代停在这里。
4. **单班口径**：D1—D31 按单班 450 有效分钟，周三 10:00—12:00 镀槽化验不排产。不设加班，与 1.2 的保守口径一致。
5. **解释准确率为自检口径**：以「aspect 覆盖 + evidence_refs 可解析」的结构一致性替代专家
   评分（`self_check_explanations`），不代表人工可读性评分。
6. **利用率口径**：瓶颈利用率 = 加工占用分钟 / 日历可用分钟（`[0, makespan)` 内），
   分母含维护窗扣除与加班窗补贴，与其他口径不可直接横比。
7. **E06 语义取舍**：物料延期同时上调订单 `release_min`，因此对「已经开工的首工序」
   需要 `skip_release_ops` 豁免，这是本实现显式声明的口径，而非通用语义。
8. **HTTP 服务无鉴权/无限流**：`serve.py` 面向内网演示，不适合直接暴露公网。

## 7. 目录结构

```
07_capacity_scheduling/
├── config.py              # 全局唯一配置口径（路径、权重、预算、阈值、版本号）
├── run.py                 # 一键全链路入口
├── eval.py                # 评测（唯一可读 ground_truth.json）
├── serve.py               # HTTP 服务
├── fixtures/
│   ├── _build.py          # 官方数据包 → 标准数据集生成器（orders.csv + 工艺路线 4.1 节）
│   ├── dataset.json
│   ├── events.json
│   └── ground_truth.json  # 仅 eval.py / tests 可读
├── src/
│   ├── models.py          # F-01 数据模型 + schema 校验
│   ├── ontology.py        # F-02 本体图
│   ├── constraints.py     # F-03 规则注册表
│   ├── calendar.py        # 设备日历（求解器侧）
│   ├── placement.py       # 放置引擎（间隙插入 / 队尾追加）
│   ├── baseline.py        # F-05 基线
│   ├── solver.py          # F-06/F-07 SGS + LNS
│   ├── metrics.py         # F-08 指标与预警
│   ├── validator.py       # F-04 独立校验器
│   ├── events.py          # F-09 事件注入 + 影响分析
│   ├── replanner.py       # F-10 分级滚动重排
│   ├── explainer.py       # F-11 双智能体解释
│   └── views.py           # F-12 三视图
├── tests/test_smoke.py    # 18 项冒烟测试
├── out/                   # 运行产物（schedule_result / replan_E* / views）
├── reports/               # eval_report.json / .md
└── Dockerfile
```

## 8. 输出契约

`out/schedule_result.json` 与 `out/replan_E*.json` 统一字段：

```json
{
  "plan_id": "plan-v1",
  "dataset_id": "ds-fixture-001",
  "objective": 1001.9,
  "metrics": {"on_time_rate": 1.0, "total_tardiness": 0, "makespan": 5035,
              "setups": 2, "changed": 0, "bottleneck_machine": "ASM-01",
              "bottleneck_utilization": 0.603, "utilization": {}, "late_orders": []},
  "schedule": {"OP-001-1": {"machine_id": "CNC-02",
                            "start": "2026-11-02T08:00:00", "end": "2026-11-02T10:00:00"}},
  "warnings": [],
  "verification": {"violations": [], "rule_version": "chk-1.0.0"},
  "explanations": [{"aspect": "bottleneck", "text": "...", "evidence_refs": ["metrics.bottleneck_machine"]}],
  "versions": {"rule_version": "chk-1.0.0", "solver": "inhouse-lns-0.1.0",
               "baseline": "baseline-edd-spt-fcfs-1.0"}
}
```

## 9. HTTP 接口

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/schedule` | `{dataset, plan_id?}` → 初始排产结果 |
| POST | `/replan` | `{dataset, plan, event, plan_id?}` → 单事件重排结果 |
| POST | `/verify` | `{dataset, schedule, skip_release_ops?}` → 独立校验违反列表 |
| GET | `/plan/{plan_id}` | 取已生成计划（`plan-v1` 或 `plan-E01`..`plan-E10`） |
| GET | `/plan/{plan_id}/diff/{rev}` | 与 `plan-v1` 对比的差异清单（added/removed/moved） |
| GET | `/explain/{plan_id}` | 计划解释条目 |

## 10. Docker

```bash
docker build -t sched07 .
docker run --rm sched07                          # 默认跑 run.py + eval.py
docker run --rm -p 8077:8077 sched07 python serve.py   # 起 HTTP 服务
```
