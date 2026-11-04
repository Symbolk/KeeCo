# -*- coding: utf-8 -*-
"""F-09 代理模型：解析式基线 + 对数线性校正（最小二乘，纯标准库）。

每个输出量 y ∈ {Fc, Pc, T, Ra, 刀具寿命}：
    y = y0 · exp(Σ βᵢ·xᵢ)，x = [1, ln(vc/55), ln(fz/0.1), ln(ap/10), ln(ae/3)]
y0 为文档兜底解析式（kc·ae·ap / kc·MRR / 经验幂律 / fz²/(8·r_ε) / 泰勒公式）。
训练数据 = 历史记录+仿真样本（fixtures 合成）；留出集最大相对偏差 ≥10% 的输出
自动降级为纯解析式并在报告中标注（dev 文档口径）。
"""
from __future__ import annotations

import math
import random

from . import physics

OUTPUTS = ["Fc_N", "Pc_kW", "T_C", "Ra_um", "tool_life_min"]

_TAYLOR = {"AL7075-T6": (420.0, 3.5), "17-4PH": (180.0, 5.0)}


def analytic_baseline(material: dict, tool: dict, vc: float, fz: float,
                      ap: float, ae: float) -> dict:
    """解析式基线 y0（文档兜底公式）。"""
    kc = material["kc_mpa"]
    d = tool["d_mm"]
    z = tool["flutes"]
    n = physics.rpm(vc, d)
    vf = physics.feed_rate(n, z, fz)
    mrr = physics.mrr(ae, ap, vf)
    C, ne = _TAYLOR.get(material["material_id"],
                        (material.get("taylor", {}).get("C", 200.0),
                         material.get("taylor", {}).get("n", 4.5)))
    return {"Fc_N": physics.force_n(kc, ae, ap),
            "Pc_kW": physics.power_kw(kc, mrr),
            "T_C": 120.0 * (vc / 55.0) ** 0.45 * (fz / 0.10) ** 0.20 * (ae / 4.0) ** 0.10,
            "Ra_um": physics.ra_um(fz, tool.get("corner_r_mm", d / 2.0)),
            "tool_life_min": physics.tool_life_min(vc, C, ne)}


def _features(vc: float, fz: float, ap: float, ae: float) -> list[float]:
    return [1.0, math.log(vc / 55.0), math.log(fz / 0.10),
            math.log(ap / 10.0), math.log(ae / 3.0)]


def _solve_linear(A: list[list[float]], b: list[float]) -> list[float]:
    """高斯消元解线性方程组（正规方程用）。"""
    n = len(A)
    M = [row[:] + [b[i]] for i, row in enumerate(A)]
    for col in range(n):
        piv = max(range(col, n), key=lambda r: abs(M[r][col]))
        if abs(M[piv][col]) < 1e-12:
            M[piv][col] = 1e-12
        M[col], M[piv] = M[piv], M[col]
        for r in range(n):
            if r != col and abs(M[r][col]) > 0:
                f = M[r][col] / M[col][col]
                for c in range(col, n + 1):
                    M[r][c] -= f * M[col][c]
    return [M[i][n] / M[i][i] for i in range(n)]


def _fit(X: list[list[float]], y: list[float]) -> list[float]:
    """最小二乘 β = (XᵀX)⁻¹Xᵀy（正规方程 + 高斯消元）。"""
    k = len(X[0])
    A = [[0.0] * k for _ in range(k)]
    b = [0.0] * k
    for xi, yi in zip(X, y):
        for a in range(k):
            b[a] += xi[a] * yi
            for c in range(k):
                A[a][c] += xi[a] * xi[c]
    for a in range(k):  # 岭正则化防奇异
        A[a][a] += 1e-8
    return _solve_linear(A, b)


class Surrogate:
    """按材料分组的校正模型集合。"""

    def __init__(self) -> None:
        self.models: dict[str, dict[str, list[float]]] = {}
        self.degraded: dict[str, dict[str, bool]] = {}
        self.dev_report: dict[str, dict[str, float]] = {}
        self.trained_on: int = 0

    # ------------------------------------------------------------ 训练
    def train(self, samples: list[dict], material: dict, tool_by_d: dict,
              holdout: float = 0.2, max_dev: float = 0.10,
              seed: int = 20261023) -> dict:
        """对单一材料训练/验证。返回 {output: max_rel_dev}。"""
        mid = material["material_id"]
        rng = random.Random(seed)
        rows = [s for s in samples if s["material"] == mid]
        rng.shuffle(rows)
        cut = int(len(rows) * (1.0 - holdout))
        train, test = rows[:cut], rows[cut:]
        self.trained_on = len(train)
        self.models.setdefault(mid, {})
        self.degraded.setdefault(mid, {})
        report = {}
        for out in OUTPUTS:
            X, y = [], []
            for s in train:
                tool = tool_by_d[s["D"]]
                y0 = analytic_baseline(material, tool, s["vc"], s["fz"], s["ap"], s["ae"])[out]
                if y0 <= 0 or s[out] <= 0:
                    continue
                X.append(_features(s["vc"], s["fz"], s["ap"], s["ae"]))
                y.append(math.log(s[out] / y0))
            beta = _fit(X, y)
            # 留出集验证
            observed_max = 0.0
            for s in test:
                tool = tool_by_d[s["D"]]
                y0 = analytic_baseline(material, tool, s["vc"], s["fz"], s["ap"], s["ae"])[out]
                pred = y0 * math.exp(sum(b * x for b, x in zip(beta, _features(
                    s["vc"], s["fz"], s["ap"], s["ae"]))))
                if s[out] > 0:
                    observed_max = max(observed_max, abs(pred - s[out]) / s[out])
            report[out] = round(observed_max, 4)
            if observed_max >= max_dev:
                beta = None  # 降级
            self.models[mid][out] = beta
            self.degraded[mid][out] = beta is None
        self.dev_report[mid] = report
        return report

    # ------------------------------------------------------------ 推理
    def predict(self, material: dict, tool: dict, vc: float, fz: float,
                ap: float, ae: float) -> dict:
        mid = material["material_id"]
        base = analytic_baseline(material, tool, vc, fz, ap, ae)
        out = {}
        for key in OUTPUTS:
            beta = self.models.get(mid, {}).get(key)
            if beta is None:
                out[key] = base[key]
            else:
                x = _features(vc, fz, ap, ae)
                out[key] = base[key] * math.exp(sum(b * xv for b, xv in zip(beta, x)))
        out["degraded"] = {k: self.degraded.get(mid, {}).get(k, True) for k in OUTPUTS}
        return out
