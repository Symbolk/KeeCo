# -*- coding: utf-8 -*-
"""验收评测：对照 ground_truth.json 核对计数误差、异常检出、质量等。

仅 eval.py / tests 读取 ground_truth.json，推理链路不引用。
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

import config
from src.pipeline import analyze_slide


def _run_eval():
    gt = json.loads(config.GROUND_TRUTH.read_text(encoding="utf-8"))
    tol = gt.get("count_tolerance", 0.05)
    report = {"slides": {}, "passed": True}

    for key in ("normal", "abnormal"):
        info = gt[key]
        slide = config.FIXTURES / info["slide"]
        res = analyze_slide(str(slide), config.OUT_DIR,
                            expected_count=config.EXPECTED_CHROMOSOMES)
        detected = res["summary"]["count_total"]
        expected = info["chromosome_count"]
        count_err = abs(detected - expected) / max(expected, 1)
        count_ok = count_err <= tol

        abn_detected = res["summary"]["abnormal_count"]
        abn_expected = info.get("anomaly_count", 0)
        # 异常检出：数目一致或（真值>0 且检出>0）视为通过
        if abn_expected == 0:
            anom_ok = abn_detected == 0
        else:
            anom_ok = abn_detected > 0

        q_ok = res["quality"]["passed"] == info.get("quality_passed" if key == "normal" else "abnormal_passed", True)

        slide_pass = count_ok and anom_ok and q_ok
        report["slides"][key] = {
            "slide": info["slide"],
            "detected": detected,
            "expected": expected,
            "count_error": round(count_err, 4),
            "count_ok": count_ok,
            "anomaly_detected": abn_detected,
            "anomaly_expected": abn_expected,
            "anomaly_ok": anom_ok,
            "quality_passed": res["quality"]["passed"],
            "quality_ok": q_ok,
            "by_type": res["summary"]["by_type"],
            "passed": slide_pass,
        }
        report["passed"] = report["passed"] and slide_pass

    report["count_tolerance"] = tol
    return report


def main():
    report = _run_eval()
    print("=" * 60)
    print("染色体核型分析辅助 - 验收评测报告")
    print("=" * 60)
    for key, s in report["slides"].items():
        print(f"\n[{key}] {s['slide']}")
        print(f"  计数: 检出={s['detected']} 真值={s['expected']} "
              f"误差={s['count_error']:.2%} {'✓' if s['count_ok'] else '✗'}")
        print(f"  异常: 检出={s['anomaly_detected']} 真值={s['anomaly_expected']} "
              f"{'✓' if s['anomaly_ok'] else '✗'}  类型={s['by_type']}")
        print(f"  质量: passed={s['quality_passed']} {'✓' if s['quality_ok'] else '✗'}")
        print(f"  综合: {'通过' if s['passed'] else '未通过'}")
    print("\n" + "=" * 60)
    print(f"总体: {'通过 ✓' if report['passed'] else '未通过 ✗'}")
    print("=" * 60)

    out = config.REPORTS_DIR / "eval_report.json"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"报告: {out}")
    return 0 if report["passed"] else 1


if __name__ == "__main__":
    sys.exit(main())
