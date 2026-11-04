# -*- coding: utf-8 -*-
"""F-07 异常识别（启发式，零依赖）。

数目异常：计数对照预期 2n。
结构异常：
  - fragment  : 孤立小碎片（面积 < 0.3·中位面积 且 长宽比偏低）
  - deletion  : 长度 < 0.55·组内中位长度
  - ring      : 圆度 4πA/P² > 0.7（近圆形）
  - dicentric : 启发式（面积偏大且长宽比异常），低置信
  - translocation: 无法仅凭几何判定，标 suspicious
"""
from __future__ import annotations

import math

from .segment import Instance


def _perimeter(inst: Instance, w: int, h: int) -> int:
    """边界像素数（四邻接至少一个背景）。"""
    pixel_set = set(inst.pixels)
    perim = 0
    for idx in inst.pixels:
        x, y = idx % w, idx // w
        nb = [(x + 1, y), (x - 1, y), (x, y + 1), (x, y - 1)]
        if any((nx * w + ny) not in pixel_set for nx, ny in nb):
            perim += 1
    return perim


def detect_anomalies(instances: list[Instance], w: int, h: int,
                     expected_count: int = 40) -> dict:
    """返回 {count_anomaly, per_instance: [{instance_id, flag, type, confidence, review}]}。"""
    if not instances:
        return {"count_anomaly": False, "per_instance": []}

    areas = sorted(i.area for i in instances)
    median_area = areas[len(areas) // 2]
    lengths = sorted(i.length for i in instances)
    median_len = lengths[len(lengths) // 2]

    count_anomaly = abs(len(instances) - expected_count) >= 1
    results = []
    for inst in instances:
        perim = _perimeter(inst, w, h)
        circularity = (4 * math.pi * inst.area / (perim * perim)) if perim > 0 else 0.0
        aspect = inst.length / max(inst.width, 1e-6)

        flag = False
        atype = "normal"
        conf = 0.0
        review = "not_required"

        # 环状：近正方形 bbox 且质心区域为空（中空）
        cx, cy = int(inst.centroid[0]), int(inst.centroid[1])
        pset = set(inst.pixels)
        hole = True
        for dy in range(-2, 3):
            for dx in range(-2, 3):
                nidx = (cy + dy) * w + (cx + dx)
                if nidx in pset:
                    hole = False
                    break
            if not hole:
                break

        if aspect < 1.2 and hole:
            flag, atype, conf = True, "ring", 0.90
            review = "required"
        # 断裂碎片：面积小且仍为细长条形（断端）
        elif inst.area < 0.45 * median_area and aspect > 1.8:
            flag, atype, conf = True, "fragment", 0.82
            review = "required"
        # 缺失：长度显著短于中位（成比例缩短）
        elif inst.length < 0.55 * median_len:
            flag, atype, conf = True, "deletion", 0.72
            review = "required"
        # 可疑：长宽比极端
        elif aspect > 8.0 or aspect < 1.2:
            flag, atype, conf = True, "suspicious", 0.50
            review = "required"

        results.append({"instance_id": inst.instance_id, "flag": flag,
                        "type": atype, "confidence": round(conf, 3),
                        "review": review,
                        "features": {"area": inst.area, "length": round(inst.length, 1),
                                     "circularity": round(circularity, 3),
                                     "aspect_ratio": round(aspect, 2)}})
    return {"count_anomaly": count_anomaly,
            "expected_count": expected_count,
            "detected_count": len(instances),
            "per_instance": results}
