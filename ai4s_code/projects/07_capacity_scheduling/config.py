# -*- coding: utf-8 -*-
"""赛道 07 有限产能智能排产与动态重排 — 全局唯一配置口径。

所有模块只能从这里读取配置，禁止在业务代码里散落常量。
零第三方依赖：仅使用 Python 标准库。
"""
from __future__ import annotations

import os
from datetime import date, timedelta

# ---------------------------------------------------------------- 路径
PROJECT_ROOT = os.path.dirname(os.path.abspath(__file__))
SRC_DIR = os.path.join(PROJECT_ROOT, "src")
FIXTURES_DIR = os.path.join(PROJECT_ROOT, "fixtures")
OUT_DIR = os.path.join(PROJECT_ROOT, "out")
REPORTS_DIR = os.path.join(PROJECT_ROOT, "reports")
TESTS_DIR = os.path.join(PROJECT_ROOT, "tests")

DATASET_PATH = os.path.join(FIXTURES_DIR, "dataset.json")
EVENTS_PATH = os.path.join(FIXTURES_DIR, "events.json")
GROUND_TRUTH_PATH = os.path.join(FIXTURES_DIR, "ground_truth.json")  # 仅 eval.py 可读

# ---------------------------------------------------------------- 版本与可复现
RULE_VERSION = "chk-1.0.0"          # 校验器规则版本，写进输出契约
SOLVER_NAME = "inhouse-lns-0.1.0"   # 内置大邻域搜索求解器（零依赖，替代 CP-SAT）
BASELINE_NAME = "baseline-edd-spt-fcfs-1.0"
RANDOM_SEED = 20261022              # 固定随机种子，保证同输入同输出

# ---------------------------------------------------------------- 时间口径
# 全部内部计算使用「相对 horizon_start 的整数分钟」，ISO 字符串仅在输入输出层转换。
MINUTES_PER_DAY = 24 * 60

# ---------------------------------------------------------------- 目标权重（F-07，均可调）
# 目标 = w_tardiness * 总延期分钟 + w_makespan * 最大完工 + w_setup * 换模次数 + w_change * 变更任务数
# 说明：各分项量纲不同（分钟 vs 次数），权重即按该原始量纲解释，未做归一化。
W_TARDINESS = 0.4
W_MAKESPAN = 0.2
W_SETUP = 0.2
W_CHANGE = 0.2
# 重排时显著加大稳定性权重
REPLAN_W_CHANGE = 1.0

# ---------------------------------------------------------------- 求解与重排预算
SOLVER_TIME_LIMIT_S = 150.0         # 候选规则大约要 90s，剩下的时间留给大邻域搜索
SCHEDULE_WALL_MAX_S = 600.0         # 验收：整集排产 ≤10 min
REPLAN_SOLVER_TIME_LIMIT_S = 60.0   # 单次重排中交给搜索的时间
REPLAN_WALL_MAX_S = 120.0           # 验收：单次重排 ≤2 min
LNS_DESTROY_ORDERS = 2              # 大邻域搜索每次毁坏关联的订单数上限
LNS_DESTROY_TASKS = 6               # 每次额外毁坏的散点任务数上限
LNS_MAX_ITER = 3000                 # 迭代次数硬上限（决定可复现性：正常机器上先于限时触达）
REPLAN_KEEP_SLACK_MIN = 45          # 重排时偏好原设备的完工劣化容忍（分钟）

# ---------------------------------------------------------------- 动态重排（F-10）
SOFT_FREEZE_MIN = 480               # 软冻结窗：事件发生后 1 个班次（8h）内尽量不动
MAX_CHANGED_RATIO = 0.20            # 官方验收：单次重排被变更任务占比 ≤20%（分母=原计划未完成任务数）
REPLAN_ACCEPT_TARDINESS_SLACK = 0   # 重排允许的新增总延期冗余（分钟），0 = 不允许无谓恶化

# ---------------------------------------------------------------- 官方 S6 口径（对照基线 B0，数据集 V2.8 / 1.2）
# 计划期 D1—D31。官方 B0 实测准交 60.8%、总延期 1192.4 订单·小时、换型 223、
# 最大完工 D30。优化目标仍是准交率 ≥85%。旧文档里的 85% / 96 小时 / 34 次换型
# 是窗口未延长前的口径，1.2 说明已明确那组数字不是这套数据的 B0。
# 官方以「订单·小时」计总延期：1 天 = 8 工时 ⇒ 1 订单·小时 = 60 有效分钟。
TARDINESS_MIN_PER_ORDER_HOUR = 60
OFFICIAL_ON_TIME_MIN = 0.85
QUALIFIED_ON_TIME = 0.70          # 1.2 合格档：准交 ≥70%，同时总延期 ≤835 订单·小时
QUALIFIED_TARDINESS_MIN = 835 * TARDINESS_MIN_PER_ORDER_HOUR
OFFICIAL_B0_ON_TIME = 0.608
OFFICIAL_B0_TARDINESS_ORDER_HOURS = 1192.4
OFFICIAL_TARDINESS_MAX_ORDER_HOURS = 1192.4
OFFICIAL_TX_UTIL_RANGE = (0.0, 1.0)     # 1.2 的 B0 车铣负荷是 56%，不再用 70%—85% 当达标线
OFFICIAL_PLATE_UTIL_MIN = 0.0
OFFICIAL_SETUPS_MAX = 223               # 不高于官方 B0 的换型次数
OFFICIAL_MAKESPAN_DAY = "D31"


def workday_offsets(n: int = 31, start: date = date(2026, 11, 2)) -> tuple[int, ...]:
    """D1 起 n 个工作日相对 start 的日历天偏移。D1=2026-11-02，D31=2026-12-14。"""
    out: list[int] = []
    d = start
    while len(out) < n:
        if d.weekday() < 5:
            out.append((d - start).days)
        d += timedelta(days=1)
    return tuple(out)


WORK_DAY_IDX = workday_offsets(31)
PLAN_WORKDAYS = 31
# D31 当日 16:00。超过这个时刻的方案排在计划期内方案之后。
HORIZON_END_MIN = WORK_DAY_IDX[-1] * MINUTES_PER_DAY + 16 * 60

# ---------------------------------------------------------------- 换模（数据缺失时的兜底口径，可被 dataset.setup_matrix 覆盖）
SETUP_SAME_MOLD = 0
SETUP_DIFF_MOLD = 45

# ---------------------------------------------------------------- 预警
BOTTLENECK_EPS = 1e-9               # 瓶颈利用率比较容差

# ---------------------------------------------------------------- 服务
SERVE_HOST = "127.0.0.1"
SERVE_PORT = 8077
