# -*- coding: utf-8 -*-
"""F-08 估值测算与区间。

纯 Python 确定性计算，禁止 LLM 算数。
市净率法：股权价值 = 账面净资产 × 加权有效市净率 × (1-DLOM) × (1+DLOC) + 非经营性净资产。
乘数作用在全部账面净资产上。这是官方数据包上与历史底稿差异最小的口径。
区间由各可比公司单独测算后的 P25/中位/P75 形成，而非人为拍定的 ±%。
"""
import config


def _q(values, q):
    vals = sorted(v for v in values if v is not None)
    if not vals:
        return None
    if len(vals) == 1:
        return vals[0]
    pos = (len(vals) - 1) * q
    lo = int(pos)
    hi = min(lo + 1, len(vals) - 1)
    frac = pos - lo
    return vals[lo] * (1 - frac) + vals[hi] * frac


def _method_values(name, base, comps, dlom, dloc, non_op):
    vals = []
    detail = []
    for c in comps:
        m = c.get(name)
        if m is None or not base:
            continue
        v = base * m * c.get("correction", 1.0) * (1 - dlom) * (1 + dloc) + non_op
        vals.append(v)
        detail.append({"name": c["name"], "multiple": round(m, 6),
                       "correction": c.get("correction"), "value": round(v, 2)})
    return vals, detail


def run_valuation(fd, mult, adj, included_count):
    latest = fd.periods[0] if fd.periods else None
    # equity 已在 mapping 中统一为“归属于母公司权益”（缺失时退化为权益合计）
    book_equity = fd.get("equity", latest)
    minority = fd.get("minority_equity", latest) or 0.0
    np_ = fd.get("net_profit", latest)
    rev = fd.get("revenue", latest)
    dlom = adj["dlom"]
    dloc = adj["dloc"]
    non_op = adj["non_operating"] or 0.0
    corr = mult["correction"]["overall"]
    comps = mult.get("valuation_candidates") or mult["candidates"]

    methods = []
    defs = [
        ("PB", book_equity, "净资产（归母口径）"),
        ("PE", np_, "净利润"),
        ("PS", rev, "营业收入"),
        ("EV_EBITDA", None, "EBITDA（资料未披露折旧摊销，暂不可用）"),
    ]
    for name, base, base_desc in defs:
        weight = config.METHOD_WEIGHTS.get(name, 0.0)
        agg = (mult.get("by_multiple") or {}).get(name) or {}
        if name == "EV_EBITDA" or weight <= 0:
            methods.append({"name": name, "weight": weight, "available": False,
                            "reason": base_desc if name == "EV_EBITDA" else "方法权重为 0",
                            "low": None, "mid": None, "high": None})
            continue
        if base is None or base == 0 or agg.get("median") is None \
                or agg.get("weighted_adj") is None:
            methods.append({"name": name, "weight": weight, "available": False,
                            "reason": "缺少分母或可比乘数不可计算", "low": None, "mid": None, "high": None})
            continue
        if name == "PE" and np_ <= 0:
            methods.append({"name": name, "weight": weight, "available": False,
                            "reason": "标的亏损，PE 法不适用", "low": None, "mid": None, "high": None})
            continue
        vals, detail = _method_values(name, base, comps, dlom, dloc, non_op)
        if not vals:
            methods.append({"name": name, "weight": weight, "available": False,
                            "reason": "可比公司乘数缺失", "low": None, "mid": None, "high": None})
            continue
        point = base * agg["weighted_adj"] * (1 - dlom) * (1 + dloc) + non_op
        methods.append({
            "name": name, "weight": weight, "available": True,
            "low": round(_q(vals, config.RANGE_LOW_Q), 2),
            "mid": round(point, 2),
            "high": round(_q(vals, config.RANGE_HIGH_Q), 2),
            "base": round(base, 2), "base_desc": base_desc,
            "multiple_median": agg.get("median"),
            "multiple_weighted_adj": agg.get("weighted_adj"),
            "correction": corr,
            "detail": detail,
            "formula": "%s × 加权有效%s乘数%.6f（逐家乘数×修正后加权）× (1-DLOM%.2f%%) × (1+DLOC%.2f%%) + 非经营净资产%.2f"
                       % (base_desc, name, agg["weighted_adj"], dlom * 100, dloc * 100, non_op),
        })

    avail = [m for m in methods if m["available"] and m["weight"] > 0]
    total_w = sum(m["weight"] for m in avail)
    conclusion_status = "初步结论"
    note = ""
    if included_count < config.MIN_COMPARABLES or not avail:
        conclusion_status = "数据不足"
        note = "可比公司少于 %d 家或乘数不可计算，市场法结论不成立，仅列账面参考值" % config.MIN_COMPARABLES
        # 账面净资产为 0 时不给“0 元”结论，避免误导（底稿模板为空）
        mid = book_equity if book_equity else None
        low = high = mid
    else:
        mid = sum(m["mid"] * m["weight"] for m in avail) / total_w
        low = sum(m["low"] * m["weight"] for m in avail) / total_w
        high = sum(m["high"] * m["weight"] for m in avail) / total_w
        if len(avail) == 1:
            note = "仅 %s 法可用，区间已包含可比公司离散度" % avail[0]["name"]
    premium = None
    if mid is not None and book_equity:
        premium = (mid - book_equity) / book_equity
    return {
        "methods": methods,
        "valuation": {
            "low": round(low, 2) if low is not None else None,
            "mid": round(mid, 2) if mid is not None else None,
            "high": round(high, 2) if high is not None else None,
            "unit": config.BASE_UNIT,
        },
        "conclusion": {"status": conclusion_status, "note": note,
                       "human_boundary": config.HUMAN_BOUNDARY},
        "reconciliation": {
            "book_equity": round(book_equity, 2) if book_equity is not None else None,
            "operating_equity": round(book_equity, 2) if book_equity is not None else None,
            "operating_separated": False,
            "non_operating_net": round(non_op, 2),
            "dlom": round(dlom, 6),
            "dloc": round(dloc, 6),
            "correction": round(corr, 6),
            "premium_rate": round(premium, 6) if premium is not None else None,
            "period": latest,
        },
    }
