# -*- coding: utf-8 -*-
"""赛道 08 · 开式叶轮加工工艺参数智能推荐 — 全局唯一配置口径。

硬约束：仅使用 Python 标准库；推理链路不读取 ground_truth.json（仅 eval.py 可读）。
"""
from pathlib import Path

# ---------------------------------------------------------------- 路径
ROOT = Path(__file__).resolve().parent
FIXTURES = ROOT / "fixtures"
KB_DIR = FIXTURES / "kb"
OUT_DIR = ROOT / "out"
REPORTS_DIR = ROOT / "reports"

MODEL_STL = FIXTURES / "impeller_AL_300.stl"
MODEL_STEP = FIXTURES / "impeller_AL_300.step"
MODEL_IGES = FIXTURES / "impeller_AL_300.iges"
CASES_JSON = FIXTURES / "cases.json"
SURROGATE_SAMPLES = FIXTURES / "surrogate_samples.json"
GROUND_TRUTH = FIXTURES / "ground_truth.json"  # 仅 eval.py / tests 可读
DRAWING = FIXTURES / "drawing_AL_300.json"     # 合成叶轮图纸尺寸，特征提取不读

# ---------------------------------------------------------------- 版本
RULE_VERSION = "rules-1.0.0"
KB_VERSION = "kb-1.0.0"
SOLVER_VERSION = "nsga2-inhouse-1.0.0"
SURROGATE_VERSION = "analytic-ls-1.0.0"
PLAN_VERSION = "plan-1.0.0"

# ---------------------------------------------------------------- 随机种子（全流程可复现）
SEED = 20261023

# ---------------------------------------------------------------- 可加工性指数权重（F-03）
MACH_W = {"channel": 0.25, "twist": 0.25, "wall": 0.25, "curvature": 0.25}
MACH_REF = {"channel_mm": 20.0, "twist_deg": 45.0, "wall_mm": 5.0, "curvature": 0.05}
MACH_RISK_THRESHOLD = 0.55  # 超过则标红（狭窄/薄壁/高曲率区域）

# ---------------------------------------------------------------- 案例检索（F-05）
RETRIEVE_TOP_K = 5

# ---------------------------------------------------------------- NSGA-II（F-08）
NSGA_POP = 100
NSGA_GEN = 100
NSGA_CX_P = 0.9
NSGA_MUT_ETA = 20.0
NSGA_CX_ETA = 15.0
NSGA_TIME_LIMIT_S = 120.0      # 寻优硬上限（非功能需求 ≤3 分钟）
PARETO_MAX_PLANS = 5           # 输出 3–5 组帕累托方案
PARETO_MIN_PLANS = 3

# 目标默认权重（成本/效率/质量滑条，用户可调）
DEFAULT_WEIGHTS = {"cost": 0.4, "time": 0.3, "quality": 0.3}

# ---------------------------------------------------------------- 代理模型（F-09）
SURROGATE_MAX_DEV = 0.10       # 留出集偏差 <10% 才允许上线，否则降级解析式
SURROGATE_HOLDOUT = 0.2        # 留出集比例

# ---------------------------------------------------------------- 闭环（F-10）
LOOP_MAX_ROUNDS = 5
LOOP_PATIENCE = 2              # 连续 2 轮无新增可行解 → 收敛

# ---------------------------------------------------------------- 安全边界（F-06 规则引用）
SPINDLE_LOAD_SAFE = 0.9        # 主轴功率 ≤ 0.9 × 额定
ROUGH_TIME_LIMIT_MIN = 45.0    # 案例约束：粗加工 ≤45 分钟
COST_LIMIT_YUAN = 1500.0       # 案例约束：单件 ≤1500 元
ALLOWANCE_TARGET = 0.5         # 精加工余量 0.5±0.1mm
ALLOWANCE_TOL = 0.1

# ---------------------------------------------------------------- HTTP 服务
SERVE_HOST = "127.0.0.1"
SERVE_PORT = 8088
