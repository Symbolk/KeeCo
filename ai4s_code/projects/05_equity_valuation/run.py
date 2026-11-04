# -*- coding: utf-8 -*-
"""赛道 05 入口：单标的 / 全量 / 批量估值。

示例
----
python run.py --list
python run.py --target 标的1-JYHNT
python run.py --all
python run.py --batch --workers 4
"""
import argparse
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)

import config  # noqa: E402
from valx import batch, ingest, pipeline  # noqa: E402


def _fmt_money(v):
    return "—" if v is None else "%.2f 万元" % v


def _print_one(res):
    v = res["valuation"]["valuation"]
    c = res["valuation"]["conclusion"]
    print("[%s] %s" % (res["target_id"], c.get("status")))
    print("  区间：低 %s / 中 %s / 高 %s" % (_fmt_money(v.get("low")), _fmt_money(v.get("mid")),
                                            _fmt_money(v.get("high"))))
    print("  可比公司：%d 家入选（候选 %d 家）" % (len(res["comparables"]["included"]),
                                                  res["comparables"]["candidates"]))
    print("  净值产：%s；修正系数 %.6f；DLOM %.2f%%；非经营净资产 %s" % (
        _fmt_money(res["valuation"]["reconciliation"].get("book_equity")),
        res["multiples"]["correction"]["overall"],
        (res["adjustments"]["dlom"] or 0) * 100,
        _fmt_money(res["adjustments"]["non_operating"])))
    d = res["diff"]["history"]["summary"]
    print("  与历史底稿：可比 %d 项，一致 %d 项，差异 %d 项，缺失 %d 项" % (
        d["compared"], d["consistent"], d["diff"], d["missing"]))
    mk = res["diff"]["multiples_check"]
    if mk.get("n"):
        print("  PB 复算：%d 家，一致率 %.2f，MAPE %.4f" % (mk["n"], mk["rate"], mk["mape"]))
    print("  溯源覆盖率：%.2f%%；问题 %d 条；耗时 %.2fs" % (
        res["audit"]["coverage"] * 100, len(res["issues"]), res["meta"]["elapsed_sec"]))
    if res.get("artifacts"):
        print("  底稿：%s" % res["artifacts"]["xlsx"])


def main(argv=None):
    ap = argparse.ArgumentParser(description="股权投资被投企业估值辅助智能体")
    ap.add_argument("--target", action="append", help="标的目录名，可重复")
    ap.add_argument("--all", action="store_true", help="顺序处理全部标的")
    ap.add_argument("--batch", action="store_true", help="线程池批量处理")
    ap.add_argument("--workers", type=int, default=config.BATCH_WORKERS)
    ap.add_argument("--list", action="store_true", help="列出标的")
    ap.add_argument("--data-root", default=None)
    ap.add_argument("--out", default=None)
    ap.add_argument("--no-write", action="store_true", help="只计算不落盘")
    ap.add_argument("--json", action="store_true", help="输出完整 JSON")
    args = ap.parse_args(argv)

    targets = ingest.discover(args.data_root)
    if args.list:
        for tf in targets:
            print("%-28s 基础 %d / 财务 %d / 历史 %d %s" % (
                tf.target_id, len(tf.basic), len(tf.financial), len(tf.historical),
                " ".join(tf.issues)))
        print("合计 %d 个标的，%d 个文件" % (len(targets), ingest.summary(targets)["files"]))
        return 0

    picked = targets
    if args.target:
        wanted = set(args.target)
        picked = [tf for tf in targets if tf.target_id in wanted]
        missing = wanted - {tf.target_id for tf in picked}
        if missing:
            print("未找到标的：%s" % "、".join(sorted(missing)), file=sys.stderr)
            return 2
    if args.batch:
        summary = batch.run_batch(args.data_root, args.out, workers=args.workers,
                                  write_files=not args.no_write, targets=picked)
        print("批量完成：%d/%d 成功，耗时 %.2fs" % (summary["ok"], summary["targets"],
                                                    summary["elapsed_sec"]))
        for row in summary["rows"]:
            if row["status"] == "ok":
                print("  %-28s 中值 %s，可比 %d 家，%s" % (
                    row["target_id"], _fmt_money(row["valuation_mid"]),
                    row["comparable_count"], row["conclusion"]))
            else:
                print("  %-28s 失败：%s" % (row["target_id"], row["error"]))
        print("汇总：%s" % summary["summary_path"])
        return 0 if summary["failed"] == 0 else 1

    results = []
    for tf in picked:
        res = pipeline.analyze(tf, out_dir=args.out, write_files=not args.no_write)
        results.append(res)
        _print_one(res)
    if args.json:
        print(json.dumps(results, ensure_ascii=False, indent=2, default=str))
    return 0


if __name__ == "__main__":
    sys.exit(main())
