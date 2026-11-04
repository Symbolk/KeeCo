# -*- coding: utf-8 -*-
"""F-09 事件注入与影响分析。

apply_event_to_raw: 在原始 JSON（dict）层面应用事件，返回新 raw（深拷贝，不改原对象）。
    之后由 models.parse_dataset 重新解析，保证事件后的数据集仍过 schema 校验。
impact_analysis: 沿本体图（contains/uses_machine/uses_mold/precedes）与计划时间线
    推导事件直接命中任务与受影响订单集合。

事件类型（与开发文档 F-09 一一对应）：
machine_breakdown / machine_recovery / urgent_order_insert / order_cancel /
due_change / material_delay / mold_maintenance / shift_adjustment / rework / batch_change
"""
from __future__ import annotations

import copy
from typing import Any

from .models import Dataset
from .ontology import Ontology

EVENT_TYPES = (
    "machine_breakdown", "machine_recovery", "urgent_order_insert", "order_cancel",
    "due_change", "material_delay", "mold_maintenance", "shift_adjustment",
    "rework", "batch_change",
)


# ----------------------------------------------------------------- 事件注入
def _lots_of(orders: list[dict], oid: str) -> list[dict]:
    """按 order_id 或 parent_id 找回订单/流转批（事件参数始终引用官方订单号）。"""
    return [o for o in orders
            if o["order_id"] == oid or o.get("parent_id") == oid]


def apply_event_to_raw(raw: dict, event: dict) -> dict:
    """返回应用事件后的新 raw（深拷贝）。未知类型抛 ValueError。"""
    etype = event.get("type")
    if etype not in EVENT_TYPES:
        raise ValueError(f"未知事件类型: {etype}")
    p = event.get("params", {}) or {}
    out = copy.deepcopy(raw)

    if etype == "machine_breakdown":
        # 故障 = 给设备追加一段维护窗（不可用）
        mid = p["machine_id"]
        win = [int(p["start"]), int(p["start"]) + int(p["duration"])]
        for m in out["machines"]:
            if m["machine_id"] == mid:
                m.setdefault("maintenance_windows", []).append(win)
                break
        else:
            raise ValueError(f"事件引用了不存在的设备: {mid}")

    elif etype == "machine_recovery":
        # 恢复 = 用新维护窗替换原维护窗（维护提前结束 → 窗口缩短）
        mid = p["machine_id"]
        orig, new = [int(x) for x in p["original_window"]], [int(x) for x in p["new_window"]]
        for m in out["machines"]:
            if m["machine_id"] == mid:
                wins = [list(w) for w in m.get("maintenance_windows", [])]
                if orig in wins:
                    wins[wins.index(orig)] = new
                else:
                    wins.append(new)
                m["maintenance_windows"] = wins
                break
        else:
            raise ValueError(f"事件引用了不存在的设备: {mid}")

    elif etype == "urgent_order_insert":
        # 可一次插入多张订单/流转批（params.orders），亦兼容单张（params.order）
        new_orders = p.get("orders") or [p["order"]]
        existing = {o["order_id"] for o in out["orders"]}
        for order in new_orders:
            order = copy.deepcopy(order)
            if order["order_id"] in existing:
                raise ValueError(f"插单订单已存在: {order['order_id']}")
            out["orders"].append(order)
        out["orders"].sort(key=lambda o: (o.get("parent_id") or o["order_id"], o["order_id"]))

    elif etype == "order_cancel":
        oid = p["order_id"]
        hit = _lots_of(out["orders"], oid)
        if not hit:
            raise ValueError(f"取消的订单不存在: {oid}")
        drop = {o["order_id"] for o in hit}
        out["orders"] = [o for o in out["orders"] if o["order_id"] not in drop]

    elif etype == "due_change":
        oid = p["order_id"]
        hit = _lots_of(out["orders"], oid)
        if not hit:
            raise ValueError(f"事件引用了不存在的订单: {oid}")
        for o in hit:
            o["due_min"] = int(p["new_due_min"])

    elif etype == "material_delay":
        # 物料延期：首道「未完成」工序不得早于新 release。
        # 口径：直接上调订单 release_min（其全部流转批同步）；
        # 冻结历史工序由重排层固定、校验层以 skip_release_ops 豁免。
        oid = p["order_id"]
        hit = _lots_of(out["orders"], oid)
        if not hit:
            raise ValueError(f"事件引用了不存在的订单: {oid}")
        for o in hit:
            o["release_min"] = max(int(o.get("release_min", 0)), int(p["new_release_min"]))

    elif etype == "mold_maintenance":
        mold = p["mold_id"]
        win = [int(p["window"][0]), int(p["window"][1])]
        if mold not in {mo["mold_id"] for mo in out["molds"]}:
            raise ValueError(f"事件引用了不存在的模具: {mold}")
        out.setdefault("mold_blackouts", {}).setdefault(mold, []).append(win)

    elif etype == "shift_adjustment":
        mid = p["machine_id"]
        adds = [[int(w[0]), int(w[1])] for w in p["add_windows"]]
        for m in out["machines"]:
            if m["machine_id"] == mid:
                m.setdefault("extra_windows", []).extend(adds)
                break
        else:
            raise ValueError(f"事件引用了不存在的设备: {mid}")

    elif etype == "rework":
        # 返工：目标工序完成后追加一道 OP-xxx-R，工时 = 原工序 × ratio（四舍五入到整数分钟），
        # 插在原工序之后，该流转批后续工序 seq 顺移。
        target = p["op_id"]
        ratio = float(p.get("extra_ratio", 0.5))
        done = False
        for o in out["orders"]:
            ops = o["operations"]
            for i, opx in enumerate(ops):
                if opx["op_id"] == target:
                    extra = int(opx["proc_min"] * ratio + 0.5)
                    new_op = copy.deepcopy(opx)
                    new_op["op_id"] = f"{target}-R"
                    new_op["proc_min"] = max(extra, 1)
                    ops.insert(i + 1, new_op)
                    for j, opy in enumerate(ops, start=1):
                        opy["seq"] = j
                    done = True
                    break
            if done:
                break
        if not done:
            raise ValueError(f"返工事件引用了不存在的工序: {target}")

    elif etype == "batch_change":
        # 批量调整：该官方订单全部流转批的工序工时 × factor，quantity 同步放大。
        oid = p["order_id"]
        factor = float(p["qty_factor"])
        hit = _lots_of(out["orders"], oid)
        if not hit:
            raise ValueError(f"事件引用了不存在的订单: {oid}")
        for o in hit:
            for opx in o["operations"]:
                opx["proc_min"] = max(int(opx["proc_min"] * factor + 0.5), 1)
            o["quantity"] = max(int(o.get("quantity", 1) * factor + 0.5), 1)

    return out


# ----------------------------------------------------------------- 影响分析
def impact_analysis(ds_before: Dataset, plan_before: dict[str, dict], event: dict) -> dict[str, Any]:
    """事件影响范围：直接命中任务 + 受影响订单 + 冻结建议。

    口径（沿本体图语义）：
    - direct_tasks: 事件直接命中的工序（如故障设备上未来任务、插单新工序、
      被取消订单全部工序、返工目标工序等）；
    - affected_orders: 受影响订单 = 直接命中任务所属订单 ∪ 共享被影响资源
      （设备/模具）的订单 ∪ 同订单下游传导；
    - freeze_candidates: 建议冻结（start < occurred_at）的任务数。
    """
    onto = Ontology(ds_before)
    now = int(event["occurred_at"])
    etype = event["type"]
    p = event.get("params", {}) or {}

    direct: set[str] = set()
    affected_orders: set[str] = set()
    impacted_machines: set[str] = set()
    impacted_molds: set[str] = set()

    def add_order(oid: str) -> None:
        if oid in ds_before.orders:
            affected_orders.add(oid)

    def lots_of_parent(oid: str) -> list[str]:
        """官方订单号 → 其全部流转批 order_id（兼容未拆批的数据集）。"""
        return [lot for lot, o in ds_before.orders.items()
                if o.order_id == oid or o.parent_id == oid]

    def ops_of_parent(oid: str) -> list[str]:
        out: list[str] = []
        for lot in lots_of_parent(oid):
            out.extend(onto.ops_of_order(lot))
        return sorted(out)

    if etype == "machine_breakdown":
        mid = p["machine_id"]
        win_end = int(p["start"]) + int(p["duration"])
        impacted_machines.add(mid)
        for op_id, pl in plan_before.items():
            if pl["machine_id"] == mid and pl["end"] > now and pl["start"] < win_end:
                direct.add(op_id)
        affected_orders |= onto.orders_using_machine(plan_before, mid)

    elif etype == "machine_recovery":
        mid = p["machine_id"]
        impacted_machines.add(mid)
        affected_orders |= onto.orders_using_machine(plan_before, mid)

    elif etype == "urgent_order_insert":
        new_orders = p.get("orders") or [p["order"]]
        for order in new_orders:
            for opx in order["operations"]:
                direct.add(opx["op_id"])
            # 新单抢占其可选设备上的资源 → 这些设备的在排订单均可能受挤压
            for opx in order["operations"]:
                for mid in opx["eligible_machines"]:
                    impacted_machines.add(mid)
                    affected_orders |= onto.orders_using_machine(plan_before, mid)

    elif etype == "order_cancel":
        oid = p["order_id"]
        for op_id in ops_of_parent(oid):
            direct.add(op_id)
        for lot in lots_of_parent(oid):
            add_order(lot)

    elif etype == "due_change":
        oid = p["order_id"]
        for op_id in ops_of_parent(oid):
            direct.add(op_id)
        for lot in lots_of_parent(oid):
            add_order(lot)

    elif etype == "material_delay":
        oid = p["order_id"]
        for lot in lots_of_parent(oid):
            ops = onto.ops_of_order(lot)
            if ops:
                direct.add(ops[0])  # 该批首工序
            add_order(lot)

    elif etype == "mold_maintenance":
        mold = p["mold_id"]
        ws, we = int(p["window"][0]), int(p["window"][1])
        impacted_molds.add(mold)
        for op_id, pl in plan_before.items():
            if onto.mold_of_op(op_id) == mold and pl["end"] > now and pl["start"] < we:
                direct.add(op_id)
        # 使用该模具的全部订单
        for op in ds_before.all_operations():
            if op.mold_id == mold and op.op_id in plan_before:
                add_order(op.order_id)

    elif etype == "shift_adjustment":
        mid = p["machine_id"]
        impacted_machines.add(mid)
        affected_orders |= onto.orders_using_machine(plan_before, mid)

    elif etype == "rework":
        target = p["op_id"]
        direct.add(target)
        # 同订单下游传导
        for down in onto.downstream_ops(target):
            direct.add(down)
        oid = onto.nodes.get(target, {}).get("order_id")
        if oid:
            add_order(oid)

    elif etype == "batch_change":
        oid = p["order_id"]
        for op_id in ops_of_parent(oid):
            direct.add(op_id)
        for lot in lots_of_parent(oid):
            add_order(lot)

    # 同订单传导：直接命中任务的同订单兄弟一并算入受影响订单
    for op_id in list(direct):
        oid = onto.nodes.get(op_id, {}).get("order_id")
        if oid:
            add_order(oid)
    # 去掉事件后不再存在的订单（取消/插单分别已在上方处理）
    affected_orders = {o for o in affected_orders if o in ds_before.orders or etype == "order_cancel"}

    freeze_candidates = sorted(op_id for op_id, pl in plan_before.items() if pl["start"] < now)

    return {
        "event_id": event.get("event_id", ""),
        "type": etype,
        "direct_tasks": sorted(direct),
        "affected_orders": sorted(affected_orders),
        "freeze_candidates": freeze_candidates,
        "impacted_machines": sorted(impacted_machines),
        "impacted_molds": sorted(impacted_molds),
        "note": event.get("note", ""),
    }
