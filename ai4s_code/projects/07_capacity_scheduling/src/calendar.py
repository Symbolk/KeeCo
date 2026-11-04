# -*- coding: utf-8 -*-
"""生产日历（求解器侧实现）。

口径：工序为「不可中断的整批加工」，但允许跨班次连续占用设备——
设备在班次内被连续占用 proc_min 个有效分钟，班外（夜间/休息）自动停表。
因此 [start, end) 是墙钟区间（可跨夜），而有效占用分钟恰为 proc_min。
换型时间同样按有效分钟计（`finish_after_setup`）。

设备级日历 = 基础班次日历 − 维护窗 ∪ 加班窗（按天合并）。

注意：validator.py 中的校验器按铁律独立实现同语义逻辑，不 import 本模块。
"""
from __future__ import annotations

from typing import Iterator, Optional

DAY_MIN = 24 * 60


def _merge(windows: list[tuple[int, int]]) -> list[tuple[int, int]]:
    """合并重叠/相邻窗口，输入允许乱序。"""
    if not windows:
        return []
    ws = sorted(windows)
    out = [list(ws[0])]
    for s, e in ws[1:]:
        if s <= out[-1][1]:
            out[-1][1] = max(out[-1][1], e)
        else:
            out.append([s, e])
    return [(s, e) for s, e in out]


def _subtract(base: list[tuple[int, int]], cuts: list[tuple[int, int]]) -> list[tuple[int, int]]:
    """从 base 窗口中扣除 cuts 区间。"""
    out: list[tuple[int, int]] = []
    for s, e in base:
        segs = [(s, e)]
        for cs, ce in cuts:
            nxt: list[tuple[int, int]] = []
            for a, b in segs:
                if ce <= a or cs >= b:
                    nxt.append((a, b))
                    continue
                if cs > a:
                    nxt.append((a, min(cs, b)))
                if ce < b:
                    nxt.append((max(ce, a), b))
            segs = nxt
        out.extend(x for x in segs if x[0] < x[1])
    return out


class MachineCalendar:
    """单台设备的可用窗口：基础日历 − 维护窗 ∪ 加班窗。"""

    def __init__(
        self,
        work_days: tuple[int, ...],
        shifts: tuple[tuple[int, int], ...],
        maintenance: tuple[tuple[int, int], ...] = (),
        extra_windows: tuple[tuple[int, int], ...] = (),
    ) -> None:
        self.work_days = frozenset(work_days)
        self.shifts = tuple(sorted(shifts))
        # 维护/加班窗按「天索引」分组，窗口可能跨天则拆到各天
        self._maint_by_day: dict[int, list[tuple[int, int]]] = {}
        self._extra_by_day: dict[int, list[tuple[int, int]]] = {}
        for s, e in maintenance:
            self._put(self._maint_by_day, s, e)
        for s, e in extra_windows:
            self._put(self._extra_by_day, s, e)

    @staticmethod
    def _put(table: dict[int, list[tuple[int, int]]], s: int, e: int) -> None:
        d0, d1 = s // DAY_MIN, (e - 1) // DAY_MIN
        for d in range(d0, d1 + 1):
            a = max(s, d * DAY_MIN)
            b = min(e, (d + 1) * DAY_MIN)
            if a < b:
                table.setdefault(d, []).append((a, b))

    def windows_of_day(self, d: int) -> list[tuple[int, int]]:
        base: list[tuple[int, int]] = []
        if d % 7 in self.work_days:
            base = [(d * DAY_MIN + s, d * DAY_MIN + e) for s, e in self.shifts]
        wins = _subtract(base, self._maint_by_day.get(d, []))
        wins = _merge(wins + self._extra_by_day.get(d, []))
        return wins

    def iter_windows(self, from_min: int = 0) -> Iterator[tuple[int, int]]:
        """从 from_min 起无限生成可用窗口（升序）。"""
        d = max(from_min, 0) // DAY_MIN
        while True:
            for s, e in self.windows_of_day(d):
                if e > from_min:
                    yield (s, e)
            d += 1

    def align(self, earliest: int, proc: int) -> int:
        """返回最早 start >= earliest，使 [start, start+proc) 完整落入一个可用窗口。

        仅用于需要「整段不跨班」的场景（如单班内的短任务）；跨班大批量请用
        next_start + end_of。防御：扫描超过 370 天仍放不下直接抛错。
        """
        for ws, we in self.iter_windows(earliest):
            if ws > earliest + 370 * DAY_MIN:
                raise RuntimeError(
                    f"日历在 370 天内找不到能容纳 {proc} 分钟工时的窗口（起始下界 {earliest}）")
            s = max(earliest, ws)
            if s + proc <= we:
                return s
        raise RuntimeError("日历无任何可用窗口，无法排产")

    def next_start(self, t: int) -> int:
        """返回 >= t 的最早时刻，且该时刻处于某可用窗口内（t 在班内则原样返回）。"""
        for ws, we in self.iter_windows(t):
            if ws > t + 370 * DAY_MIN:
                raise RuntimeError(f"日历在 370 天内无可用窗口（下界 {t}）")
            return t if ws <= t else ws
        raise RuntimeError("日历无任何可用窗口，无法排产")

    def end_of(self, start: int, work: int) -> int:
        """从 start 起连续消耗 work 个有效分钟后的墙钟结束时刻（可跨班/跨夜）。

        start 必须已落在可用窗口内（调用方先 next_start）。班外时间不计入消耗。
        """
        if work <= 0:
            return start
        remaining = work
        for ws, we in self.iter_windows(start):
            if ws > start + 370 * DAY_MIN:
                raise RuntimeError(f"日历在 370 天内无法消耗 {work} 分钟工时")
            s = max(start, ws)
            if we <= s:
                continue
            avail = we - s
            if avail >= remaining:
                return s + remaining
            remaining -= avail
        raise RuntimeError("日历无任何可用窗口，无法排产")

    def finish_after_setup(self, end_prev: int, setup_work: int) -> int:
        """前序任务结束 end_prev 后，消耗 setup_work 个有效分钟换型，返回后道最早可开工时刻。"""
        if setup_work <= 0:
            return self.next_start(end_prev)
        return self.next_start(self.end_of(end_prev, setup_work))

    def busy_minutes_between(self, a: int, b: int) -> int:
        """[a, b) 内可用分钟数（利用率分母）。"""
        if b <= a:
            return 0
        total = 0
        for ws, we in self.iter_windows(a):
            if ws >= b:
                break
            total += max(0, min(we, b) - max(ws, a))
        return total


def build_machine_calendars(dataset) -> dict[str, MachineCalendar]:
    """由 Dataset 构建设备日历表（含维护窗与事件注入的加班窗）。"""
    out: dict[str, MachineCalendar] = {}
    for mid, m in dataset.machines.items():
        cal = dataset.calendars[m.calendar_id]
        out[mid] = MachineCalendar(
            work_days=cal.work_days,
            shifts=cal.shifts,
            maintenance=m.maintenance_windows,
            extra_windows=getattr(m, "extra_windows", ()),
        )
    return out
