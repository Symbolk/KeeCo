# -*- coding: utf-8 -*-
"""F-10 滚动动态重排：事件 → 影响分析 → 分级重排（L1 局部修复 / L2 求解器 / L3 保底右移）。

口径：
- 冻结：start < occurred_at 的任务一律冻结（含进行中任务），fixed_ops 传给求解器；
- 变更占比（官方「被变更工序占比」）：分母 = 事件后计划工序总数，分子 = machine/start
  变化者（新增插单工序不计入分子也不构成"变更"）；另给出严格口径 changed_ratio
  （分母 = 原计划未完成任务数）供稳定性分析；
- L1：受影响/不可行/新增任务按 EDD 间隙重插，其余原位保留；
- L2：整体求解器（base_plan=原计划，w_change=1.0 加大稳定性权重）；
- L3：保底——仅把不可行/新增任务队尾右移，其余一律不动；
- 每级产出都做独立校验，优先取「无违反且变更占比 ≤20%」中目标最优者。
"""
from __future__ import annotations

import time
from typing import Any, Optional

import config
from .calendar import build_machine_calendars
from .events import apply_event_to_raw, impact_analysis
from .metrics import build_warnings, compute_metrics
from .models import Dataset, Operation, parse_dataset
from .solver import repair, replan_weights, solve
from .validator import validate_plan


def _frozen_of(plan_before: dict[str, dict], now: int, ds_after: Dataset) -> dict[str, dict]:
    """冻结任务：原计划 start < now 且事件后仍存在。"""
    existing = {op.op_id for op in ds_after.all_operations()}
    return {op_id: dict(p) for op_id, p in plan_before.items()
            if p["start"] < now and op_id in existing}


def _skip_release_of(frozen: dict[str, dict], ds_after: Dataset) -> set[str]:
    """冻结工序中开工早于（事件后）订单 release 的，豁免 RELEASE 检查。"""
    out: set[str] = set()
    for op_id, p in frozen.items():
        # 找到工序所属订单
        for order in ds_after.orders.values():
            if any(op.op_id == op_id for op in order.operations):
                if p["start"] < order.release_min:
                    out.add(op_id)
                break
    return out


def _changed(plan: dict[str, dict], plan_before: dict[str, dict], now: int) -> tuple[list[str], float, float]:
    """变更清单与占比。

    - 严格口径（稳定性）：分母 = 原计划未完成任务(end>now)，分子 = 其中 machine/start 变化者；
    - 官方口径（被变更工序占比）：分母 = 事件后计划工序总数（含新增插单工序），
      因为官方要求的是「被变更工序占全部排产工序的比例」，新增工序本身不是"变更"。
    """
    denom_ops = [op_id for op_id, p in plan_before.items() if p["end"] > now]
    changed: list[str] = []
    for op_id in denom_ops:
        q = plan.get(op_id)
        if q is None:
            continue  # 事件后消失（取消订单），不计入变更
        pb = plan_before[op_id]
        if q["machine_id"] != pb["machine_id"] or q["start"] != pb["start"]:
            changed.append(op_id)
    ratio = (len(changed) / len(denom_ops)) if denom_ops else 0.0
    ratio_total = (len(changed) / len(plan)) if plan else 0.0
    return sorted(changed), round(ratio, 6), round(ratio_total, 6)


def _est_override_for(event: dict, ds_after: Dataset, frozen: dict[str, dict]) -> dict[str, int]:
    """E06 物料延期：订单各流转批首道「未完成」工序 est 取 max(前序完工, 新 release)。"""
    if event.get("type") != "material_delay":
        return {}
    oid = event["params"]["order_id"]
    new_rel = int(event["params"]["new_release_min"])
    out: dict[str, int] = {}
    for lot, order in ds_after.orders.items():
        if lot != oid and order.parent_id != oid:
            continue
        for op in order.operations:
            if op.op_id not in frozen:  # 首道未冻结 = 首道未完成
                out[op.op_id] = new_rel
                break
    return out


def _preempt_insert(ds_after: Dataset, cals, carried: dict[str, dict],
                   new_ops: list[Operation], frozen: dict[str, dict], now: int,
                   existing_after: dict[str, Operation],
                   est_override: dict[str, int]) -> Optional[dict[str, dict]]:
    """插单时只让出新单要用的工装，以及每种设备里最空的那一台。

    全局重排会把一半以上的工序挪走。这里把窗口内冲突工序及其下游抽出来，
    新红线单先占位，再把抽出的工序插回去。
    """
    if not new_ops:
        return None
    new_ids = {op.op_id for op in new_ops}
    # 交期之后仍可能挡路（链条一旦滑过交期，后面的工装空档也要让出来）。
    new_due = max(ds_after.orders[op.order_id].due_min for op in new_ops)
    new_molds = {op.mold_id for op in new_ops if op.mold_id}
    bump: set[str] = set()

    def movable(op_id: str) -> bool:
        op = existing_after[op_id]
        if ds_after.orders[op.order_id].priority >= 3:
            return False
        for op2 in ds_after.orders[op.order_id].operations:
            if op2.seq > op.seq and op2.op_id in frozen:
                return False
        return True

    for op_id, placed in carried.items():
        if op_id in frozen or placed["end"] <= now or placed["start"] >= new_due:
            continue
        op = existing_after[op_id]
        if op.mold_id and op.mold_id in new_molds and movable(op_id):
            bump.add(op_id)
    # 螺纹工序要同时占用设备和壳体工装。同设备上别的壳体不在工装集合里，
    # 不挪开的话新单会在车完之后干等。
    seen_cap: set[str] = set()
    for op in new_ops:
        if op.capability in seen_cap:
            continue
        seen_cap.add(op.capability)
        groups: dict[str, list[str]] = {}
        for op_id, placed in carried.items():
            if op_id in frozen or placed["end"] <= now or placed["start"] >= new_due:
                continue
            if placed["machine_id"] not in op.eligible_machines or not movable(op_id):
                continue
            other = existing_after[op_id]
            if other.capability != op.capability:
                continue
            groups.setdefault(placed["machine_id"], []).append(op_id)
        if op.capability == "thread":
            for ids in groups.values():
                bump.update(ids)
            continue

        def _ready(mid: str) -> int:
            t = now
            for op_id, placed in carried.items():
                if placed["machine_id"] == mid and op_id in frozen and placed["end"] > t:
                    t = placed["end"]
            return t

        mid = min(op.eligible_machines, key=lambda m: (_ready(m), len(groups.get(m, ())), m))
        bump.update(groups.get(mid, ()))
    extra: set[str] = set()
    for op_id in list(bump):
        op = existing_after[op_id]
        for op2 in ds_after.orders[op.order_id].operations:
            if op2.seq > op.seq and op2.op_id not in frozen and op2.op_id in carried:
                extra.add(op2.op_id)
    bump |= extra
    if not bump:
        return None
    if len(bump) / max(len(carried) + len(new_ops), 1) > config.MAX_CHANGED_RATIO:
        return None
    due = {oid: o.due_min for oid, o in ds_after.orders.items()}
    removed = [existing_after[op_id] for op_id in bump]
    removed.extend(new_ops)
    removed.sort(key=lambda op: (0 if op.op_id in new_ids else 1,
                                 due[op.order_id], op.seq, op.op_id))
    kept = {op_id: dict(p) for op_id, p in carried.items() if op_id not in bump}
    return repair(ds_after, cals, kept, removed, base_plan=carried,
                  keep_slack=config.REPLAN_KEEP_SLACK_MIN,
                  est_override=est_override)


def replan(raw_before: dict, plan_before: dict[str, dict], event: dict,
           time_limit_s: Optional[float] = None) -> dict[str, Any]:
    """事件驱动的分级重排。返回完整结果 dict（含 plan/指标/变更/校验/影响分析）。"""
    t0 = time.monotonic()
    limit = config.REPLAN_SOLVER_TIME_LIMIT_S if time_limit_s is None else time_limit_s
    now = int(event["occurred_at"])

    ds_before = parse_dataset(raw_before)
    raw_after = apply_event_to_raw(raw_before, event)
    ds_after = parse_dataset(raw_after)
    cals = build_machine_calendars(ds_after)

    impact = impact_analysis(ds_before, plan_before, event)
    frozen = _frozen_of(plan_before, now, ds_after)

    existing_after = {op.op_id: op for op in ds_after.all_operations()}
    new_ops = [op for op in ds_after.all_operations() if op.op_id not in plan_before]

    # 事件（如设备停机）可能新增维修窗，使「在制任务」的有效完工时刻后移（工时被吃掉）。
    # 此时若仍按原 end 冻结，下游任务保持原开工时刻就会违反 PRECEDENCE；
    # 因此按事件后日历重算在制任务 end，并把其全部下游任务纳入重插集合。
    op_index = existing_after
    chains_after = {oid: list(o.operations) for oid, o in ds_after.orders.items()}
    shifted_downstream: set[str] = set()
    for op_id in list(frozen):
        p = frozen[op_id]
        op = op_index[op_id]
        e2 = cals[p["machine_id"]].end_of(p["start"], op.proc_min)
        if e2 == p["end"]:
            continue
        p["end"] = e2
        chain = chains_after.get(op.order_id, [])
        for o in chain:
            if o.seq > op.seq:
                shifted_downstream.add(o.op_id)

    skip_release = _skip_release_of(frozen, ds_after)
    est_override = _est_override_for(event, ds_after, frozen)

    # ---- 基线可行性：原计划（剔除事件后消失的工序）在新数据下的违反
    carried = {op_id: dict(p) for op_id, p in plan_before.items() if op_id in existing_after}
    for op_id, p in frozen.items():  # 冻结任务的 end 以事件后日历重算值为准
        if op_id in carried:
            carried[op_id]["end"] = p["end"]
    vio_before = validate_plan(ds_after, carried, skip_release_ops=skip_release)
    infeasible = {t for v in vio_before for t in v["tasks"] if t in existing_after}

    # ---- L1 局部修复：受影响 ∪ 不可行 ∪ 新增 任务 EDD 间隙重插
    direct_existing = {t for t in impact["direct_tasks"] if t in existing_after}
    move_set = (infeasible | direct_existing | {op.op_id for op in new_ops}
                | (shifted_downstream & set(carried))) - set(frozen)
    due = {oid: o.due_min for oid, o in ds_after.orders.items()}
    removed_l1 = sorted((existing_after[o] for o in move_set),
                        key=lambda op: (due[op.order_id], op.seq, op.op_id))
    kept_l1 = {op_id: dict(p) for op_id, p in carried.items() if op_id not in move_set}
    l1_plan = repair(ds_after, cals, kept_l1, removed_l1,
                     fixed_ops=None,  # frozen 已在 kept 中
                     base_plan=carried, keep_slack=config.REPLAN_KEEP_SLACK_MIN,
                     est_override=est_override)
    l1_vio = validate_plan(ds_after, l1_plan, skip_release_ops=skip_release)
    l1_changed, l1_ratio, l1_ratio_total = _changed(l1_plan, plan_before, now)

    candidates: list[tuple[str, dict[str, dict], list[dict], list[str], float, float]] = []
    candidates.append(("L1", l1_plan, l1_vio, l1_changed, l1_ratio, l1_ratio_total))

    # 插单：只挪开冲突工装和一台设备，避免整表重排把变更占比打到 20% 以上。
    preempt_ok = False
    if event.get("type") == "urgent_order_insert" and new_ops and l1_vio:
        preempt_plan = _preempt_insert(ds_after, cals, carried, new_ops, frozen, now,
                                       existing_after, est_override)
        if preempt_plan is not None:
            pv = validate_plan(ds_after, preempt_plan, skip_release_ops=skip_release)
            pc, pr, prt = _changed(preempt_plan, plan_before, now)
            candidates.append(("L1-preempt", preempt_plan, pv, pc, pr, prt))
            preempt_ok = (not pv) and prt <= config.MAX_CHANGED_RATIO

    # ---- L2 整体求解器（L1 违反或超占比时启用；否则跳过节省时间）
    need_l2 = (not preempt_ok) and (bool(l1_vio) or l1_ratio_total > config.MAX_CHANGED_RATIO)
    if need_l2:
        base_for_solver = {op_id: dict(p) for op_id, p in carried.items()}
        extra = ()
        if not l1_vio:
            extra = (("L1", {k: dict(v) for k, v in l1_plan.items()}),)
        res = solve(ds_after, cals, base_plan=base_for_solver,
                    weights=replan_weights(), time_limit_s=limit,
                    extra_candidates=extra, fixed_ops=frozen,
                    keep_slack=config.REPLAN_KEEP_SLACK_MIN,
                    est_override=est_override,
                    change_cap=config.MAX_CHANGED_RATIO)
        l2_plan = res["plan"]
        l2_vio = validate_plan(ds_after, l2_plan, skip_release_ops=skip_release)
        l2_changed, l2_ratio, l2_ratio_total = _changed(l2_plan, plan_before, now)
        candidates.append(("L2", l2_plan, l2_vio, l2_changed, l2_ratio, l2_ratio_total))

        # 仍超占比：把「未受影响且可行」的任务一并冻结，仅允许受影响任务动
        if l2_ratio_total > config.MAX_CHANGED_RATIO:
            unaffected_fixed = dict(frozen)
            for op_id, p in carried.items():
                if op_id not in move_set and op_id not in unaffected_fixed:
                    unaffected_fixed[op_id] = dict(p)
            res3 = solve(ds_after, cals, base_plan=base_for_solver,
                         weights=replan_weights(), time_limit_s=limit,
                         fixed_ops=unaffected_fixed,
                         keep_slack=config.REPLAN_KEEP_SLACK_MIN,
                         est_override=est_override,
                         change_cap=config.MAX_CHANGED_RATIO)
            p3 = res3["plan"]
            v3 = validate_plan(ds_after, p3, skip_release_ops=skip_release)
            c3, r3, r3t = _changed(p3, plan_before, now)
            candidates.append(("L2-restricted", p3, v3, c3, r3, r3t))

    # ---- L3 保底右移：仅不可行/新增任务队尾追加，其余一律不动
    l3_needed = all(v for (_, _, v, _, _, _) in candidates) or \
        all(r > config.MAX_CHANGED_RATIO for (_, _, _, _, _, r) in candidates)
    if l3_needed:
        # 同 L1 集合，但用队尾追加（无间隙插入，移动量最小，必然可行）
        kept_l3 = kept_l1
        placer_plan = repair(ds_after, cals, kept_l3, removed_l1,
                             base_plan=None, keep_slack=0, est_override=est_override)
        v4 = validate_plan(ds_after, placer_plan, skip_release_ops=skip_release)
        c4, r4, r4t = _changed(placer_plan, plan_before, now)
        candidates.append(("L3", placer_plan, v4, c4, r4, r4t))

    # ---- 择优：无违反 & 占比达标 优先；其中按 (变更数, 总延期) 取优
    def rank(item: tuple) -> tuple:
        name, plan, vio, changed, ratio, ratio_total = item
        m = compute_metrics(ds_after, cals, plan, plan_before)
        return (0 if not vio else 1,
                0 if ratio_total <= config.MAX_CHANGED_RATIO else 1,
                len(changed), m["total_tardiness"], name)

    candidates.sort(key=rank)
    name, plan, vio, changed, ratio, ratio_total = candidates[0]
    metrics = compute_metrics(ds_after, cals, plan, plan_before)
    warnings = build_warnings(ds_after, plan, metrics)
    success = (not vio) and ratio_total <= config.MAX_CHANGED_RATIO

    return {
        "event_id": event.get("event_id", ""),
        "type": event["type"],
        "occurred_at": now,
        "success": bool(success),
        "strategy": name,
        "plan": plan,
        "metrics": metrics,
        "changed_list": changed,
        "changed_ratio": ratio,
        "changed_ratio_total": ratio_total,
        "added_ops": sorted(op.op_id for op in new_ops),
        "removed_ops": sorted(op_id for op_id in plan_before if op_id not in existing_after),
        "frozen_count": len(frozen),
        "violations": vio,
        "warnings": warnings,
        "impact": impact,
        "skip_release_ops": sorted(skip_release),
        "wall_s": round(time.monotonic() - t0, 3),
    }
