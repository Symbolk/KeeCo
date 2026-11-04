# -*- coding: utf-8 -*-
"""F-06 乘数计算与修正。

乘数全部可复算：保留分子/分母/期间/口径；修正系数按历史底稿
“标准 100 / 间距 5”的 11 项财务指标打分逻辑实现（本资料包可用 8 项）。
"""
import re

import config
from valx.comps import mean, median, _f
from valx.mapping import period_sort_key


def _ratio(num, den):
    if num is None or not den:
        return None
    return num / den


def _series(fd, acct):
    """按期间从旧到新返回某科目的取值序列。"""
    d = fd.accounts.get(acct) or {}
    return sorted(((p, v) for p, v in d.items()),
                  key=lambda kv: period_sort_key(kv[0]), reverse=True)


def _latest(fd, acct):
    s = _series(fd, acct)
    return s[-1][1] if s else None


def fiscal_factor(period):
    """区间(2025-01~05)/月中时点(2025-05-31)期间的年化系数。"""
    if period and "~" in period:
        try:
            end = int(period.split("~")[1])
            return 12.0 / end if end else 1.0
        except (ValueError, IndexError):
            return 1.0
    if period:
        m = re.match(r"\d{4}-(\d{2})-(\d{2})", period)
        if m:
            month = int(m.group(1))
            return 12.0 / month if 0 < month < 12 else 1.0
    return 1.0


def target_indicators(fd):
    rev_series = _series(fd, "revenue")
    np_series = _series(fd, "net_profit")
    p = (rev_series[-1][0] if rev_series
         else np_series[-1][0] if np_series
         else (fd.periods[0] if fd.periods else None))
    if not p:
        return {}
    f = fiscal_factor(p)
    rev = rev_series[-1][1] if rev_series else None
    prev_rev = rev_series[-2][1] if len(rev_series) > 1 else None
    annual_rev = rev * f if rev is not None else None
    cost = _latest(fd, "cost")
    np_ = np_series[-1][1] if np_series else None
    ta = _latest(fd, "total_assets")
    tl = _latest(fd, "total_liabilities")
    ca = _latest(fd, "current_assets")
    cl = _latest(fd, "current_liabilities")
    inv = _latest(fd, "inventory")
    ar = _latest(fd, "receivables")

    def pct(v):
        return None if v is None else v * 100

    out = {}
    out["gross_margin"] = pct(_ratio((rev - cost), rev) if (rev and cost is not None) else None)
    out["roa"] = pct(_ratio(np_, ta))
    out["ar_turnover"] = _ratio(annual_rev, ar) if annual_rev is not None else None
    out["inventory_turnover"] = _ratio((cost or 0) * f, inv)
    out["current_asset_turnover"] = _ratio(annual_rev, ca) if annual_rev is not None else None
    out["debt_ratio"] = pct(_ratio(tl, ta))
    out["quick_ratio"] = _ratio((ca - inv) if (ca is not None and inv is not None) else None, cl)
    out["revenue_growth"] = pct(_ratio(annual_rev - prev_rev, abs(prev_rev))
                               if (annual_rev is not None and prev_rev) else None)
    out["_period"] = p
    out["_annualize"] = f
    return out


def comp_indicators(item):
    out = {}
    for key in config.CORRECTION_INDICATORS:
        out[key] = _f(item.get(key))
    hist = item.get("revenue_history") or []
    if len(hist) >= 2 and hist[-2]:
        out["revenue_growth"] = (hist[-1] - hist[-2]) / abs(hist[-2]) * 100
    else:
        out["revenue_growth"] = None
    # 速动比率：Wind 快照为倍数，与标的同口径
    return out


def score_indicator(target, comp):
    """可比得分：低于标的按低分，高于标的按高分；100 为持平。"""
    if target is None or comp is None:
        return None
    raw = config.CORRECTION_BASE + (comp - target) / config.CORRECTION_SPACING * config.CORRECTION_STEP
    return max(config.SCORE_LOW, min(config.SCORE_HIGH, raw))


def candidate_correction(target, comp):
    """返回 (修正系数, 各类别明细)。"""
    cat_scores = {}
    details = {}
    for ind, (cat, _unit, _w) in config.CORRECTION_INDICATORS.items():
        s = score_indicator(target.get(ind), comp.get(ind))
        if s is None:
            details[ind] = {"target": target.get(ind), "comp": comp.get(ind),
                            "score": None, "correction": None}
            continue
        details[ind] = {"target": round(target.get(ind), 4), "comp": round(comp.get(ind), 4),
                        "score": round(s, 4), "correction": round(100.0 / s, 6)}
        cat_scores.setdefault(cat, []).append(100.0 / s)
    cat_corr = {cat: (sum(v) / len(v)) for cat, v in cat_scores.items()}
    if not cat_corr:
        # 候选未披露任何可用于修正的财务指标：不做修正，避免把系数算成 0 导致估值归零
        return 1.0, {"categories": {}, "indicators": details,
                     "note": "可比公司未披露可用修正指标，修正系数取 1.0"}
    total_w = sum(config.CATEGORY_WEIGHTS.get(cat, 0) for cat in cat_corr) or 1.0
    correction = sum(config.CATEGORY_WEIGHTS.get(cat, 0) * v for cat, v in cat_corr.items()) / total_w
    return correction, {"categories": {k: round(v, 6) for k, v in cat_corr.items()},
                        "indicators": details}


def build_multiples(fd, included, weights):
    """计算每家可比公司乘数与修正系数，并汇总中位数/均值。"""
    ti = target_indicators(fd)
    rows = []
    for d in included:
        item = d.get("_raw") or {}
        ind = comp_indicators(item)
        corr, detail = candidate_correction(ti, ind)
        mcap = _f(item.get("market_cap"))
        np_ = _f(item.get("net_profit"))
        rev = _f(item.get("revenue"))
        row = {
            "code": d["code"], "name": d["name"], "weight": d.get("weight", 0.0),
            "market_cap": mcap,
            "PB": _f(item.get("pb")),
            "PE": _ratio(mcap, np_) if (mcap and np_ and np_ > 0) else None,
            "PS": _ratio(mcap, rev) if (mcap and rev) else None,
            "EV_EBITDA": _f(item.get("ev_ebitda")),
            "net_profit": np_, "revenue": rev,
            "indicators": {k: (round(v, 4) if isinstance(v, float) else v) for k, v in ind.items()},
            "correction": round(corr, 6),
            "correction_detail": detail,
            "source": d.get("source"),
        }
        if row["PE"] is not None and row["PE"] <= 0:
            row["PE"] = None
        rows.append(row)

    agg = {}
    for m in config.MULTIPLE_METHODS:
        vals = [r[m] for r in rows if r.get(m) is not None and r[m] > 0]
        keep, drop = _mad(vals)
        agg[m] = {
            "n": len(keep), "dropped": drop,
            "median": round(median(keep), 6) if keep else None,
            "mean": round(mean(keep), 6) if keep else None,
            "low": round(min(keep), 6) if keep else None,
            "high": round(max(keep), 6) if keep else None,
        }

    # PB 的 MAD 剔除结果决定进入估值的样本，避免极端倍数把结论拉高
    pb_rows = [(i, r) for i, r in enumerate(rows) if r.get("PB")]
    keep_idx = set(range(len(rows)))
    if len(pb_rows) >= 4:
        keep_vals, _drop = _mad([r["PB"] for _i, r in pb_rows])
        keep_idx = {i for i, r in pb_rows if r["PB"] in keep_vals}
    used = [r for i, r in enumerate(rows) if i in keep_idx] or rows
    used_ids = {id(r) for r in used}
    total_w = sum(r["weight"] for r in used) or 1.0
    for r in rows:
        r["used"] = id(r) in used_ids
        r["weight"] = round(r["weight"] / total_w, 4) if id(r) in used_ids else 0.0
    overall = sum(r["weight"] * r["correction"] for r in used)
    # 逐家“乘数×修正”后按权重合成，作为点估计口径（与历史底稿一致）
    for m in config.MULTIPLE_METHODS:
        vals = [(r.get(m), r.get("correction", 1.0), r.get("weight", 0.0))
                for r in used if r.get(m) is not None and r.get(m) > 0]
        if vals:
            wsum = sum(w for _v, _c, w in vals) or 1.0
            adj = [v * c for v, c, _w in vals]
            agg[m]["weighted_adj"] = round(sum(v * c * w for v, c, w in vals) / wsum, 6)
            agg[m]["adj_median"] = round(median(adj), 6)
            agg[m]["adj_low"] = round(_quantile(adj, 0.25), 6)
            agg[m]["adj_high"] = round(_quantile(adj, 0.75), 6)
        else:
            agg[m]["weighted_adj"] = None
    cat_avg = {}
    for cat in config.CATEGORY_WEIGHTS:
        vals = [r["correction_detail"]["categories"].get(cat) for r in used
                if r["correction_detail"]["categories"].get(cat) is not None]
        cat_avg[cat] = round(mean(vals), 6) if vals else None
    return {
        "target_indicators": {k: (round(v, 4) if isinstance(v, float) else v) for k, v in ti.items()},
        "candidates": rows,
        "valuation_candidates": used,
        "by_multiple": agg,
        "correction": {"overall": round(overall, 6), "by_category": cat_avg,
                       "method": "11项财务指标打分（100+偏离/间距×步长，95~105截断），类别权重各25%"},
    }


def _quantile(values, q):
    vals = sorted(values)
    if not vals:
        return None
    if len(vals) == 1:
        return vals[0]
    pos = (len(vals) - 1) * q
    lo = int(pos)
    hi = min(lo + 1, len(vals) - 1)
    frac = pos - lo
    return vals[lo] * (1 - frac) + vals[hi] * frac


def _mad(values):
    if len(values) < 4:
        return values, []
    med = median(values)
    dev = [abs(v - med) for v in values]
    mad = median(dev) or 1e-9
    keep, drop = [], []
    for v in values:
        (keep if abs(v - med) <= config.COMP_RULES["mad_k"] * 1.4826 * mad else drop).append(v)
    return keep or values, drop
