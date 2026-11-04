# -*- coding: utf-8 -*-
"""赛道 09 · 染色体核型分析辅助 — 全局唯一配置口径。

硬约束：仅使用 Python 标准库；推理链路不读取 ground_truth.json（仅 eval.py/tests 可读）。
"""
from pathlib import Path

# ---------------------------------------------------------------- 路径
ROOT = Path(__file__).resolve().parent
FIXTURES = ROOT / "fixtures"
OUT_DIR = ROOT / "out"
REPORTS_DIR = ROOT / "reports"

SAMPLE_SLIDE = FIXTURES / "slide_normal.bmp"  # 默认示例切片
SAMPLE_ABNORMAL = FIXTURES / "slide_abnormal.bmp"
GROUND_TRUTH = FIXTURES / "ground_truth.json"  # 仅 eval.py / tests 可读

# ---------------------------------------------------------------- 版本
MODEL_VERSION = "chr-rule-v1.0"
RULE_VERSION = "chr-rules-1.0"
DATASET_VERSION = "syn-1.0"

# ---------------------------------------------------------------- 物种与预期染色体数（小鼠 2n=40）
SPECIES = "mouse"
EXPECTED_CHROMOSOMES = 40

# ---------------------------------------------------------------- 随机种子（可复现）
SEED = 20261023

# ---------------------------------------------------------------- F-02 质量筛选阈值
QUALITY_PASS = 0.6          # 综合得分低于此值入剔除清单
LAPLACIAN_BLUR = 50.0       # Laplacian 方差低于此判定模糊
SAT_RATIO_EXPOSE = 0.05     # 直方图饱和比例高于此判定过曝
IMPURITY_MAX = 0.08         # 非染色体色域占比上限
STAIN_GRAD_MAX = 30.0       # 背景亮度梯度上限

# ---------------------------------------------------------------- F-03/F-04 检测与分割
THRESH_METHOD = "otsu"      # 阈值方法
MIN_CHROMOSOME_AREA = 40    # 最小染色体面积（像素）
MAX_CHROMOSOME_AREA = 500   # 最大连通域面积（超过视为聚集，需拆分）
WATERSHED_MIN_DIST = 3.0    # 距离变换分水阈值
SPLIT_OVERLAP = True        # 是否拆分重叠染色体

# ---------------------------------------------------------------- F-05 裁剪
CROP_PAD_RATIO = 0.10       # 最小外接矩形外扩比例
CROP_SIZE = 128             # 统一裁剪尺寸
ORIENT_NORM = True          # 方向归一

# ---------------------------------------------------------------- F-06 分组配对
GROUPS = [str(i) for i in range(1, 23)] + ["X", "Y"]  # 1-22 + X/Y
PAIR_SIM_THRESHOLD = 0.75   # 配对相似度阈值

# ---------------------------------------------------------------- F-07 异常
ANOMALY_CONF_HIGH = 0.80    # 高置信阈值
ANOMALY_CONF_SUSPICIOUS = 0.55  # 可疑阈值
ANOMALY_TYPES = ["fragment", "deletion", "ring", "dicentric", "translocation"]

# ---------------------------------------------------------------- HTTP
SERVE_HOST = "127.0.0.1"
SERVE_PORT = 8089
