# -*- coding: utf-8 -*-
"""赛道 05 验收评测：跑全量标的并按可量化口径打分。

评测项
------
1. 解析成功率：成功接入的标的数 / 标的总数
2. 三表完整率：营业收入、净利润、总资产、净资产均有值的标的占比
3. 勾稽通过率：资产=负债+权益一项为 pass 的标的占比
4. 市场法覆盖：可比 >= 2 家、能出初步结论的标的占比
5. 可比重合度：我方入选可比 vs 历史底稿 01 表所列可比（按证券代码）
6. PB 复算 MAPE：我方 PB vs 历史底稿 03 表 PB
7. 折扣/非经营资产偏差：与历史底稿同项的相对偏差
8. 评估值差异率：与历史底稿评估值的相对偏差（口径一致时才可比）
9. 溯源覆盖率：审计登记项中有 file/sheet/cell 或 formula 的占比
10. 公式保留：生成底稿中的公式单元格总数

用法
----
python eval.py                 # 跑全量后评测
python eval.py --reuse         # 复用 out/ 下已有结果
"""
import argparse
import glob
import json
import os
import re
import sys
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)

import config  # noqa: E402
from valx import batch, diff, ingest, xlsxio  # noqa: E402


def _load(path):
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def historical_comp_codes(hist_path):
    """从历史底稿核心测算表读取可比公司：公司简称行 + 其下方证券代码行。"""
    out = {}
    if not hist_path or not os.path.exists(hist_path):
        return out
    try:
        wb = xlsxio.read_workbook(hist_path, max_rows=80)
    except Exception:  # noqa: BLE001
        return out
    for xs in wb.sheets:
        if not xs.name.startswith(diff.CALC_SHEETS):
            continue
        for r in range(1, min(xs.max_row(), 20) + 1):
            cols = [c for c in range(1, xs.max_col() + 1) if xs.text(r, c).strip() == "公司简称"]
            if not cols:
                continue
            name_row = r
            code_row = None
            for rr in range(r + 1, min(r + 4, xs.max_row()) + 1):
                if any(xs.text(rr, c).strip() == "证券代码"
                       for c in range(1, xs.max_col() + 1)):
                    code_row = rr
                    break
            if code_row is None:
                continue
            for c in range(1, xs.max_col() + 1):
                code = xs.text(code_row, c).strip()
                name = xs.text(name_row, c).strip()
                if re.match(r"^\d{6}\.(SH|SZ|BJ)$", code) and name:
                    out[name] = code
            if out:
                return out
    return out


def _count_formulas(path):
    n = 0
    try:
        with zipfile.ZipFile(path) as z:
            for name in z.namelist():
                if name.startswith("xl/worksheets/sheet"):
                    n += len(re.findall(r"<f[ >]", z.read(name).decode("utf-8", "ignore")))
    except Exception:  # noqa: BLE001
        return 0
    return n


def _rel(a, b):
    if a is None or b is None:
        return None
    return abs(a - b) / max(abs(b), 1e-9)


def _mean(vals):
    vals = [v for v in vals if v is not None]
    return sum(vals) / len(vals) if vals else None


def evaluate(rows, data_root):
    per_target = []
    for row in rows:
        tid = row["target_id"]
        item = {"target_id": tid, "status": row["status"]}
        if row["status"] != "ok":
            item["error"] = row.get("error")
            per_target.append(item)
            continue
        base = os.path.join(config.OUT_DIR, tid)
        d = _load(os.path.join(base, "valuation.json"))
        audit = _load(os.path.join(base, "audit.json"))
        fin = d["financials"]["accounts"]
        periods = d["financials"]["periods"]
        latest = periods[0] if periods else None
        complete = all(
            any(v is not None for v in (fin.get(k) or {}).values())
            for k in ("revenue", "net_profit", "total_assets", "equity"))
        chk = next((c for c in d["checks"]["items"] if c["rule"] == "asset=liab+equity"), {})
        comps = d["comparables"]
        n_inc = len(comps["included"])

        hist_path = None
        for p in ingest.scan_target(os.path.join(data_root, tid)).historical:
            if p.lower().endswith((".xlsx", ".xlsm")):
                hist_path = p
                break
        h_comps = historical_comp_codes(hist_path)
        ours_codes = {c["code"] for c in comps["included"] if c.get("code")}
        h_codes = set(h_comps.values())
        overlap = (len(ours_codes & h_codes) / len(h_codes)) if h_codes else None

        hist_items = {i["item"]: i for i in d["diff"]["history"]["items"]}
        item.update({
            "has_statement": complete,
            "balance_check": chk.get("status"),
            "included": n_inc,
            "conclusion": d["valuation"]["conclusion"]["status"],
            "valuation_mid": d["valuation"]["valuation"]["mid"],
            "hist_comps": len(h_codes),
            "comp_overlap": overlap,
            "trace_coverage": audit["coverage"],
            "formulas": _count_formulas(os.path.join(base, "%s-智能体估值底稿.xlsx" % tid)),
            "pb_mape": d["diff"]["multiples_check"]["mape"],
            "pb_n": d["diff"]["multiples_check"]["n"],
            "dlom_rel": hist_items.get("流动性折扣", {}).get("rel"),
            "nonop_rel": hist_items.get("非经营资产", {}).get("rel"),
            "value_rel": hist_items.get("评估值", {}).get("rel"),
            "hist_value": hist_items.get("评估值", {}).get("historical"),
            "hist_method": hist_items.get("估值方法口径", {}).get("historical", "PB"),
            "review_count": len(d["diff"]["history"]["review"]),
            "issues": len(d["issues"]),
        })
        per_target.append(item)

    ok = [t for t in per_target if t["status"] == "ok"]
    concl = [t for t in ok if t["conclusion"] == "初步结论"]
    has_hist_val = [t for t in ok if t["hist_value"] is not None and t["hist_method"] == "PB"]
    pb_ok = [t for t in ok if t["pb_n"]]
    return {
        "targets": len(per_target),
        "parsed": len(ok),
        "parse_rate": round(len(ok) / len(per_target), 4) if per_target else 0.0,
        "statement_complete_rate": round(
            len([t for t in ok if t["has_statement"]]) / len(ok), 4) if ok else 0.0,
        "balance_pass_rate": round(
            len([t for t in ok if t["balance_check"] == "pass"]) / len(ok), 4) if ok else 0.0,
        "market_coverage": round(len(concl) / len(ok), 4) if ok else 0.0,
        "comp_overlap_mean": round(_mean([t["comp_overlap"] for t in ok]) or 0.0, 4),
        "comp_overlap_n": len([t for t in ok if t["comp_overlap"] is not None]),
        "pb_mape_mean": round(_mean([t["pb_mape"] for t in pb_ok]) or 0.0, 4),
        "pb_targets": len(pb_ok),
        "dlom_rel_mean": round(_mean([t["dlom_rel"] for t in ok]) or 0.0, 4),
        "nonop_rel_mean": round(_mean([t["nonop_rel"] for t in ok]) or 0.0, 4),
        "value_rel_mean": round(_mean([t["value_rel"] for t in has_hist_val]) or 0.0, 4),
        "value_targets": len(has_hist_val),
        "trace_min": round(min([t["trace_coverage"] for t in ok]) if ok else 0.0, 4),
        "trace_mean": round(_mean([t["trace_coverage"] for t in ok]) or 0.0, 4),
        "formulas_total": sum(t["formulas"] for t in ok),
        "review_total": sum(t["review_count"] for t in ok),
        "elapsed_sec": None,
        "per_target": per_target,
    }


def _markdown(res):
    lines = [
        "# 赛道 05 · 全量评测报告",
        "",
        "> 数据源：`%s` ｜ 生成时间：%s" % (config.DATA_ROOT, res.get("generated_at", "")),
        "",
        "## 1. 汇总指标",
        "",
        "| 指标 | 实测 | 说明 |",
        "|---|---|---|",
        "| 标的解析成功率 | %.2f%%（%d/%d） | docx/xlsx 全部可解析 |" % (
            res["parse_rate"] * 100, res["parsed"], res["targets"]),
        "| 三表完整率 | %.2f%% | 营收/净利润/总资产/净资产四项均有值 |" % (
            res["statement_complete_rate"] * 100),
        "| 勾稽通过率 | %.2f%% | “资产=负债+权益”通过 |" % (res["balance_pass_rate"] * 100),
        "| 市场法覆盖 | %.2f%% | 可比 ≥ 2 家且出初步结论 |" % (res["market_coverage"] * 100),
        "| 可比重合度 | %.2f%%（%d 个标的可核） | 我方入选 vs 历史底稿 01 表 |" % (
            res["comp_overlap_mean"] * 100, res["comp_overlap_n"]),
        "| PB 复算 MAPE | %.4f（%d 个标的） | 我方 PB vs 历史 03 表 |" % (
            res["pb_mape_mean"], res["pb_targets"]),
        "| DLOM 平均偏差 | %.2f%% | 与历史底稿流动性折扣对比 |" % (res["dlom_rel_mean"] * 100),
        "| 非经营资产平均偏差 | %.2f%% | 与历史底稿溢余资产对比 |" % (res["nonop_rel_mean"] * 100),
        "| 评估值差异率 | %.2f%%（%d 个标的可比） | 仅统计历史底稿同为 PB 口径 |" % (
            res["value_rel_mean"] * 100, res["value_targets"]),
        "| 溯源覆盖率 | 最低 %.2f%% / 平均 %.2f%% | 有 file/sheet/cell 或 formula |" % (
            res["trace_min"] * 100, res["trace_mean"] * 100),
        "| 底稿公式数 | %d | 生成 xlsx 中的 `<f>` 单元格 |" % res["formulas_total"],
        "| 复核清单条目 | %d | 与历史底稿的差异项合计 |" % res["review_total"],
        "| 批量耗时 | %.2fs | %d 线程 |" % (res["elapsed_sec"] or 0, config.BATCH_WORKERS),
        "",
        "## 2. 分标的结果",
        "",
        "| 标的 | 结论 | 中值(万元) | 可比 | 重合度 | 历史值 | 差异率 | 溯源 | 问题 |",
        "|---|---|---|---|---|---|---|---|---|",
    ]
    for t in res["per_target"]:
        if t["status"] != "ok":
            lines.append("| %s | 失败 | — | — | — | — | — | — | %s |" % (
                t["target_id"], t.get("error", "")))
            continue
        def _f(v, fmt="%.2f", suffix=""):
            return "—" if v is None else (fmt % v) + suffix
        # 历史底稿乘数口径不同（EV/S、PE）时评估值不可直接比较，差异率不展示
        vrel = t["value_rel"] if t["hist_method"] == "PB" else None
        lines.append("| %s | %s | %s | %d | %s | %s | %s | %.2f%% | %d |" % (
            t["target_id"], t["conclusion"], _f(t["valuation_mid"]), t["included"],
            _f(None if t["comp_overlap"] is None else t["comp_overlap"] * 100, "%.0f", "%"),
            _f(t["hist_value"]),
            _f(None if vrel is None else vrel * 100, "%.2f", "%"),
            t["trace_coverage"] * 100, t["issues"]))
    lines += [
        "",
        "## 3. 口径说明",
        "",
        "- 可比重合度只统计历史底稿 01 表按证券代码列示的可比公司；纵向表（如标的17）无代码行，不计入。",
        "- 评估值差异率仅统计历史底稿同为 PB 口径且能读到评估值的标的；EV/S、PE 口径差异单列为“估值方法口径”。",
        "- 三表完整率、勾稽通过率来自结构化结果，不读取任何标注。",
        "",
        "## 4. 未达项与原因",
        "",
    ]
    gaps = [t for t in res["per_target"] if t["status"] == "ok" and t["conclusion"] != "初步结论"]
    if not gaps:
        lines.append("- 无。")
    for t in gaps:
        lines.append("- %s：可比不足 2 家，仅列账面参考值（见 out/%s/issues.json）。" % (
            t["target_id"], t["target_id"]))
    return "\n".join(lines) + "\n"


def main(argv=None):
    ap = argparse.ArgumentParser(description="赛道05 验收评测")
    ap.add_argument("--data-root", default=None)
    ap.add_argument("--workers", type=int, default=config.BATCH_WORKERS)
    ap.add_argument("--reuse", action="store_true", help="复用 out/ 已有结果，不重跑")
    args = ap.parse_args(argv)

    data_root = args.data_root or config.DATA_ROOT
    if args.reuse:
        summary = _load(os.path.join(config.OUT_DIR, "batch_summary.json"))
    else:
        targets = ingest.discover(data_root)
        summary = batch.run_batch(data_root, None, workers=args.workers, targets=targets)

    res = evaluate(summary["rows"], data_root)
    res["elapsed_sec"] = summary["elapsed_sec"]
    import time
    res["generated_at"] = time.strftime("%Y-%m-%d %H:%M:%S")

    os.makedirs(config.REPORT_DIR, exist_ok=True)
    with open(os.path.join(config.REPORT_DIR, "eval_report.json"), "w", encoding="utf-8") as f:
        json.dump(res, f, ensure_ascii=False, indent=2)
    md = _markdown(res)
    with open(os.path.join(config.REPORT_DIR, "eval_summary.md"), "w", encoding="utf-8") as f:
        f.write(md)
    print(md)
    return 0


if __name__ == "__main__":
    sys.exit(main())
