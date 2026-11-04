# -*- coding: utf-8 -*-
"""F-10 迭代修正闭环（纯标准库）。

流程（对齐 dev 文档）：
    生成候选 → 代理预测（optimize.evaluate）→ 剔除越界 → 局部微调（步长减半）
          → 重新预测 → 收敛判定（连续 2 轮无新增可行解）

最多 5 轮；未收敛输出“当前最优 + 未满足项”，不伪造结果。
微调方向按违反项归因：
    转速超限 → vc 向机床上限对应速度收敛；
    主轴负载超限 → 两分区 ap/ae 向各自下限收敛（Pc ∝ ae·ap·vf）；
步长比例 alpha_r = 1 - 0.5**r（剩余距离每轮减半）。
"""
from __future__ import annotations

import math

from . import optimize


def _key(x: list[float]) -> tuple:
    return tuple(round(v, 4) for v in x)


def _repair(x: list[float], detail: dict, env: optimize.EvalEnv,
            bounds: list[tuple[float, float]], alpha: float) -> list[float]:
    """按违反项对决策变量做向约束边界的局部微调。"""
    nx = x[:]
    tool = env.tools[int(round(x[7])) % len(env.tools)]
    for v in detail.get("violations", []):
        if v.startswith("转速"):
            # n = 1000·vc/(π·D) → 目标 vc 使 n = 0.98·n_max
            vc_cap = 0.98 * env.machine["n_max_rpm"] * math.pi * tool["d_mm"] / 1000.0
            lo, hi = bounds[0]
            vc_cap = min(max(vc_cap, lo), hi)
            nx[0] = x[0] + (vc_cap - x[0]) * alpha
        elif v.startswith("主轴负载"):
            # 负载 ∝ ae·ap → 向各自下限收缩
            for i in (2, 3, 5, 6):
                lo, _ = bounds[i]
                nx[i] = x[i] + (lo - x[i]) * alpha
    # tool_idx 保持
    return nx


def run_loop(env: optimize.EvalEnv, bounds: list[tuple[float, float]],
             seeds: list[list[float]], max_rounds: int = 5,
             patience: int = 2) -> dict:
    """迭代修正闭环主函数。

    seeds: 初始候选决策向量（通常取 NSGA-II 推荐/代表点的 x）。
    返回 {converged, rounds, feasible[{x,detail}], best_unfeasible, unmet, history}
    """
    feasible: dict[tuple, dict] = {}
    pool = [list(s) for s in seeds]
    no_new = 0
    history: list[dict] = []
    best_unfeasible: dict | None = None
    converged = False
    rounds = 0

    for rnd in range(1, max_rounds + 1):
        rounds = rnd
        alpha = 1.0 - 0.5 ** rnd  # 步长减半：0.5, 0.75, 0.875, ...
        new_feasible = 0
        survivors: list[list[float]] = []
        for x in pool:
            r = optimize.evaluate(x, env)
            k = _key(x)
            if r["n_viol"] == 0:
                if k not in feasible:
                    feasible[k] = {"x": list(x), "detail": r["detail"]}
                    new_feasible += 1
            else:
                if (best_unfeasible is None
                        or r["n_viol"] < best_unfeasible["n_viol"]):
                    best_unfeasible = {"x": list(x), "n_viol": r["n_viol"],
                                       "violations": r["violations"],
                                       "detail": r["detail"]}
                survivors.append(_repair(x, r, env, bounds, alpha))
        history.append({"round": rnd, "candidates": len(pool),
                        "new_feasible": new_feasible,
                        "total_feasible": len(feasible)})
        if new_feasible == 0:
            no_new += 1
        else:
            no_new = 0
        if no_new >= patience:
            converged = True
            break
        pool = survivors
        if not pool:
            converged = True
            break

    unmet: list[str] = []
    if best_unfeasible is not None and not feasible:
        unmet = list(best_unfeasible["violations"])

    return {"converged": converged, "rounds": rounds,
            "feasible": sorted(feasible.values(),
                               key=lambda e: e["detail"]["cost_yuan"]),
            "best_unfeasible": best_unfeasible, "unmet": unmet,
            "history": history}
