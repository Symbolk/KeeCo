# -*- coding: utf-8 -*-
"""图纸尺寸对照。特征提取不读取图纸；本模块只在提取完成之后计算正确率。

一项判对的容差与 eval 的几何容差相同。正确率是判对项数除以图纸给出的项数。
没有图纸时不要把别的零件的正确率填到这个零件上。
"""
from __future__ import annotations

KEYS = (
    "blades", "inlet_d_mm", "outlet_d_mm", "channel_min_mm",
    "wall_min_mm", "twist_deg", "fillet_r_mm",
)

_REL = {
    "inlet_d_mm": "diameter_rel",
    "outlet_d_mm": "diameter_rel",
    "channel_min_mm": "channel_rel",
    "wall_min_mm": "wall_rel",
    "fillet_r_mm": "fillet_rel",
}


def compare(features: dict, drawing: dict) -> dict:
    items_spec = drawing["items"]
    tol = drawing["tol"]
    rows = []
    for key in KEYS:
        if key not in items_spec:
            continue
        actual = features.get(key)
        expect = items_spec[key]
        ok, err = _match(key, actual, expect, tol)
        rows.append({"item": key, "actual": actual, "expected": expect,
                     "pass": ok, "error": err})
    n = len(rows)
    hits = sum(1 for r in rows if r["pass"])
    rate = hits / n if n else 0.0
    minimum = float(drawing.get("min_rate", 0.90))
    return {"rate": round(rate, 4), "hits": hits, "n": n,
            "pass": n > 0 and rate + 1e-12 >= minimum, "min_rate": minimum,
            "items": rows}


def _match(key: str, actual, expect, tol: dict) -> tuple[bool, float | None]:
    if actual is None:
        return False, None
    if key == "blades":
        return int(actual) == int(expect), abs(int(actual) - int(expect))
    if key == "twist_deg":
        err = abs(float(actual) - float(expect))
        return err <= float(tol["twist_deg"]), round(err, 4)
    rel = float(tol[_REL[key]])
    denom = abs(float(expect))
    err = abs(float(actual) - float(expect))
    if denom < 1e-12:
        return err <= rel, round(err, 4)
    return err / denom <= rel, round(err / denom, 4)
