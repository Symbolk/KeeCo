# A3 核查记录 · 01_laser_health_monitor 本机真实遥测数据

- 日期：2026-11-03
- 范围：只读核查，不改动项目任何代码
- 仓库根：`D:\yingyong\KeeCo`
- 项目路径：`D:\yingyong\KeeCo\ai4s_code\projects\01_laser_health_monitor`

## 结论

**本机无真实遥测数据包。** 当前 A2A 正向链路可用的唯一数据是 `tests/test_a2a.py` 在临时目录合成的 300 分钟 `telemetry_1min.csv`（无标签、无多日文件、无 90 天规模），属于合成样例，不构成真实数据包。

## 核查范围与证据

### 1. 项目内部（01_laser_health_monitor/）

- `README.md`：数据口径声明参赛数据包根记为 `$PKG`，包内应含 `data/telemetry_1min.csv`、`development_labels/`、`tools/replay.py`、`tools/score.py`；自测记录的「90 天公开数据（43200 分钟）」指发榜方提供的公开开发包，并不在本仓库内。
- `knowledge/`：仅 5 个知识库 CSV（`cause_taxonomy.csv` 921B、`fault_modes.csv` 5.4KB、`fault_spare_links.csv` 5.1KB、`manual_troubleshooting.csv` 2.6KB、`spare_catalog.csv` 4.6KB），均为故障知识而非遥测，无 README 声明数据路径。
- `tests/test_a2a.py`：`_make_data_dir()` 在 `tempfile.TemporaryDirectory()` 内现场生成 300 行合成遥测（固定 BASE_ROW、时间戳 `2026-08-26T10:00` 起 5 小时），不读任何本地 fixtures；`tests/test_smoke.py` 仅契约/因果回归，不依赖数据包。
- `runs/`：仅有 `agent_session.json`（12.9KB，会话日志），无 `predictions.jsonl` / `report.json`。
- 项目内**不存在** `data/`、`fixtures/`、`samples/` 或任何 `telemetry_1min.csv`。

### 2. 本机磁盘搜索

- `D:\` 根：仅 `LenovoSoftstore`、`LeStoreDownload`、`yingyong` 三个目录；**`D:\lel_work` 不存在**（A5 约定的远端映射在本机未挂载）；**`D:\ai4s_code` 不存在**。
- 递归搜索 `D:\yingyong`（排除 `node_modules`、`.git`）：未找到任何 `telemetry_1min.csv`。
- 递归搜索 `C:\Users\joshe\Desktop`、`Downloads`、`Documents`：未找到任何 `telemetry_1min.csv`。
- `D:\yingyong\KeeCo\ai4s_code\交付\`：仅 markdown 交付文档与使用说明，无数据文件；使用说明重申「参赛数据包记为 `PKG`，包内应有 `data/`、`development_labels/`、`tools/score.py`」，但 PKG 路径未给出具体落位。

### 3. 与「真实数据包」判据对比

| 判据 | 真实数据包预期 | 本机现状 |
|---|---|---|
| 文件 | `telemetry_1min.csv` 单文件 ≥ 43200 行（90 天） | 无；仅测试临时目录内 300 行合成 |
| 目录结构 | `$PKG/data/`、`$PKG/development_labels/`、`$PKG/tools/` | 无对应目录 |
| 来源 | 发榜方公开开发包（怀柔 AI4S · OPC · SYNERGY-REF-A） | 未在本机出现 |

结论：本机没有真实数据包，仅有测试用合成样例。

## 真实链路执行情况

**未执行。** 因本机无真实 `telemetry_1min.csv`，A2A 正向链路在真实数据上的一次跑通暂不可用；当前已通过 A2 验收的正向链路输入为 `tests/test_a2a.py` 合成的 300 分钟 CSV，走的是真实 `laser_monitor.Model.predict` 回放流水线（非 mock 模型）。

已确认 `serve.py` 当前契约（未修改）：

- 默认端口 `18001`，可 `--port` 覆盖；监听 `127.0.0.1`。
- `POST /a2a/v1` 收 JSON-RPC `message/send`，`text` 为 JSON 字符串：`{"data_dir": "<含 telemetry_1min.csv 的目录>", "limit": <可选 int>}`。
- 数据目录非法或缺 `telemetry_1min.csv` → 任务 `failed`，错误文本含文件名。
- 成功时 `completed` 内联返回摘要 JSON：`model_version`、`minutes_expected`、`minutes_processed`、`anomalies`、`warnings`、`last_timestamp`、`last_health`、`last_causes`。

## B3 数据接入步骤（本机无真实数据时落地）

### B3.1 数据来源

- 发榜方（中科院物理所怀柔研究部 / SYNERGY-REF-A）公开开发数据包。README 引用的 90 天公开开发包（43200 分钟）即此来源；包内典型结构为：
  ```
  $PKG/
  ├── data/telemetry_1min.csv          # 逐分钟遥测，必含
  ├── development_labels/             # 仅评分用，推理不读
  │   ├── cases.csv
  │   ├── degradation_intervals.csv
  │   ├── health_reference.csv
  │   ├── normal_windows.csv
  │   └── exclusions.csv
  └── tools/
      ├── replay.py                   # 官方回放器（插件协议）
      └── score.py                    # 官方评分
  ```
- 真实数据若从远端 `/data/ai4s_code`（即 A5 约定的 `d:\lel_work` 映射）取回，需先把该映射挂载或拷回本机。

### B3.2 放置路径建议

- **不放进仓库**（与 README「参赛数据包」解耦约定一致，避免误提交大 CSV）。
- 建议本机落位：`D:\yingyong\KeeCo\ai4s_code\projects\01_laser_health_monitor\..\..\..\data_pkgs\01_laser\<PKG根>\`，即仓库外的独立数据包根；或将映射远端目录直接挂为 `D:\lel_work\ai4s_pkgs\01_laser`。
- 最小可跑 A2A 仅需 `data/telemetry_1min.csv` 一个目录；`development_labels/` 与 `tools/` 仅在跑官方评分（`--score`）时需要。

### B3.3 接入后复跑命令

第一步：起 A2A 服务（真实端口，非并发测试用随机端口）：

```powershell
cd D:\yingyong\KeeCo\ai4s_code\projects\01_laser_health_monitor
python serve.py --port 18001
```

第二步：用 PowerShell 发一次 `message/send`（数据目录指向真实 `$PKG\data`）：

```powershell
$body = @{
  jsonrpc = "2.0"; id = "a3-real-1"; method = "message/send"
  params = @{
    messageId = "m-a3-real-1"
    text = (@{ data_dir = "D:\path\to\<PKG>\data" } | ConvertTo-Json -Compress)
  }
} | ConvertTo-Json -Depth 6
Invoke-RestMethod -Uri "http://127.0.0.1:18001/a2a/v1" `
  -Method Post -ContentType "application/json" -Body $body
```

### B3.4 预期输出口径（验收判据）

- 顶层 `result.status` 必须为 `"completed"`（不是 `failed`，也不是 `"submitted"`）。
- `result.message.parts[0].text` 是一个 JSON 字符串，解析后字段：
  - `minutes_expected == minutes_processed`（因果性自检通过；否则 serve 内部会抛错变 `failed`）。
  - `minutes_expected` 应等于真实 CSV 行数减 1（90 天包应为 43200）。
  - `last_health` 为 0–1 的浮点数；`last_causes` 数组元素来自 `knowledge/cause_taxonomy.csv` 的 canonical code（如 `THERMAL`、`ALIGNMENT`、`CONTAMINATION`、`MEASUREMENT_CHAIN`、`PUMP_DEGRADATION`、`OSC_DEGRADATION`），长度 ≤ 3。
- 对照自测基线（README「自测结果」表）：health_agreement ≈ 0.975、event_detection = 1.0、early_warning_rate = 1.0、normal_window_false_positive_rate ≈ 0.006、top3_hit_rate = 1.0。这些指标由 `run_replay.py --score` 产出，A2A 摘要 JSON 本身不重复输出这些指标。
- 数据目录错误时应返回 `status="failed"`，文本含 `telemetry_1min.csv` 字样（负向用例）。

## 与项目口径一致性说明

- 本记录未改动 `serve.py`、`laser_monitor/`、`tests/` 任何文件；A2/A6 并行子代理对 `serve.py` 的硬化不受本任务影响。
- 未使用模拟模型：测试路径已走真实 `laser_monitor.Model.predict` 回放；真实数据包到位后 B3.3 复跑仍走同一真实链路，不引入 mock。
- 未读取或落盘任何凭据；本文件不含任何 token、密钥或个人凭据。
- 「本机无真实数据」是对当前磁盘状态的只读结论，不否定 A2 已完成的合成输入正向链路；只意味着「真实数据上跑一次」这一步在本机不可达，需要先按 B3.1/B3.2 把公开开发包落位。
