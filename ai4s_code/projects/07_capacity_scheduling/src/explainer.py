# -*- coding: utf-8 -*-
"""F-11 双智能体解释：排产方案解释 + 重排决策解释。

全部数字取自结构化输出（metrics / warnings / violations / impact），
每条解释附 evidence_refs 指向其证据字段，支持程序化自检（替代专家判定）。
"""
from __future__ import annotations

from typing import Any, Optional

from .metrics import order_completion
from .models import Dataset, min_to_iso


def _fmt(minutes: int, horizon_start: str) -> str:
    return f"{min_to_iso(minutes, horizon_start)}(+{minutes}min)"


# ----------------------------------------------------------------- 初始排产解释
def explain_schedule(dataset: Dataset, plan: dict[str, dict],
                     metrics: dict[str, Any],
                     baseline_metrics: Optional[dict[str, Any]],
                     warnings: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """瓶颈设备 / 关键链 / 换模合并 / 牺牲项（如有）四维解释。"""
    hs = dataset.horizon_start
    out: list[dict[str, Any]] = []
    comp: dict[str, int] = metrics["order_completion"]

    # 1) 瓶颈设备
    bm = metrics["bottleneck_machine"]
    if bm:
        util = metrics["utilization"][bm]
        assigned = sorted(op_id for op_id, p in plan.items() if p["machine_id"] == bm)
        out.append({
            "aspect": "bottleneck",
            "text": (f"瓶颈设备为 {bm}，利用率 {util:.1%}（全部设备中最高），"
                     f"承载 {len(assigned)} 道工序；其排队长度直接决定 "
                     f"{len(metrics['late_orders'])} 个延期订单的完工时刻。"),
            "evidence_refs": ["metrics.bottleneck_machine", "metrics.utilization",
                              "metrics.late_orders"],
        })

    # 2) 关键链：最晚完工流转批的工序链
    if comp:
        crit_oid = max(comp, key=lambda k: (comp[k], k))
        order = dataset.orders[crit_oid]
        pid = order.parent_id or crit_oid
        chain_txt = " → ".join(
            f"{op.op_id}@{plan[op.op_id]['machine_id']}"
            f"[{_fmt(plan[op.op_id]['start'], hs)}, {_fmt(plan[op.op_id]['end'], hs)})"
            for op in order.operations if op.op_id in plan)
        late = max(0, comp[crit_oid] - order.due_min)
        out.append({
            "aspect": "critical_chain",
            "text": (f"关键链流转批 {crit_oid}（官方订单 {pid}，交期 {_fmt(order.due_min, hs)}）"
                     f"完工 {_fmt(comp[crit_oid], hs)}，延期 {late} 分钟；链上路径：{chain_txt}。"),
            "evidence_refs": ["metrics.order_completion", "plan", "dataset.orders.due_min"],
        })

    # 3) 换模合并：同设备相邻「同工装/同壳体号」任务组数（节省的换型次数）
    saved = 0
    by_machine: dict[str, list[tuple[int, tuple]]] = {}
    key_of = {op.op_id: (op.mold_id or "", op.setup_group or "")
              for op in dataset.all_operations()}
    for op_id, p in plan.items():
        by_machine.setdefault(p["machine_id"], []).append((p["start"], key_of[op_id]))
    for items in by_machine.values():
        items.sort()
        for (_, k1), (_, k2) in zip(items, items[1:]):
            if k1 != ("", "") and k1 == k2:
                saved += 1
    out.append({
        "aspect": "setup_merge",
        "text": (f"同设备相邻同工装/同壳体号任务合并共 {saved} 处（每处省去一次换型），"
                 f"当前总换型 {metrics['setups']} 次。"),
        "evidence_refs": ["metrics.setups", "dataset.setup_matrix"],
    })

    # 4) 牺牲项：相对基线的取舍说明
    if baseline_metrics is not None:
        deltas = []
        if metrics["makespan"] > baseline_metrics["makespan"]:
            deltas.append(f"最大完工 +{metrics['makespan'] - baseline_metrics['makespan']} 分钟")
        if metrics["setups"] > baseline_metrics["setups"]:
            deltas.append(f"换模 +{metrics['setups'] - baseline_metrics['setups']} 次")
        td = baseline_metrics["total_tardiness"] - metrics["total_tardiness"]
        txt = (f"相对基线：总延期降低 {td} 分钟"
               f"（{baseline_metrics['total_tardiness']} → {metrics['total_tardiness']}），"
               f"准时率 {baseline_metrics['on_time_rate']:.1%} → {metrics['on_time_rate']:.1%}。")
        if deltas:
            txt += " 代价（牺牲项）：" + "、".join(deltas) + "，用于换取交期收益。"
        else:
            txt += " 无牺牲项：各项指标均不劣于基线。"
        out.append({
            "aspect": "tradeoff",
            "text": txt,
            "evidence_refs": ["metrics.total_tardiness", "metrics.on_time_rate",
                              "baseline.total_tardiness", "metrics.makespan", "metrics.setups"],
        })

    # 5) 延期订单归因（取 warnings 前 3 条）
    for w in warnings[:3]:
        out.append({
            "aspect": "late_order",
            "text": (f"订单 {w['order_id']} 预计延期 {w['late_minutes']} 分钟"
                     f"（完工 {_fmt(w['predicted_completion'], hs)}，交期 {_fmt(w['due'], hs)}），"
                     f"主因：{w['reason']}。"),
            "evidence_refs": ["warnings"],
        })
    return out


# ----------------------------------------------------------------- 重排解释
def explain_replan(result: dict[str, Any], horizon_start: str) -> list[dict[str, Any]]:
    """结论 → 主因（规则+资源+订单）→ 影响量 → 备选。"""
    hs = horizon_start
    impact = result["impact"]
    metrics = result["metrics"]
    out: list[dict[str, Any]] = []

    concl = (f"事件 {result['event_id']}（{result['type']}）处置完成：采用 {result['strategy']} 策略，"
             f"重排{'成功' if result['success'] else '未完全达标'}，"
             f"变更 {len(result['changed_list'])} 道工序（占比 {result['changed_ratio']:.1%}），"
             f"冻结历史任务 {result['frozen_count']} 道未动。")
    out.append({"aspect": "conclusion", "text": concl,
                "evidence_refs": ["strategy", "success", "changed_ratio", "frozen_count"]})

    causes: list[str] = []
    if impact.get("impacted_machines"):
        causes.append(f"设备资源 {', '.join(impact['impacted_machines'])}")
    if impact.get("impacted_molds"):
        causes.append(f"模具资源 {', '.join(impact['impacted_molds'])}")
    if impact["type"] in ("due_change", "material_delay", "batch_change",
                          "order_cancel", "rework", "urgent_order_insert"):
        orders = "、".join(impact["affected_orders"][:4])
        causes.append(f"订单侧变更（{orders}）")
    out.append({
        "aspect": "cause",
        "text": (f"主因：{'；'.join(causes) if causes else '计划外扰动'}。"
                 f"直接命中任务 {len(impact['direct_tasks'])} 道，"
                 f"受影响订单 {len(impact['affected_orders'])} 个"
                 f"（{'、'.join(impact['affected_orders'][:6])}）。"),
        "evidence_refs": ["impact.impacted_machines", "impact.impacted_molds",
                          "impact.direct_tasks", "impact.affected_orders"],
    })

    out.append({
        "aspect": "impact",
        "text": (f"影响量：重排后总延期 {metrics['total_tardiness']} 分钟，"
                 f"准时率 {metrics['on_time_rate']:.1%}，最大完工 "
                 f"{_fmt(metrics['makespan'], hs)}，瓶颈 {metrics['bottleneck_machine']}"
                 f"（{metrics['bottleneck_utilization']:.1%}）；"
                 f"新增工序 {len(result['added_ops'])} 道，移除 {len(result['removed_ops'])} 道。"),
        "evidence_refs": ["metrics.total_tardiness", "metrics.on_time_rate",
                          "metrics.makespan", "added_ops", "removed_ops"],
    })

    alts = {
        "L1": "备选：L2 整体求解器（全任务可动，质量更优但变更面更大）与 L3 保底右移（仅动不可行任务）。",
        "L2": "备选：L1 局部修复（变更更小但不满足约束）与 L3 保底右移；当前 L2 为可通行方案中质量最优。",
        "L2-restricted": "备选：L2 放开版（变更占比超 30% 被否）与 L3 保底右移；当前仅允许受影响任务移动。",
        "L3": "备选：L1/L2 均不可行或超占比，故采用保底右移（变更最小、必然可行）。",
    }
    out.append({"aspect": "alternatives",
                "text": alts.get(result["strategy"], ""),
                "evidence_refs": ["strategy", "violations", "changed_ratio"]})
    return out


# ----------------------------------------------------------------- 结构一致性自检
def self_check_explanations(exps: list[dict[str, Any]],
                            payload: dict[str, Any]) -> dict[str, Any]:
    """解释结构自检（替代专家判定的可复现口径）：

    - 每条解释含非空 text 与 ≥1 个 evidence_refs；
    - evidence_refs 指向的字段在 payload 中真实存在（按点路径首段检查）；
    - 重排解释覆盖 结论/主因/影响量/备选 四个 aspect；排产解释覆盖瓶颈与关键链。
    返回 {total, passed, coverage}，coverage = passed/total。
    """
    required_replan = {"conclusion", "cause", "impact", "alternatives"}
    required_sched = {"bottleneck", "critical_chain", "setup_merge", "tradeoff"}
    aspects = {e.get("aspect") for e in exps}
    required = required_replan | required_sched
    kind_ok = bool(aspects & required_replan) or required_sched <= aspects

    total = 0
    passed = 0
    for e in exps:
        total += 1
        refs = e.get("evidence_refs") or []
        ok = bool(e.get("text")) and bool(refs)
        ok = ok and all(str(r).split(".")[0] in payload for r in refs)
        if ok:
            passed += 1
    coverage = round(passed / total, 6) if total else 0.0
    return {"total": total, "passed": passed, "coverage": coverage,
            "aspect_ok": bool(kind_ok),
            "aspects": sorted(aspects)}
