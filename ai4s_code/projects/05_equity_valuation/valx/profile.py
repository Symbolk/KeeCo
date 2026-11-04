# -*- coding: utf-8 -*-
"""F-04 经营/股权信息归集（docx 叙述 + 表格）。"""
import re

from valx import docxio

FIELDS = [
    ("company_name", ["企业名称", "公司名称", "被评估单位名称"]),
    ("credit_code", ["统一社会信用代码"]),
    ("legal_person", ["法定代表人"]),
    ("company_type", ["类型", "公司类型"]),
    ("established", ["成立日期"]),
    ("registered_capital", ["注册资本"]),
    ("register_authority", ["登记机关"]),
    ("address", ["住所", "注册地址"]),
    ("business_scope", ["经营范围"]),
]


def _value_after(text, keys):
    for k in keys:
        m = re.search(k + r"\s*[：:]\s*(.*)$", text)
        if m:
            return m.group(1).strip()
    return None


def parse_profile(doc):
    info = {}
    for key, keys in FIELDS:
        for idx, text in doc.paragraphs:
            v = _value_after(text, keys)
            if v:
                info[key] = v
                info.setdefault("locations", {})[key] = {"paragraph": idx, "text": text[:80]}
                break
    # 经营范围可能跨段，拼接后续段落
    scope_idx = None
    for idx, text in doc.paragraphs:
        if text.startswith("经营范围") and "：" in text:
            scope_idx = idx
            break
    if scope_idx is not None:
        parts = [t for i, t in doc.paragraphs if scope_idx <= i <= scope_idx + 2]
        info["business_scope"] = _clean_scope("".join(parts).split("：", 1)[-1].strip())

    info["equity_structure"] = _latest_equity_table(doc)
    info["main_assets"] = _section(doc, "主要资产概况", 8)
    info["main_business"] = _section(doc, "主营业务概况", 6)
    info["long_term_investments"] = _lt_investments(doc)
    info["issues"] = _profile_issues(info)
    return info


def _clean_scope(text):
    """经营范围跨段拼接后可能串入后文，按章节/字段标记截断。"""
    cut = len(text)
    for marker in ("历史沿革", "股权结构", "股权变更", "股东及", "注册资本", "成立日期",
                   "法定代表人", "企业名称", "统一社会信用代码"):
        i = text.find(marker)
        if i > 0:
            cut = min(cut, i)
    return text[:cut].strip()


def _section(doc, title, n):
    out = []
    hit = False
    for idx, text in doc.paragraphs:
        if title in text:
            hit = True
            continue
        if hit:
            if text.endswith("表") or text.startswith("金额单位"):
                break
            out.append(text)
            if len(out) >= n:
                break
    return out


def _latest_equity_table(doc):
    best = []
    for idx, rows in doc.tables:
        if not rows:
            continue
        head = " ".join(rows[0])
        if "股东" in head and ("出资" in head or "比例" in head or "持股" in head):
            best = rows
    if not best:
        return {"shareholders": [], "total_ratio": None, "source": None, "note": "未识别到股权结构表"}
    header = best[0]
    i_name = next((i for i, h in enumerate(header) if "股东" in h or "名称" in h), 0)
    i_amt = next((i for i, h in enumerate(header) if "出资额" in h or "认缴" in h), None)
    i_ratio = next((i for i, h in enumerate(header) if "比例" in h or "持股" in h), None)
    holders = []
    total = 0.0
    for row in best[1:]:
        if not row or not row[i_name]:
            continue
        if "合计" in row[i_name]:
            continue
        ratio = None
        if i_ratio is not None and i_ratio < len(row):
            ratio = _num(row[i_ratio])
        amt = _num(row[i_amt]) if i_amt is not None and i_amt < len(row) else None
        holders.append({"name": row[i_name], "amount": amt, "ratio": ratio, "raw": row})
        total += ratio or 0.0
    return {"shareholders": holders, "total_ratio": round(total, 6),
            "source": {"table_index": best and idx}, "note": ""}


def _num(text):
    if text is None:
        return None
    s = str(text).replace(",", "").replace("，", "").replace("%", "").strip()
    try:
        v = float(s)
    except ValueError:
        return None
    return v / 100.0 if "%" in str(text) else v


def _lt_investments(doc):
    """长期股权投资明细（用于标的4的40个子标的批量）。"""
    for idx, text in doc.paragraphs:
        if "长期股权投资" in text and ("共计" in text or "明细" in text):
            for tidx, rows in doc.tables:
                if 0 <= tidx - idx <= 3 and rows and "被投资单位" in " ".join(rows[0]):
                    items = []
                    for row in rows[1:]:
                        if not row or not row[0] or "合计" in row[0]:
                            continue
                        items.append({"name": row[1] if len(row) > 1 else "",
                                      "ratio": row[3] if len(row) > 3 else "",
                                      "book_value": row[5] if len(row) > 5 else ""})
                    return items
    return []


def _profile_issues(info):
    issues = []
    if not info.get("company_name"):
        issues.append("未识别企业名称")
    if not info.get("registered_capital") or not re.search(r"\d", info.get("registered_capital", "")):
        issues.append("注册资本缺失或为空白（原文可能未填写）")
    eq = info.get("equity_structure") or {}
    if eq.get("total_ratio") is not None and abs(eq["total_ratio"] - 1.0) > 0.01:
        issues.append("股权比例合计 %.2f%%，不等于 100%%" % (eq["total_ratio"] * 100))
    if not eq.get("shareholders"):
        issues.append("未识别到股权结构")
    return issues
