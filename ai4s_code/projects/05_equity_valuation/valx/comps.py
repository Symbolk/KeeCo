# -*- coding: utf-8 -*-
"""F-05 可比公司筛选：候选集 + 入选/剔除理由 + 权重。

市场数据来自标的资料包内的历史底稿“05-可比公司-选择”（Wind 快照）。
不联网、不引用外部数据；未提供候选池时输出缺口清单，不臆造可比公司。
"""
import math
import re

import config
from valx import xlsxio
from valx.mapping import period_sort_key

HEADER_KEYS = {
    "code": ["证券代码"],
    "name": ["证券简称"],
    "listed": ["上市日期"],
    "market_cap": ["总市值1", "总市值", "市值合计", "股权市值"],
    "pe": ["市盈率PE(TTM)"],
    "pb": ["市净率PB(LF)"],
    # 无现成 PB 时，用“总市值 ÷ 归属母公司股东的权益”反算（同一份 Wind 快照内）
    "equity": ["归属母公司股东的权益", "归母所有者权益", "归属于母公司所有者权益",
               "归属于母公司的股东权益"],
    "total_equity": ["所有者权益合计", "股东权益合计"],
    "ps": ["市销率PS(TTM)"],
    "ev_ebitda": ["企业倍数(EV/EBITDA)"],
    "gross_margin": ["销售毛利率"],
    "roa": ["总资产报酬率ROA"],
    "current_ratio": ["流动比率"],
    "quick_ratio": ["速动比率"],
    "debt_ratio": ["资产负债率"],
    "inventory_turnover": ["存货周转率"],
    "ar_turnover": ["应收账款周转率"],
    "current_asset_turnover": ["流动资产周转率"],
    "total_asset_turnover": ["总资产周转率"],
    "scope": ["经营范围"],
    "business": ["主营产品"],
    "revenue": ["营业收入"],
    "net_profit": ["净利润"],
    "total_assets": ["资产总计"],
}


def _find_header(xs):
    best = None
    for r in range(1, min(xs.max_row(), 30) + 1):
        texts = {c: xs.text(r, c) for c in range(1, xs.max_col() + 1)}
        if "证券代码" in texts.values() and "证券简称" in texts.values():
            best = r
            break
    return best


def _col_map(xs, header_row):
    cols = {}
    hist = {"revenue": [], "net_profit": [], "total_assets": []}
    for c in range(1, xs.max_col() + 1):
        h = xs.text(header_row, c)
        if not h:
            continue
        for key, keys in HEADER_KEYS.items():
            if key in ("revenue", "net_profit", "total_assets"):
                if any(k in h for k in keys):
                    # 排除“营业收入(同比增长率)”“总资产周转率”这类比率列，只留金额列
                    if any(bad in h for bad in ("同比", "增长率", "率", "[单位] %")):
                        continue
                    m = re.search(r"(20\d{2})", h)
                    if m:
                        hist[key].append((int(m.group(1)), c))
                continue
            if key in cols:
                continue
            if any(k in h for k in keys):
                if key == "pe" and ("扣非" in h or "LYR" in h):
                    continue
                if key == "ev_ebitda" and "2" in h:
                    continue
                cols[key] = c
    for key in hist:
        hist[key].sort()
        if hist[key]:
            cols[key] = hist[key][-1][1]
    cols["_hist"] = hist
    return cols


CODE_RE = re.compile(r"^\d{6}\.(SH|SZ|BJ)$")
CODE_LOOSE = re.compile(r"^\d{6}$")
# 审计底稿里的投资标的明细表（“19-国科恒泰”），不是可比公司池
DETAIL_SHEET_RE = re.compile(r"^\s*\d+\s*[-—－]")
# 个股明细表不可能承载多家可比公司，直接跳过
NON_COMP_SHEET_WORDS = ("每日行情", "公司简介", "财务摘要", "季度数据", "年度数据",
                        "业务数据", "主营构成", "财务报表", "资产负债表", "利润表",
                        "现金流量表", "财务数据", "可比公司报表", "可比公司介绍")
VERT_LABEL_WORDS = {"项目", "证券简称", "公司简称", "指标名称", "指标", "序号", "备注"}
VERT_EXCLUDE_NAMES = {"交叉点", "标的公司", "被评估单位", "本公司", "上市公司", "可比公司"}
VERT_METRICS = [
    ("pb", ("市净率",)),
    ("market_cap", ("股权市值", "市值合计", "总市值")),
    ("revenue", ("营业收入", "营业总收入")),
    ("net_profit", ("归母净利润", "归属母公司", "净利润")),
    ("total_assets", ("资产总计", "总资产")),
    ("equity", ("归属母公司", "归母所有者权益", "净资产")),
    ("pe", ("市盈率",)),
    ("ps", ("市销率",)),
]


def _is_code(text):
    t = (text or "").strip()
    return bool(CODE_RE.match(t) or CODE_LOOSE.match(t))


def _is_company_name(text):
    """判断单元格是否像公司简称（中文名或 WIND 里的字母缩写）。"""
    t = (text or "").strip()
    if not t or len(t) > 16 or t in VERT_LABEL_WORDS:
        return False
    if re.match(r"^[A-Z][A-Z0-9]{1,9}$", t):
        return True
    if not re.search(r"[\u4e00-\u9fff]", t):
        return False
    if re.search(r"(合计|总计|平均|比率|乘数|收益|权益|债务|资产|负债|现金流|所得税|"
                 r"项目|名称|金额|万元|比例|系数|折扣|增长率|费用|利润|收入|成本)$", t):
        return False
    return True


def _metric_key(label):
    lab = (label or "").strip()
    if not lab:
        return None
    for key, kws in VERT_METRICS:
        if key == "market_cap":
            if not any(lab.startswith(k) or k in lab for k in kws):
                continue
            # “市值和账面有形资产比率”不是市值
            if "比率" in lab:
                continue
            return key
        if key == "revenue" and ("增长率" in lab or "成本" in lab):
            continue
        if key == "net_profit" and ("率" in lab or "增长" in lab):
            continue
        if any(k in lab for k in kws):
            return key
    return None


def _is_equity_label(label):
    lab = (label or "").strip()
    if not lab or "少数股东" in lab:
        return False
    return any(k in lab for k in ("归属母公司股东的权益", "归母所有者权益",
                                  "归属于母公司所有者权益", "归属于母公司的股东权益",
                                  "所有者权益合计", "股东权益合计"))


def _find_header(xs):
    for r in range(1, min(xs.max_row(), 30) + 1):
        texts = [xs.text(r, c) for c in range(1, xs.max_col() + 1)]
        if any("证券代码" in t for t in texts) and any("证券简称" in t for t in texts):
            return r
    return None


def _horizontal_candidate(xs, path):
    """识别横向 Wind 快照表（证券代码/证券简称在列）。"""
    name = xs.name
    # “19-国科恒泰”这类投资标的明细表要排除，但“05-可比公司-选择”是可比池，需保留
    if DETAIL_SHEET_RE.match(name) and not any(
            w in name for w in ("可比", "选择", "市净率", "上市公司")):
        return None
    if any(w in name for w in NON_COMP_SHEET_WORDS):
        return None
    hr = _find_header(xs)
    if hr is None:
        return None
    cols = _col_map(xs, hr)
    if "code" not in cols or "name" not in cols:
        return None
    derived = bool(not cols.get("pb") and cols.get("market_cap")
                   and (cols.get("equity") or cols.get("total_equity")))
    if not cols.get("pb") and not derived:
        return None
    n = 0
    for r in range(hr + 1, xs.max_row() + 1):
        nm = xs.text(r, cols["name"]).strip()
        if not nm or nm in VERT_LABEL_WORDS:
            continue
        cd = xs.text(r, cols["code"]).strip()
        if "数据来源" in cd:
            continue
        if _is_code(cd) or _is_company_name(nm):
            n += 1
    if n < 2:
        return None
    return {"xs": xs, "file": path, "header_row": hr, "cols": cols,
            "n": n, "derived": derived, "pb": bool(cols.get("pb"))}


def _h_score(cand, target_id, target_name):
    name = cand["xs"].name
    s = 40.0 if cand["pb"] else 20.0
    if "选择" in name:
        s += 12
    if "可比" in name:
        s += 8
    if "上市公司" in name:
        s += 5
    if "市净率" in name:
        s += 6
    if "WIND" in name.upper() or "万得" in name:
        s += 3
    s += min(cand["n"], 60) / 4.0
    if cand["cols"].get("revenue"):
        s += 4
    if cand["cols"].get("scope"):
        s += 3
    abbr = target_id.split("-")[-1] if target_id and "-" in target_id else (target_id or "")
    if abbr and abbr.upper() in name.upper():
        s += 30
    if target_name and len(target_name) >= 4:
        core = re.sub(r"(有限公司|股份有限公司|集团|公司)$", "", target_name)
        if core and core in name:
            s += 20
    return s


def _rows_from_horizontal(cand, issues):
    xs, cols = cand["xs"], cand["cols"]
    rows = []
    derived_note = False
    for r in range(cand["header_row"] + 1, xs.max_row() + 1):
        code = xs.text(r, cols.get("code", 0)).strip()
        name = xs.text(r, cols.get("name", 0)).strip()
        if not name or name in VERT_LABEL_WORDS or "数据来源" in code:
            continue
        if not _is_code(code):
            if not _is_company_name(name):
                continue
            code = ""
        item = {"code": code, "name": name, "row": r,
                "sheet": xs.name, "file": cand["file"]}
        for key, c in cols.items():
            if key in ("code", "name", "_hist", "equity", "total_equity"):
                continue
            if key in ("revenue", "net_profit", "total_assets"):
                continue
            if c and c <= xs.max_col():
                item[key] = xs.text(r, c)
        hist = cols.get("_hist") or {}
        for key in ("revenue", "net_profit", "total_assets"):
            seq = []
            for _year, c in (hist.get(key) or []):
                v = _f(xs.text(r, c)) if c <= xs.max_col() else None
                if v is not None:
                    seq.append(v)
            item[key + "_history"] = seq
            if seq:
                item[key] = seq[-1]
        if _f(item.get("pb")) is None:
            mcap = _f(xs.text(r, cols["market_cap"])) if cols.get("market_cap") else None
            eq_col = cols.get("equity") or cols.get("total_equity")
            eq = _f(xs.text(r, eq_col)) if eq_col else None
            if mcap and eq and eq > 0:
                item["pb"] = mcap / eq
                item["pb_basis"] = "总市值÷归属母公司权益（反算）"
                derived_note = True
        rows.append(item)
    if derived_note:
        issues.append("部分候选未直接披露市净率，已按“总市值÷归属母公司权益”反算")
    return rows


def _vertical_candidate(xs, path):
    """识别纵向表（公司名在列、财务指标在行），如“可比上市公司”“股权测算表”。"""
    best = None
    for r in range(1, min(xs.max_row(), 60) + 1):
        cols = [c for c in range(1, xs.max_col() + 1)
                if _is_company_name(xs.text(r, c))]
        if len(cols) < 2:
            continue
        metrics = _vertical_metrics(xs, r, cols)
        if "market_cap" not in metrics:
            continue
        cand = {"xs": xs, "file": path, "row": r, "cols": cols,
                "metrics": metrics, "n": len(cols)}
        if best is None or cand["n"] > best["n"]:
            best = cand
    return best


def _vertical_metrics(xs, name_row, name_cols):
    first = min(name_cols)
    out = {}
    for r in range(name_row + 1, min(xs.max_row(), name_row + 120) + 1):
        label = ""
        for c in range(1, first):
            t = xs.text(r, c).strip()
            if t:
                label = t
                break
        key = _metric_key(label)
        if key and key not in out:
            out[key] = r
    return out


def _companion_equity(wb, names):
    """在其余工作表中按公司名找“归属母公司股东的权益”，取最右（最新）年度列。"""
    out = {}
    names = set(n for n in names if n)
    for xs in wb.sheets:
        if xs.max_row() < 3:
            continue
        for r in range(1, min(xs.max_row(), 80) + 1):
            hits = {}
            for c in range(1, xs.max_col() + 1):
                t = xs.text(r, c).strip()
                if t in names:
                    hits.setdefault(t, []).append(c)
            if len(hits) < 2:
                continue
            for rr in range(r + 1, xs.max_row() + 1):
                lab = xs.text(rr, 1) or xs.text(rr, 2)
                if not _is_equity_label(lab):
                    continue
                for nm, cs in hits.items():
                    last = None
                    for c in sorted(cs):
                        v = xs.num(rr, c)
                        if v is not None and v > 0:
                            last = v
                    if last is not None:
                        out[nm] = last
                break
    return out


def _rows_from_vertical(cand, wb, issues):
    xs, metrics = cand["xs"], cand["metrics"]
    items = []
    for c in cand["cols"]:
        name = xs.text(cand["row"], c).strip()
        if not name or name in VERT_EXCLUDE_NAMES:
            continue
        code = ""
        for r in range(max(1, cand["row"] - 1), cand["row"] + 2):
            t = xs.text(r, c).strip()
            if _is_code(t):
                code = t
                break
        item = {"code": code, "name": name, "row": cand["row"], "col": c,
                "sheet": xs.name, "file": cand["file"]}
        for key, r in metrics.items():
            v = xs.num(r, c)
            if v is not None:
                item[key] = v
        if item.get("pb") is None and item.get("market_cap") and item.get("equity"):
            if item["equity"] > 0:
                item["pb"] = item["market_cap"] / item["equity"]
                item["pb_basis"] = "股权市值÷自身权益（同表反算）"
        items.append(item)
    need = [i for i in items if _f(i.get("pb")) is None and i.get("market_cap")]
    if need:
        emap = _companion_equity(wb, {i["name"] for i in need})
        got = 0
        for it in need:
            eq = emap.get(it["name"])
            if eq and eq > 0:
                it["pb"] = it["market_cap"] / eq
                it["pb_basis"] = "股权市值÷归母权益（他表反算）"
                got += 1
        if got:
            issues.append("纵向可比表未直接披露市净率，已用“股权市值÷归母权益”反算 %d 家" % got)
    return items


def load_universe(hist_paths, target_id="", target_name=""):
    """返回 (universe, meta, issues)。universe: list[dict]

    历史底稿的工作表布局差异很大：既有“05-可比公司-选择”横向 Wind 快照，
    也有“可比上市公司”纵向表、按标的分表命名的工作簿。这里全表扫描后择优，
    并允许在无现成 PB 时用市值/净资产反算；找不到时如实报缺口，不臆造。
    """
    issues = []
    if isinstance(hist_paths, str):
        hist_paths = [hist_paths]
    paths = [p for p in (hist_paths or []) if p and p.lower().endswith((".xlsx", ".xlsm", ".xls"))]
    if not paths:
        return [], {}, ["缺少历史底稿，无法获取可比公司候选池"]

    best_h, best_v, wbs = None, None, {}
    for path in paths:
        try:
            # 全表扫描：可比表位置不固定（R1/R4/R5……），且权益行常在 120 行之后
            wb = xlsxio.read_workbook(path, max_rows=200)
        except Exception as exc:  # noqa: BLE001
            issues.append("历史底稿读取失败 %s：%s" % (path, exc))
            continue
        wbs[path] = wb
        for xs in wb.sheets:
            h = _horizontal_candidate(xs, path)
            if h is not None:
                h["score"] = _h_score(h, target_id, target_name)
                if best_h is None or h["score"] > best_h["score"]:
                    best_h = h
            v = _vertical_candidate(xs, path)
            if v is not None and (best_v is None or v["n"] > best_v["n"]):
                best_v = v

    if best_h is not None and (best_h["pb"] or best_v is None):
        rows = _rows_from_horizontal(best_h, issues)
        rows = [r for r in rows if r.get("name")]
        meta = {
            "mode": "horizontal", "file": best_h["file"], "sheet": best_h["xs"].name,
            "header_row": best_h["header_row"],
            "columns": {k: v for k, v in best_h["cols"].items() if not k.startswith("_")},
            "derived_pb": best_h["derived"], "rows": len(rows),
        }
        if rows:
            return rows, meta, issues

    if best_v is not None:
        rows = _rows_from_vertical(best_v, wbs.get(best_v["file"]), issues)
        meta = {
            "mode": "vertical", "file": best_v["file"], "sheet": best_v["xs"].name,
            "header_row": best_v["row"],
            "metrics": {k: "行%d" % v for k, v in best_v["metrics"].items()},
            "rows": len(rows),
        }
        if rows:
            return rows, meta, issues

    issues.append("历史底稿未提供可识别的可比公司表（需证券代码/证券简称，"
                  "或公司名在列的纵向表且含股权市值），未形成市场法候选池")
    return [], {}, issues


def _f(v):
    if v is None:
        return None
    if isinstance(v, (int, float)):
        return float(v)
    s = str(v).replace(",", "").replace("，", "").strip()
    try:
        return float(s)
    except ValueError:
        return None


def _keywords(scope):
    hits = {}
    s = scope or ""
    for kw in config.INDUSTRY_KEYWORDS:
        if kw in s:
            hits[kw] = s.count(kw)
    return hits


def similarity(target_scope, comp_scope, comp_business):
    tk = _keywords(target_scope)
    ck = _keywords(comp_scope)
    cb = _keywords(comp_business)
    if not tk:
        return 0.0, []
    common = [k for k in ck if k in tk]
    bonus = [k for k in cb if k in tk and k not in common]
    weighted = sum(tk[k] for k in common) + 0.5 * sum(tk[k] for k in bonus)
    total = sum(tk.values()) or 1.0
    return min(weighted / total, 1.0), common + bonus


def _years_listed(listed_text, base_year):
    v = _f(listed_text)
    if v is None:
        return None
    if v > 10000:  # Excel 日期序列
        year = 1899 + int(v / 365.2425)
        return base_year - year
    if v > 1900:
        return base_year - int(v)
    return None


def _mad_filter(values, k):
    if len(values) < 4:
        return values, []
    med = sorted(values)[len(values) // 2]
    dev = sorted(abs(v - med) for v in values)
    mad = dev[len(dev) // 2] or 1e-9
    keep, drop = [], []
    for v in values:
        (keep if abs(v - med) <= k * 1.4826 * mad else drop).append(v)
    return keep, drop


def select(universe, target_ctx):
    """返回候选明细（含入选理由/剔除理由/权重）。

    先用文档口径（营收 0.3~3 倍）严格筛选；若入选不足成组门槛，
    再按放宽口径重跑一次，并在理由中标注“规模区间放宽”。
    """
    details, included = _select_once(universe, target_ctx, relax=False)
    if len(included) < config.MIN_COMPARABLES:
        details2, included2 = _select_once(universe, target_ctx, relax=True)
        if len(included2) > len(included):
            return details2, included2
    return details, included


def _select_once(universe, target_ctx, relax=False):
    rules = config.COMP_RULES
    base_year = target_ctx.get("base_year") or 2025
    t_rev = target_ctx.get("revenue")
    t_growth = target_ctx.get("revenue_growth")
    t_scope = target_ctx.get("scope") or ""
    size_low = rules["size_low_relaxed"] if relax else rules["size_low"]
    size_high = rules["size_high_relaxed"] if relax else rules["size_high"]
    growth_max = rules["growth_diff_max_relaxed"] if relax else rules["growth_diff_max"]
    details = []
    for item in universe:
        reasons = []
        excluded = False
        name = item.get("name", "")
        code = item.get("code", "")
        if relax:
            reasons.append("严格口径下可比不足，规模区间放宽至 %.2f~%.0f 倍"
                           % (size_low, size_high))
        if "ST" in name.upper() or "退" in name:
            excluded = True
            reasons.append("ST/退市风险")
        if code.startswith(("200", "900")) or name.endswith("B") or name.endswith("B股"):
            excluded = True
            reasons.append("含B股，与A股定价口径不一致")
        if code.endswith(".BJ"):
            excluded = True
            reasons.append("北交所上市，流动性与估值体系差异")
        years = _years_listed(item.get("listed"), base_year)
        if years is not None and years < rules["min_listed_years"]:
            excluded = True
            reasons.append("上市不足 %.0f 年" % rules["min_listed_years"])
        pb = _f(item.get("pb"))
        if pb is None or pb <= 0:
            excluded = True
            reasons.append("市净率缺失或非正，无法计算 PB")
        elif pb > rules["pb_max"]:
            excluded = True
            reasons.append("PB=%.2f 超出合理区间" % pb)
        comp_rev = _f(item.get("revenue"))
        ratio = (comp_rev / t_rev) if (comp_rev and t_rev) else None
        if ratio is not None and not (size_low <= ratio <= size_high):
            excluded = True
            reasons.append("营收规模为标的的 %.2f 倍，超出 %.2f~%.0f 倍" %
                           (ratio, size_low, size_high))
        np_ = _f(item.get("net_profit"))
        if np_ is not None and np_ <= 0:
            reasons.append("最近年度亏损（保留并标记）")
            if not rules["allow_loss_with_flag"]:
                excluded = True
        g = None
        rev_hist = item.get("revenue_history") or []
        if len(rev_hist) >= 2 and rev_hist[-2]:
            g = (rev_hist[-1] - rev_hist[-2]) / abs(rev_hist[-2])
            # 增速绝对值超过 1000% 视为底稿数据口径异常，不据此剔除
            if abs(g) <= 10 and t_growth is not None and abs(g - t_growth) > growth_max:
                excluded = True
                reasons.append("营收增速差 %.0f%% 超过阈值" % (abs(g - t_growth) * 100))
        scope_text = (item.get("scope") or "").strip()
        if not scope_text:
            # 候选表未提供经营范围（纵向表/纯估值表），不做业务相似度校验，避免误杀
            sim, kws = 0.0, []
            reasons.append("候选表未提供经营范围，未做业务相似度校验")
        else:
            sim, kws = similarity(t_scope, item.get("scope"), item.get("business"))
            if sim < rules["similarity_min"] or len(kws) < rules["keyword_min_hits"]:
                excluded = True
                reasons.append("业务相似度不足（命中关键词 %d 个，相似度 %.3f）"
                               % (len(kws), sim))
            else:
                reasons.append("业务相似：%s" % "、".join(kws[:4]))
        if not excluded:
            reasons.append("规模比 %.2f 倍在区间内" % (ratio if ratio is not None else 0))
            if np_ is not None and np_ > 0:
                reasons.append("最近年度盈利")
        details.append({
            "code": code, "name": name, "included": not excluded,
            "reason": "；".join(reasons) or "规则通过",
            "excluded": excluded,
            "similarity": round(sim, 4), "keywords": kws,
            "size_ratio": None if ratio is None else round(ratio, 3),
            "pb": pb, "pe": _f(item.get("pe")), "ps": _f(item.get("ps")),
            "ev_ebitda": _f(item.get("ev_ebitda")),
            "source": {"file": item.get("file"), "sheet": item.get("sheet"), "cell": "行%d" % item.get("row")},
            "_raw": item,
        })
    included = [d for d in details if d["included"]]
    # 排序与截断
    for d in included:
        closeness = 1.0 - min(abs(math.log(d["size_ratio"] or 1.0)) / math.log(3), 1.0)
        d["score"] = round(0.6 * d["similarity"] + 0.3 * closeness + 0.1 * (1 if (d["pb"] or 0) > 0 else 0), 4)
    included.sort(key=lambda x: -x["score"])
    keep = included[:rules["max_included"]]
    dropped = included[rules["max_included"]:]
    for d in dropped:
        d["included"] = False
        d["excluded"] = True
        d["reason"] += "；超出入选上限，列为备选"
    total = sum(d["score"] for d in keep) or 1.0
    for d in keep:
        d["weight"] = round(d["score"] / total, 4)
    for d in details:
        d.setdefault("weight", 0.0)
    return details, keep


def _annualize(period):
    """利润表年化系数：区间(2025-01~05)或月中时点(2025-05-31)按已过月份折算。"""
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


def make_context(fd, profile):
    rev = fd.accounts.get("revenue") or {}
    series = sorted(rev.items(), key=lambda kv: period_sort_key(kv[0]), reverse=True)
    latest, latest_rev = series[-1] if series else (None, None)
    factor = _annualize(latest)
    annual_rev = latest_rev * factor if latest_rev is not None else None
    prev_rev = series[-2][1] if len(series) > 1 else None
    growth = None
    if annual_rev is not None and prev_rev:
        growth = (annual_rev - prev_rev) / abs(prev_rev)
    year = None
    if latest:
        m = re.match(r"(\d{4})", latest)
        if m:
            year = int(m.group(1))
    scope = (profile or {}).get("business_scope", "") or ""
    extra = []
    for key in ("main_business", "main_assets"):
        val = (profile or {}).get(key)
        if isinstance(val, list):
            extra.extend(val)
        elif isinstance(val, str):
            extra.append(val)
    if extra:
        scope = scope + " " + " ".join(extra)
    return {
        "revenue": annual_rev,
        "revenue_reported": latest_rev,
        "annualize": factor,
        "revenue_growth": growth,
        "scope": scope,
        "base_year": year,
    }


def median(values):
    vals = [v for v in values if v is not None]
    if not vals:
        return None
    vals.sort()
    n = len(vals)
    mid = n // 2
    return vals[mid] if n % 2 else (vals[mid - 1] + vals[mid]) / 2.0


def mean(values):
    vals = [v for v in values if v is not None]
    return sum(vals) / len(vals) if vals else None
