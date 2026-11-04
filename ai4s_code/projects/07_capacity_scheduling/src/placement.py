# -*- coding: utf-8 -*-
"""放置引擎：设备/模具时间线管理 + 最早可行位置搜索（间隙插入 / 队尾追加）。

求解器（solver.py）与基线（baseline.py）共用本模块；校验器不得使用。
时间口径：相对 horizon_start 的整数分钟。
"""
from __future__ import annotations

import bisect
from typing import Optional

from .calendar import MachineCalendar
from .models import Dataset, Operation


class Placer:
    """维护排产过程中的设备/模具占用时间线，支持放置、移除、快照回滚。"""

    def __init__(self, dataset: Dataset, calendars: dict[str, MachineCalendar]) -> None:
        self.ds = dataset
        self.cal = calendars
        # machine_id -> [(start, end, op_id, mold_id)] 按 start 升序
        self.machine_tl: dict[str, list[tuple[int, int, str, Optional[str]]]] = {
            mid: [] for mid in dataset.machines
        }
        # mold_id -> [(start, end, op_id)]（含维修窗，合并后按 start 升序）
        self.mold_tl: dict[str, list[tuple[int, int, str]]] = {}
        for mold_id in dataset.molds:
            occ: list[tuple[int, int, str]] = [
                (s, e, "#BLACKOUT") for s, e in dataset.mold_blackouts.get(mold_id, [])
            ]
            self.mold_tl[mold_id] = occ
        self.plan: dict[str, dict] = {}
        self._op_index: dict[str, Operation] = {op.op_id: op for op in dataset.all_operations()}

    # ------------------------------------------------------------ 快照
    def snapshot(self) -> tuple:
        return (
            {m: list(tl) for m, tl in self.machine_tl.items()},
            {m: list(tl) for m, tl in self.mold_tl.items()},
            {k: dict(v) for k, v in self.plan.items()},
        )

    def restore(self, snap: tuple) -> None:
        self.machine_tl = {m: list(tl) for m, tl in snap[0].items()}
        self.mold_tl = {m: list(tl) for m, tl in snap[1].items()}
        self.plan = {k: dict(v) for k, v in snap[2].items()}

    # ------------------------------------------------------------ 位置搜索
    def find_slot(self, op: Operation, est: int, machine_id: str) -> tuple[int, int]:
        """在设备 machine_id 上为 op 找最早可行位置（允许插入间隙）。

        同时满足：前序/物料 est、同设备任务不重叠、换型时间、日历窗口、模具互斥。
        工序按整批连续加工，允许跨班（end_of 只消耗有效分钟）。
        """
        proc = op.proc_min
        cal = self.cal[machine_id]
        tl = self.machine_tl[machine_id]
        s = est
        i = 0  # 间隙 i：介于 tl[i-1] 与 tl[i] 之间
        while True:
            prev = tl[i - 1] if i > 0 else None
            nxt = tl[i] if i < len(tl) else None
            if prev is not None:
                need = self.ds.setup_for_ops(self._op_index[prev[2]], op)
                s = max(s, cal.finish_after_setup(prev[1], need))
            s = cal.next_start(s)
            e = cal.end_of(s, proc)
            if nxt is not None:
                # 除自身放得下外，还须保证后继任务的换型时间不被吃掉
                need_n = self.ds.setup_for_ops(op, self._op_index[nxt[2]])
                if cal.finish_after_setup(e, need_n) > nxt[0]:
                    i += 1
                    continue
            pushed = self._mold_push_start(op.mold_id, s, e, cal, proc)
            if pushed is not None:
                s = pushed
                continue  # 重新走日历与间隙检查
            return s, e

    def find_slot_tail(self, op: Operation, est: int, machine_id: str) -> tuple[int, int]:
        """队尾追加（基线 FCFS 口径）：不允许插入已有任务之间的间隙。"""
        proc = op.proc_min
        cal = self.cal[machine_id]
        tl = self.machine_tl[machine_id]
        s = est
        if tl:
            need = self.ds.setup_for_ops(self._op_index[tl[-1][2]], op)
            s = max(s, cal.finish_after_setup(tl[-1][1], need))
        while True:
            s = cal.next_start(s)
            e = cal.end_of(s, proc)
            pushed = self._mold_push_start(op.mold_id, s, e, cal, proc)
            if pushed is not None:
                s = pushed
                continue
            return s, e

    def _mold_push_start(self, mold_id: Optional[str], s: int, e: int,
                         cal: MachineCalendar, proc: int) -> Optional[int]:
        """若 [s, e) 与模具占用冲突，返回需推移到的起点；无冲突返回 None。"""
        if not mold_id:
            return None
        for ms, me, _ in self.mold_tl.get(mold_id, []):
            if ms >= e:
                break
            if me <= s:
                continue
            return cal.next_start(me)
        return None

    # ------------------------------------------------------------ 放置/移除
    def place(self, op: Operation, machine_id: str, start: int) -> None:
        end = self.cal[machine_id].end_of(start, op.proc_min)
        tl = self.machine_tl[machine_id]
        keys = [t[0] for t in tl]
        idx = bisect.bisect_right(keys, start)
        tl.insert(idx, (start, end, op.op_id, op.mold_id))
        if op.mold_id:
            mtl = self.mold_tl[op.mold_id]
            mkeys = [t[0] for t in mtl]
            midx = bisect.bisect_right(mkeys, start)
            mtl.insert(midx, (start, end, op.op_id))
        self.plan[op.op_id] = {"machine_id": machine_id, "start": start, "end": end}

    def remove(self, op_id: str) -> None:
        p = self.plan.pop(op_id)
        tl = self.machine_tl[p["machine_id"]]
        for i, t in enumerate(tl):
            if t[2] == op_id:
                tl.pop(i)
                break
        mold = self._op_index[op_id].mold_id
        if mold:
            mtl = self.mold_tl[mold]
            for i, t in enumerate(mtl):
                if t[2] == op_id:
                    mtl.pop(i)
                    break

    # ------------------------------------------------------------ 设备选择
    def earliest_finish(self, op: Operation, est: int,
                        slot_fn: str = "gap") -> tuple[str, int, int]:
        """在全部兼容设备中选最早完工者（平局按 machine_id 字典序）。

        slot_fn: "gap" 允许间隙插入；"tail" 队尾追加。
        """
        best: Optional[tuple[int, int, str]] = None
        finder = self.find_slot if slot_fn == "gap" else self.find_slot_tail
        for mid in sorted(op.eligible_machines):
            s, e = finder(op, est, mid)
            key = (e, s, mid)
            if best is None or key < (best[1], best[2], best[0]):
                best = (mid, s, e)
        assert best is not None
        return best[0], best[1], best[2]
