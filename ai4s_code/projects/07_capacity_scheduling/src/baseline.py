# -*- coding: utf-8 -*-
"""F-05 基线排产：红线单优先 → EDD → SPT 优先级 + 队尾追加（FCFS 口径）。

只保证「能跑」，用于证明相对改善 ≥15% 与利用率不低于基线。
- 调度顺序：红线单（P0，官方 4.3 规则①）绝对优先，其后按 (订单交期升序,
  工序工时升序, op_id) 排序，逐个排产；
- 设备选择：全部兼容设备中完工最早者，平局按 machine_id 字典序；
- 放置方式：队尾追加（不允许插入已有任务间隙），即 FCFS 占位。
"""
from __future__ import annotations

from .calendar import build_machine_calendars
from .models import Dataset
from .placement import Placer


def baseline_schedule(dataset: Dataset, calendars=None) -> dict[str, dict]:
    """返回 {op_id: {"machine_id", "start", "end"}}。"""
    cals = calendars or build_machine_calendars(dataset)
    placer = Placer(dataset, cals)

    chains = {oid: list(o.operations) for oid, o in dataset.orders.items()}
    cursor = {oid: 0 for oid in chains}
    done_end: dict[str, int] = {}

    while True:
        ready: list[tuple] = []
        for oid, chain in chains.items():
            i = cursor[oid]
            if i >= len(chain):
                continue
            op = chain[i]
            est = dataset.orders[oid].release_min if i == 0 else done_end[chain[i - 1].op_id]
            ready.append((-dataset.orders[oid].priority, dataset.orders[oid].due_min,
                          op.proc_min, op.op_id, op, est))
        if not ready:
            break
        ready.sort(key=lambda t: (t[0], t[1], t[2], t[3]))  # P0 优先 → EDD → SPT → op_id
        _, _, _, _, op, est = ready[0]
        mid, s, e = placer.earliest_finish(op, est, slot_fn="tail")
        placer.place(op, mid, s)
        done_end[op.op_id] = e
        cursor[op.order_id] += 1

    return placer.plan
