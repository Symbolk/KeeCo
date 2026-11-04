# -*- coding: utf-8 -*-
"""切削物理与成本/时间模型（开发文档核心公式）。

n  = 1000·vc / (π·D)            [rpm]
vf = n·z·fz                     [mm/min]
MRR = ae·ap·vf                  [mm³/min]
Pc = kc·MRR / 60_000_000        [kW]     kc: N/mm²
Fc ≈ kc·ae·ap                   [N]
t  = L_total / vf + t_空程 + t_换刀
"""
from __future__ import annotations

import math


def rpm(vc: float, d: float) -> float:
    return 1000.0 * vc / (math.pi * d)


def feed_rate(n: float, z: int, fz: float) -> float:
    return n * z * fz


def mrr(ae: float, ap: float, vf: float) -> float:
    return ae * ap * vf


def power_kw(kc: float, mrr_val: float) -> float:
    return kc * mrr_val / 60_000_000.0


def force_n(kc: float, ae: float, ap: float) -> float:
    return kc * ae * ap


def cut_time_min(volume_mm3: float, ae: float, ap: float, vf: float) -> float:
    """切削时间 = 去除体积 / (ae·ap) / vf（路径长度 / 进给速度）。"""
    if ae <= 0 or ap <= 0 or vf <= 0:
        return math.inf
    return volume_mm3 / (ae * ap) / vf


def blank_volume_mm3(profile: list[list[float]], nseg: int = 1) -> float:
    """旋转体毛坯体积：剖面 (r,z) 折线绕 z 轴（圆台求和）。"""
    v = 0.0
    for i in range(len(profile) - 1):
        r1, z1 = profile[i]
        r2, z2 = profile[i + 1]
        h = abs(z2 - z1)
        if h == 0:
            continue
        v += math.pi * h / 3.0 * (r1 * r1 + r1 * r2 + r2 * r2)
    return v


def ra_um(fz: float, corner_r_mm: float) -> float:
    """理论表面粗糙度 Ra ≈ fz²/(8·r_ε)（球头/圆角刀，mm→μm）。"""
    if corner_r_mm <= 0:
        return math.inf
    return 1000.0 * fz * fz / (8.0 * corner_r_mm)


def tool_life_min(vc: float, C: float, n_exp: float) -> float:
    """泰勒刀具寿命 v·T^n = C → T = (C/v)^(1/n)。"""
    if vc <= 0:
        return 0.0
    return (C / vc) ** (1.0 / n_exp)
