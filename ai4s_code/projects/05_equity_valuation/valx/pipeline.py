# -*- coding: utf-8 -*-
"""端到端编排：F-01 解析 → F-02 结构化 → F-03 校验 → F-04 归集 →
F-05 筛选 → F-06 乘数 → F-07 调整 → F-08 估值 → F-09 底稿 → F-10 差异 → F-12 审计。
"""
import json
import os
import time

import config
from valx import adjustments, audit, checks, comps, diff, docxio, ingest, mapping, multiples, profile, valuation, workbook


def _out_paths(out_dir, target_id):
    base = os.path.join(out_dir, target_id)
    return {
        "base": base,
        "json": os.path.join(base, "valuation.json"),
        "xlsx": os.path.join(base, "%s-智能体估值底稿.xlsx" % target_id),
        "audit": os.path.join(base, "audit.json"),
        "issues": os.path.join(base, "issues.json"),
    }


def _hist_workbook(tf):
    for p in tf.historical:
        if p.lower().endswith((".xlsx", ".xlsm")):
            return p
    return None


def analyze(target, out_dir=None, write_files=True):
    t0 = time.time()
    out_dir = out_dir or config.OUT_DIR
    tf = target if isinstance(target, ingest.TargetFiles) else ingest.scan_target(target)
    paths = _out_paths(out_dir, tf.target_id)
    reg = audit.SourceRegistry(tf.target_id)
    issues = list(tf.issues)

    # F-01 / F-04
    prof = {}
    basic_docx = [p for p in tf.basic if p.lower().endswith(".docx")]
    if basic_docx:
        try:
            doc = docxio.read_docx(basic_docx[0])
            prof = profile.parse_profile(doc)
            prof["source"] = {"file": basic_docx[0]}
        except Exception as exc:  # noqa: BLE001
            issues.append("基础资料解析失败：%s" % exc)
    else:
        issues.append("无 docx 基础资料")

    # F-02
    fd = mapping.load_financials(tf, registered_capital=prof.get("registered_capital"))
    mapping.derived_accounts(fd)
    issues.extend(fd.issues)

    for acct, periods in fd.accounts.items():
        for p, v in periods.items():
            src = fd.sources.get((acct, p), {})
            key = "fin.%s.%s" % (acct, p)
            if not src and acct == "interest_bearing_debt":
                # 有息负债为派生科目，登记计算式而非原始单元格
                reg.calced(key, round(v, 2), "短期借款+长期借款+应付债券",
                           ["fin.short_loan.%s" % p, "fin.long_loan.%s" % p,
                            "fin.bond_payable.%s" % p])
                continue
            if not src and acct == "equity":
                # 权益合并键：归母优先，缺失时取权益合计
                reg.calced(key, round(v, 2), "归母所有者权益（缺失时取所有者权益合计）",
                           ["fin.equity_parent.%s" % p, "fin.equity_total.%s" % p])
                continue
            reg.put(key, round(v, 2), src.get("file"), src.get("sheet"), src.get("cell"),
                    "三表结构化")

    # F-03
    check_items, check_summary = checks.run_checks(fd)

    # F-05 / F-06
    hist = _hist_workbook(tf)
    universe, uni_meta, uni_issues = comps.load_universe(
        tf.historical, target_id=tf.target_id,
        target_name=prof.get("company_name") or "")
    issues.extend(uni_issues)
    ctx = comps.make_context(fd, prof)
    if ctx.get("revenue") is None:
        issues.append("标的营业收入缺失，规模筛选不可用")
    comp_details, included = comps.select(universe, ctx)
    mult = multiples.build_multiples(fd, included, None)

    # F-07
    adj = adjustments.build(fd, hist, scope=ctx.get("scope") or "")
    issues.extend(adj["issues"])

    # F-08
    valu = valuation.run_valuation(fd, mult, adj,
                                   len(mult.get("valuation_candidates") or included))

    used_codes = {c["code"] for c in (mult.get("valuation_candidates") or [])}
    included_view = [c for c in included if c["code"] in used_codes] or included

    # F-10
    hist_data = diff.read_historical(hist)
    hist_pb = diff.historical_comp_multiples(hist)
    ours_for_diff = {
        "correction": (mult["by_multiple"].get("PB") or {}).get("weighted_adj")
                      or mult["correction"]["overall"],
        "book_equity": valu["reconciliation"]["book_equity"],
        "operating_equity": valu["reconciliation"].get("operating_equity"),
        "non_operating": adj["non_operating"],
        "dlom": adj["dlom"],
        "value": valu["valuation"]["mid"],
        "premium_rate": valu["reconciliation"]["premium_rate"],
    }
    diff_data = diff.compare(hist_data, ours_for_diff)
    mult_check = diff.compare_multiples(hist_pb, mult["candidates"])

    # 审计登记（估值链路）
    src_disc = adj["dlom_detail"].get("source", {})
    if src_disc.get("stated") or src_disc.get("trade"):
        reg.put("adj.dlom", adj["dlom"], src_disc.get("stated", {}).get("file")
                or src_disc.get("trade", {}).get("file"),
                src_disc.get("stated", {}).get("sheet") or src_disc.get("trade", {}).get("sheet"),
                src_disc.get("stated", {}).get("cell") or src_disc.get("trade", {}).get("cell"),
                adj["dlom_mode"])
    else:
        reg.calced("adj.dlom", adj["dlom"], "无可用折扣数据，取行业经验值",
                   ["config.DLOM_FALLBACK"])
    src_sur = adj["non_operating_detail"].get("source", {})
    if src_sur.get("asset"):
        reg.put("adj.non_operating", adj["non_operating"],
                src_sur.get("asset", {}).get("file"), src_sur.get("asset", {}).get("sheet"),
                src_sur.get("asset", {}).get("cell"), adj["non_operating_mode"])
    else:
        reg.calced("adj.non_operating", adj["non_operating"],
                   "非经营性资产科目账面值合计",
                   ["fin.%s" % a["account"] for a in adj.get("non_operating_accounts") or []])
    reg.calced("mult.correction", mult["correction"]["overall"],
               "100/得分，类别加权（8 项可用指标）",
               ["fin.revenue.%s" % (fd.periods[0] if fd.periods else "-"),
                "fin.net_profit.%s" % (fd.periods[0] if fd.periods else "-")])
    reg.calced("valuation.mid", valu["valuation"]["mid"],
               "评估值 = 加权有效市净率×账面净资产×(1-DLOM)×(1+DLOC)+非经营净资产",
               ["mult.correction", "adj.dlom", "adj.non_operating"])

    registry = reg.to_dict()
    investees = [item for item in (prof.get("long_term_investments") or []) if item.get("name")]
    subjects = []
    if len(investees) >= 2:
        issues.append(
            "一个文件夹是一个项目。该项目有 %d 个被投主体，须分户估值后汇总；"
            "当前没有分户三表，不能把组合包当成一家公司给出市场法结论" % len(investees))
        subjects = [{"name": item.get("name"), "book_value": item.get("book_value"),
                     "ratio": item.get("ratio"), "status": "缺单户财报"}
                    for item in investees]

    result = {
        "target_id": tf.target_id,
        "meta": {
            "generated_at": time.strftime("%Y-%m-%d %H:%M:%S"),
            "elapsed_sec": None,
            "data_root": config.DATA_ROOT,
            "human_boundary": config.HUMAN_BOUNDARY,
        },
        "profile": {k: v for k, v in prof.items() if k != "locations"},
        "financials": {
            "periods": fd.periods,
            "accounts": {k: {p: round(v, 2) for p, v in sorted(vals.items())}
                         for k, vals in fd.accounts.items()},
            "layout": fd.layout,
            "statement_sheets": fd.statement_sheets,
            "unit_notes": fd.unit_notes,
            "manual_confirm": fd.manual_confirm,
        },
        "checks": {"items": check_items, "summary": check_summary},
        "comparables": {
            "candidates": len(comp_details),
            "included": [{"name": c["name"], "code": c["code"], "weight": c.get("weight", 0.0),
                          "reason": c["reason"], "similarity": c["similarity"],
                          "size_ratio": c["size_ratio"]}
                         for c in included_view],
            "details": comp_details,
            "universe_meta": uni_meta,
        },
        "multiples": mult,
        "adjustments": adj,
        "valuation": valu,
        "subjects": subjects,
        "project_value": None if subjects else (valu.get("valuation") or {}).get("mid"),
        "diff": {"history": diff_data, "multiples_check": mult_check},
        "sources": [v for v in registry["items"] if v.get("file")],
        "audit": {"coverage": registry["coverage"], "count": registry["count"]},
        "issues": issues,
    }
    result["meta"]["elapsed_sec"] = round(time.time() - t0, 3)

    if write_files:
        os.makedirs(paths["base"], exist_ok=True)
        workbook.build_workbook(paths["xlsx"], {
            "target": tf.target_id, "profile": prof, "financials": fd,
            "checks": check_items, "comps": comp_details,
            "multiples": mult, "adjustments": adj, "valuation": valu,
            "diff": diff_data, "registry": registry,
        })
        reg.save(paths["audit"])
        with open(paths["json"], "w", encoding="utf-8") as f:
            json.dump(result, f, ensure_ascii=False, indent=2)
        with open(paths["issues"], "w", encoding="utf-8") as f:
            json.dump({"target_id": tf.target_id, "issues": issues,
                       "checks": check_items}, f, ensure_ascii=False, indent=2)
        result["artifacts"] = paths
    return result
