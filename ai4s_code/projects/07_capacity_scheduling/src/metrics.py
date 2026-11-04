# -*- coding: utf-8 -*-
"""F-08 指标与预警：完工时间、瓶颈设备、交期不可达清单。

只读计算（计划 + 数据 → 指标），供求解器护栏、预警、解释、评测共用。
"""
from __future__ import annotations

from typing import Any, Optional

import config
from .calendar import MachineCalendar
from .models import Dataset


def order_completion(dataset: Dataset, plan: dict[str, dict]) -> dict[str, int]:
    """每个流转批的预计完工 = 其最后一道工序的 end。"""
    comp: dict[str, int] = {}
    for oid, order in dataset.orders.items():
        ends = [plan[op.op_id]["end"] for op in order.operations if op.op_id in plan]
        if ends:
            comp[oid] = max(ends)
    return comp


def parent_completion(dataset: Dataset, lot_comp: dict[str, int]) -> dict[str, int]:
    """官方订单完工 = 其全部流转批中最晚完工者（交付指标按 parent_id 汇总）。"""
    out: dict[str, int] = {}
    for pid, lots in dataset.parents().items():
        ends = [lot_comp[lot] for lot in lots if lot in lot_comp]
        if ends:
            out[pid] = max(ends)
    return out


def count_setups(dataset: Dataset, plan: dict[str, dict]) -> int:
    """换型次数：同设备相邻任务「工装或设备本地换型组」发生变化则计一次。"""
    by_machine: dict[str, list[tuple[int, str]]] = {}
    op_of = {op.op_id: op for op in dataset.all_operations()}
    for op_id, p in plan.items():
        by_machine.setdefault(p["machine_id"], []).append((p["start"], op_id))
    n = 0
    for mid, items in by_machine.items():
        items.sort()
        for (_, a), (_, b) in zip(items, items[1:]):
            oa, ob = op_of[a], op_of[b]
            if oa.mold_id != ob.mold_id or oa.setup_group != ob.setup_group:
                n += 1
    return n


def count_changed(plan: dict[str, dict], base_plan: Optional[dict[str, dict]]) -> int:
    """相对基准计划的变更任务数：两边都存在且 machine/start 任一不同。"""
    if base_plan is None:
        return 0
    n = 0
    for op_id, p in plan.items():
        q = base_plan.get(op_id)
        if q is not None and (q["machine_id"] != p["machine_id"] or q["start"] != p["start"]):
            n += 1
    return n


def machine_utilization(dataset: Dataset, calendars: dict[str, MachineCalendar],
                        plan: dict[str, dict], until_min: int) -> dict[str, float]:
    """设备利用率 = 班内加工有效分钟 / 班内可用分钟（[0, until_min) 内）。

    跨班连续加工的工序墙钟区间含夜间停表，故占用分钟取「有效分钟」而非 end-start。
    """
    busy: dict[str, int] = {mid: 0 for mid in dataset.machines}
    for op_id, p in plan.items():
        mid = p["machine_id"]
        busy[mid] += calendars[mid].busy_minutes_between(p["start"], p["end"])
    util: dict[str, float] = {}
    for mid in dataset.machines:
        avail = calendars[mid].busy_minutes_between(0, until_min)
        util[mid] = (busy[mid] / avail) if avail > 0 else 0.0
    return util


def group_utilization(dataset: Dataset, util: dict[str, float],
                      prefixes: tuple[str, ...]) -> dict[str, float]:
    """按设备前缀聚合利用率（如 TX 车铣中心、PL 电镀线），口径为组内总占用/总可用。"""
    out: dict[str, float] = {}
    for pf in prefixes:
        mids = [mid for mid in dataset.machines if mid.startswith(pf)]
        if mids:
            vals = [util.get(mid, 0.0) for mid in mids]
            out[pf] = round(sum(vals) / len(vals), 6)
    return out


def _work_minutes(a: int, b: int) -> int:
    """两个墙钟时刻之间的有效工时。班次 08:30—16:00，周六日不计。

    官方「订单·小时」按 1 天 = 8 工时，不能把夜间和周末算进延期。
    """
    if b <= a:
        return 0
    day = config.MINUTES_PER_DAY
    shift_s, shift_e = 8 * 60 + 30, 16 * 60
    total = 0
    for d in range(a // day, (b - 1) // day + 1):
        if d % 7 >= 5:
            continue
        total += max(0, min(b, d * day + shift_e) - max(a, d * day + shift_s))
    return total


def compute_metrics(dataset: Dataset, calendars: dict[str, MachineCalendar],
                    plan: dict[str, dict],
                    base_plan: Optional[dict[str, dict]] = None) -> dict[str, Any]:
    comp = order_completion(dataset, plan)          # 流转批层
    pcomp = parent_completion(dataset, comp)        # 官方订单层（parent_id 汇总）
    makespan = max(comp.values(), default=0)
    total_tardiness = 0
    late_orders: list[str] = []
    p0_late: list[str] = []
    unacceptable: list[str] = []
    for pid, lots in dataset.parents().items():
        if pid not in pcomp:
            continue
        order = dataset.orders[lots[0]]
        wall_late = pcomp[pid] > order.due_min
        tard = _work_minutes(order.due_min, pcomp[pid]) if wall_late else 0
        total_tardiness += tard
        if wall_late:
            late_orders.append(pid)
            if order.priority >= 3:
                p0_late.append(pid)
            # 官方 H8：P1/P2 单笔延期 >2 工作日（2*450 有效分钟）计为不可接受延期
            if order.priority < 3 and tard > 2 * 450:
                unacceptable.append(pid)
    # 延期流转批（供大邻域搜索聚焦毁坏；比订单层更细，命中当前真正落后的批）
    late_lots = sorted(lot for lot, end in comp.items()
                       if end > dataset.orders[lot].due_min)
    n = len(dataset.parents())
    on_time_rate = (n - len(late_orders)) / n if n else 1.0
    p0_total = sum(1 for lots in dataset.parents().values()
                   if dataset.orders[lots[0]].priority >= 3)
    util = machine_utilization(dataset, calendars, plan, max(makespan, 1))
    bottleneck = max(util, key=util.get) if util else ""
    groups = group_utilization(dataset, util, ("TX", "PL", "LAT", "MC", "QC"))
    return {
        "on_time_rate": round(on_time_rate, 6),
        "total_tardiness": total_tardiness,
        # 官方 S2 口径：以订单·小时计（1 天 = 8 工时 → 60 有效分钟 = 1 订单·小时）
        "total_tardiness_order_hours": round(total_tardiness / 60.0, 3),
        "late_count": len(late_orders),
        "p0_total": p0_total,
        "p0_late_orders": sorted(p0_late),
        "p0_on_time": len(p0_late) == 0,
        "unacceptable_late_orders": sorted(unacceptable),
        "makespan": makespan,
        "setups": count_setups(dataset, plan),
        "changed": count_changed(plan, base_plan),
        "bottleneck_machine": bottleneck,
        "bottleneck_utilization": round(util.get(bottleneck, 0.0), 6),
        "utilization": {k: round(v, 6) for k, v in util.items()},
        "group_utilization": groups,
        "late_orders": sorted(late_orders),
        "late_lots": late_lots,
        "order_completion": comp,
        "parent_completion": pcomp,
    }


def build_warnings(dataset: Dataset, plan: dict[str, dict],
                   metrics: dict[str, Any]) -> list[dict[str, Any]]:
    """交期不可达预警：逐延期官方订单给出预计完工、延期分钟与主因资源。

    主因口径：取该订单最晚流转批，沿其工序链找「等待间隙」最大的一段，
    归因到后道工序所占设备/模具（即该资源被占用导致等待）。
    """
    comp = order_completion(dataset, plan)
    pcomp = parent_completion(dataset, comp)
    warnings: list[dict[str, Any]] = []
    for pid in metrics["late_orders"]:
        lots = dataset.parents()[pid]
        worst_lot = max((lot for lot in lots if lot in comp),
                        key=lambda lot: (comp[lot], lot))
        order = dataset.orders[worst_lot]
        late = pcomp[pid] - order.due_min
        # 找链上最大等待间隙
        worst_gap = 0
        worst_resource = ""
        prev_end = order.release_min
        for op in order.operations:
            p = plan[op.op_id]
            gap = p["start"] - prev_end
            if gap > worst_gap:
                worst_gap = gap
                worst_resource = p["machine_id"]
                if op.mold_id:
                    worst_resource += f"/{op.mold_id}"
            prev_end = p["end"]
        reason = (f"等待资源 {worst_resource} 空闲 {worst_gap} 分钟"
                  if worst_resource else "物料到达过晚")
        warnings.append({
            "order_id": pid,
            "lot_id": worst_lot,
            "predicted_completion": pcomp[pid],
            "due": order.due_min,
            "late_minutes": late,
            "reason": reason,
            "bottleneck": metrics["bottleneck_machine"],
        })
    warnings.sort(key=lambda w: (w["predicted_completion"], w["order_id"]))
    return warnings
