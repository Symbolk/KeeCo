# -*- coding: utf-8 -*-
"""赛道 07 一键运行入口：初始排产 + 10 事件动态重排全链路。

用法：python run.py
输出：
- out/schedule_result.json   初始排产结果（含指标/预警/校验/解释）
- out/replan_E01..E10.json   逐事件重排结果
- out/views/*.html           甘特/负荷/差异三视图
- 控制台打印实测指标表

铁律：本脚本不读取 ground_truth.json（仅 eval.py 可读）。
"""
from __future__ import annotations

import json
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import config
from src.baseline import baseline_schedule
from src.calendar import build_machine_calendars
from src.explainer import explain_replan, explain_schedule, self_check_explanations
from src.metrics import build_warnings, compute_metrics
from src.models import min_to_iso, parse_dataset
from src.replanner import replan
from src.solver import solve
from src.validator import validate_plan
from src.views import export_views


def _schedule_iso(plan: dict[str, dict], horizon_start: str) -> dict[str, dict]:
    return {op_id: {"machine_id": p["machine_id"],
                    "start": min_to_iso(p["start"], horizon_start),
                    "end": min_to_iso(p["end"], horizon_start)}
            for op_id, p in sorted(plan.items())}


def main() -> int:
    t_all = time.monotonic()
    os.makedirs(config.OUT_DIR, exist_ok=True)
    views_dir = os.path.join(config.OUT_DIR, "views")
    os.makedirs(views_dir, exist_ok=True)

    with open(config.DATASET_PATH, encoding="utf-8") as f:
        raw = json.load(f)
    with open(config.EVENTS_PATH, encoding="utf-8") as f:
        events = json.load(f)

    dataset = parse_dataset(raw)
    calendars = build_machine_calendars(dataset)
    print(f"[F-01] 数据集 {dataset.dataset_id}：官方订单 {len(dataset.parents())}，"
          f"流转批 {len(dataset.orders)}，工序 {len(dataset.all_operations())}，"
          f"设备 {len(dataset.machines)}，模具 {len(dataset.molds)}")

    # ---- F-05 基线
    base_plan = baseline_schedule(dataset, calendars)
    base_metrics = compute_metrics(dataset, calendars, base_plan)
    base_vio = validate_plan(dataset, base_plan)
    print(f"[F-05] 基线 EDD/SPT+FCFS：准时率 {base_metrics['on_time_rate']:.3f}，"
          f"总延期 {base_metrics['total_tardiness']} min，换模 {base_metrics['setups']} 次，"
          f"瓶颈 {base_metrics['bottleneck_machine']}({base_metrics['bottleneck_utilization']:.1%})，"
          f"校验违反 {len(base_vio)}")

    # ---- F-06/F-07 求解（带基线护栏 + 基线副本入候选池；不传 base_plan，避免初始解被基线锚定）
    # 候选规则大约 90s，搜索再给到 300s。迭代停在 1023：再往下压延期会把准交
    # 从 70% 拉回去，远端机器跑得更快，不封顶就会错过合格档。
    res = solve(dataset, calendars,
                time_limit_s=300.0,
                max_iter=1023,
                guard_metrics={"on_time_rate": base_metrics["on_time_rate"],
                               "bottleneck_utilization": base_metrics["bottleneck_utilization"]},
                extra_candidates=(("baseline", {k: dict(v) for k, v in base_plan.items()}),))
    plan, metrics = res["plan"], res["metrics"]
    wall_schedule = time.monotonic() - t_all
    tard_drop = ((base_metrics["total_tardiness"] - metrics["total_tardiness"])
                 / base_metrics["total_tardiness"] if base_metrics["total_tardiness"] else 0.0)
    print(f"[F-06/07] 求解器（{res['rule']}，迭代 {res['iterations']} 次，{res['wall_s']}s）："
          f"准时率 {metrics['on_time_rate']:.3f}，总延期 {metrics['total_tardiness']} min "
          f"(降 {tard_drop:.1%})，makespan {metrics['makespan']}，换模 {metrics['setups']}，"
          f"瓶颈 {metrics['bottleneck_machine']}({metrics['bottleneck_utilization']:.1%})")

    # ---- F-04 独立校验 + F-08 预警 + F-11 解释
    vio = validate_plan(dataset, plan)
    warnings = build_warnings(dataset, plan, metrics)
    exps = explain_schedule(dataset, plan, metrics, base_metrics, warnings)
    payload = {"metrics": metrics, "baseline": base_metrics, "warnings": warnings,
               "plan": plan, "dataset": {"orders": True}}
    chk = self_check_explanations(exps, payload)
    print(f"[F-04] 独立校验违反 {len(vio)} 条；[F-08] 预警 {len(warnings)} 条；"
          f"[F-11] 解释 {len(exps)} 条（结构自检覆盖 {chk['coverage']:.1%}）")

    schedule_result = {
        "plan_id": "plan-v1",
        "dataset_id": dataset.dataset_id,
        "objective": res["objective"],
        "rule": res["rule"],
        "solver": {"name": config.SOLVER_NAME, "iterations": res["iterations"],
                   "wall_s": res["wall_s"], "seed": config.RANDOM_SEED},
        "metrics": {k: v for k, v in metrics.items()
                    if k not in ("order_completion", "parent_completion")},
        "baseline_metrics": {k: v for k, v in base_metrics.items()
                             if k not in ("order_completion", "parent_completion")},
        "tardiness_reduction": round(tard_drop, 6),
        "schedule": _schedule_iso(plan, dataset.horizon_start),
        "warnings": warnings,
        "verification": {"violations": vio, "rule_version": config.RULE_VERSION},
        "explanations": exps,
        "versions": {"rule_version": config.RULE_VERSION, "solver": config.SOLVER_NAME,
                     "baseline": config.BASELINE_NAME},
        "wall_s_total": round(wall_schedule, 3),
    }
    with open(os.path.join(config.OUT_DIR, "schedule_result.json"), "w", encoding="utf-8") as f:
        json.dump(schedule_result, f, ensure_ascii=False, indent=2)
    export_views(dataset, calendars, plan, views_dir, "plan-v1")

    # ---- F-09/F-10 十事件动态重排
    print("\n[F-09/10] 逐事件动态重排：")
    replan_summary = []
    for ev in events:
        r = replan(raw, base_plan_for_event(plan), ev)
        eid = ev["event_id"]
        # 解释
        exps_r = explain_replan(r, dataset.horizon_start)
        payload_r = {"metrics": r["metrics"], "impact": r["impact"], "strategy": r["strategy"],
                     "success": r["success"], "changed_ratio": r["changed_ratio"],
                     "frozen_count": r["frozen_count"], "added_ops": r["added_ops"],
                     "removed_ops": r["removed_ops"], "violations": r["violations"]}
        chk_r = self_check_explanations(exps_r, payload_r)
        out = {
            "plan_id": f"plan-{eid}",
            "dataset_id": dataset.dataset_id,
            "event": ev,
            "success": r["success"],
            "strategy": r["strategy"],
            "changed_list": r["changed_list"],
            "changed_ratio": r["changed_ratio"],
            "changed_ratio_total": r["changed_ratio_total"],
            "added_ops": r["added_ops"],
            "removed_ops": r["removed_ops"],
            "frozen_count": r["frozen_count"],
            "skip_release_ops": r["skip_release_ops"],
            "metrics": {k: v for k, v in r["metrics"].items()
                        if k not in ("order_completion", "parent_completion")},
            "impact": r["impact"],
            "schedule": _schedule_iso(r["plan"], dataset.horizon_start),
            "warnings": r["warnings"],
            "verification": {"violations": r["violations"], "rule_version": config.RULE_VERSION},
            "explanations": exps_r,
            "explanation_self_check": chk_r,
            "versions": {"rule_version": config.RULE_VERSION, "solver": config.SOLVER_NAME},
            "wall_s": r["wall_s"],
        }
        with open(os.path.join(config.OUT_DIR, f"replan_{eid}.json"), "w", encoding="utf-8") as f:
            json.dump(out, f, ensure_ascii=False, indent=2)
        # 差异视图（事件后数据集）
        from src.models import parse_dataset as _pd
        from src.events import apply_event_to_raw as _ae
        ds2 = _pd(_ae(raw, ev))
        cals2 = build_machine_calendars(ds2)
        export_views(ds2, cals2, r["plan"], views_dir, f"plan-{eid}",
                     before=plan, after_dataset=ds2, after_plan=r["plan"])
        replan_summary.append({
            "event_id": eid, "type": ev["type"], "success": r["success"],
            "strategy": r["strategy"], "changed_ratio": r["changed_ratio"],
            "changed_ratio_total": r["changed_ratio_total"],
            "violations": len(r["violations"]), "wall_s": r["wall_s"],
            "affected_orders": len(r["impact"]["affected_orders"]),
        })
        print(f"  {eid} {ev['type']:<22} {r['strategy']:<14} 成功={r['success']} "
              f"变更={r['changed_ratio_total']:.1%}(严格 {r['changed_ratio']:.1%}) "
              f"违反={len(r['violations'])} 耗时={r['wall_s']}s "
              f"影响订单={len(r['impact']['affected_orders'])}")

    # ---- 汇总
    total_wall = time.monotonic() - t_all
    succ = sum(1 for s in replan_summary if s["success"])
    max_ratio = max((s["changed_ratio_total"] for s in replan_summary), default=0.0)
    max_wall = max((s["wall_s"] for s in replan_summary), default=0.0)
    print(f"\n[汇总] 初始排产+10 事件总耗时 {total_wall:.1f}s；重排成功 {succ}/{len(events)}；"
          f"单次最长 {max_wall}s；最大变更占比 {max_ratio:.1%}")

    with open(os.path.join(config.OUT_DIR, "run_summary.json"), "w", encoding="utf-8") as f:
        json.dump({"schedule": {
                        "on_time_rate": metrics["on_time_rate"],
                        "baseline_on_time_rate": base_metrics["on_time_rate"],
                        "total_tardiness": metrics["total_tardiness"],
                        "baseline_total_tardiness": base_metrics["total_tardiness"],
                        "tardiness_reduction": round(tard_drop, 6),
                        "bottleneck_utilization": metrics["bottleneck_utilization"],
                        "baseline_bottleneck_utilization": base_metrics["bottleneck_utilization"],
                        "violations": len(vio), "wall_s": round(wall_schedule, 3)},
                    "replan": replan_summary,
                    "replan_success": f"{succ}/{len(events)}",
                    "replan_max_changed_ratio": max_ratio,
                    "replan_max_wall_s": max_wall,
                    "total_wall_s": round(total_wall, 3)},
                   f, ensure_ascii=False, indent=2)
    return 0


def base_plan_for_event(plan: dict[str, dict]) -> dict[str, dict]:
    """重排的「原计划」= 初始优化计划（分钟口径）。"""
    return plan


if __name__ == "__main__":
    sys.exit(main())
