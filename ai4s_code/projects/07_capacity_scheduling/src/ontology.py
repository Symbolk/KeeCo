# -*- coding: utf-8 -*-
"""F-02 本体建模：订单/工序/设备/模具/日历/交期统一图模型。

节点 = 实体；边 = 约束来源。影响分析与解释均沿边回溯：
- contains   订单 → 工序
- precedes   工序 → 同订单下一工序
- uses_machine 工序 → 可选设备
- uses_mold  工序 → 模具
- mutex      模具 ↔ 模具（同一模具任一时刻仅一台设备占用，自环标记）
- has_calendar 设备 → 日历
- has_due    订单 → 交期
- capacity   设备产能上限（parallelism）
"""
from __future__ import annotations

from collections import defaultdict
from typing import Any

from .models import Dataset


class Ontology:
    def __init__(self, dataset: Dataset) -> None:
        self.dataset = dataset
        self.nodes: dict[str, dict[str, Any]] = {}
        self.edges: list[tuple[str, str, str, dict[str, Any]]] = []
        self._adj: dict[str, list[tuple[str, str, dict[str, Any]]]] = defaultdict(list)
        self._build()

    # ------------------------------------------------------------ 建图
    def _add_node(self, nid: str, kind: str, **attrs: Any) -> None:
        self.nodes[nid] = {"kind": kind, **attrs}

    def _add_edge(self, etype: str, src: str, dst: str, **attrs: Any) -> None:
        self.edges.append((etype, src, dst, attrs))
        self._adj[src].append((etype, dst, attrs))

    def _build(self) -> None:
        ds = self.dataset
        for cid, cal in ds.calendars.items():
            self._add_node(cid, "Calendar", work_days=cal.work_days, shifts=cal.shifts)
        for mid, m in ds.machines.items():
            self._add_node(mid, "Machine", capabilities=m.capabilities, parallelism=m.parallelism)
            self._add_edge("has_calendar", mid, m.calendar_id)
            self._add_edge("capacity", mid, mid, parallelism=m.parallelism)
        for md in ds.molds.values():
            self._add_node(md.mold_id, "Mold", applicable_caps=md.applicable_caps)
            self._add_edge("mutex", md.mold_id, md.mold_id, capacity=1)
        for o in ds.orders.values():
            self._add_node(o.order_id, "Order", due_min=o.due_min, priority=o.priority,
                           release_min=o.release_min, quantity=o.quantity)
            self._add_edge("has_due", o.order_id, f"DUE:{o.order_id}", due_min=o.due_min,
                           soft=True)
            prev_op = None
            for op in o.operations:
                self._add_node(op.op_id, "Operation", order_id=o.order_id, seq=op.seq,
                               capability=op.capability, proc_min=op.proc_min, mold_id=op.mold_id)
                self._add_edge("contains", o.order_id, op.op_id, seq=op.seq)
                if prev_op is not None:
                    self._add_edge("precedes", prev_op.op_id, op.op_id, lag=0)
                prev_op = op
                for mid in op.eligible_machines:
                    self._add_edge("uses_machine", op.op_id, mid)
                if op.mold_id:
                    self._add_edge("uses_mold", op.op_id, op.mold_id)

    # ------------------------------------------------------------ 查询
    def out_edges(self, nid: str, etype: str | None = None) -> list[tuple[str, str, dict[str, Any]]]:
        es = self._adj.get(nid, [])
        return [e for e in es if etype is None or e[0] == etype]

    def downstream_ops(self, op_id: str) -> list[str]:
        """沿 precedes 边取同订单全部下游工序（含自身除外）。"""
        out: list[str] = []
        stack = [op_id]
        seen = {op_id}
        while stack:
            cur = stack.pop()
            for et, dst, _ in self.out_edges(cur, "precedes"):
                if dst not in seen:
                    seen.add(dst)
                    out.append(dst)
                    stack.append(dst)
        return out

    def ops_of_order(self, order_id: str) -> list[str]:
        return [dst for _, dst, _ in sorted(
            self.out_edges(order_id, "contains"), key=lambda e: e[2]["seq"])]

    def machines_for_op(self, op_id: str) -> list[str]:
        return [dst for _, dst, _ in self.out_edges(op_id, "uses_machine")]

    def mold_of_op(self, op_id: str) -> str | None:
        es = self.out_edges(op_id, "uses_mold")
        return es[0][1] if es else None

    def orders_using_machine(self, plan: dict[str, dict], machine_id: str) -> set[str]:
        """计划中用到指定设备的订单集合（沿 uses_machine 反查）。"""
        return {self.nodes[op]["order_id"] for op, p in plan.items()
                if p["machine_id"] == machine_id and op in self.nodes}

    def summary(self) -> dict[str, int]:
        kinds: dict[str, int] = defaultdict(int)
        for n in self.nodes.values():
            kinds[n["kind"]] += 1
        etypes: dict[str, int] = defaultdict(int)
        for et, *_ in self.edges:
            etypes[et] += 1
        return {"nodes": len(self.nodes), "edges": len(self.edges),
                **{f"node_{k}": v for k, v in sorted(kinds.items())},
                **{f"edge_{k}": v for k, v in sorted(etypes.items())}}
