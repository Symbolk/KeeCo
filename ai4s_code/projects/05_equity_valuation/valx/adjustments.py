# -*- coding: utf-8 -*-
"""F-07 折扣/溢价/资产调整：参数显式、来源可追溯。

DLOM：以资料包内“06流动性折扣”的上市公司 PB 均值与交易案例 PB 反算；
      无交易案例时回落到 config.DLOM_FALLBACK，并标记“需人工校准”。
非经营性资产净额：优先取“溢余资产和负债”评估值；缺失时按科目识别并标记。
"""
import config
from valx import xlsxio


def _f(v):
    if isinstance(v, (int, float)):
        return float(v)
    if isinstance(v, str):
        s = v.replace(",", "").replace("，", "").strip()
        try:
            return float(s)
        except ValueError:
            return None
    return None


_GENERIC_DLOM = ("服务", "材料", "设备", "工程", "投资", "管理")


def _rate_fraction(rate):
    """表内折扣既有 0.29 也有 29。大于 1 且不超过 100 时按百分数。"""
    if rate is None:
        return None
    if 1 < rate <= 100:
        rate = rate / 100.0
    if 0 < rate < 1:
        return rate
    return None


def _industry_score(industry, scope):
    """只计经营范围里出现的具体词。服务、材料这类宽词不计，避免行行都能对上。"""
    score = 0
    hits = []
    for name, kws in config.DLOM_INDUSTRY_RULES:
        if industry != name and name not in industry and industry not in name:
            continue
        for kw in kws:
            if not kw or kw in _GENERIC_DLOM or kw not in (scope or ""):
                continue
            score += len(kw)
            hits.append(kw)
        break
    return score, hits


def _industry_table_dlom(wb, hist_path, scope, out):
    """行业非流动性折扣表：按经营范围选一行。同分不猜测，留给评估师。"""
    found = []
    for xs in wb.sheets:
        header = ind_col = rate_col = None
        for r in range(1, min(xs.max_row(), 20) + 1):
            for c in range(1, xs.max_col() + 1):
                t = xs.text(r, c)
                if t == "行业名称":
                    header, ind_col = r, c
                elif "非流动性折扣比率" in t or "流动性折扣比率" in t:
                    rate_col = c
            if header and rate_col:
                break
        if not (header and ind_col and rate_col):
            continue
        for r in range(header + 1, xs.max_row() + 1):
            industry = (xs.text(r, ind_col) or "").strip()
            if not industry or "合计" in industry or "平均" in industry:
                continue
            rate = _rate_fraction(xs.num(r, rate_col))
            if rate is None:
                continue
            score, hits = _industry_score(industry, scope)
            if score < 2:
                continue
            found.append({"score": score, "industry": industry, "dlom": rate,
                          "hits": hits, "sheet": xs.name,
                          "cell": "%s%d" % (xlsxio.col_letter(rate_col), r)})
    if not found:
        return out
    found.sort(key=lambda item: -item["score"])
    if len(found) > 1 and found[0]["score"] == found[1]["score"]:
        out["issues"].append("行业折扣有多行同等匹配（%s），未自动选取"
                             % "、".join(item["industry"] for item in found[:3]))
        return out
    best = found[0]
    out["dlom"] = round(best["dlom"], 6)
    out["industry"] = best["industry"]
    out["method"] = "行业非流动性折扣（%s，经营范围命中 %s）" % (
        best["industry"], "、".join(best["hits"]))
    out["source"]["stated"] = {"file": hist_path, "sheet": best["sheet"], "cell": best["cell"]}
    return out


def load_discount(hist_path, scope=""):
    out = {"dlom": None, "listed_pb_mean": None, "trade_pb": None,
           "stated": None, "method": "", "source": {}, "issues": []}
    if not hist_path:
        out["issues"].append("无历史底稿，DLOM 采用经验值")
        return out
    try:
        wb = xlsxio.read_workbook(hist_path, max_rows=60)
    except Exception as exc:  # noqa: BLE001
        out["issues"].append("流动性折扣表读取失败：%s" % exc)
        return out
    xs = wb.find_sheet(["06流动性"])
    if xs is not None:
        _parse_trade_table(xs, hist_path, out)
    if out["dlom"] is None:
        # 不同标的的表名不统一（06流动性折扣/流动性折扣/流通性折扣），按列特征再找一次
        for cand in wb.sheets:
            if cand is xs:
                continue
            if _parse_trade_table(cand, hist_path, out) and out["dlom"] is not None:
                break
    if out["dlom"] is None:
        _industry_table_dlom(wb, hist_path, scope or "", out)
    if out["dlom"] is None:
        out["issues"].append("历史底稿无可用流动性折扣数据，DLOM 采用经验值")
    return out


def _parse_trade_table(xs, hist_path, out):
    """解析“上市公司 PB 均值 / 交易案例 PB”型折扣表；命中返回 True。"""
    listed_row = trade_row = stated_row = None
    for r in range(1, xs.max_row() + 1):
        for c in range(1, min(xs.max_col(), 7) + 1):
            t = xs.text(r, c)
            if t == "上市公司":
                listed_row = r
            elif t == "交易案例":
                trade_row = r
            elif "流动性折扣" in t:
                stated_row = r
    if not (listed_row or trade_row or stated_row):
        return False
    if listed_row:
        vals = [xs.num(listed_row, c) for c in range(6, xs.max_col() + 1)]
        vals = [v for v in vals if v and v > 0]
        out["listed_pb_mean"] = round(sum(vals) / len(vals), 6) if vals else None
        out["source"]["listed"] = {"file": hist_path, "sheet": xs.name, "cell": "行%d" % listed_row}
    if trade_row:
        for c in range(6, xs.max_col() + 1):
            v = xs.num(trade_row, c)
            if v:
                out["trade_pb"] = v
                out["source"]["trade"] = {"file": hist_path, "sheet": xs.name,
                                          "cell": "%s%d" % (xlsxio.col_letter(c), trade_row)}
                break
    if stated_row:
        for c in range(6, xs.max_col() + 1):
            v = xs.num(stated_row, c)
            if v is not None:
                out["stated"] = v
                out["source"]["stated"] = {"file": hist_path, "sheet": xs.name,
                                           "cell": "%s%d" % (xlsxio.col_letter(c), stated_row)}
                break
    if out["listed_pb_mean"] and out["trade_pb"]:
        out["dlom"] = round(1 - out["trade_pb"] / out["listed_pb_mean"], 6)
        out["method"] = "DLOM = 1 − 交易案例PB ÷ 上市公司PB均值（近4个季末）"
    elif out["stated"] is not None:
        out["dlom"] = out["stated"] / 100.0 if out["stated"] > 1 else out["stated"]
        out["method"] = "沿用历史底稿披露的流动性折扣"
    return True


def _surplus_sheets(wb):
    """标的自己的溢余表。带 (2) 的是可比公司副本，不读。"""
    sheets = []
    for xs in wb.sheets:
        if "(2)" in xs.name or "（2）" in xs.name:
            continue
        if "溢余" not in xs.name and "非经营" not in xs.name:
            continue
        sheets.append(xs)

    def rank(xs):
        # 先读写明了公司名、又有「溢余与非经营合计」列的表。
        # 只因表名以「溢余」开头就优先，会读到别的标的粘贴进来的评估汇总。
        named = _declaration(xs)
        has_col = _has_surplus_total_col(xs)
        if has_col and named == "named":
            tier = 0
        elif has_col and named == "absent":
            tier = 1
        elif has_col:
            tier = 2
        elif named == "named":
            tier = 3
        elif xs.name.startswith("溢余"):
            tier = 4
        else:
            tier = 5
        return (tier, xs.name)

    return sorted(sheets, key=rank)


def _unit_marker(text):
    for marker in ("亿元", "万元", "元"):
        if marker in (text or ""):
            return marker
    return None


def _sheet_unit(xs, col, header_row):
    for r in range(max(1, header_row - 3), header_row + 3):
        marker = _unit_marker(xs.text(r, col))
        if marker:
            return marker
    for r in range(1, 8):
        for c in range(1, xs.max_col() + 1):
            t = xs.text(r, c)
            if "单位" in t:
                marker = _unit_marker(t)
                if marker:
                    return marker
    return None


def _label(xs, r, cols):
    return "".join(xs.text(r, c) for c in cols)


def _is_total(label):
    return any(k in label for k in ("合计", "总计", "小计"))


def _asset_block_end(label):
    """资产块到资产总计为止。流动资产合计、非流动资产合计只是小计。"""
    text = (label or "").replace(" ", "").replace("\u3000", "")
    if "流动" in text:
        return False
    return "资产总计" in text or text.endswith("资产合计")


def _declaration(xs):
    """申报单位：named 已填公司名，placeholder 仍是提示语，absent 没有这一行。"""
    for r in range(1, min(xs.max_row(), 6) + 1):
        for c in range(1, min(xs.max_col(), 3) + 1):
            text = xs.text(r, c)
            if "申报单位" not in text:
                continue
            name = text.split("：", 1)[-1].split(":", 1)[-1].strip()
            if (not name) or ("请" in name and "填写" in name):
                return "placeholder"
            return "named"
    return "absent"


def _has_surplus_total_col(xs):
    for r in range(1, min(xs.max_row(), 12) + 1):
        for c in range(1, xs.max_col() + 1):
            text = xs.text(r, c)
            if "溢余" in text and "合计" in text:
                return True
    return False


def _close(left, right):
    return abs(left - right) <= max(0.05, abs(right) * 1e-4)


def _appraisal_columns(xs):
    """左侧明细的评估值列。同一张表里元、万元各有一列。"""
    yuan = wan = header = None
    for r in range(1, 8):
        for c in range(1, min(xs.max_col(), 10) + 1):
            if xs.text(r, c) not in ("评估值", "评估价值"):
                continue
            unit = xs.text(r + 1, c).strip()
            if unit == "元" and yuan is None:
                yuan, header = c, r
            elif unit == "万元" and wan is None:
                wan, header = c, r
    return header, yuan, wan


def _subtotal_rows(xs, header_row):
    found = {}
    for r in range((header_row or 1) + 1, xs.max_row() + 1):
        label = (xs.text(r, 2) or xs.text(r, 3)).strip()
        if label in ("资产小计", "负债小计", "合计"):
            found[label] = r
    return found


def _apply_net(out, asset, liab, scale, unit, mode, source):
    out["unit"] = unit or config.BASE_UNIT
    out["mode"] = mode
    out["asset"] = None if asset is None else asset * scale
    out["liability"] = (liab or 0.0) * scale
    out["net"] = (out["asset"] or 0.0) - out["liability"]
    out["source"] = source
    return out


def _read_surplus_sheet(xs, hist_path):
    """三种版式：溢余合计列、主表右侧溢余栏、溢余明细的合计行。"""
    out = {"net": None, "asset": None, "liability": None,
           "source": {}, "issues": [], "mode": "历史底稿"}
    header_row = surplus_col = None
    for r in range(1, min(xs.max_row(), 12) + 1):
        for c in range(1, xs.max_col() + 1):
            if "溢余" in xs.text(r, c) and "合计" in xs.text(r, c):
                header_row, surplus_col = r, c
                break
        if surplus_col:
            break
    if surplus_col:
        # 右侧「溢余与非经营合计」是剔除底稿，负债行里有账面数。
        # 表自己的净额在左侧万元评估值：合计 = 资产小计 − 负债小计。
        _header, yuan_col, wan_col = _appraisal_columns(xs)
        labels = _subtotal_rows(xs, _header)
        asset = xs.num(labels["资产小计"], wan_col) if wan_col and "资产小计" in labels else None
        liab = xs.num(labels["负债小计"], wan_col) if wan_col and "负债小计" in labels else None
        total = xs.num(labels["合计"], wan_col) if wan_col and "合计" in labels else None
        if asset is not None and liab is not None and total is not None and _close(asset - liab, total):
            wan = xlsxio.col_letter(wan_col)
            return _apply_net(
                out, asset, liab, 1.0, "万元",
                "溢余明细评估值（合计＝资产小计－负债小计）",
                {"asset": {"file": hist_path, "sheet": xs.name,
                           "cell": "%s%d" % (wan, labels["资产小计"])},
                 "liability": {"file": hist_path, "sheet": xs.name,
                               "cell": "%s%d" % (wan, labels["负债小计"])},
                 "net": {"file": hist_path, "sheet": xs.name,
                         "cell": "%s%d" % (wan, labels["合计"])}})
        if asset is not None and total is not None and liab is None and _close(asset, total):
            yuan_liab = None
            if yuan_col and "负债小计" in labels:
                yuan_liab = xs.num(labels["负债小计"], yuan_col)
            liab_wan = 0.0 if yuan_liab is None else yuan_liab * config.UNIT_SCALE["元"]
            if yuan_liab is None:
                out["issues"].append("负债小计未填写，净额按资产小计")
            return _apply_net(
                out, asset, liab_wan, 1.0, "万元",
                "溢余明细评估值（资产小计，负债取元列）" if yuan_liab is not None
                else "溢余明细评估值（资产小计，负债小计未填）",
                {"asset": {"file": hist_path, "sheet": xs.name,
                           "cell": "%s%d" % (xlsxio.col_letter(wan_col), labels["资产小计"])},
                 "liability": {"file": hist_path, "sheet": xs.name,
                               "cell": None if yuan_col is None or yuan_liab is None else "%s%d" % (
                                   xlsxio.col_letter(yuan_col), labels["负债小计"])}})
        unit = _sheet_unit(xs, surplus_col, header_row) or config.BASE_UNIT
        scale = config.UNIT_SCALE.get(unit, 1.0)
        section = "asset"
        asset = liab = 0.0
        asset_cell = liab_cell = None
        for r in range(header_row + 1, xs.max_row() + 1):
            label = _label(xs, r, (2, 3, 11))
            value = xs.num(r, surplus_col)
            if _asset_block_end(label):
                section = "liability"
                continue
            if _is_total(label) or value is None:
                continue
            cell = "%s%d" % (xlsxio.col_letter(surplus_col), r)
            if section == "asset":
                asset += value
                asset_cell = asset_cell or cell
            else:
                liab += value
                liab_cell = liab_cell or cell
        if asset or liab:
            return _apply_net(out, asset, liab, scale, unit,
                              "溢余与非经营合计列（明细加总，不含合计行）",
                              {"asset": {"file": hist_path, "sheet": xs.name, "cell": asset_cell},
                               "liability": {"file": hist_path, "sheet": xs.name, "cell": liab_cell}})

    panel_col = None
    for r in range(1, 9):
        for c in range(8, xs.max_col() + 1):
            t = xs.text(r, c)
            if "溢余" in t and "合计" not in t:
                panel_col = c
                break
        if panel_col:
            break
    if panel_col:
        app_col = None
        header_row = 1
        for r in range(1, 9):
            for c in range(panel_col, min(xs.max_col(), panel_col + 4) + 1):
                if "评估值" in xs.text(r, c) or "评估价值" in xs.text(r, c):
                    app_col, header_row = c, r
                    break
            if app_col:
                break
        if app_col:
            unit = _sheet_unit(xs, app_col, header_row) or "元"
            scale = config.UNIT_SCALE.get(unit, 1.0)
            asset = liab = None
            asset_cell = liab_cell = None
            for r in range(1, xs.max_row() + 1):
                label = _label(xs, r, (1, 2, 3))
                value = xs.num(r, app_col)
                if value is None:
                    continue
                cell = "%s%d" % (xlsxio.col_letter(app_col), r)
                if "资产总计" in label or "资产合计" in label:
                    asset, asset_cell = value, cell
                elif "负债总计" in label or "负债合计" in label:
                    liab, liab_cell = value, cell
            if asset is not None:
                return _apply_net(out, asset, liab, scale, unit,
                                  "溢余栏评估值（资产总计减负债总计）",
                                  {"asset": {"file": hist_path, "sheet": xs.name, "cell": asset_cell},
                                   "liability": {"file": hist_path, "sheet": xs.name, "cell": liab_cell}})

    totals = []
    for r in range(1, xs.max_row() + 1):
        for c in range(1, min(xs.max_col(), 6) + 1):
            label = xs.text(r, c)
            if label in ("合计", "总计") or label.endswith("合计"):
                totals.append(r)
                break
    if not totals:
        return None
    app_col = header_row = None
    for r in range(1, min(xs.max_row(), 8) + 1):
        for c in range(1, xs.max_col() + 1):
            if "评估价值" in xs.text(r, c) or xs.text(r, c) in ("评估值",):
                app_col, header_row = c, r
                break
        if app_col:
            break
    if app_col is None:
        return None
    values = []
    for r in totals:
        value = xs.num(r, app_col)
        if value is not None:
            values.append((r, value))
    if not values:
        return None
    unit = _sheet_unit(xs, app_col, header_row)
    sample = values[0][1]
    if unit is None:
        unit = "元" if abs(sample) >= config.UNIT_GUESS_THRESHOLD else config.BASE_UNIT
    scale = config.UNIT_SCALE.get(unit, 1.0)
    asset = values[0][1]
    liab = values[1][1] if len(values) > 1 else 0.0
    return _apply_net(
        out, asset, liab, scale, unit, "溢余明细合计行的评估值",
        {"asset": {"file": hist_path, "sheet": xs.name,
                   "cell": "%s%d" % (xlsxio.col_letter(app_col), values[0][0])},
         "liability": {"file": hist_path, "sheet": xs.name,
                       "cell": None if len(values) < 2 else "%s%d" % (
                           xlsxio.col_letter(app_col), values[1][0])}})


def load_surplus(hist_path):
    """读取溢余或非经营资产表。读不到评估值时由调用方退回科目账面。"""
    out = {"net": None, "asset": None, "liability": None,
           "source": {}, "issues": [], "mode": "历史底稿"}
    if not hist_path:
        out["issues"].append("无历史底稿，溢余资产按科目识别")
        return out
    try:
        wb = xlsxio.read_workbook(hist_path, sheet_filter=["溢余", "非经营"], max_rows=220)
    except Exception as exc:  # noqa: BLE001
        out["issues"].append("溢余表读取失败：%s" % exc)
        return out
    sheets = _surplus_sheets(wb)
    if not sheets:
        out["issues"].append("历史底稿无溢余资产表，按科目识别")
        return out
    skipped_blank_name = False
    for xs in sheets:
        # 申报单位仍是提示语的表，曾整表复制到另一家标的，合计不进估值。
        if _declaration(xs) == "placeholder":
            skipped_blank_name = True
            continue
        parsed = _read_surplus_sheet(xs, hist_path)
        if parsed and parsed.get("net") is not None:
            return parsed
    if skipped_blank_name:
        out["issues"].append("溢余表申报单位未填写，不采用表内合计")
    else:
        out["issues"].append("未读取到溢余资产评估值")
    return out


def surplus_from_accounts(fd):
    """缺失溢余表时：按非经营性资产科目账面值估算，并标记口径。"""
    latest = fd.periods[0] if fd.periods else None
    total = 0.0
    used = []
    for acct in config.NON_OPERATING_ACCOUNTS:
        v = fd.get(acct, latest)
        if v:
            total += v
            used.append({"account": acct, "value": round(v, 2),
                         "source": fd.sources.get((acct, latest))})
    return total, used


def build(fd, hist_path, scope=""):
    disc = load_discount(hist_path, scope=scope)
    sur = load_surplus(hist_path)
    issues = list(disc["issues"]) + list(sur["issues"])
    dlom = disc["dlom"]
    dlom_mode = disc["method"]
    if dlom is None:
        dlom = config.DLOM_FALLBACK
        dlom_mode = "行业经验值（需评估师校准）"
    surplus_used = []
    if sur["net"] is None:
        total, used = surplus_from_accounts(fd)
        net = total
        mode = "按非经营性资产科目账面值识别（需评估师复核）"
        surplus_used = used
        issues.append("溢余资产改用科目识别口径")
    else:
        net = sur["net"]
        mode = sur["mode"]
    return {
        "dlom": round(dlom, 6),
        "dlom_mode": dlom_mode,
        "dlom_detail": disc,
        "dloc": config.DLOC_DEFAULT,
        "dloc_mode": "少数股权，不适用控股权溢价（如需控股权口径由评估师调整）",
        "non_operating": round(net, 2),
        "non_operating_mode": mode,
        "non_operating_detail": sur,
        "non_operating_accounts": surplus_used,
        "issues": issues,
    }
