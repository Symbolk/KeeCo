# 赛道 02 · 钢铁设备故障预测与根因诊断

依据 `开发文档/02_钢铁设备诊断_开发文档.md` 实现，覆盖 F-01 ~ F-12。
**纯 Python 标准库，零第三方依赖**（评测环境无 pandas / numpy / LightGBM），全程离线可复现。

根因诊断智能体把本地模型的类别交给维修策略智能体。模型地址在 `ai4s_code/agentkit/llm.json`。`diagnose.py` 不调用网关。

```bash
python agent.py
```

## 快速开始

```bash
# 1. 训练：6 个设备模型 + 5 折交叉验证 + 报告
python train.py --data "…/钢铁设备数据集_开发集.xlsx" --out models --report reports/train.json

# 2. 批量诊断：输出 JSONL / 汇总 JSON / Markdown，并做端到端评估
python diagnose.py --data "…/钢铁设备数据集_开发集.xlsx" --models models \
  --out reports/predictions.jsonl --summary reports/summary.json \
  --markdown reports/summary.md --eval

# 3. 冒烟测试（12 项）
python -m unittest discover -s tests -v

# 4. 离线 HTTP 服务（标准库 http.server）
python serve.py 8080
```

数据路径也可用环境变量 `STEEL_DATA` 指定，测试会自动跳过缺失的开发集。

## 目录结构

```
02_steel_fault_diagnosis/
├── steel_diag/
│   ├── config.py        # 列白名单、标签列、设备清单、风险映射、超参数（口径唯一来源）
│   ├── xlsx_reader.py   # ZIP+XML 解析 xlsx（sharedStrings / inline str / 公式缓存值）
│   ├── dataset.py       # F-01 泄漏断言、F-02 校验、按设备分组、额定转速估计
│   ├── features.py      # F-03：19 原始 + 11 衍生 = 30 维，幅值类做 log1p
│   ├── naive_bayes.py   # 对角协方差 GNB + 逐特征加性分解 + 有序阈值 DP
│   ├── model.py         # 设备级模型打包/JSON 序列化（无 pickle）
│   ├── trainer.py       # F-11：分层 5 折、OOF、阈值与切分点拟合、条件先验
│   ├── metrics.py       # 与验收项一一对应的样本外指标
│   ├── knowledge.py     # 从 KB-01~06 docx 抽取机理、限值、处置模板（F-07/F-08）
│   └── diagnose.py      # F-09/F-10：证据、SHAP Top-3、契约输出、批量汇总
├── train.py / diagnose.py / serve.py / Dockerfile
├── models/              # 6 个设备的 JSON 模型
├── knowledge/           # KB-01 ~ KB-06（发榜方文档，只读）
├── reports/             # train.json / summary.json / summary.md / predictions.jsonl
└── tests/test_smoke.py  # 12 项硬约束测试
```

## 算法要点

- **列白名单三层防线**（F-01）：装载时只从 19 个物理量列取特征；`assert_no_leakage`
  断言特征与 10 个标签列不相交；模型文件只记录特征名，推理按名称取值。
- **GNB 而非 LightGBM**：故障类型主要由 BPFO/BPFI/BSF、1X、啮合频率的相对形态决定，
  对数变换后近似条件高斯，GNB 足以把签名分开；更重要的是
  `log P(c|x) = log P(c) + Σ_j term_j` 是**精确的加性分解**，等价于该模型下唯一的
  Shapley 分解，证据可逐项现场复核，无需采样近似。
- **检测阈值**取训练折正常样本损伤分数的 92% 分位，从构造上把误报压到 8%。
- **严重度/状态切分**用有序阈值 DP（分箱前缀和，O(n_bins²·K)）最大化分级准确率；
  并按**故障类型分别拟合**——转子不平衡的 1X 量级远高于润滑故障的宽频抬升，
  共用一套全局切点会把某类高严重度系统性压到低档（实测 MAE 0.41 → 0.29）。
- **根因/部位**：保留全局似然，把先验替换为 `P(根因|故障类型)` 再按预测类型掩码，
  避免模型给出物理上不可能的根因。
- **温度标定**：在验证折上按负对数似然选温度，缓解强相关特征导致的过度自信。
- **措施**：知识库按（类型, 严重度）生成，严重度 5 绝不出现“继续观察”。

## 实测指标（开发集 24000 条）

| 指标 | 5 折交叉验证 | 端到端（`--eval`） | 门槛 |
|---|---|---|---|
| 正常样本误报率 | 0.0824 | **0.0808** | ≤0.10 PASS |
| 故障类型宏 F1 | 0.9606 | **0.9619** | ≥0.70 PASS |
| 严重度 MAE | 0.3060 | **0.2916** | ≤0.60 PASS |
| 严重度完全命中 | 0.7252 | 0.7374 | — |
| 严重度 ±1 命中 | 0.9716 | 0.9738 | — |
| 风险等级一致率 | 0.7852 | 0.7939 | — |
| 根因 Top-3 命中率 | 0.9500 | **0.9627** | ≥0.75 PASS |
| 证据完整率 | — | **1.0000** | =1.00 PASS |
| 部位准确率 | 0.4895 | 0.5192 | 不设门槛 |

批量 24000 条约 7 秒，单条 < 1 ms，满足 F-12 的时延要求。

`reports/summary.md` 给出风险分布与 Top-10 高风险记录；`reports/predictions.jsonl`
每行一条完整诊断（含契约字段与 `audit` 审计块）。

## 边界与如实说明

1. **故障部位不可辨**：设备 1–3 的“故障位置”与故障类型在数据中近似独立（各部位计数接近均匀），
   模型只能给出弱证据的条件分布，准确率约 0.49–0.52。这里如实报告，不虚构精度。
2. **设备 1–3 的“设备状态”标签含噪声**：存在严重度 1 却标“报警”的记录，因此
   risk_agreement 的上限本身就低于 1；设备 4–6 的状态是严重度的严格函数，一致率显著更高。
3. **数据为合成样本**：模型依赖频段幅值的相对形态，不依赖样本细节；但真实产线的
   传感器噪声、工况漂移会削弱效果，上线前需用现场数据重新标定阈值。
4. **接口范围**：`/diagnose/batch` 接收 JSON 数组而非 multipart 文件上传；若要直接吃
   xlsx，请用 `diagnose.py --data`。Docker 镜像用 `python:3.12-slim`（纯标准库，3.10+ 均可）。
5. 训练阶段不产生证据，`evidence_completeness` 由 `diagnose.py --eval` 单独核验，
   训练报告的该项显示为 `null` 属口径差异，不是失败。
