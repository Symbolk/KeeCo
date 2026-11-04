# -*- coding: utf-8 -*-
"""F-09 Excel 底稿生成：公式保留、参数联动、来源可追溯。

生成的工作簿由 Excel 打开时自动重算（fullCalcOnLoad），
修改 06 折扣/05 权重/03 乘数 即可联动更新 01 测算表。
"""
from valx import xlsxio


class SB(object):
    """Sheet builder：按 (row, col) 放置单元格并返回引用。"""

    def __init__(self, name, widths=None):
        self.name = name
        self.cells = {}
        self.widths = widths or {}
        self.max_row = 0
        self.max_col = 0

    def set(self, r, c, value, formula=None, style=0):
        self.cells[(r, c)] = {"v": value, "f": formula, "style": style}
        self.max_row = max(self.max_row, r)
        self.max_col = max(self.max_col, c)
        return "%s%d" % (xlsxio.col_letter(c), r)

    def text(self, r, c, value, style=0):
        return self.set(r, c, value, None, style)

    def spec(self):
        rows = []
        for r in range(1, self.max_row + 1):
            row = []
            for c in range(1, self.max_col + 1):
                row.append(self.cells.get((r, c)))
            rows.append(row)
        return {"name": self.name, "rows": rows, "widths": self.widths}


def _r2(v):
    if isinstance(v, (int, float)):
        return round(float(v), 2)
    return v


def build_workbook(path, ctx):
    """ctx: target/profile/financials/checks/comps/multiples/adjustments/valuation/diff/registry"""
    target = ctx["target"]
    profile = ctx.get("profile") or {}
    fd = ctx["financials"]
    mult = ctx["multiples"]
    adj = ctx["adjustments"]
    val = ctx["valuation"]
    diff_data = ctx.get("diff") or {}
    included = list(mult.get("valuation_candidates") or mult["candidates"])
    n = len(included)

    # ---------- 05 筛选 ----------
    s05 = SB("05筛选", {1: 14, 2: 14, 3: 8, 4: 10, 5: 10, 6: 10, 7: 10, 8: 60})
    s05.text(1, 1, "可比公司筛选表（候选集 + 入选/剔除理由 + 权重）", 1)
    heads = ["证券代码", "证券简称", "入选", "权重", "相似度", "规模比", "市净率", "理由"]
    for i, h in enumerate(heads, start=1):
        s05.text(4, i, h, 1)
    all_rows = sorted(ctx["comps"], key=lambda d: (not d["included"],
                                                   d["code"] not in {c["code"] for c in included},
                                                   -d.get("score", 0)))
    wmap = {c["code"]: c.get("weight", 0.0) for c in mult["candidates"]}
    for i, d in enumerate(all_rows, start=5):
        s05.text(i, 1, d["code"])
        s05.text(i, 2, d["name"])
        s05.text(i, 3, "是" if d["included"] else "否")
        s05.set(i, 4, wmap.get(d["code"], 0.0), None, 2)
        s05.set(i, 5, d.get("similarity"), None, 2)
        s05.set(i, 6, d.get("size_ratio"), None, 2)
        s05.set(i, 7, d.get("pb"), None, 2)
        s05.text(i, 8, d["reason"])

    # ---------- 03 乘数 ----------
    s03 = SB("03乘数", {1: 14, 2: 14, 3: 10, 4: 10, 5: 10, 6: 12, 7: 10, 8: 14})
    s03.text(1, 1, "价值比率乘数计算表", 1)
    s03.text(2, 1, "金额单位：%s；乘数为倍" % "万元")
    heads = ["公司简称", "证券代码", "PB", "PE", "PS", "EV/EBITDA", "修正系数", "总市值(万元)"]
    for i, h in enumerate(heads, start=1):
        s03.text(4, i, h, 1)
    for i, row in enumerate(included, start=5):
        s03.text(i, 1, row["name"])
        s03.text(i, 2, row["code"])
        s03.set(i, 3, row["PB"], None, 2)
        s03.set(i, 4, row["PE"], None, 2)
        s03.set(i, 5, row["PS"], None, 2)
        s03.set(i, 6, row["EV_EBITDA"], None, 2)
        s03.set(i, 7, row["correction"], None, 2)
        s03.set(i, 8, row["market_cap"], None, 2)
    last = 5 + n - 1
    med_row = last + 2
    s03.text(med_row, 1, "中位数（MAD 剔除后）", 1)
    for col, key in ((3, "PB"), (4, "PE"), (5, "PS"), (6, "EV_EBITDA")):
        agg = mult["by_multiple"].get(key) or {}
        letter = xlsxio.col_letter(col)
        s03.set(med_row, col, agg.get("median"),
                "=MEDIAN(%s5:%s%d)" % (letter, letter, last) if n else None, 2)
    s03.text(med_row + 1, 1, "有效样本数")
    for col, key in ((3, "PB"), (4, "PE"), (5, "PS"), (6, "EV_EBITDA")):
        s03.set(med_row + 1, col, (mult["by_multiple"].get(key) or {}).get("n"))
    s03.text(med_row + 2, 1, "加权有效乘数（×修正）", 1)
    for col, key in ((3, "PB"), (4, "PE"), (5, "PS"), (6, "EV_EBITDA")):
        s03.set(med_row + 2, col, (mult["by_multiple"].get(key) or {}).get("weighted_adj"), None, 2)

    # ---------- 02 修正系数 ----------
    s02 = SB("02修正系数", {1: 18})
    s02.text(1, 1, "财务指标与价值比率修正系数表", 1)
    s02.text(2, 1, "打分规则：100 +（可比−标的）÷间距(5)×步长(5)，截断 95~105；类别权重各 25%")
    s02.text(4, 1, "财务指标一览", 1)
    s02.text(5, 1, "指标", 1)
    s02.text(5, 2, "标的公司", 1)
    for i, row in enumerate(included, start=3):
        s02.text(5, i, row["name"], 1)
    label_map = [
        ("gross_margin", "毛利率(%)"), ("roa", "总资产报酬率(%)"),
        ("ar_turnover", "应收账款周转率(次)"), ("inventory_turnover", "存货周转率(次)"),
        ("current_asset_turnover", "流动资产周转率(次)"), ("debt_ratio", "资产负债率(%)"),
        ("quick_ratio", "速动比率"), ("revenue_growth", "营收增长率(%)"),
    ]
    ti = mult["target_indicators"]
    r = 6
    for key, label in label_map:
        s02.text(r, 1, label)
        s02.set(r, 2, _r2(ti.get(key)), None, 2)
        for i, row in enumerate(included, start=3):
            s02.set(r, i, _r2(row["indicators"].get(key)), None, 2)
        r += 1

    score_start = r + 2
    s02.text(score_start - 1, 1, "指标得分（100 为持平）", 1)
    s02.text(score_start, 1, "指标", 1)
    s02.text(score_start, 2, "标的公司", 1)
    for i, row in enumerate(included, start=3):
        s02.text(score_start, i, row["name"], 1)
    rr = score_start + 1
    for key, label in label_map:
        s02.text(rr, 1, label)
        s02.set(rr, 2, 100, None, 2)
        for i, row in enumerate(included, start=3):
            det = included[i - 3]["correction_detail"]["indicators"].get(key) or {}
            s02.set(rr, i, det.get("score"), None, 2)
        rr += 1

    corr_row = rr + 1
    s02.text(corr_row, 1, "修正系数（类别加权）", 1)
    s02.set(corr_row, 2, 1.0, None, 2)
    for i, row in enumerate(included, start=3):
        s02.set(corr_row, i, row["correction"], None, 2)
    overall_row = corr_row + 1
    s02.text(overall_row, 1, "加权修正系数", 1)
    if n:
        rng_corr = "C%d:%s%d" % (corr_row, xlsxio.col_letter(2 + n), corr_row)
        rng_w = "'05筛选'!D5:D%d" % (4 + n)
        s02.set(overall_row, 2, mult["correction"]["overall"],
                "=SUMPRODUCT(%s,%s)/SUM(%s)" % (rng_corr, rng_w, rng_w), 2)
    s02.text(overall_row + 2, 1, "说明：打分与修正为智能体复算值，评估师可调整间距/权重后重算。")

    # ---------- 06 折扣 ----------
    disc = adj["dlom_detail"]
    s06 = SB("06折扣", {1: 24, 2: 16, 3: 50})
    s06.text(1, 1, "流动性折扣与非经营性资产调整", 1)
    s06.text(3, 1, "项目", 1)
    s06.text(3, 2, "数值", 1)
    s06.text(3, 3, "来源/说明", 1)
    s06.text(4, 1, "上市公司PB均值")
    s06.set(4, 2, disc.get("listed_pb_mean"), None, 2)
    s06.text(4, 3, _src_text(disc.get("source", {}).get("listed")))
    s06.text(5, 1, "交易案例PB")
    s06.set(5, 2, disc.get("trade_pb"), None, 2)
    s06.text(5, 3, _src_text(disc.get("source", {}).get("trade")))
    s06.text(6, 1, "流动性折扣 DLOM", 1)
    s06.set(6, 2, adj["dlom"], "=1-B5/B4" if disc.get("listed_pb_mean") else None, 3)
    s06.text(6, 3, adj["dlom_mode"])
    s06.text(7, 1, "非经营性资产净额")
    s06.set(7, 2, adj["non_operating"], None, 2)
    s06.text(7, 3, adj["non_operating_mode"])
    s06.text(8, 1, "控股权溢价 DLOC")
    s06.set(8, 2, adj["dloc"], None, 3)
    s06.text(8, 3, adj["dloc_mode"])

    # ---------- 01 测算 ----------
    s01 = SB("01股权测算表", {1: 22, 2: 16})
    s01.text(1, 1, "股权价值测算表（智能体初步底稿）", 1)
    s01.text(2, 1, "金额单位：人民币万元；评估基准日：%s" % (val["reconciliation"].get("period") or ""))
    s01.text(3, 1, "标的：%s" % target)
    s01.text(5, 1, "项目", 1)
    s01.text(5, 2, "标的公司", 1)
    for i, row in enumerate(included, start=3):
        s01.text(5, i, row["name"], 1)
    s01.text(6, 1, "证券代码")
    for i, row in enumerate(included, start=3):
        s01.text(6, i, row["code"])
    s01.text(7, 1, "市净率")
    for i in range(n):
        s01.set(7, 3 + i, included[i]["PB"],
                "='03乘数'!%s%d" % (xlsxio.col_letter(3), 5 + i), 2)
    s01.text(8, 1, "修正系数")
    for i in range(n):
        s01.set(8, 3 + i, included[i]["correction"],
                "='02修正系数'!%s%d" % (xlsxio.col_letter(3 + i), corr_row), 2)
    s01.text(9, 1, "权重")
    for i in range(n):
        s01.set(9, 3 + i, included[i]["weight"],
                "='05筛选'!D%d" % (5 + i), 2)
    if n:
        letters = "%s:%s" % (xlsxio.col_letter(3), xlsxio.col_letter(2 + n))
        s01.set(10, 2, mult["by_multiple"].get("PB", {}).get("weighted_adj"),
                "=SUMPRODUCT(%s7,%s8,%s9)/SUM(%s9)" % (letters, letters, letters, letters), 2)
        s01.set(11, 2, mult["correction"]["overall"],
                "=SUMPRODUCT(%s8,%s9)/SUM(%s9)" % (letters, letters, letters), 2)
    s01.text(10, 1, "加权有效市净率（乘数×修正）", 1)
    s01.text(11, 1, "加权修正系数（展示）", 1)
    rec = val["reconciliation"]
    s01.text(12, 1, "账面净资产（归母）")
    s01.set(12, 2, rec.get("book_equity"), None, 2)
    s01.text(13, 1, "非经营性资产净额")
    s01.set(13, 2, adj["non_operating"], "='06折扣'!B7", 2)
    s01.text(14, 1, "流动性折扣")
    s01.set(14, 2, adj["dlom"], "='06折扣'!B6", 3)
    s01.text(15, 1, "控股权溢价")
    s01.set(15, 2, adj["dloc"], "='06折扣'!B8", 3)
    s01.text(16, 1, "评估值（中值）", 1)
    s01.set(16, 2, val["valuation"]["mid"], "=B10*B12*(1-B14)*(1+B15)+B13", 2)
    s01.text(17, 1, "增值额")
    s01.set(17, 2, None, "=B16-B12", 2)
    s01.text(18, 1, "增值率")
    s01.set(18, 2, rec.get("premium_rate"), "=IF(B12=0,\"\",B17/B12)", 3)
    s01.text(21, 1, "估值区间（低/中/高）", 1)
    s01.set(21, 2, val["valuation"]["low"], None, 2)
    s01.set(21, 3, val["valuation"]["mid"], None, 2)
    s01.set(21, 4, val["valuation"]["high"], None, 2)
    s01.text(22, 1, "结论状态")
    s01.text(22, 2, val["conclusion"]["status"])
    s01.text(23, 1, "可用方法")
    s01.text(23, 2, "、".join(m["name"] for m in val["methods"] if m["available"]) or "无")
    s01.text(25, 1, "人机边界声明")
    s01.text(25, 2, val["conclusion"]["human_boundary"])

    # ---------- 09 来源索引 ----------
    s09 = SB("09来源索引", {1: 28, 2: 18, 3: 50, 4: 22, 5: 10})
    s09.text(1, 1, "单元格级来源索引（每个数字可回溯）", 1)
    for i, h in enumerate(["指标键", "数值", "来源文件", "工作表", "单元格"], start=1):
        s09.text(3, i, h, 1)
    r = 4
    for item in (ctx.get("registry") or {}).get("items", []):
        if item.get("value") is None:
            continue
        s09.text(r, 1, item["key"])
        s09.set(r, 2, _r2(item["value"]), None, 2)
        s09.text(r, 3, item.get("file") or ("公式：" + str(item.get("formula"))[:80] if item.get("formula") else ""))
        s09.text(r, 4, item.get("sheet") or "")
        s09.text(r, 5, item.get("cell") or "")
        r += 1

    # ---------- 10 差异 ----------
    s10 = SB("10差异分析", {1: 20, 2: 16, 3: 16, 4: 14, 5: 40})
    s10.text(1, 1, "与历史估值底稿差异分析", 1)
    for i, h in enumerate(["项目", "历史底稿", "智能体", "差异", "原因"], start=1):
        s10.text(3, i, h, 1)
    r = 4
    for it in (diff_data.get("items") or []):
        s10.text(r, 1, it["item"])
        s10.set(r, 2, it.get("historical"), None, 2)
        s10.set(r, 3, it.get("ours"), None, 2)
        s10.set(r, 4, it.get("diff"), None, 2)
        s10.text(r, 5, "%s（%s）" % (it.get("reason", ""), it.get("status", "")))
        r += 1
    s10.text(r + 1, 1, "复核清单（按差异金额降序）", 1)
    r += 2
    for it in (diff_data.get("review") or []):
        s10.text(r, 1, it["item"])
        s10.set(r, 2, it.get("historical"), None, 2)
        s10.set(r, 3, it.get("ours"), None, 2)
        s10.set(r, 4, it.get("diff"), None, 2)
        s10.text(r, 5, it.get("reason", ""))
        r += 1

    # ---------- 封面 ----------
    cover = SB("00封面", {1: 22, 2: 46})
    cover.text(1, 1, "股权投资被投企业估值底稿（初步）", 1)
    cover.text(3, 1, "标的")
    cover.text(3, 2, target)
    cover.text(4, 1, "评估基准日")
    cover.text(4, 2, str(rec.get("period") or ""))
    cover.text(5, 1, "资料完整性")
    cover.text(5, 2, "%d 张报表；%d 项校验" % (len(fd.statement_sheets), len(ctx.get("checks") or [])))
    cover.text(6, 1, "可比公司")
    cover.text(6, 2, "%d 家入选" % n)
    cover.text(7, 1, "估值结论")
    cover.text(7, 2, "低 %.2f / 中 %.2f / 高 %.2f 万元" % (
        val["valuation"]["low"] or 0, val["valuation"]["mid"] or 0, val["valuation"]["high"] or 0))
    cover.text(8, 1, "结论状态")
    cover.text(8, 2, val["conclusion"]["status"])
    cover.text(10, 1, "人机边界")
    cover.text(10, 2, val["conclusion"]["human_boundary"])

    sheets = [cover.spec(), s01.spec(), s02.spec(), s03.spec(), s05.spec(), s06.spec(),
              s09.spec(), s10.spec()]
    xlsxio.write_workbook(path, sheets)
    return path


def _src_text(src):
    if not src:
        return "资料包未提供，采用经验值/科目识别"
    return "%s / %s / %s" % (src.get("file", "").split("\\")[-1], src.get("sheet", ""), src.get("cell", ""))
