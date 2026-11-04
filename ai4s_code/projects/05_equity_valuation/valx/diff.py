# -*- coding: utf-8 -*-
"""F-10 历史底稿差异分析：逐项对比 + 差异原因 + 复核清单。"""
import re

from valx import xlsxio

LABELS = [
    ("multiple_pb", ["市净率", "标的加权市净率"]),
    ("correction", ["修正系数", "综合修正系数"]),
    ("operating_equity", ["经营性净资产"]),
    ("equity_net", ["净资产"]),
    ("non_operating", ["非经营资产", "非经营性资产", "非经营性资产负债净额", "溢余性、非经营性资产与长期股权投"]),
    ("dlom", ["流动性折扣", "流动性折扣率"]),
    ("value", ["评估值", "评估结果", "市场法评估结果", "股权评估值", "市场法暂定测算值"]),
    ("book_equity", ["账面净资产", "账面价值"]),
    ("premium_amount", ["增值额"]),
    ("premium_rate", ["增值率"]),
]
# 各标的底稿的核心测算表命名不统一：01股权测算表 / 股权价值计算表 / 汇总计算表
CALC_SHEETS = ("01股权测算表", "股权测算表", "股权价值计算表", "汇总计算表",
               "评估计算表", "估值计算表")


def _label_key(text):
    t = (text or "").strip()
    for key, words in LABELS:
        if t in words:
            return key
    return None


def _hist_method(xs):
    """从核心测算表识别历史底稿采用的乘数口径。"""
    for r in range(1, min(xs.max_row(), 60) + 1):
        for c in range(1, xs.max_col() + 1):
            t = xs.text(r, c)
            if not t:
                continue
            if "EV/营业收入" in t or "EV/S" in t:
                return "EV/S"
            if "市净率" in t:
                return "PB"
            if "市盈率" in t:
                return "PE"
    return None


def _num(v):
    if isinstance(v, (int, float)):
        return float(v)
    if isinstance(v, str):
        try:
            return float(v.replace(",", "").replace("%", "").strip())
        except ValueError:
            return None
    return None


def read_historical(hist_path):
    """读取 01股权测算表 的关键参数与结论。"""
    out = {"values": {}, "sources": {}, "issues": []}
    if not hist_path:
        out["issues"].append("无历史底稿")
        return out
    try:
        wb = xlsxio.read_workbook(hist_path, max_rows=80)
    except Exception as exc:  # noqa: BLE001
        out["issues"].append("历史底稿读取失败：%s" % exc)
        return out
    xs = None
    for s in wb.sheets:
        if s.name.startswith(CALC_SHEETS):
            xs = s
            break
    if xs is None:
        out["issues"].append("历史底稿无核心测算表（01股权测算表/股权价值计算表/汇总计算表）")
        return out
    out["sheet"] = xs.name
    out["method"] = _hist_method(xs)
    # 标的列：表头行“公司简称”右侧的“标的公司”列
    target_col = None
    for r in range(1, 12):
        for c in range(1, min(xs.max_col(), 12) + 1):
            if xs.text(r, c) == "公司简称":
                for cc in range(c + 1, min(c + 6, xs.max_col() + 1)):
                    if "标的" in xs.text(r, cc):
                        target_col = cc
                        break
    best = {}
    for r in range(1, min(xs.max_row(), 80) + 1):
        for c in range(1, min(xs.max_col(), 14) + 1):
            key = _label_key(xs.text(r, c))
            if not key:
                continue
            val = ref = None
            from_target = False
            # 先横向（标签在左、值在右），再纵向（表头在上、值在下，如“汇总计算表”）
            cols = ([target_col] if target_col and target_col > c else []) \
                + list(range(c + 1, min(c + 5, xs.max_col() + 1)))
            for cc in cols:
                v = xs.num(r, cc)
                if v is not None:
                    val, ref = v, "%s%d" % (xlsxio.col_letter(cc), r)
                    from_target = bool(target_col and cc == target_col)
                    break
            if val is None:
                for rr in range(r + 1, min(r + 5, xs.max_row() + 1)):
                    v = xs.num(rr, c)
                    if v is not None:
                        val, ref = v, "%s%d" % (xlsxio.col_letter(c), rr)
                        break
            if val is None:
                continue
            prev = best.get(key)
            if prev is None or (from_target and not prev["from_target"]):
                best[key] = {"value": val, "ref": ref, "from_target": from_target}
    for key, item in best.items():
        out["values"][key] = item["value"]
        out["sources"][key] = {"file": hist_path, "sheet": xs.name, "cell": item["ref"]}
    # 修正系数有两行，取“有值且大于0.5”的那一行
    if "correction" in out["values"] and not (0.5 <= out["values"]["correction"] <= 1.5):
        out["values"].pop("correction", None)
    return out


def historical_comp_multiples(hist_path):
    """读取 03 表的可比公司 PB，用于乘数复算核对。"""
    out = {}
    if not hist_path:
        return out
    try:
        wb = xlsxio.read_workbook(hist_path, max_rows=60)
    except Exception:  # noqa: BLE001
        return out
    xs = None
    for s in wb.sheets:
        if s.name.startswith("03价值比率乘数"):
            xs = s
            break
    if xs is None:
        return out
    header = None
    for r in range(1, 15):
        for c in range(1, xs.max_col() + 1):
            if xs.text(r, c) == "公司简称":
                header = r
                break
        if header:
            break
    if not header:
        return out
    names = {}
    for c in range(1, xs.max_col() + 1):
        n = xs.text(header, c)
        if n and n not in ("公司简称", "证券代码", "标的公司"):
            names[c] = n
    for r in range(header + 1, xs.max_row() + 1):
        if "市净率" in xs.text(r, 6) or xs.text(r, 6) == "市净率":
            for c, n in names.items():
                v = xs.num(r, c)
                if v is not None:
                    out[n] = {"PB": v, "source": {"file": hist_path, "sheet": xs.name,
                                                  "cell": "%s%d" % (xlsxio.col_letter(c), r)}}
            break
    return out


def compare(hist, ours):
    """逐项对比，输出差异项 + 原因 + 复核清单。"""
    items = []
    pairs = [
        ("correction", "综合乘数（加权PB×修正）", ours.get("correction"), 0.03, "人为判断/打分口径"),
        ("equity_net", "净资产", ours.get("book_equity"), 0.01, "数据更新/口径不同"),
        ("operating_equity", "经营性净资产", ours.get("operating_equity"), 0.01, "数据更新/口径不同"),
        ("non_operating", "非经营资产", ours.get("non_operating"), 0.01, "溢余资产口径不同"),
        ("dlom", "流动性折扣", ours.get("dlom"), 0.02, "参数口径不同"),
        ("value", "评估值", ours.get("value"), 0.02, "计算差异（上游参数）"),
        ("book_equity", "账面净资产", ours.get("book_equity"), 0.01, "数据更新"),
        ("premium_rate", "增值率", ours.get("premium_rate"), 0.02, "计算差异（上游参数）"),
    ]
    hist_vals = (hist or {}).get("values") or {}
    hist_method = (hist or {}).get("method")
    method_mismatch = bool(hist_method and hist_method != "PB")
    for key, name, mine, tol, reason in pairs:
        h = hist_vals.get(key)
        if h is None or mine is None:
            items.append({"item": name, "status": "missing",
                          "historical": h, "ours": mine, "diff": None, "reason": "历史底稿未披露或我方未计算"})
            continue
        diff = mine - h
        rel = abs(diff) / max(abs(h), 1e-9)
        status = "一致" if rel <= tol else "差异"
        if key == "value" and method_mismatch:
            reason = "方法口径不同（历史底稿 %s，本底稿 PB），评估值不可直接比较" % hist_method
        items.append({
            "item": name, "status": status,
            "historical": round(h, 6), "ours": round(mine, 6),
            "diff": round(diff, 6), "rel": round(rel, 6),
            "reason": "口径一致" if status == "一致" else reason,
            "source": ((hist.get("sources") or {}).get(key)),
        })
    if method_mismatch:
        items.append({"item": "估值方法口径", "status": "差异",
                      "historical": hist_method, "ours": "PB", "diff": None,
                      "reason": "历史底稿采用 %s 口径，本底稿以 PB 为主方法，需评估师确认" % hist_method,
                      "source": {"file": (hist.get("sources") or {}).get("value", {}).get("file"),
                                 "sheet": hist.get("sheet")}})
    review = [it for it in items if it["status"] == "差异"]
    review.sort(key=lambda x: -abs(x.get("diff") or 0))
    return {
        "items": items,
        "review": review,
        "summary": {
            "compared": len([i for i in items if i["status"] in ("一致", "差异")]),
            "consistent": len([i for i in items if i["status"] == "一致"]),
            "diff": len(review),
            "missing": len([i for i in items if i["status"] == "missing"]),
        },
        "historical_sheet": (hist or {}).get("sheet"),
    }


def compare_multiples(hist_pb, our_rows):
    """乘数复算核对：我方 PB vs 历史 03 表 PB。"""
    items = []
    for row in our_rows:
        h = (hist_pb or {}).get(row["name"])
        if not h or row.get("PB") is None:
            continue
        rel = abs(row["PB"] - h["PB"]) / max(abs(h["PB"]), 1e-9)
        items.append({"name": row["name"], "ours": round(row["PB"], 6),
                      "historical": round(h["PB"], 6), "rel": round(rel, 6),
                      "status": "一致" if rel <= 0.02 else "差异",
                      "source": h.get("source")})
    consistent = [i for i in items if i["status"] == "一致"]
    return {
        "items": items,
        "n": len(items),
        "consistent": len(consistent),
        "rate": round(len(consistent) / len(items), 4) if items else None,
        "mape": round(sum(i["rel"] for i in items) / len(items), 6) if items else None,
    }
