# 赛道 06 · 空间科学智能就绪数据集质量评价

评价官方公开的 30 个数据包。只使用 Python 标准库，`run.py` 运行时不联网。

检查说明和整改建议由两个智能体完成：`python agent.py`。模型地址在 `ai4s_code/agentkit/llm.json`。官方评分不调用网关，也不能改分。

扫描阶段不读等级标签。计分阶段才对照官方附件一，计算 D、S_Q、R、检查完成度和关键缺陷召回。

## 目录

```
06_space_data_quality/
├── run.py                    # 入口，转给 eval_publish.py
├── eval_publish.py           # 公开 30 包计分
├── qa/publish_scan.py        # 扫描，不读等级标签
├── spec/评价规范.yaml        # 评价规范权威文本
├── spec/评价规范.md          # 同一规范的书面正文
├── official/                 # 官方评分准则与附件一
├── tests/test_publish_scan.py
├── run.sh · Dockerfile
```

## 运行

数据在设备上：`/data/opc_train/space_v34/publish`。该目录存在时可以直接：

```bash
python run.py --out /tmp/space_publish_eval.json
```

指定目录：

```bash
python run.py --root /data/opc_train/space_v34/publish --out /tmp/space_publish_eval.json
python -m unittest tests.test_publish_scan -v
```

退出码：`0` 完成度和关键召回都过门槛，`2` 未过。

## 公开 30 包实测（2026-11-02，约 33 秒）

公开材料没有逐条缺陷位置，D 按「包 × 缺陷类型」计。

| 指标 | 实测 | 说明 |
|---|---|---|
| **D** | **0.9399** | 六个干净包均为 0 误报 |
| **S_Q** | **0.9399** | 检出质量 × 严重度排序，严重度排序 1.0 |
| **R** | **1.0000** | 六个数据集各自 10/10 对 |
| **技术均分** | **0.9599** | `(D + S_Q + R) / 3` |
| 检查完成度 | 1.0（门槛 0.90） | CME 的 L2-B、ULF 的 L1-TS 声明判不了 |
| 关键缺陷召回 | 0.9231（48/52，门槛 0.80） | 未命中的 4 条都是 EPB 漏标 |

AIA、HMI 的 P1 档磁盘上没有缺文件，所以不报缺失。EPB 的图像宽高和标注一致，尺寸矛盾看不出来。
