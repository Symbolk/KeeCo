# 赛道 09 · 染色体核型分析辅助

对染色体中期分裂相切片做**质量筛选 → 染色体检出/分割 → 重叠拆分 → 单条裁剪 → 核型分组配对 → 异常识别 → 计数定位 → 渲染导出 → 人工复核**全链路处理，输出可复核的核型分析结果。

* 识别与评分走标准库。任务调度、结果复核、报告由三个智能体完成：`python agent.py`。模型地址在 `ai4s_code/agentkit/llm.json`。`eval.py` 不调用网关。
* 官方 `.sdpc` 的瓦片是 HEVC。导出 PNG 时如果系统有 `libde265` 就用它解码，没有则只导出玻片里原有的 JPEG/BMP 预览；连通域在有 OpenCV 时使用，没有则跳过细胞裁剪；
* PNG/BMP 自研编解码（`struct`+`zlib`，支持反滤波 0–4 与 Paeth）；
* 合成切片 fixture 可复现（`fixtures/_build.py`，SEED 固定）；
* `ground_truth.json` 仅 `eval.py` / `tests` 读取，推理链路从不接触。

## 快速开始

```bash
cd projects/09_karyotype

python fixtures/_build.py          # 生成合成切片与真值（首次）
python run.py                      # 分析默认异常切片 → out/*.json + overlay PNG
python run.py fixtures/slide_normal.bmp
python run.py fixtures/slide_abnormal.bmp --expected 40
python run.py 切片.sdpc --out out/cells
# 赛题数据处理：官方切片裁成对照图画幅的细胞图

python eval.py                     # 对照真值验收 → reports/eval_report.json
python serve.py                    # 启动 HTTP 服务 127.0.0.1:8089
python tests/test_smoke.py         # 冒烟测试（含 SDPC 容器往返）

python export_sdpc.py 切片.sdpc --out out/sdpc
# 按扫描仪格子导出 672×672 瓦片

python export_cells.py 切片.sdpc --out out/cells
# 按官方对照图的画幅裁细胞：一团居中，左下角 20 µm 标尺
```

## 功能实现对照

| 功能 | 实现位置 | 关键做法 |
| --- | --- | --- |
| F-01 切片接入与数据处理 | `src/sdpc.py`、`src/cellframe.py`、`export_cells.py`、`run.py` | 官方 `.sdpc` 解码后，按对照图画幅裁细胞图（一团居中、20 µm 标尺）。`python run.py 切片.sdpc` 即这一步。格子导出仍可用 `export_sdpc.py` |
| F-02 质量筛选 | `src/preprocess.py` | Laplacian 方差 + 饱和度 + 高频噪声 + 杂质占比 + 染色梯度 → 综合分，<0.6 剔除 |
| F-03 染色体候选检测 | `src/segment.py` | 双峰中点阈值（Otsu 兜底极端不平衡直方图）+ 8 邻接连通域 |
| F-04 实例分割与重叠拆分 | `src/segment.py` | 面积中位数主轴等距切分；近圆/环状（aspect<1.2）不拆，避免破坏环 |
| F-05 单条裁剪与方向归一 | `src/crop.py` | bbox 外扩 10%，长轴旋转至垂直，统一 128×128 |
| F-06 核型分组配对 | `src/karyotype.py` | 长度降序分 20 组（1–19 + X/Y），组内按长度贪心配对 |
| F-07 异常识别 | `src/anomaly.py` | 数目异常 + 结构：fragment（小且细长）/ deletion（长度<0.55 中位）/ ring（近圆且质心中空）/ suspicious |
| F-08 计数与定位 | `src/count.py` | count_total / abnormal_count / suspicious_count / by_type |
| F-09 渲染导出 | `src/render.py` | 原图叠加轮廓（绿=正常红=异常）+ 编号 + 异常框，导出 overlay PNG |
| F-10 人工复核回写 | `src/review.py` | JSON 审计日志（人/时/原值/新值/操作），可回写结果 |
| F-11 训练流水线 | `src/train_pipeline.py` | 数据集版本哈希 + 按切片分组 train/val/test 划分（防同片泄漏）+ 运行登记 |
| F-12 批量处理 | `src/batch.py` | 目录遍历，单张 try/except 隔离失败，汇总报告 |

## 阈值算法说明

本赛道切片为「暗染色体占 ~8% + 亮背景占 ~92%」的极端不平衡双峰直方图，
纯 Otsu 会把阈值卡在暗峰边缘导致检出接近 0。故采用**双峰中点**：取直方图前 5 大频率值的最小/最大值，
间距 >50 时取中点（实测阈值 ~117）。

## 输出契约

`out/<slide>_result.json` 包含：

```json
{
  "slide_id": "slide_abnormal",
  "metadata": {"width": 480, "height": 480},
  "quality": {"score": 0.85, "passed": true},
  "summary": {"count_total": 40, "expected": 40, "abnormal_count": 2, "by_type": {"ring": 1, "deletion": 1}},
  "instances": [{"instance_id": "C-0001", "bbox": [...], "group": "1", "pair_id": "1-01",
                 "abnormal": {"flag": false, "type": "normal", "confidence": 0.0, "review": "not_required"}}],
  "rendered": {"overlay_png": "...", "crops_dir": "..."},
  "audit": {"model_version": "chr-rule-v1.0", "rule_version": "chr-rules-1.0", "reviewed": false}
}
```

## HTTP 接口

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| POST | `/analyze` | body `{slide, expected}` 返回 result_id + summary |
| POST | `/batch` | body `{dir, expected}` 批量处理目录 |
| GET | `/result/{id}` | 查询已缓存结果 |
| POST | `/review/{id}` | body `{instance_id, action, old, new, operator}` 写审计 |
| GET | `/models` | 返回模型/规则/数据集版本 |

## 验收结果（实跑）

* 正常切片：检出 38 / 真值 40，误差 5.00%（≤5%）；异常数 0 ✓
* 异常切片：检出 40 / 真值 42，误差 4.76%（≤5%）；异常数 2>0 ✓
* 质量筛选：两张均 passed ✓
* 总体：通过
