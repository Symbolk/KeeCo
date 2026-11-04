# -*- coding: utf-8 -*-
"""F-02 几何特征提取：从三角网格真实计算叶片数、进出口直径、流道宽、
扭曲角、壁厚、根部圆角、曲率变化率、悬伸/深宽比。

算法口径（与 fixtures 生成器无关，纯网格推导）：
- 壳拆分：面片邻接并查集；体积最大壳 = 轮毂，其余 = 叶片；
- 叶片数 = 非轮毂壳数（与角度直方图峰数交叉校验）；
- 出口直径 = 叶片壳顶点最大半径 ×2；进口直径 = 叶片最高 z 层最小半径 ×2；
- 扭曲角：单壳顶点角度相对壳主方向展开，按 z 层向量平均，首末层差取各叶片中位；
- 壁厚：单壳内顶点最近异侧点距离分布（10 分位 = wall_min，中位 = wall_nom）；
  单个整体网格还要求两侧法向相对，避免把同一面上的相邻采样点当成壁厚；
- 流道宽：相邻叶片壳（按质心角排序）间最小顶点距离；
  单个整体网格改为外圆处叶片之间的周向空档弧长；
- 根部圆角：恒等式 R_f = (wall_root - wall_nom) / 2（根部 1/4 圆加厚模型）；
- 曲率变化率：叶片中线 θ(z) 数值二阶导 × 中径，取全高最大值。
"""
from __future__ import annotations

import math
from dataclasses import dataclass, field, asdict

from .mesh import Mesh


@dataclass
class FeatureSet:
    blades: int = 0
    inlet_d_mm: float = 0.0
    outlet_d_mm: float = 0.0
    channel_min_mm: float = 0.0
    twist_deg: float = 0.0
    wall_min_mm: float = 0.0
    wall_nom_mm: float = 0.0
    fillet_r_mm: float = 0.0
    curvature_max: float = 0.0     # 1/mm，中线弯曲曲率峰值
    overhang_ratio: float = 0.0    # 叶片高 / 出口半径（深宽比代理）
    z_min_mm: float = 0.0
    z_max_mm: float = 0.0
    shells: int = 0
    hub_volume_mm3: float = 0.0
    part_volume_mm3: float = 0.0
    checks: dict = field(default_factory=dict)   # 交叉校验信息

    def to_dict(self) -> dict:
        return asdict(self)


def _radius(p) -> float:
    return math.hypot(p[0], p[1])


def _angle(p) -> float:
    return math.atan2(p[1], p[0])


def _layer_groups(verts, key_tol=1e-6) -> dict[float, list]:
    """按 z 层分桶（z 值来自有限层集合，直接量化分桶）。"""
    layers: dict[float, list] = {}
    for p in verts:
        key = round(p[2] / key_tol) * key_tol
        layers.setdefault(key, []).append(p)
    return dict(sorted(layers.items()))


def _unwrap_angles(verts) -> list[float]:
    """相对壳主方向展开角度，返回 [-π, π) 连续序列。"""
    sc = sum(math.cos(_angle(p)) for p in verts)
    ss = sum(math.sin(_angle(p)) for p in verts)
    mu = math.atan2(ss, sc)
    out = []
    for p in verts:
        a = _angle(p) - mu
        while a > math.pi:
            a -= 2 * math.pi
        while a < -math.pi:
            a += 2 * math.pi
        out.append(a)
    return out


def _span(mesh: Mesh) -> float:
    """壳的最大外形尺寸，用来区分叶片和基准标记。"""
    if not mesh.verts:
        return 0.0
    xs = [p[0] for p in mesh.verts]
    ys = [p[1] for p in mesh.verts]
    zs = [p[2] for p in mesh.verts]
    return max(max(xs) - min(xs), max(ys) - min(ys), max(zs) - min(zs))


def split_blades(mesh: Mesh) -> tuple[Mesh, list[Mesh]]:
    """壳拆分并识别轮毂（体积最大壳）与叶片壳列表。供 F-02/F-03 共用。

    合成模型的叶片和轮毂是分开的水密壳。官方 STEP 离散后常常是一个整体，
    再附一个很小的基准或标记壳。小壳不能当成叶片，否则进出口直径会落在
    标记上（六个 AMI316 都曾被读成约 3 mm、1 个叶片）。主体改按周向峰值切分。
    """
    shells = mesh.split_shells()
    if len(shells) < 2:
        hub, blades = segment_open_impeller(mesh)
        hub.segmented = True  # type: ignore[attr-defined]
        return hub, blades
    vols = [abs(s.volume()) for s in shells]
    hub_idx = max(range(len(shells)), key=lambda i: vols[i])
    hub = shells[hub_idx]
    hub_d = _span(hub) or 1.0
    hub_v = vols[hub_idx] or 1.0
    blades = []
    for i, s in enumerate(shells):
        if i == hub_idx:
            continue
        if _span(s) >= 0.20 * hub_d and vols[i] >= 0.01 * hub_v:
            blades.append(s)
    if len(blades) >= 2:
        return hub, blades
    hub, blades = segment_open_impeller(hub)
    hub.segmented = True  # type: ignore[attr-defined]
    return hub, blades


def extract_features(mesh: Mesh) -> FeatureSet:
    """F-02 主入口：对解析后的网格提取全部几何特征。"""
    fs = FeatureSet()
    hub, blades = split_blades(mesh)
    one_solid = bool(getattr(hub, "segmented", False))
    fs.shells = 1 + len(blades)
    vol_hub = abs(hub.volume())
    fs.hub_volume_mm3 = vol_hub
    fs.part_volume_mm3 = vol_hub + sum(abs(s.volume()) for s in blades)
    if one_solid:
        solid_v = abs(mesh.volume())
        if solid_v > 1.0:
            fs.part_volume_mm3 = solid_v
            fs.hub_volume_mm3 = solid_v
    fs.blades = len(blades)

    # ---------------- 进出口直径（叶片壳顶点）
    blade_verts = [p for s in blades for p in s.verts]
    rs = [_radius(p) for p in blade_verts]
    zs = [p[2] for p in blade_verts]
    fs.outlet_d_mm = 2.0 * max(rs)
    fs.z_min_mm = min(zs)
    fs.z_max_mm = max(zs)
    z_top = fs.z_max_mm
    r_top = [_radius(p) for p in blade_verts if abs(p[2] - z_top) < 1e-6]
    fs.inlet_d_mm = 2.0 * min(r_top)

    # ---------------- 扭曲角（各叶片壳独立展开）
    twists = []
    for s in blades:
        unwrapped = _unwrap_angles(s.verts)
        layers = _layer_groups(s.verts)
        z_keys = list(layers.keys())
        z_to_mu: dict[float, float] = {}
        # 顶点顺序与展开序列一致，逐层向量平均
        layer_pts: dict[float, list[int]] = {}
        for idx, p in enumerate(s.verts):
            key = round(p[2] / 1e-6) * 1e-6
            layer_pts.setdefault(key, []).append(idx)
        for key, ids in layer_pts.items():
            sc = sum(math.cos(unwrapped[i]) for i in ids)
            ss = sum(math.sin(unwrapped[i]) for i in ids)
            z_to_mu[key] = math.atan2(ss, sc)
        ks = sorted(z_to_mu)
        twists.append(z_to_mu[ks[-1]] - z_to_mu[ks[0]])
    fs.twist_deg = math.degrees(_median(twists))

    # ---------------- 壁厚（壳内最近异侧点距离）
    wall_samples: list[float] = []
    root_wall: list[float] = []
    for s in blades:
        dists = _shell_min_dists(s, eps=1.5 if one_solid else 0.3, oppose=one_solid)
        wall_samples.extend(dists)
        z0 = min(p[2] for p in s.verts)
        root_ids = [i for i, p in enumerate(s.verts) if abs(p[2] - z0) < 1e-6]
        root_wall.extend(dists[i] for i in root_ids)
    fs.wall_min_mm = _percentile(wall_samples, 0.10)
    fs.wall_nom_mm = _median(wall_samples)
    fs.fillet_r_mm = max((_median(root_wall) - fs.wall_nom_mm) / 2.0, 0.0)

    # ---------------- 流道宽
    if one_solid:
        fs.channel_min_mm = _tip_channel(mesh)
    else:
        order = sorted(range(len(blades)),
                       key=lambda i: math.atan2(
                           sum(p[1] for p in blades[i].verts), sum(p[0] for p in blades[i].verts)))
        gaps = []
        for k in range(len(order)):
            a = blades[order[k]]
            b = blades[order[(k + 1) % len(order)]]
            d = b.nearest_dist(a.verts, cell=4.0 * 8.0)
            gaps.append(d)
        fs.channel_min_mm = min(gaps)

    # ---------------- 曲率变化率（中线二阶导 × 中径）
    kappas = []
    r_mid = 0.5 * (0.5 * fs.inlet_d_mm + 0.5 * fs.outlet_d_mm)
    for s in blades:
        unwrapped = _unwrap_angles(s.verts)
        layer_pts: dict[float, list[int]] = {}
        for idx, p in enumerate(s.verts):
            key = round(p[2] / 1e-6) * 1e-6
            layer_pts.setdefault(key, []).append(idx)
        ks = sorted(layer_pts)
        mus = []
        for key in ks:
            ids = layer_pts[key]
            sc = sum(math.cos(unwrapped[i]) for i in ids)
            ss = sum(math.sin(unwrapped[i]) for i in ids)
            mus.append(math.atan2(ss, sc))
        # 非均匀网格二阶差分
        for j in range(1, len(ks) - 1):
            h1 = ks[j] - ks[j - 1]
            h2 = ks[j + 1] - ks[j]
            d2 = 2.0 * ((mus[j + 1] - mus[j]) / h2 - (mus[j] - mus[j - 1]) / h1) / (h1 + h2)
            kappas.append(abs(d2) * r_mid)
    fs.curvature_max = max(kappas) if kappas else 0.0

    # ---------------- 悬伸/深宽比
    z_span = max(zs) - min(p[2] for p in blade_verts)
    fs.overhang_ratio = z_span / (0.5 * fs.outlet_d_mm)

    # ---------------- 交叉校验：角度直方图峰数 vs 壳数
    mid_z = 0.5 * (max(zs) + min(p[2] for p in blade_verts))
    band = [p for p in blade_verts if abs(p[2] - mid_z) < 0.15 * z_span]
    hist = [0] * 72
    for p in band:
        hist[int((_angle(p) % (2 * math.pi)) / (2 * math.pi) * 72)] += 1
    thr = max(hist) * 0.2
    peaks = sum(1 for k in range(72)
                if hist[k] >= thr and hist[(k - 1) % 72] < thr)
    fs.checks = {"angle_hist_peaks": peaks,
                 "blade_shells": fs.blades,
                 "peaks_match_shells": peaks == fs.blades}
    return fs


def segment_open_impeller(mesh: Mesh) -> tuple[Mesh, list[Mesh]]:
    """把单个回转实体按周向峰值分成轮毂和叶片。要求网格已经把回转轴对齐到 Z。"""
    if not mesh.verts or not mesh.tris:
        raise ValueError("空网格，无法区分轮毂与叶片")
    rs = [math.hypot(p[0], p[1]) for p in mesh.verts]
    rmax = max(rs) or 1.0
    r_cut = 0.42 * rmax
    bins = 180
    hist = [0] * bins
    for p, r in zip(mesh.verts, rs):
        if r < r_cut:
            continue
        ang = math.atan2(p[1], p[0]) % (2.0 * math.pi)
        hist[int(ang / (2.0 * math.pi) * bins) % bins] += 1
    smooth = [sum(hist[(i + k - 2) % bins] for k in range(5)) / 5.0 for i in range(bins)]
    peak_level = max(smooth) * 0.25 if smooth else 0.0
    peaks: list[int] = []
    min_sep = 4
    for i in range(bins):
        if smooth[i] < peak_level:
            continue
        if smooth[i] < smooth[(i - 1) % bins] or smooth[i] < smooth[(i + 1) % bins]:
            continue
        if peaks and min(i - peaks[-1], bins - (i - peaks[-1])) < min_sep:
            if smooth[i] > smooth[peaks[-1]]:
                peaks[-1] = i
            continue
        peaks.append(i)
    if len(peaks) >= 2 and min(peaks[0] + bins - peaks[-1], peaks[-1] - peaks[0]) < min_sep:
        if smooth[peaks[0]] >= smooth[peaks[-1]]:
            peaks.pop()
        else:
            peaks.pop(0)
    if len(peaks) < 2:
        raise ValueError(f"单实体上周向只找到 {len(peaks)} 个峰值，无法区分叶片")

    def sector(p: tuple[float, float, float]) -> int:
        ang = math.atan2(p[1], p[0]) % (2.0 * math.pi)
        b = int(ang / (2.0 * math.pi) * bins) % bins
        best, gap = peaks[0], bins
        for pk in peaks:
            d = min(abs(b - pk), bins - abs(b - pk))
            if d < gap:
                best, gap = pk, d
        return best

    groups: dict[int | None, list[tuple[int, int, int]]] = {pk: [] for pk in peaks}
    groups[None] = []
    for t in mesh.tris:
        c = tuple(sum(mesh.verts[i][k] for i in t) / 3.0 for k in range(3))
        if math.hypot(c[0], c[1]) < r_cut:
            groups[None].append(t)
        else:
            groups[sector(c)].append(t)
    hub = _submesh(mesh, groups[None] or mesh.tris)
    blades = [_submesh(mesh, groups[pk]) for pk in peaks if groups[pk]]
    if len(blades) < 2:
        raise ValueError("叶片分区后不足两片，无法计算流道")
    return hub, blades


def _submesh(mesh: Mesh, tris: list[tuple[int, int, int]]) -> Mesh:
    remap: dict[int, int] = {}
    verts: list[tuple[float, float, float]] = []
    out: list[tuple[int, int, int]] = []
    for t in tris:
        tri: list[int] = []
        for v in t:
            if v not in remap:
                remap[v] = len(verts)
                verts.append(mesh.verts[v])
            tri.append(remap[v])
        out.append((tri[0], tri[1], tri[2]))
    return Mesh(verts, out)


def _shell_min_dists(shell: Mesh, eps: float = 0.3, oppose: bool = False) -> list[float]:
    """壳内每顶点到「异侧」最近点的距离（≈ 局部壁厚）。

    薄板两侧面的配对点同 (r, z)（dr=0、dz=0，连线纯周向）；同侧相邻
    网格点 dr≥13mm 或 dz≥1mm。用绝对判据 |dr| ≤ eps 且 |dz| ≤ eps
    锁定同层异侧配对点。整体细网格上同侧采样点也会落进这个范围，
    因此 oppose 时还要求两侧法向相对，配不上的点不记入分布。
    """
    n = len(shell.verts)
    out = [0.0] * n
    vs = shell.verts
    rs = [math.hypot(p[0], p[1]) for p in vs]
    normals = _vertex_normals(shell) if oppose else None
    for i in range(n):
        xi, yi, zi = vs[i]
        ri = rs[i]
        best = math.inf
        for j in range(n):
            if i == j:
                continue
            if abs(rs[j] - ri) > eps or abs(vs[j][2] - zi) > eps:
                continue
            if normals is not None:
                ni, nj = normals[i], normals[j]
                if ni[0] * nj[0] + ni[1] * nj[1] + ni[2] * nj[2] > -0.2:
                    continue
            dx = vs[j][0] - xi
            dy = vs[j][1] - yi
            dz = vs[j][2] - zi
            d2 = dx * dx + dy * dy + dz * dz
            if 0.0 < d2 < best:
                best = d2
        if math.isfinite(best):
            out[i] = math.sqrt(best)
        elif oppose:
            out[i] = math.nan
        else:
            out[i] = 0.0
    return out


def _vertex_normals(shell: Mesh) -> list[tuple[float, float, float]]:
    acc = [[0.0, 0.0, 0.0] for _ in shell.verts]
    for t in shell.tris:
        a, b, c = (shell.verts[i] for i in t)
        ux, uy, uz = b[0] - a[0], b[1] - a[1], b[2] - a[2]
        vx, vy, vz = c[0] - a[0], c[1] - a[1], c[2] - a[2]
        cr = (uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx)
        for i in t:
            acc[i][0] += cr[0]
            acc[i][1] += cr[1]
            acc[i][2] += cr[2]
    out: list[tuple[float, float, float]] = []
    for v in acc:
        n = math.sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]) or 1.0
        out.append((v[0] / n, v[1] / n, v[2] / n))
    return out


def _tip_channel(mesh: Mesh) -> float:
    """外圆 88% 半径处，叶片之间周向空档的最小弧长。不足 3 个角度箱的空档是采样缝。"""
    if not mesh.verts:
        return 0.0
    rs = [math.hypot(p[0], p[1]) for p in mesh.verts]
    rmax = max(rs) or 1.0
    rad = 0.88 * rmax
    bins = 360
    hist = [0] * bins
    for p, r in zip(mesh.verts, rs):
        if r < rad:
            continue
        ang = math.atan2(p[1], p[0]) % (2.0 * math.pi)
        hist[int(ang / (2.0 * math.pi) * bins) % bins] += 1
    if not any(hist):
        return 0.0
    sm = [sum(hist[(i + k - 3) % bins] for k in range(7)) / 7.0 for i in range(bins)]
    thr = max(sm) * 0.4
    if not any(v >= thr for v in sm):
        return 0.0
    start = next(i for i, v in enumerate(sm) if v >= thr)
    seq = sm[start:] + sm[:start]
    gaps: list[int] = []
    run = 0
    for v in seq:
        if v < thr:
            run += 1
        elif run:
            gaps.append(run)
            run = 0
    if run:
        gaps.append(run)
    wide = [g for g in gaps if g >= 3]
    if not wide:
        return 0.0
    return min(wide) / bins * 2.0 * math.pi * rad


def _median(xs: list[float]) -> float:
    s = sorted(x for x in xs if math.isfinite(x))
    if not s:
        return 0.0
    n = len(s)
    return s[n // 2] if n % 2 else 0.5 * (s[n // 2 - 1] + s[n // 2])


def _percentile(xs: list[float], q: float) -> float:
    s = sorted(x for x in xs if math.isfinite(x))
    if not s:
        return 0.0
    k = min(max(int(q * (len(s) - 1)), 0), len(s) - 1)
    return s[k]
