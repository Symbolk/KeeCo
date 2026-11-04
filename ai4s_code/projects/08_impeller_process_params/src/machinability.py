# -*- coding: utf-8 -*-
"""F-03 可加工性分析与热力图。

指数公式（开发文档口径）：
    mi = w1·(1 - w_channel/w_ref) + w2·(θ_twist/θ_ref)
       + w3·(1 - t_min/t_ref) + w4·(κ_max/κ_ref)
输出 0–1 指数 + (流道 × 高度层) 局部间隙热力图（纯标准库 SVG 着色）。
"""
from __future__ import annotations

import math

from .features import FeatureSet
from .mesh import Mesh


def machinability_index(fs: FeatureSet, w: dict, ref: dict) -> dict:
    """计算可加工性指数与各分项。"""
    c = max(1.0 - fs.channel_min_mm / ref["channel_mm"], 0.0)
    t = min(fs.twist_deg / ref["twist_deg"], 1.5) / 1.5
    wl = max(1.0 - fs.wall_min_mm / ref["wall_mm"], 0.0)
    k = min(fs.curvature_max / ref["curvature"], 1.5) / 1.5
    parts = {"channel": c, "twist": t, "wall": wl, "curvature": k}
    mi = (w["channel"] * c + w["twist"] * t + w["wall"] * wl + w["curvature"] * k)
    return {"index": round(mi, 4), "parts": {k2: round(v, 4) for k2, v in parts.items()}}


def analyze(mesh: Mesh, fs: FeatureSet, w: dict, ref: dict,
            risk_threshold: float = 0.55) -> dict:
    """F-03 公共入口：可加工性指数 + 区域风险清单。"""
    from .features import split_blades
    hub, blades = split_blades(mesh)
    idx = machinability_index(fs, w, ref)
    field = _gap_field(blades)
    # 区域风险：间隙 < 12mm（1.2×Φ10 量级）的格子标红
    risk_cells = []
    for ch, rows in enumerate(field["gaps"]):
        for ui, row in enumerate(rows):
            for ri, v in enumerate(row):
                if math.isfinite(v) and v < 12.0:
                    risk_cells.append({"channel": ch + 1, "u_bin": ui, "r_bin": ri,
                                       "gap_mm": round(v, 2)})
    return {"index": idx["index"], "parts": idx["parts"],
            "risk": "high" if idx["index"] >= risk_threshold else "normal",
            "risk_cells": risk_cells, "field": field}


def _gap_field(blades: list[Mesh], u_bins: int = 12, r_bins: int = 6,
               r_lo: float = 30.0, r_hi: float = 150.0) -> dict:
    """相邻叶片间局部间隙场：gaps[ch][u][r] = 该流道/层/半径带的最小间隙。

    实现：对每个叶片壳顶点，找相邻叶片（+1）的最近点距离，按该顶点的
    (u 层, r 带) 归格子取最小。
    """
    n = len(blades)
    gaps = [[[math.inf for _ in range(r_bins)] for _ in range(u_bins)]
            for _ in range(n)]
    # 所有叶片顶点的 z 范围与 r 范围（用于分带）
    all_z = [p[2] for s in blades for p in s.verts]
    z0, z1 = min(all_z), max(all_z)
    for k in range(n):
        a, b = blades[k], blades[(k + 1) % n]
        # 空间哈希：b 的顶点
        cell = 32.0
        inv = 1.0 / cell
        grid: dict[tuple[int, int, int], list[int]] = {}
        for j, p in enumerate(b.verts):
            key = (int(p[0] * inv), int(p[1] * inv), int(p[2] * inv))
            grid.setdefault(key, []).append(j)
        for p in a.verts:
            kx, ky, kz = int(p[0] * inv), int(p[1] * inv), int(p[2] * inv)
            best = math.inf
            for dx in (-1, 0, 1):
                for dy in (-1, 0, 1):
                    for dz in (-1, 0, 1):
                        for j in grid.get((kx + dx, ky + dy, kz + dz), []):
                            q = b.verts[j]
                            d = math.dist(p, q)
                            if d < best:
                                best = d
            if not math.isfinite(best):
                # 邻域未命中则扩大搜索
                best = math.inf
                for dx in range(-4, 5):
                    for dy in range(-4, 5):
                        for dz in range(-4, 5):
                            for j in grid.get((kx + dx, ky + dy, kz + dz), []):
                                q = b.verts[j]
                                d = math.dist(p, q)
                                if d < best:
                                    best = d
            if not math.isfinite(best):
                continue
            ui = min(int((p[2] - z0) / (z1 - z0) * u_bins), u_bins - 1)
            rr = math.hypot(p[0], p[1])
            ri = min(max(int((rr - r_lo) / (r_hi - r_lo) * r_bins), 0), r_bins - 1)
            if best < gaps[k][ui][ri]:
                gaps[k][ui][ri] = best
    return {"gaps": gaps, "z0": z0, "z1": z1, "r_lo": r_lo, "r_hi": r_hi,
            "u_bins": u_bins, "r_bins": r_bins}


def heatmap_svg(field: dict, w_ref: float = 20.0, path=None) -> str:
    """把间隙场渲染为 SVG 热力图（行=流道，列=(u 层 × r 带) 展开）。"""
    gaps = field["gaps"]
    n = len(gaps)
    u_bins, r_bins = field["u_bins"], field["r_bins"]
    cw, chh = 14, 22
    W = u_bins * r_bins * cw + 120
    H = n * chh + 60

    def color(v: float) -> str:
        if not math.isfinite(v):
            return "#333333"
        # 间隙越小越红（难加工），越大越绿
        t = min(max(1.0 - v / w_ref, 0.0), 1.0)
        r = int(255 * t)
        g = int(200 * (1.0 - t))
        return f"#{r:02x}{g:02x}40"

    parts = [f'<svg xmlns="http://www.w3.org/2000/svg" width="{W}" height="{H}" '
             f'style="background:#111;font-family:monospace">',
             f'<text x="10" y="20" fill="#eee" font-size="13">可加工性热力图'
             f'（行=流道，列=高度层×半径带，红=狭窄难加工）</text>']
    for k in range(n):
        y = 30 + k * chh
        parts.append(f'<text x="4" y="{y + 15}" fill="#aaa" font-size="10">流道{k + 1}</text>')
        x = 60
        for ui in range(u_bins):
            for ri in range(r_bins):
                v = gaps[k][ui][ri]
                parts.append(f'<rect x="{x}" y="{y}" width="{cw - 1}" height="{chh - 2}" '
                             f'fill="{color(v)}"><title>{v:.1f}mm</title></rect>')
                x += cw
    svg = "\n".join(parts) + "\n</svg>"
    if path:
        with open(path, "w", encoding="utf-8") as f:
            f.write(svg)
    return svg
