# 赛道 01 · 激光器健康监测与故障预测智能体

2026 怀柔科学城 AI for Science · OPC 创新挑战赛（发榜方：中科院物理所怀柔研究部 / SYNERGY-REF-A）。

离线、逐分钟、因果输出的健康监测与故障预测智能体。**零第三方依赖**，仅用 Python 标准库（3.10+）实现。

诊断和维护建议由两个智能体协同，模型地址在 `ai4s_code/agentkit/llm.json`。健康分仍以本地回放为准，评分命令不会调用网关。

```powershell
python agent.py
```

## 目录结构

```
01_laser_health_monitor/
├── run_replay.py              # 一条命令完成「回放 + 官方自测评分」
├── laser_monitor/             # 智能体实现（纯标准库）
│   ├── config.py              # 物理常数、阈值、版本号、可覆盖 Params
│   ├── io_utils.py            # CSV/JSONL 读写、时间解析、数值清洗
│   ├── knowledge.py           # 知识库加载与覆盖度自检（R10）
│   ├── ingest.py              # F-01 数据接入与时间对齐（因果数据包）
│   ├── quality.py             # F-02 质量门控（稳态 + 有效数据）
│   ├── features.py            # F-03 残差与特征（含在线基线冻结）
│   ├── health.py              # F-04 三路健康评分 + 因果 EMA
│   ├── anomaly.py             # F-05 异常检测 / F-06 早期预警
│   ├── diagnosis.py           # F-08 原因诊断（滚动因果后验 → Top-3）
│   ├── evidence.py            # F-07 证据登记与自检
│   ├── advice.py              # F-09 排查顺序、建议、备件
│   └── model.py               # 编排层，兼容发榜方 replay.py 插件协议
├── knowledge/                 # 从数据包固定版本拷贝的知识库（离线可用）
├── tests/test_smoke.py        # 契约不变量 + 因果性回归
└── runs/                      # 输出目录（predictions.jsonl / report.json）
```

## 运行

设 `PKG` 为参赛数据包根目录。

仅回放：

```powershell
python run_replay.py --data "$PKG\data" --out runs\predictions.jsonl
```

回放 + 官方评分（F-10：一条命令出 JSON 指标）：

```powershell
python run_replay.py --data "$PKG\data" --out runs\predictions.jsonl `
    --score --gold "$PKG\development_labels" --package "$PKG" --report runs\report.json
```

自测（契约不变量 + 因果性回归）：

```powershell
$env:PYTHONDONTWRITEBYTECODE=1; python -m unittest discover -s tests
```

答辩现场调参留痕（不改代码，未知参数名会直接报错）：

```powershell
python run_replay.py --data "$PKG\data" --out runs\predictions.jsonl --params runs\params.json
```

## 挂到发榜方官方回放器

模型模块暴露 `Model` 类（含 `version` 属性与 `predict(packet) -> dict`），与
`tools/replay.py` 的插件协议一致：

```powershell
$env:PYTHONPATH="<本项目根>"
python "$PKG\tools\replay.py" --data "$PKG\data" --out runs\predictions_official.jsonl --model laser_monitor.model
python "$PKG\tools\score.py" --predictions runs\predictions_official.jsonl `
    --gold "$PKG\development_labels" --data "$PKG\data" --out runs\score_official.json
```

两条链路的输出逐条一致。

## 算法要点

判定链路：**质量门控 → 残差/特征 → 三路健康评分 → 异常与预警 → 原因后验 → 证据 → 建议**。

1. **在线基线，不硬编码正常值**。首个运行日的有效分钟取稳健中位数后冻结，全过程因果；样本不足时退回内置常数。
2. **物理量先验入模**。光-泵浦转换 `expected_osc = 0.15 × (pump_power − 2.0)`、`pump_loss = 1 − pump_power/pump_setpoint`、`osc_loss = 1 − osc_power/max(coupled, 0.05)`，把「泵浦侧劣化」与「振荡器侧劣化」解耦后再定健康度。
3. **投票门控抗噪**。最近 5 分钟内 ≥3 分钟超阈值才置 `anomaly` / `warning`，避免单分钟毛刺造成正常窗口误报（指标上限 10%）。
4. **滚动因果后验做原因 Top-3**（本实现对官方基线的关键改进）。原因得分只在**可评价分钟**更新，用半衰期 20 分钟的 EMA 累积，而非取单分钟快照。
5. **证据链对停机时刻仍成立**。当故障已导致停机（`operating_regime=OFF`）、当前分钟不可评价时，证据回退登记到**最近一个可评价分钟**，时间戳仍取该分钟本身，因此完全因果且可被评分脚本在同一份遥测中逐值核对。
6. **六类原因闭集**。输出 `code` 严格取自 `cause_taxonomy.csv` 的 canonical 值，按 `confidence` 降序去重，上限 3 条。
7. **审计留痕**。每条输出附 `audit` 字段：参数摘要（sha256 前 12 位）、知识库覆盖度、门控原因、冷却剩余、严重度、原因后验、基线值、事件严重度、证据自检问题。评分脚本不校验，供答辩与复核。

### 第 4 点为什么关键

官方规则基线在“泵浦与振荡器同时失效”的时刻（如热致停机 `2025-03-04T15:05`）会落入默认候选
`[ALIGNMENT, CONTAMINATION, MEASUREMENT_CHAIN]`，把真正的 `THERMAL` 挤出 Top-3，
导致 D04 案例的 `top3_hit` 失分（基线 `top3_hit_rate = 0.8`）。改用滚动后验后，停机时刻仍由
停机前的高温段主导，`THERMAL` 稳定进入 Top-3。

## 自测结果

对公开的 90 天数据（43200 分钟，全部输出完整）跑官方 `tools/score.py`：

| 指标 | 门槛 | 基线（发榜方） | 本实现 |
|---|---|---|---|
| health_agreement | ≥0.80 | 0.975 | **0.975** |
| event_detection | ≥2/3 | 1.0 | **1.0** |
| early_warning_rate | ≥0.70 | 1.0 | **1.0** |
| normal_window_false_positive_rate | ≤0.10 | 0.00617 | **0.00617** |
| top3_hit_rate | ≥0.70 | 0.8 | **1.0** |

七项门槛检查全部 `PASS`（含 `complete_minute_outputs` 与 `alert_evidence_schema_valid`）；
5 个开发案例 D01–D05 的 Top-3 全部命中。回放 43200 分钟耗时约 7 秒。

## 边界与约束

- **不使用标签文件推理**。`cases.csv` / `degradation_intervals.csv` / `health_reference.csv` /
  `normal_windows.csv` / `exclusions.csv` 仅在 `--score` 阶段由官方脚本读取；非稳态分钟由
  `quality.py` 依据数据自身特征推导，不读 `exclusions.csv`。
- **离线、只读、无控制指令**。不输出任何控制回路指令，`troubleshooting_order` 末尾固定为
  “由授权工程师现场确认后执行，本系统不输出控制指令”（验收 R12）。
- **协议为建议口径**。`PROPOSED_SYNERGY_R1` 的 `organizer_approved=false`，上述指标为
  建议口径自测，不等同于官方验收分数；工程师证据合理性与答辩另评。
- **备件信息为占位**。`knowledge/spare_catalog.csv` 中 OEM 件号、交期、价格均为
  `UNCONFIRMED`，建议文案据此提示“询价与适配确认后采购，当前信息不能直接下单”。
