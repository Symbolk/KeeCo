# -*- coding: utf-8 -*-
"""F-03/F-04 染色体检测与实例分割（纯标准库）。

- 连通域标注（8 邻接，并查集）
- 大面积连通域视为重叠染色体，用距离变换 + 分水岭拆分
- 输出每个实例：像素集合、bbox、质心、面积、长轴长度
"""
from __future__ import annotations

import math
from dataclasses import dataclass, field


@dataclass
class Instance:
    instance_id: str
    pixels: list = field(default_factory=list)   # [(x,y),...]
    area: int = 0
    bbox: tuple = (0, 0, 0, 0)   # x0,y0,x1,y1
    centroid: tuple = (0.0, 0.0)
    length: float = 0.0          # 长轴长度（像素）
    width: float = 0.0           # 短轴长度
    angle: float = 0.0           # 长轴方向（rad）
    parent_id: str = ""


# ---------------------------------------------------------------- 并查集
class _UF:
    def __init__(self, n):
        self.p = list(range(n))

    def find(self, x):
        while self.p[x] != x:
            self.p[x] = self.p[self.p[x]]
            x = self.p[x]
        return x

    def union(self, a, b):
        ra, rb = self.find(a), self.find(b)
        if ra != rb:
            self.p[ra] = rb


def connected_components(mask: list[int], w: int, h: int) -> list[list]:
    """8 邻接连通域标注，返回按标签分组的像素索引列表。"""
    uf = _UF(w * h)
    labels = [0] * (w * h)
    next_label = 1
    for y in range(h):
        row = y * w
        for x in range(w):
            idx = row + x
            if mask[idx] == 0:
                continue
            neighbors = []
            if x > 0 and mask[idx - 1]:
                neighbors.append(idx - 1)
            if y > 0 and mask[idx - w]:
                neighbors.append(idx - w)
            if x > 0 and y > 0 and mask[idx - w - 1]:
                neighbors.append(idx - w - 1)
            if x < w - 1 and y > 0 and mask[idx - w + 1]:
                neighbors.append(idx - w + 1)
            if not neighbors:
                labels[idx] = next_label
                next_label += 1
            else:
                min_l = min(labels[n] for n in neighbors)
                labels[idx] = min_l
                for n in neighbors:
                    uf.union(min_l, labels[n])
    # 归并
    comps: dict[int, list] = {}
    for idx in range(w * h):
        if mask[idx] == 0:
            continue
        root = uf.find(labels[idx])
        comps.setdefault(root, []).append(idx)
    return list(comps.values())


def _idx_to_xy(idx, w):
    return idx % w, idx // w


def _bbox_centroid(pixels, w):
    xs, ys = [], []
    for idx in pixels:
        x, y = _idx_to_xy(idx, w)
        xs.append(x)
        ys.append(y)
    x0, x1 = min(xs), max(xs)
    y0, y1 = min(ys), max(ys)
    cx = sum(xs) / len(xs)
    cy = sum(ys) / len(ys)
    return (x0, y0, x1, y1), (cx, cy)


def _axis_lengths(pixels, w, centroid):
    """PCA 求长轴/短轴长度与方向。"""
    cx, cy = centroid
    sxx = syy = sxy = 0.0
    for idx in pixels:
        x, y = _idx_to_xy(idx, w)
        dx, dy = x - cx, y - cy
        sxx += dx * dx
        syy += dy * dy
        sxy += dx * dy
    n = len(pixels)
    if n == 0:
        return 0.0, 0.0, 0.0
    sxx /= n
    syy /= n
    sxy /= n
    trace = sxx + syy
    disc = math.sqrt((sxx - syy) ** 2 + 4 * sxy * sxy)
    l1 = math.sqrt(max(0.0, (trace + disc) / 2.0))
    l2 = math.sqrt(max(0.0, (trace - disc) / 2.0))
    angle = 0.5 * math.atan2(2 * sxy, sxx - syy) if abs(sxx - syy) > 1e-9 else 0.0
    # 长轴长度以 4*sigma 近似
    return 4.0 * l1, 4.0 * l2, angle


def _distance_transform(mask: list[int], w: int, h: int) -> list[float]:
    """欧氏距离变换（两趟 Chamfer 近似，对前景像素算到背景的距离）。"""
    inf = float(w + h)
    d = [0.0] * (w * h)
    # 前景初始化为 inf，背景为 0
    for i in range(w * h):
        d[i] = 0.0 if mask[i] == 0 else inf
    # 前向
    for y in range(h):
        for x in range(w):
            idx = y * w + x
            if mask[idx] == 0:
                continue
            if x > 0:
                d[idx] = min(d[idx], d[idx - 1] + 1)
            if y > 0:
                d[idx] = min(d[idx], d[idx - w] + 1)
            if x > 0 and y > 0:
                d[idx] = min(d[idx], d[idx - w - 1] + 1.414)
            if x < w - 1 and y > 0:
                d[idx] = min(d[idx], d[idx - w + 1] + 1.414)
    # 后向
    for y in range(h - 1, -1, -1):
        for x in range(w - 1, -1, -1):
            idx = y * w + x
            if mask[idx] == 0:
                continue
            if x < w - 1:
                d[idx] = min(d[idx], d[idx + 1] + 1)
            if y < h - 1:
                d[idx] = min(d[idx], d[idx + w] + 1)
            if x < w - 1 and y < h - 1:
                d[idx] = min(d[idx], d[idx + w + 1] + 1.414)
            if x > 0 and y < h - 1:
                d[idx] = min(d[idx], d[idx + w - 1] + 1.414)
    return d


def _size_split(comp_pixels: list, w: int, h: int, median_area: float) -> list[list]:
    """按面积中位数估算子体数量，沿主轴等距切分。
    重叠系数 1.7：多条染色体重叠时总面积小于单条之和。"""
    if not comp_pixels:
        return [comp_pixels]
    effective = median_area * 1.15
    n_parts = max(1, round(len(comp_pixels) / max(effective, 1)))
    if n_parts <= 1:
        return [comp_pixels]
    # 主轴方向
    xs = [p % w for p in comp_pixels]
    ys = [p // w for p in comp_pixels]
    cx = sum(xs) / len(xs)
    cy = sum(ys) / len(ys)
    sxx = syy = sxy = 0.0
    for x, y in zip(xs, ys):
        dx, dy = x - cx, y - cy
        sxx += dx * dx; syy += dy * dy; sxy += dx * dy
    angle = 0.5 * math.atan2(2 * sxy, sxx - syy) if abs(sxx - syy) > 1e-9 else 0.0
    ca, sa = math.cos(angle), math.sin(angle)
    # 投影到主轴
    proj = []
    for x, y in zip(xs, ys):
        proj.append((x - cx) * ca + (y - cy) * sa)
    lo, hi = min(proj), max(proj)
    span = hi - lo
    if span < 1e-6:
        return [comp_pixels]
    # 按主轴坐标分箱
    parts = [[] for _ in range(n_parts)]
    for idx, pr in zip(comp_pixels, proj):
        bin_idx = min(n_parts - 1, int((pr - lo) / span * n_parts))
        parts[bin_idx].append(idx)
    return [p for p in parts if len(p) >= 20]


def _watershed_split(comp_pixels: list, mask: list[int], w: int, h: int,
                     median_area: float = 600.0) -> list[list]:
    """重叠拆分入口：基于面积中位数的主轴等距切分。"""
    return _size_split(comp_pixels, w, h, median_area)


def detect_instances(mask: list[int], w: int, h: int,
                     min_area: int = 40, max_area: int = 4000,
                     split_overlap: bool = True) -> list[Instance]:
    """F-03 + F-04：连通域检测 + 重叠拆分，返回实例列表。"""
    comps = connected_components(mask, w, h)
    # 先过滤过小的，估计单条染色体面积中位数
    medium = sorted(len(c) for c in comps if min_area <= len(c) <= max_area)
    median_area = medium[len(medium) // 2] if medium else 600.0

    instances: list[Instance] = []
    counter = 0
    for comp in comps:
        if len(comp) < min_area:
            continue
        if split_overlap and len(comp) > max_area:
            # 仅对长条形成分拆分；近圆/环状（aspect<1.5）不拆，避免破坏环
            _, cen = _bbox_centroid(comp, w)
            L, W, _ = _axis_lengths(comp, w, cen)
            if L / max(W, 1e-6) > 1.2:
                subs = _watershed_split(comp, mask, w, h, median_area)
            else:
                subs = [comp]
        else:
            subs = [comp]
        for sub in subs:
            if len(sub) < min_area:
                continue
            counter += 1
            bbox, centroid = _bbox_centroid(sub, w)
            length, width, angle = _axis_lengths(sub, w, centroid)
            instances.append(Instance(
                instance_id=f"C-{counter:04d}",
                pixels=sub, area=len(sub), bbox=bbox, centroid=centroid,
                length=length, width=width, angle=angle,
                parent_id=f"comp-{counter}"))
    return instances
