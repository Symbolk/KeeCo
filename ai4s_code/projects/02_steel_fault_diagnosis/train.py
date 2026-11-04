"""F-11 训练入口：一条命令完成训练、交叉验证、导出模型与评估报告。

用法::

    python train.py --data <钢铁设备数据集_开发集.xlsx> --out models --report reports/train.json
    python train.py --data <xlsx> --out models --report reports/train.json --folds 5 --params runs/params.json
"""

from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parent
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

from steel_diag.config import ACCEPTANCE, MODEL_VERSION, Params  # noqa: E402
from steel_diag.dataset import assert_no_leakage, load_dataset  # noqa: E402
from steel_diag.features import feature_names  # noqa: E402
from steel_diag.metrics import acceptance_checks, evaluate  # noqa: E402
from steel_diag.trainer import train_all  # noqa: E402


def run(args: argparse.Namespace) -> int:
    started = time.time()
    params = Params()
    if args.params:
        params = params.with_overrides(json.loads(Path(args.params).read_text(encoding="utf-8")))
    if args.folds:
        params = params.with_overrides({"folds": args.folds})

    grouped, validation = load_dataset(args.data)
    assert_no_leakage(list(feature_names()))

    model_dir = Path(args.out)
    results = train_all(grouped, params, model_dir)

    out_of_fold = [(item.record, item.prediction) for result in results.values() for item in result.out_of_fold]
    evaluation = evaluate(out_of_fold)
    checks = acceptance_checks(evaluation["metrics"], ACCEPTANCE, require_evidence=False)
    elapsed = time.time() - started

    report = {
        "model_version": MODEL_VERSION,
        "params": params.to_dict(),
        "feature_whitelist": list(feature_names()),
        "label_leakage_check": "PASS（19 列白名单与 10 个标签列完全不相交）",
        "data_validation": validation.to_dict(),
        "devices": {
            device: {
                "rows": len(grouped[device]),
                "fold_sizes": result.fold_sizes,
                "type_macro_f1": evaluation["per_device"].get(device, {}).get("type_macro_f1"),
                "missed_faults": evaluation["per_device"].get(device, {}).get("missed_faults"),
                "false_alarms": evaluation["per_device"].get(device, {}).get("false_alarms"),
                "top_confusions": evaluation["per_device"].get(device, {}).get("top_confusions"),
            }
            for device, result in sorted(results.items())
        },
        "cross_validation": {
            "folds": params.folds,
            "strategy": "按故障类型分层，设备内独立建模",
            "counts": evaluation["counts"],
            "metrics": evaluation["metrics"],
            "acceptance_checks": checks,
        },
        "acceptance_targets": ACCEPTANCE,
        "elapsed_seconds": round(elapsed, 2),
        "artifacts": sorted(str(path.name) for path in model_dir.glob("*.json")),
    }

    report_path = Path(args.report)
    report_path.parent.mkdir(parents=True, exist_ok=True)
    report_path.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")

    print(f"[train] {len(results)} 个设备模型 → {model_dir}（{elapsed:.1f}s）")
    print("[train] 交叉验证指标：")
    for key, value in evaluation["metrics"].items():
        shown = "null" if value is None else f"{value:.4f}"
        print(f"  {key:32s} {shown}")
    print("[train] 验收门槛：" + ", ".join(f"{k}={'PASS' if v else 'FAIL'}" for k, v in checks.items()))
    print(f"[train] 报告 → {report_path}")
    return 0 if all(checks.values()) else 1


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="赛道02 钢铁设备诊断 · 训练")
    parser.add_argument("--data", required=True, help="开发集 xlsx/csv")
    parser.add_argument("--out", required=True, help="模型输出目录")
    parser.add_argument("--report", required=True, help="训练与评估报告 JSON")
    parser.add_argument("--folds", type=int, default=0, help="交叉验证折数，默认 5")
    parser.add_argument("--params", help="参数覆盖 JSON")
    return parser


if __name__ == "__main__":
    raise SystemExit(run(build_parser().parse_args()))
