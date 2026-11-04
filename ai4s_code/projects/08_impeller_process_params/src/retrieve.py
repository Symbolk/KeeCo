# -*- coding: utf-8 -*-
"""F-05 相似案例检索：特征向量余弦相似度 Top-K（纯标准库，替代 FAISS）。

向量：[叶片数, 流道宽, 扭曲角, 壁厚, 材料编码, 出口直径]
各维按量纲归一（除以对角尺度）后计算余弦相似度。
"""
from __future__ import annotations

import json
import math
from pathlib import Path

# 各维归一尺度（数量级对齐，避免大数值维度主导）
SCALE = {"blades": 12.0, "channel_min_mm": 10.0, "twist_deg": 40.0,
         "wall_min_mm": 3.0, "material": 1.0, "outlet_d_mm": 300.0}
_MATERIAL_CODE = {"AL7075-T6": 1.0, "17-4PH": 2.0, "Ti-6Al-4V": 3.0, "Inconel-718": 4.0}


def encode(feat: dict) -> list[float]:
    """特征字典 → 归一化向量。"""
    mat = feat.get("material", "")
    return [
        feat.get("blades", 0) / SCALE["blades"],
        feat.get("channel_min_mm", 0.0) / SCALE["channel_min_mm"],
        feat.get("twist_deg", 0.0) / SCALE["twist_deg"],
        feat.get("wall_min_mm", 0.0) / SCALE["wall_min_mm"],
        _MATERIAL_CODE.get(mat, 0.0),
        feat.get("outlet_d_mm", 0.0) / SCALE["outlet_d_mm"],
    ]


def cosine(a: list[float], b: list[float]) -> float:
    dot = sum(x * y for x, y in zip(a, b))
    na = math.sqrt(sum(x * x for x in a))
    nb = math.sqrt(sum(y * y for y in b))
    if na == 0 or nb == 0:
        return 0.0
    return dot / (na * nb)


def load_cases(path: str | Path) -> list[dict]:
    return json.loads(Path(path).read_text(encoding="utf-8"))["cases"]


def search(query_feat: dict, cases: list[dict], top_k: int = 5) -> list[dict]:
    """Top-K 相似案例：相似度 + 逐维差异。"""
    qv = encode(query_feat)
    out = []
    for c in cases:
        cv = encode(c["features"])
        sim = cosine(qv, cv)
        diffs = {}
        for k2 in ("blades", "channel_min_mm", "twist_deg", "wall_min_mm", "outlet_d_mm"):
            q0, c0 = query_feat.get(k2), c["features"].get(k2)
            if isinstance(q0, (int, float)) and isinstance(c0, (int, float)):
                diffs[k2] = round(q0 - c0, 3)
        diffs["material"] = "same" if query_feat.get("material") == c["features"].get("material") \
            else f"{query_feat.get('material')}→{c['features'].get('material')}"
        out.append({"case_id": c["case_id"], "similarity": round(sim, 4),
                    "diff": diffs, "case": c})
    out.sort(key=lambda x: -x["similarity"])
    return out[:top_k]
