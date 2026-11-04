"""F-10 批量诊断入口：输出 JSONL 逐条结果 + Markdown/JSON 汇总报告。

用法::

    python diagnose.py --data <钢铁设备数据集_开发集.xlsx> --models models \
        --out reports/predictions.jsonl --summary reports/summary.json --eval

``--eval`` 会拿开发集标签做样本外/样本内对照，输出验收门槛检查
（训练报告里的指标来自交叉验证，这里是**端到端契约输出**上的口径，
两者都保留，避免只报一个好看的数字）。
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

from steel_diag.config import ACCEPTANCE, MODEL_VERSION  # noqa: E402
from steel_diag.dataset import load_dataset  # noqa: E402
from steel_diag.diagnose import diagnose, summary_from_predictions  # noqa: E402
from steel_diag.knowledge import KnowledgeBase  # noqa: E402
from steel_diag.metrics import acceptance_checks, evaluate  # noqa: E402
from steel_diag.model import load_all  # noqa: E402


def run(args: argparse.Namespace) -> int:
    started = time.time()
    grouped, validation = load_dataset(args.data)
    models = load_all(args.models)
    kb = KnowledgeBase.load(args.knowledge)

    missing = sorted(set(grouped) - set(models))
    if missing:
        raise SystemExit(f"缺少设备模型：{missing}")

    out_path = Path(args.out)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    paired: list[tuple[object, dict]] = []
    with out_path.open("w", encoding="utf-8") as handle:
        for device in sorted(grouped):
            model = models[device]
            for record in grouped[device]:
                result = diagnose(record, model, kb, args.evidence_min, args.evidence_max)
                paired.append((record, result))
                handle.write(json.dumps(result, ensure_ascii=False) + "\n")

    predictions = [item for _, item in paired]
    summary = summary_from_predictions(predictions)
    summary["model_version"] = MODEL_VERSION
    summary["device_models"] = sorted(models)
    summary["knowledge_sources"] = kb.sources
    summary["data_validation"] = validation.to_dict()

    exit_code = 0
    if args.eval:
        evaluation = evaluate(paired, args.root_top_k)
        checks = acceptance_checks(evaluation["metrics"], ACCEPTANCE)
        summary["evaluation"] = {
            "scope": "开发集（模型已在该集上训练，属拟合优度；样本外指标见 reports/train.json 的交叉验证）",
            "counts": evaluation["counts"],
            "metrics": evaluation["metrics"],
            "acceptance_checks": checks,
            "per_device": evaluation["per_device"],
        }
        print("[diagnose] 端到端指标：")
        for key, value in evaluation["metrics"].items():
            shown = "null" if value is None else f"{value:.4f}"
            print(f"  {key:32s} {shown}")
        print("[diagnose] 验收门槛：" + ", ".join(f"{k}={'PASS' if v else 'FAIL'}" for k, v in checks.items()))
        exit_code = 0 if all(checks.values()) else 1

    summary_path = Path(args.summary)
    summary_path.parent.mkdir(parents=True, exist_ok=True)
    summary_path.write_text(json.dumps(summary, ensure_ascii=False, indent=2), encoding="utf-8")

    if args.markdown:
        markdown_path = Path(args.markdown)
        markdown_path.parent.mkdir(parents=True, exist_ok=True)
        markdown_path.write_text(_render_markdown(summary), encoding="utf-8")
        print(f"[diagnose] Markdown 报告 → {markdown_path}")

    elapsed = time.time() - started
    print(
        f"[diagnose] {len(predictions)} 条 → {out_path}，故障 {summary['faults']} 条，"
        f"用时 {elapsed:.1f}s"
    )
    print(f"[diagnose] 汇总 → {summary_path}")
    return exit_code


def _render_markdown(summary: dict) -> str:
    lines = [
        f"# 钢铁设备诊断汇总报告（{summary['model_version']}）",
        "",
        f"- 样本总数：{summary['total']}",
        f"- 判为故障：{summary['faults']}（{summary['fault_rate']:.2%}）" if summary["fault_rate"] is not None else "",
        "",
        "## 故障类型分布",
        "",
        "| 类型 | 条数 |",
        "|---|---|",
    ]
    for name, count in summary["by_fault_type"].items():
        lines.append(f"| {name} | {count} |")
    lines += ["", "## 风险等级分布", "", "| 风险 | 条数 |", "|---|---|"]
    for name, count in summary["by_risk_level"].items():
        lines.append(f"| {name} | {count} |")

    lines += ["", "## 高优先级记录（按严重度）", "", "| 记录 | 设备 | 类型 | 严重度 | 风险 | 首因 |", "|---|---|---|---|---|---|"]
    for item in summary["top_risk_records"]:
        lines.append(
            f"| {item['record_id']} | {item['device_type']} | {item['fault_type']} | "
            f"{item['severity']} | {item['risk_level']} | {item['root_cause'] or '-'} |"
        )

    evaluation = summary.get("evaluation")
    if evaluation:
        lines += ["", "## 端到端指标", "", "| 指标 | 值 |", "|---|---|"]
        for key, value in evaluation["metrics"].items():
            shown = "null" if value is None else f"{value:.4f}"
            lines.append(f"| {key} | {shown} |")
        lines += ["", "| 验收项 | 结果 |", "|---|---|"]
        for key, value in evaluation["acceptance_checks"].items():
            lines.append(f"| {key} | {'PASS' if value else 'FAIL'} |")
    return "\n".join(line for line in lines if line is not None) + "\n"


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="赛道02 钢铁设备诊断 · 批量诊断")
    parser.add_argument("--data", required=True, help="待诊断 xlsx/csv")
    parser.add_argument("--models", required=True, help="模型目录")
    parser.add_argument("--out", required=True, help="逐条结果 JSONL")
    parser.add_argument("--summary", required=True, help="汇总 JSON")
    parser.add_argument("--markdown", help="汇总 Markdown 报告")
    parser.add_argument("--knowledge", help="知识库目录，默认项目自带 knowledge/")
    parser.add_argument("--eval", action="store_true", help="用数据集标签评估端到端指标")
    parser.add_argument("--root-top-k", type=int, default=3)
    parser.add_argument("--evidence-min", type=int, default=3)
    parser.add_argument("--evidence-max", type=int, default=6)
    return parser


if __name__ == "__main__":
    raise SystemExit(run(build_parser().parse_args()))
