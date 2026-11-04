"""一条命令产出评测报告（F-11）。

用法::

    python eval.py                        # 留一专题（LOTO），默认写 reports/eval_report.json
    python eval.py --mode single          # 单遍评测，速度快，供回归用
    python eval.py --param min_option_coverage=0.26

评测阶段是全项目**唯一**读取 ``conclusions.json`` 结论/证据标注与
``evidence_samples.json`` 原文区间的地方；推理链路不接触这些字段。
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

from veri_chain.config import DEFAULT_TOPICS_ROOT
from veri_chain.evaluate import evaluate_all, leave_one_topic_out, write_report
from run import parse_params


def _print_summary(report: dict) -> None:
    print(f"mode={report['mode']} topics={report['overall'].get('topics', 0)}")
    header = f"{'held_out':<26}{'P':>7}{'R':>7}{'F1':>7}{'anchor':>8}{'elem':>7}{'conf':>7}"
    print(header)
    print("-" * len(header))
    for fold in report["folds"]:
        m = fold["metrics"]
        print(
            f"{fold['held_out'][:24]:<26}"
            f"{m.get('evidence_precision', 0):>7.3f}"
            f"{m.get('evidence_recall', 0):>7.3f}"
            f"{m.get('evidence_f1', 0):>7.3f}"
            f"{m.get('anchor_success_rate', 0):>8.3f}"
            f"{m.get('conclusion_element_coverage', 0):>7.3f}"
            f"{m.get('conflict_identification_rate', 0):>7.3f}"
        )
    overall = report["overall"]
    print("-" * len(header))
    print(
        f"{'OVERALL':<26}{overall.get('evidence_precision', 0):>7.3f}"
        f"{overall.get('evidence_recall', 0):>7.3f}{overall.get('evidence_f1', 0):>7.3f}"
        f"{overall.get('anchor_success_rate', 0):>8.3f}"
        f"{overall.get('conclusion_element_coverage', 0):>7.3f}"
        f"{overall.get('conflict_identification_rate', 0):>7.3f}"
    )
    print(f"ACCEPT={'PASS' if report['acceptance']['passed'] else 'FAIL'}")
    for item in report["acceptance"]["items"]:
        flag = "ok  " if item["passed"] else "FAIL"
        print(f"  {flag} {item['name']:<32} value={item['value']} threshold={item['threshold']}")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="赛道03：留一专题评测")
    parser.add_argument("--topics-root", type=Path, default=DEFAULT_TOPICS_ROOT)
    parser.add_argument("--mode", choices=("loto", "single"), default="loto")
    parser.add_argument("--out", type=Path, default=Path("reports/eval_report.json"))
    parser.add_argument("--param", action="append", default=[])
    parser.add_argument("--quiet", action="store_true")
    args = parser.parse_args(argv)

    params = parse_params(args.param)
    if args.mode == "loto":
        report = leave_one_topic_out(args.topics_root, params, progress=not args.quiet)
    else:
        report = evaluate_all(args.topics_root, params, progress=not args.quiet)
    path = write_report(report, args.out)
    if not args.quiet:
        _print_summary(report)
        print(f"报告：{path}")
    return 0 if report["acceptance"]["passed"] else 1


if __name__ == "__main__":
    sys.exit(main())
