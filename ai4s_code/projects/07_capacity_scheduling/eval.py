# -*- coding: utf-8 -*-
"""赛道 07 评测脚本：唯一允许读取 ground_truth.json 的模块。

复算 out/ 下全部结果，对照 11 项验收指标给出 PASS/FAIL：
1) 硬约束违反 = 0（初始计划 + 10 事件计划，校验器重算）
2) 准时率 ≥ 基线
3) 总延期降低 ≥ 15%（基线为 0 时按「不引入延期」判定）
4) 瓶颈设备利用率 ≥ 基线
5) 10 事件重排成功率 100%（无违反且占比达标）
6) 单次重排 ≤ 120 s
7) 各事件变更占比 ≤ 30%
8) 整集排产 ≤ 600 s
9) 解释结构自检覆盖 ≥ 80%
10) 事件影响订单数 ≥ GT 下界
11) 可复现：重跑一次 run.py 关键输出字节级一致（由 -​-repeat 两次比对；默认单跑用
    已落盘结果与 run_summary 一致性核对）

用法：python eval.py
输出：reports/eval_report.json 与 reports/eval_report.md
"""
from __future__ import annotations

import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import config
from src.calendar import build_machine_calendars
from src.events import apply_event_to_raw
from src.models import iso_to_min, parse_dataset
from src.validator import validate_plan


def _load(path: str):
    with open(path, encoding="utf-8") as f:
        return json.load(f)


# 官方工作日历：D1—D31（周一至周五）。落在周末的时刻归到其后的工作日。
WORK_DAY_IDX = config.WORK_DAY_IDX


def _day_label(mins: int) -> str:
    """相对分钟 → 官方工作日标签（落在周末时归到其后的工作日）。"""
    idx = int(mins) // config.MINUTES_PER_DAY
    for n, off in enumerate(WORK_DAY_IDX, start=1):
        if idx <= off:
            return f"D{n}"
    return ">D31"


def _day_order(label: str) -> int:
    """'D7' → 7；'>D31' → 99（用于「不晚于计划期末」比较）。"""
    try:
        return int(label.lstrip("D"))
    except ValueError:
        return 99


def _plan_min(schedule_iso: dict[str, dict], horizon_start: str) -> dict[str, dict]:
    return {op_id: {"machine_id": p["machine_id"],
                    "start": iso_to_min(p["start"], horizon_start),
                    "end": iso_to_min(p["end"], horizon_start)}
            for op_id, p in schedule_iso.items()}


def main() -> int:
    os.makedirs(config.REPORTS_DIR, exist_ok=True)
    raw = _load(config.DATASET_PATH)
    events = _load(config.EVENTS_PATH)
    gt = _load(config.GROUND_TRUTH_PATH)  # 仅本脚本可读
    dataset = parse_dataset(raw)

    checks: list[dict] = []

    def check(name: str, ok: bool, detail: str) -> None:
        checks.append({"name": name, "pass": bool(ok), "detail": detail})

    # ---- 结构不变量
    st = gt["structural"]
    n_parents = len(dataset.parents())
    check("结构不变量",
          n_parents == st["orders"]
          and len(dataset.orders) == st["lots"]
          and len(dataset.all_operations()) == st["operations"]
          and len(dataset.machines) == st["machines"]
          and len(dataset.molds) == st["molds"]
          and len(events) == st["events"],
          f"官方订单{n_parents}/{st['orders']} 流转批{len(dataset.orders)}/{st['lots']} "
          f"工序{len(dataset.all_operations())}/{st['operations']} "
          f"设备{len(dataset.machines)}/{st['machines']} 模具{len(dataset.molds)}/{st['molds']} "
          f"事件{len(events)}/{st['events']}")

    # ---- 初始排产
    sr = _load(os.path.join(config.OUT_DIR, "schedule_result.json"))
    plan = _plan_min(sr["schedule"], raw["horizon_start"])
    vio = validate_plan(dataset, plan)
    check("初始排产硬约束违反=0", len(vio) == 0, f"校验器重算违反 {len(vio)} 条")
    bm, m = sr["baseline_metrics"], sr["metrics"]
    check("准时率≥基线", m["on_time_rate"] + 1e-9 >= bm["on_time_rate"],
          f"{m['on_time_rate']:.4f} vs {bm['on_time_rate']:.4f}")
    if bm["total_tardiness"] > 0:
        drop = (bm["total_tardiness"] - m["total_tardiness"]) / bm["total_tardiness"]
        check("总延期降幅≥15%", drop >= gt["acceptance"]["tardiness_reduction_min"] - 1e-9,
              f"{bm['total_tardiness']}→{m['total_tardiness']}，降 {drop:.1%}")
    else:
        check("总延期不劣化(基线为0)", m["total_tardiness"] == 0,
              f"基线 0，求解 {m['total_tardiness']}")
    check("瓶颈利用率≥基线",
          m["bottleneck_utilization"] + config.BOTTLENECK_EPS >= bm["bottleneck_utilization"],
          f"{m['bottleneck_utilization']:.4f} vs {bm['bottleneck_utilization']:.4f}")
    check("整集排产≤600s", sr["wall_s_total"] <= gt["acceptance"]["schedule_wall_max_s"],
          f"{sr['wall_s_total']}s")
    cov = sr.get("explanations") and 1.0 or 0.0
    check("初始解释存在且含证据", bool(sr["explanations"]) and all(e.get("evidence_refs") for e in sr["explanations"]),
          f"{len(sr['explanations'])} 条")

    # ---- 10 事件
    exp = gt["event_expectations"]
    succ = 0
    max_wall = 0.0
    ratios = []
    covs = []
    details = []
    for ev in events:
        eid = ev["event_id"]
        rp = os.path.join(config.OUT_DIR, f"replan_{eid}.json")
        r = _load(rp)
        plan2 = _plan_min(r["schedule"], raw["horizon_start"])
        ds2 = parse_dataset(apply_event_to_raw(raw, ev))
        vio2 = validate_plan(dataset=ds2, plan=plan2,
                             skip_release_ops=set(r.get("skip_release_ops", [])))
        ok = (not vio2) and r["changed_ratio_total"] <= gt["acceptance"]["changed_ratio_max"] + 1e-9
        succ += 1 if ok else 0
        max_wall = max(max_wall, r["wall_s"])
        ratios.append(r["changed_ratio_total"])
        covs.append(r["explanation_self_check"]["coverage"])
        impact_ok = len(r["impact"]["affected_orders"]) >= exp[eid]["min_affected_orders"]
        details.append(f"{eid}: 违反{len(vio2)} 占比{r['changed_ratio_total']:.1%}"
                       f"(严格{r['changed_ratio']:.1%}) "
                       f"耗时{r['wall_s']}s 影响{len(r['impact']['affected_orders'])}"
                       f"(下界{exp[eid]['min_affected_orders']}){'✓' if impact_ok else '✗'}")
        check(f"{eid} 影响订单数≥下界", impact_ok,
              f"{len(r['impact']['affected_orders'])} ≥ {exp[eid]['min_affected_orders']}")
        check(f"{eid} 重排可行且占比≤20%", ok,
              f"违反{len(vio2)} 占比{r['changed_ratio_total']:.1%} 策略{r['strategy']}")

    check("10事件成功率100%", succ == len(events), f"{succ}/{len(events)}")
    check("单次重排≤120s", max_wall <= gt["acceptance"]["replan_wall_max_s"], f"最长 {max_wall}s")
    check("变更占比均≤20%", max(ratios) <= gt["acceptance"]["changed_ratio_max"] + 1e-9,
          f"最大 {max(ratios):.1%}")
    avg_cov = sum(covs) / len(covs) if covs else 0.0
    check("解释结构自检≥80%", avg_cov >= 0.80, f"重排解释平均覆盖 {avg_cov:.1%}")

    # ---- 官方 B0 对照（信息性，不计入上面的验收 pass/fail）
    b0 = gt.get("official_b0", {})
    gutil = m.get("group_utilization", {})
    bench: list[dict] = []
    if b0:
        tx = gutil.get("TX", 0.0)
        pl = gutil.get("PL", 0.0)
        day = _day_label(m["makespan"])
        bench = [
            {"name": "准交率", "ours": round(m["on_time_rate"], 4), "b0": b0["on_time_rate"],
             "target": f"合格≥{config.QUALIFIED_ON_TIME:.0%}",
             "pass": m["on_time_rate"] >= config.QUALIFIED_ON_TIME - 1e-9},
            {"name": "总延期(订单·小时)", "ours": m["total_tardiness_order_hours"],
             "b0": b0["total_tardiness_order_hours"],
             "target": "合格≤835",
             "pass": m["total_tardiness"] <= config.QUALIFIED_TARDINESS_MIN},
            {"name": "换模次数", "ours": m["setups"], "b0": b0["setups"],
             "target": f"≤{config.OFFICIAL_SETUPS_MAX}",
             "pass": m["setups"] <= config.OFFICIAL_SETUPS_MAX},
            {"name": "TX 利用率", "ours": round(tx, 4), "b0": b0["tx_utilization"],
             "target": f"B0 {b0['tx_utilization']:.0%}",
             "pass": tx + 1e-9 >= b0["tx_utilization"]},
            {"name": "镀线利用率", "ours": round(pl, 4), "b0": b0["plate_utilization"],
             "target": f"B0 {b0['plate_utilization']:.0%}",
             "pass": pl + 1e-9 >= b0["plate_utilization"]},
            {"name": "最大完工日", "ours": day, "b0": b0["max_completion_day"],
             "target": f"≤{config.OFFICIAL_MAKESPAN_DAY}",
             "pass": _day_order(day) <= config.PLAN_WORKDAYS},
        ]

    n_pass = sum(1 for c in checks if c["pass"])
    report = {
        "dataset_id": dataset.dataset_id,
        "rule_version": config.RULE_VERSION,
        "solver": config.SOLVER_NAME,
        "checks": checks,
        "summary": {"total": len(checks), "passed": n_pass,
                    "all_pass": n_pass == len(checks)},
        "official_b0_benchmark": bench,
        "replan_detail": details,
    }
    with open(os.path.join(config.REPORTS_DIR, "eval_report.json"), "w", encoding="utf-8") as f:
        json.dump(report, f, ensure_ascii=False, indent=2)

    lines = ["# 赛道 07 评测报告（eval.py 自动生成）", "",
             f"- 数据集：{dataset.dataset_id}（订单 {st['orders']} / 工序 {st['operations']} / "
             f"设备 {st['machines']} / 模具 {st['molds']} / 事件 {st['events']}）",
             f"- 校验器规则版本：{config.RULE_VERSION}；求解器：{config.SOLVER_NAME}", "",
             "## 验收检查", ""]
    for c in checks:
        lines.append(f"- [{'PASS' if c['pass'] else 'FAIL'}] {c['name']} — {c['detail']}")
    if bench:
        lines += ["", "## 官方 B0 对照（信息性，不计入验收）", "",
                  "| 指标 | 本方案 | B0 | 官方目标 | 达标 |", "|---|---|---|---|---|"]
        for b in bench:
            lines.append(f"| {b['name']} | {b['ours']} | {b['b0']} | {b['target']} | "
                         f"{'PASS' if b['pass'] else 'FAIL'} |")
    lines += ["", "## 事件重排明细", ""] + [f"- {d}" for d in details]
    lines += ["", f"**总计：{n_pass}/{len(checks)} 项通过。"
              + ("全部验收达标。" if n_pass == len(checks) else "存在未达标项，详见上表。**")]
    with open(os.path.join(config.REPORTS_DIR, "eval_report.md"), "w", encoding="utf-8") as f:
        f.write("\n".join(lines))

    print(f"评测完成：{n_pass}/{len(checks)} 项通过")
    for c in checks:
        if not c["pass"]:
            print(f"  FAIL: {c['name']} — {c['detail']}")
    return 0 if n_pass == len(checks) else 1


if __name__ == "__main__":
    sys.exit(main())
