"""赛道 01 · 一条命令完成"回放 + 自测评分"（开发文档 F-10）。

用法
----
仅回放::

    python run_replay.py --data <参赛数据包>/data --out runs/predictions.jsonl

回放并调用发榜方官方评分脚本::

    python run_replay.py --data <参赛数据包>/data --out runs/predictions.jsonl \
        --score --gold <参赛数据包>/development_labels --package <参赛数据包>

覆盖参数（答辩现场调参留痕，不改代码）::

    python run_replay.py --data <参赛数据包>/data --out runs/predictions.jsonl \
        --params runs/params.json --score --gold <参赛数据包>/development_labels \
        --package <参赛数据包>

``development_labels/`` 只在 ``--score`` 阶段被官方评分脚本读取，
推理链路（``laser_monitor``）全程不接触任何标签文件。
"""

from __future__ import annotations

import argparse
import importlib.util
import json
import sys
import time
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parent
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

from laser_monitor import MODEL_VERSION, Model, Params  # noqa: E402
from laser_monitor.ingest import count_minutes, iter_packets  # noqa: E402
from laser_monitor.io_utils import read_csv, write_jsonl  # noqa: E402


def _load_official_score(package: Path):
    """从参赛数据包加载官方打分脚本，避免复制一份造成口径漂移。"""
    path = Path(package) / "tools" / "score.py"
    if not path.exists():
        raise SystemExit(f"找不到官方评分脚本：{path}")
    spec = importlib.util.spec_from_file_location("official_score", path)
    module = importlib.util.module_from_spec(spec)
    assert spec and spec.loader
    spec.loader.exec_module(module)
    return module


def run(args: argparse.Namespace) -> int:
    data_dir = Path(args.data)
    out_path = Path(args.out)
    out_path.parent.mkdir(parents=True, exist_ok=True)

    params = Params.load(args.params) if args.params else Params()
    model = Model(params=params, knowledge_dir=args.knowledge)

    expected = count_minutes(data_dir)
    records: list[dict] = []
    started = time.time()
    checked_causality = 0

    for packet in iter_packets(data_dir, include_raw=False):
        if args.limit and len(records) >= args.limit:
            break
        record = model.predict(packet)
        # 因果性自检：输出时刻必须等于回放时刻，禁止"看到未来"
        if record["observed_until"] != record["timestamp"]:
            raise AssertionError(f"observed_until != timestamp @ {record['timestamp']}")
        if record["timestamp"] != packet["timestamp"]:
            raise AssertionError("输出时间戳与输入数据包不一致")
        checked_causality += 1
        records.append(record)
        if args.progress and len(records) % args.progress == 0:
            print(f"  回放 {len(records)}/{expected} 分钟 ...", flush=True)

    write_jsonl(out_path, records)
    elapsed = time.time() - started

    summary = {
        "model_version": MODEL_VERSION,
        "params": params.to_dict(),
        "params_source": str(args.params) if args.params else "defaults(config.Params)",
        "minutes_expected": expected,
        "minutes_written": len(records),
        "complete_minute_outputs": len(records) == expected,
        "causality_checks_passed": checked_causality,
        "elapsed_seconds": round(elapsed, 3),
        "predictions": str(out_path),
    }
    print(
        f"[replay] {len(records)}/{expected} 分钟，用时 {elapsed:.2f}s，"
        f"因果性自检 {checked_causality} 条通过"
    )

    exit_code = 0
    if args.score:
        if not args.gold or not args.package:
            raise SystemExit("--score 需要同时提供 --gold 与 --package")
        gold = Path(args.gold)
        official = _load_official_score(Path(args.package))
        telemetry = {r["timestamp"]: r for r in read_csv(data_dir / "telemetry_1min.csv")}
        result = official.evaluate(records, gold, set(telemetry), telemetry)
        summary["official_metrics"] = result["metric_values"]
        summary["official_checks"] = result["checks"]
        summary["official_counts"] = result["counts"]
        summary["case_results"] = result["case_results"]
        summary["degradation_results"] = result["degradation_results"]

        print("[score] 指标：")
        for key, value in result["metric_values"].items():
            shown = "null" if value is None else f"{value:.6f}"
            print(f"  {key:38s} {shown}")
        print("[score] 门槛：" + ", ".join(
            f"{k}={'PASS' if v else 'FAIL'}" for k, v in result["checks"].items()
        ))
        for case in result["case_results"]:
            flag = "OK" if case["top3_hit"] else "MISS"
            print(
                f"  [top3 {flag}] {case['case_id']} detected={case['detected']} "
                f"first_alert={case['first_alert']}"
            )
        if not all(result["checks"].values()):
            exit_code = 1

    if args.report:
        report_path = Path(args.report)
        report_path.parent.mkdir(parents=True, exist_ok=True)
        report_path.write_text(
            json.dumps(summary, ensure_ascii=False, indent=2), encoding="utf-8"
        )
        print(f"[report] 已写出 {report_path}")

    return exit_code


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="赛道01 激光器健康监测 · 回放与自测")
    parser.add_argument("--data", required=True, help="参赛数据包 data 目录")
    parser.add_argument("--out", required=True, help="输出 predictions.jsonl")
    parser.add_argument("--score", action="store_true", help="调用官方 score.py 计算指标")
    parser.add_argument("--gold", help="development_labels 目录（仅评分阶段使用）")
    parser.add_argument("--package", help="参赛数据包根目录（用于加载 tools/score.py）")
    parser.add_argument("--params", help="JSON 参数覆盖文件")
    parser.add_argument("--knowledge", help="知识库目录，默认项目自带 knowledge/")
    parser.add_argument("--report", help="写出汇总 JSON 的路径")
    parser.add_argument("--limit", type=int, default=0, help="只回放前 N 分钟（调试用）")
    parser.add_argument("--progress", type=int, default=0, help="每 N 分钟打印一次进度")
    return parser


if __name__ == "__main__":
    raise SystemExit(run(build_parser().parse_args()))
