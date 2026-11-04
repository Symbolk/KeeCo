"""F-12 一键评测入口：人工标注抽检集 → 指标 + 验收判定。

用法::

    python eval.py                          # 默认 3 机 × 6 帧，跑基线/故障/复跑
    python eval.py --labels data/labels_raw.json
    python eval.py --max-cameras 6 --frames-per-camera 12
    python eval.py --no-repeat              # 跳过确定性复跑（更快）
"""

from __future__ import annotations

import argparse

from mr_agent import evaluate


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="赛道 04 自建抽检评测")
    ap.add_argument("--labels", default="", help="标注文件；留空自动找 data/labeled_frames.json")
    ap.add_argument("--data-root", default="")
    ap.add_argument("--instruction", default="")
    ap.add_argument("--max-cameras", type=int, default=3)
    ap.add_argument("--frames-per-camera", type=int, default=6)
    ap.add_argument("--no-repeat", action="store_true", help="不做同指令复跑（不测确定性）")
    ap.add_argument("--out", default="")
    args = ap.parse_args(argv)

    report = evaluate.evaluate(
        labels_path=args.labels or None, data_root=args.data_root or None,
        max_cameras=args.max_cameras, frames_per_camera=args.frames_per_camera,
        instruction=args.instruction or None, repeat=not args.no_repeat)
    path = evaluate.write_report(report, args.out or None)

    print(f"[标注] {report['labels'].get('file') or '未找到'}："
          f"{report['label_count']}/{report['labels'].get('raw', 0)} 帧可用")
    v = report["vision"]
    for key, name in (("door", "门态"), ("board", "防鼠板"), ("person", "人员（辅助）")):
        m = v[key]
        print(f"[视觉-{name}] P {m['precision']:.3f} / R {m['recall']:.3f} / "
              f"FPR {m['false_positive_rate']:.3f} / 弃权 {m['abstain']} / n={m['n']}")
    c = v["core"]
    print(f"[视觉-核心] P {c['precision']:.3f} / R {c['recall']:.3f} / "
          f"F1 {c['f1']:.3f} / FPR {c['false_positive_rate']:.3f} / n={c['n']}"
          f"（核心场景样本不足时验收记 N/A）")
    r = report["roi"]
    print(f"[ROI] 一致率 {r.get('accuracy')}（留出帧 {r.get('held_out_frames')}）；"
          f"平均 IoU {r.get('mean_iou')}；默认布局 {r.get('default_layout_mean_iou')}")
    t = report["task"]
    print(f"[任务] 轮次 {t['rounds']} / 自主率 {t['autonomy_rate']:.3f} / "
          f"工具成功率 {t['tool_success_rate']:.3f}（原始 {t['tool_success_rate_raw']:.3f}）/ "
          f"恢复 {t['recovery_recovered']}/{t['recovery_incidents']} / "
          f"确定性 {t['determinism']}")
    print(f"[时延] 单段最大 {t['segment_latency_ms']}ms / 判定帧 {t['frames_judged']} / "
          f"事件 {t['events']} / 写回 {t['actions']}")
    print("[验收]")
    for row in report["acceptance"]:
        mark = "N/A" if row["passed"] is None else ("PASS" if row["passed"] else "FAIL")
        print(f"  {mark:<4} {row['metric']:<22} {row['value']}  ({row['rule']})")
    print(f"[结论] {report['verdict']}；报告 {path}；耗时 {report['elapsed_s']}s")
    return 0 if report["verdict"] == "ACCEPT" else 1


if __name__ == "__main__":
    raise SystemExit(main())
