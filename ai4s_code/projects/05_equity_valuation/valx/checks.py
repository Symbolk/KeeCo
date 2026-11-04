# -*- coding: utf-8 -*-
"""F-03 勾稽校验：只列问题，不静默修正。"""
import config
from valx.mapping import period_sort_key


def _pct(a, b):
    base = max(abs(a), abs(b), 1e-9)
    return abs(a - b) / base


def run_checks(fd):
    checks = []

    checks.append(_check_balance(fd))
    checks.append(_check_profit_retained(fd))
    checks.append(_check_cash(fd))
    checks.append(_check_periods(fd))
    checks.extend(_scan_anomalies(fd))
    summary = {
        "total": len([c for c in checks if c["status"] != "skip"]),
        "pass": len([c for c in checks if c["status"] == "pass"]),
        "warn": len([c for c in checks if c["status"] == "warn"]),
        "fail": len([c for c in checks if c["status"] == "fail"]),
        "skip": len([c for c in checks if c["status"] == "skip"]),
    }
    return checks, summary


def _item(rule, status, detail, source=None, suggestion=""):
    return {"rule": rule, "status": status, "detail": detail,
            "source": source or {}, "suggestion": suggestion}


def _check_balance(fd):
    a = fd.accounts.get("total_assets") or {}
    l = fd.accounts.get("total_liabilities") or {}
    e = fd.accounts.get("equity_total") or fd.accounts.get("equity") or {}
    periods = [p for p in fd.periods if p in a and p in l and p in e]
    if not periods:
        return _item("asset=liab+equity", "skip", "资产/负债/权益科目不完整，无法校验",
                     suggestion="补齐三表科目或核实表头")
    bad = []
    for p in periods:
        diff = a[p] - (l[p] + e[p])
        if _pct(a[p], l[p] + e[p]) > config.MONEY_TOLERANCE:
            bad.append({"period": p, "assets": round(a[p], 2), "liab_plus_equity": round(l[p] + e[p], 2),
                        "diff": round(diff, 2), "source": fd.sources.get(("total_assets", p))})
    if bad:
        return _item("asset=liab+equity", "fail",
                     "资产≠负债+权益，%d 个期间存在差异" % len(bad), bad[0],
                     "核对合并/母公司口径及少数股东权益")
    return _item("asset=liab+equity", "pass",
                 "%d 个期间资产=负债+所有者权益（容差 %.1f%%）" % (len(periods), config.MONEY_TOLERANCE * 100))


def _check_profit_retained(fd):
    np_ = fd.accounts.get("net_profit") or {}
    re_ = fd.accounts.get("undistributed_profit") or {}
    periods = [p for p in fd.periods if p in np_ and p in re_]
    if len(periods) < 2:
        return _item("profit_to_retained", "skip", "未分配利润或净利润不足以比较两期",
                     suggestion="补齐资产负债表未分配利润")
    cur, prev = periods[0], periods[1]
    delta = re_[cur] - re_[prev]
    profit = np_[cur]
    if profit and delta < 0 and profit > 0 and abs(delta) > abs(profit) * 1.5 + 1:
        return _item("profit_to_retained", "warn",
                     "本期盈利但未分配利润减少 %.2f 万元（可能存在分红/追溯调整）" % abs(delta),
                     fd.sources.get(("undistributed_profit", cur)),
                     "核实分红、合并范围变化或以前年度损益调整")
    if profit and delta > abs(profit) * 1.5 + 1:
        return _item("profit_to_retained", "warn",
                     "未分配利润增加 %.2f 万元超过净利润 %.2f 万元" % (delta, profit),
                     fd.sources.get(("net_profit", cur)),
                     "核实资本公积转增、股东投入或口径差异")
    return _item("profit_to_retained", "pass",
                 "未分配利润变动 %.2f 万元与净利润 %.2f 万元方向/量级匹配" % (delta, profit))


def _check_cash(fd):
    cash_bs = fd.accounts.get("cash") or {}
    cash_cf = fd.accounts.get("closing_cash") or {}
    periods = [p for p in fd.periods if p in cash_bs and p in cash_cf]
    if not periods:
        return _item("cash_to_balance", "skip", "现金流量表期末现金或货币资金缺失",
                     suggestion="核对现金流量表是否随资料提供")
    bad = []
    for p in periods:
        if _pct(cash_bs[p], cash_cf[p]) > config.MONEY_TOLERANCE:
            bad.append({"period": p, "balance_cash": round(cash_bs[p], 2),
                        "cf_closing": round(cash_cf[p], 2)})
    if bad:
        return _item("cash_to_balance", "fail",
                     "期末现金与货币资金不一致（%s）" % bad[0]["period"], bad[0],
                     "核对受限资金、现金等价物口径")
    return _item("cash_to_balance", "pass", "%d 个期间期末现金≈货币资金" % len(periods))


def _check_periods(fd):
    sheets = fd.statement_sheets or {}
    if len(sheets) < 2:
        return _item("period_consistency", "skip", "仅识别到 %d 张报表，无法跨表核对" % len(sheets),
                     suggestion="确认三表是否齐全")
    overlap = set(fd.periods)
    if not overlap:
        return _item("period_consistency", "fail", "未解析出报告期", suggestion="检查表头日期格式")
    return _item("period_consistency", "pass",
                 "识别报表 %d 张，报告期 %s" % (len(sheets), "、".join(fd.periods[:4])))


def _scan_anomalies(fd):
    out = []
    rev = fd.accounts.get("revenue") or {}
    if len(rev) >= 2:
        ps = sorted(rev, key=period_sort_key)
        cur, prev = ps[0], ps[1]
        if rev[prev]:
            g = (rev[cur] - rev[prev]) / abs(rev[prev])
            if abs(g) > config.ANOMALY_GROWTH:
                out.append(_item("anomaly_scan", "warn",
                                 "营业收入同比变动 %.1f%%（%s→%s）" % (g * 100, prev, cur),
                                 fd.sources.get(("revenue", cur)),
                                 "核实收入确认口径或合并范围变化"))
    for acct in ("total_assets", "total_liabilities", "equity", "revenue"):
        for p, v in (fd.accounts.get(acct) or {}).items():
            if v < 0:
                out.append(_item("anomaly_scan", "warn", "%s 在 %s 为负值 %.2f" % (acct, p, v),
                                 fd.sources.get((acct, p)), "核实是否为资不抵债或录入错误"))
    missing = [a for a in ("revenue", "net_profit", "total_assets", "total_liabilities", "equity")
               if not fd.has(a)]
    if missing:
        out.append(_item("anomaly_scan", "fail", "关键科目缺失：%s" % "、".join(missing),
                         suggestion="人工确认科目映射表"))
    if not out:
        out.append(_item("anomaly_scan", "pass", "未发现同比突变/负值/关键科目缺失"))
    return out
