# 赛道 04 · 市场监管业务平台自主执行智能体

自然语言指令 → 任务规划 DAG → 平台接口自主执行 → 视觉/时序判定 → 证据链 →
平台写回 → 审计回放。默认路径是纯 Python 标准库，不读标注。检测权重放在
`mr_agent/models/door_closed.pt` 时才加载 Ultralytics，类别是关门、开门和人员。置信度阈值 0.03，对应这版权重的实际分数。没有权重就继续用规则。防鼠板仍走规则。

规划和复核由两个智能体完成：`python agent.py`。模型地址在 `ai4s_code/agentkit/llm.json`。工具调用和视觉判定仍走 `run.py`，不经过网关。

## 快速开始

```bash
cd projects/04_market_regulation_agent

python run.py                                   # 默认指令，进程内 Mock 复刻，产出 JSON + HTML
python run.py --max-cameras 3 --frames-per-camera 6 --inject-faults
python run.py --base-url http://127.0.0.1:8002 --strict   # 接真实 Mock 镜像

python eval.py                                  # 自建抽检评测 → reports/eval_report.json
python eval.py --no-repeat                      # 跳过确定性复跑
python serve.py --port 8000                     # 控制台 + HTTP 接口
python -m unittest discover -s tests -v         # 20 项冒烟测试
```

默认语料：`市场监管业务平台自主执行智能体-2/AI4Science/extracted`（1667 张历史截图，
46 个相机码），可用 `--data-root` 指向任意同结构目录。

> 本机没有可用的 Docker daemon，因此没有拉取官方 Mock 镜像；项目内置
> `mr_agent/mock_server.py` 按《接口文档 v1.1》逐条复刻平台（固定种子 300 单位 /
> 800 摄像头 / 5000 预警），并支持严格签名校验。接真实镜像时用 `--base-url`，
> 客户端与编排层代码不变。

## 功能实现对照

| 功能 | 实现位置 | 关键做法 |
| --- | --- | --- |
| F-01 平台客户端 | `platform.py`、`mock_server.py` | 两步登录拿 token；`ak/ts/rs/Content-MD5/sign/Authorization` 全量签名；401 自动重登并重放 1 次；超时指数退避 ≤3 |
| F-02 任务规划 | `planner.py` | 纯规则解析场景/动作/日期/单位名，生成 8~10 节点 DAG，依赖校验 + 20 轮上限 |
| F-03 摄像头巡览 | `camera.py` | 分页拉全量 800 路；按近期预警 40 / 重点单位 20 / 低信用 10 / 有历史帧 15 / 在线 5 排序，同分按相机码稳定排序 |
| F-04 ROI 配置 | `roi.py`、`serve.py:/roi` | 归一化 bbox；场景默认布局；越界/面积/重叠/覆盖率四类校验；支持标定帧校准 |
| F-05 视觉工具 | `vision.py`、`door_model.py`、`jpeg_lite.py` | 标准库 JPEG 缩略解码 + 可选 Pillow；`models/door_closed.pt` 是重标后的三类检测（关门、开门、人员），命中后门态直接采用，人员框优先于肤色格；分数整体偏低，阈值 0.03；防鼠板没有标注，继续用规则；语义场景返回 UNKNOWN + `requires_vlm` |
| F-06 时序状态机 | `fsm.py` | 门 `CLOSED→OPENING→OPEN→VIOLATION`，连续 N/M 帧确认；防鼠板连续 3 帧投票；断流 >900s 重置；时长按“末帧−首帧+采样间隔”估计 |
| F-07 业务动作 | `actions.py` | 白名单 + 黑名单；写前重拉状态；仅「待反馈」可申诉/处理、「已申诉」可审核；找不到匹配事件返回 `no_target`，不伪造 |
| F-08 审计留痕 | `audit.py` | JSONL 追加写，每步含 ts/round/tool/args/result/status/duration/screenshot/reason；token/password/sign 自动脱敏；完整性可校验 |
| F-09 记忆 | `memory.py` | 三类记忆：相机基线、误报库、按误报率微调的经验阈值（上限 +30%） |
| F-10 失败恢复 | `orchestrator.py`、`platform.py` | 401 重登重放；501 直播降级为历史截图；超时退避重试；状态冲突重拉后跳过；恢复不了转人工 |
| F-11 Web 控制台 | `console.py`、`serve.py` | 单文件 HTML 四视图（任务概览/执行进度/证据链/审计回放），无 CDN；证据帧复制到 `out/evidence/<id>/` |
| F-12 自建评测 | `evaluate.py`、`eval.py`、`data/LABELING.md` | 视觉 P/R/FPR（Wilson 95% 区间）、ROI 一致率、自主率、工具成功率、恢复率、确定性、单段时延 |

## 输出契约

`out/<task_id>.json`：

```json
{
  "task_id": "task-20261022-181215",
  "instruction": "...",
  "plan": {"rounds": 9, "within_limit": true,
           "nodes": [{"id": "T1", "name": "登录平台（两步 + 签名）", "kind": "auth"}]},
  "rounds": 9,
  "handoff": false,
  "cameras_scanned": 3,
  "frames_judged": 74,
  "events": [{
    "scene": "rodent_board_missing", "camera": "cam1073", "verdict": "VIOLATION",
    "start_time": "2026-08-31 21:10:16", "end_time": "2026-08-31 21:11:56",
    "duration_s": 99, "confidence": 1.0, "frames": ["...jpg", "..."],
    "shop_name": "...", "alarm": true, "note": "连续 3 帧确认缺失"
  }],
  "actions": [{"ok": true, "action": "apply", "warn_id": "...", "status": 3,
               "status_name": "已处理", "precondition": "status=1（已复核）"}],
  "evidence_chains": [{"event": {...}, "警告": "..."}],
  "recovery": {"incidents": 1, "recovered": 1, "details": [...]},
  "platform": {"calls": 21, "ok": 20, "success_rate": 0.95, "reauth": 1,
               "retried": 1, "codes": {"0": 20, "501": 1}},
  "vision": {"segments": 74, "latency_ms_max": 15, "decode_ms_avg": 9.4,
             "latency_ok": true, "cache": {"hit_rate": 0.0},
             "unknown_ratio": 0.0, "vlm_review_ratio": 0.0},
  "memory": {"baselines": 3, "false_positives": 0, "experience": 0},
  "timeline": [{"round": 1, "node": "T1", "thought": "...", "action": "auth",
                "observation": {...}, "status": "ok"}],
  "audit": {"task_id": "...", "file": "audit/<task_id>.jsonl", "steps": 12}
}
```

## 实测结果（`python eval.py`，30 帧人工抽检 / 3 机 × 6 帧回放）

| 指标 | 实测 | 门槛 | 判定 |
| --- | --- | --- | --- |
| 视觉精确率（核心场景） | **N/A** | ≥0.85 | 样本不足 |
| 视觉召回率（核心场景） | **N/A** | ≥0.80 | 样本不足 |
| 正常帧误报率（核心场景） | **N/A** | ≤0.15 | 样本不足 |
| ROI 区域一致率（IoU≥0.5） | 1.000（6 留出帧） | ≥0.90 | PASS |
| 自主完成率 | 1.000（9/9 节点） | ≥0.80 | PASS |
| 工具调用成功率 | 1.000（排除 501 后；原始 0.993） | ≥0.90 | PASS |
| 故障恢复率 | 1.000（超时 1/1） | ≥0.80 | PASS |
| 单任务轮次 | 9 | ≤20 | PASS |
| 同指令复跑确定性 | 1.000 | ≥0.95 | PASS |
| 单段最大时延 | 15 ms（冷特征缓存） | ≤5000 ms | PASS |
| **整体** | **INCONCLUSIVE** | — | 视觉质量无法判定 |

**为什么视觉指标是 N/A，而不是硬凑达标**：

1. 抽检 30 帧里 `door_visible` 只有 9 帧，其中可判定的只有 3 帧（全部为开），
   没有一帧“关闭”作为参照；`board_visible` 为 0 帧（广角厨房画面看不到门洞底部）。
   P/R 的分母不足 5，评测脚本按协议记 N/A，不用 3 帧下结论。
2. 门态判定依赖**开→关的相对变化**。这 3 帧的相机在抽检窗口里门一直是开的，
   系统把首帧当基线，帧间变化 0 → 判 CLOSED（漏报）。这是当前基线策略的真实
   边界：**首次观测时门已常开，就无法从截图序列里恢复“曾经关闭”的参照**，
   正确做法是交 VLM/人工复核，而不是猜。
3. 辅助的人员检测：P 0.222 / R 1.000 / FPR 0.250（n=30）。肤色规则在暖色后厨
   灯光下误报明显，因此只作为辅助信号，不进入核心场景验收。
4. 核心场景视觉判定若要达到 0.85/0.80，需要接目标检测/VLM 模型；本项目的
   `vision.py` 已把后端做成可插拔，替换 `classify_scene` 即可，下游代码不变。

如实结论：**接口、签名、状态机、恢复、审计、ROI、确定性和时延这些可客观验证的
部分全部达标；视觉准确率在当前零依赖规则后端 + 无标注语料上无法证明达标。**

## 标签隔离

| 阶段 | 允许读取 |
| --- | --- |
| 推理（`run.py` / `serve.py` / `orchestrator`） | 平台 mock 数据、历史截图、`config/roi.json` |
| 评测（`evaluate.py` / `eval.py`） | 上述全部 + `data/labeled_frames.json` |

`orchestrator` 与 `vision` 不 import 评测模块；标注文件只被 `evaluate.load_labels()` 读取。

## 已知边界

* **无视觉模型**：门/挡鼠板/人员全部是颜色-边缘-帧差规则；混放类语义场景直接
  返回 UNKNOWN 并标 `requires_vlm`，不输出假结论。
* **无标注语料**：1667 张截图没有任何官方标签，自建抽检仅 30 帧，不能外推。
* **直播接口 501**：平台明确不开放实时视频，所有判定基于历史截图序列；
  501 被计为“预期不可用”，不计入工具失败率。
* **Mock 写操作不落盘**：服务重启后 300 单位/800 摄像头/5000 预警重置；
  本项目的进程内复刻同样如此，重启即恢复初始数据。
* **写回不是“新建预警”**：平台接口没有创建预警的能力，视觉事件只能匹配现有的
  「待反馈」预警事件；匹配不到时返回 `no_target` 并在报告里标注，不伪造。
* **标准库 JPEG 解码慢**：纯标准库路径 720p 约 1.2–1.6 s/帧，2560×1440 更慢；
  默认 `auto` 在本机有 Pillow 时走 `draft`（10–40 ms/帧），无 Pillow 时自动回退
  到标准库，功能不缺失、只是变慢。特征缓存避免重复解码。

## 目录结构

```
04_market_regulation_agent/
├── run.py                  # 一键执行（JSON + HTML）
├── eval.py                 # 一键评测（reports/eval_report.json）
├── serve.py                # 控制台/HTTP 服务
├── mr_agent/
│   ├── config.py           # 唯一口径：路径、接口、阈值、验收门槛
│   ├── mock_server.py      # 接口文档 v1.1 的进程内复刻（含严格签名）
│   ├── platform.py         # 签名、两步登录、重登重放、重试、业务封装
│   ├── planner.py          # F-02 规划 DAG
│   ├── camera.py           # F-03 巡览与优先级
│   ├── frames.py           # 截图索引（日期/相机/ROI/时间）
│   ├── roi.py              # F-04 ROI 配置与校验
│   ├── jpeg_lite.py        # 纯标准库 JPEG DC 缩略解码
│   ├── vision.py           # F-05 视觉工具（可插拔后端）
│   ├── fsm.py              # F-06 时序状态机
│   ├── actions.py          # F-07 业务动作（白名单/状态前置）
│   ├── audit.py            # F-08 审计 JSONL
│   ├── memory.py           # F-09 记忆
│   ├── orchestrator.py     # 端到端编排 + F-10 恢复
│   ├── console.py          # F-11 单文件 HTML 报告
│   └── evaluate.py         # F-12 评测
├── data/
│   ├── LABELING.md         # 抽检标注协议
│   ├── labels_raw.json     # 人工原始标注（30 帧）
│   └── labeled_frames.json # 评测入口（外层含协议元信息）
├── tests/test_smoke.py     # 20 项冒烟测试
├── reports/eval_report.json
└── Dockerfile
```

## 服务接口

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/` | 任务清单与接口说明 |
| GET | `/task/<id>` | 任务结果 JSON |
| GET | `/audit/<id>` | 逐步审计回放 |
| GET | `/html/<id>` | 单文件 HTML 报告（缺失时现场生成） |
| GET | `/frame?name=<文件名>` | 证据帧 JPEG（限定在数据根目录内） |
| POST | `/task` | `{"instruction": "...", "max_cameras": 3, "frames_per_camera": 6}` |
| POST | `/roi` | `{"camera": "cam1523", "roi_id": "r4779", "bbox": [x,y,w,h]}` |
| POST | `/eval` | `{"max_cameras": 3, "frames_per_camera": 6, "repeat": false}` |

## Docker

```bash
docker build -t mr-agent .
docker run --rm -v /path/to/extracted:/data mr-agent python run.py --data-root /data
```

本机 Docker daemon 未启动，以上命令未实跑；`Dockerfile` 使用 `python:3.14-slim`，
不含任何 pip 依赖。
