# -*- coding: utf-8 -*-
"""F-04 独立校验器：与求解器完全独立的代码路径，只读「计划 + 数据」。

铁律：本模块禁止 import 求解器/放置引擎/日历模块的任何数据结构，
日历窗口在此独立实现（逐日展开 + 逐段裁剪），与 calendar.py 写法刻意不同。
输出 violations: [{rule_id, resource, tasks, start, end, message}]，
rule_id 取自 constraints.RULES，rule_version 见 config.RULE_VERSION。
"""
from __future__ import annotations

from collections import defaultdict
from typing import Any, Optional

from .constraints import RULES
from .models import Dataset

DAY = 24 * 60


# ------------------------------------------------------------- 独立日历实现
def _clip(windows: list[tuple[int, int]], cut_s: int, cut_e: int) -> list[tuple[int, int]]:
    """从窗口列表中裁掉 [cut_s, cut_e)（逐段裁剪写法，独立实现）。"""
    out: list[tuple[int, int]] = []
    for s, e in windows:
        if cut_e <= s or cut_s >= e:
            out.append((s, e))
            continue
        if s < cut_s:
            out.append((s, cut_s))
        if cut_e < e:
            out.append((cut_e, e))
    return out


def _machine_windows(dataset: Dataset, machine_id: str, until_min: int) -> list[tuple[int, int]]:
    """物化设备从 day0 到 until_min 的可用窗口（基础日历 − 维护窗，升序合并）。"""
    m = dataset.machines[machine_id]
    cal = dataset.calendars[m.calendar_id]
    last_day = until_min // DAY + 2
    days: list[tuple[int, int]] = []
    for d in range(last_day + 1):
        if d % 7 not in cal.work_days:
            continue
        for sh_s, sh_e in cal.shifts:
            days.append((d * DAY + sh_s, d * DAY + sh_e))
    wins = days
    for ms, me in m.maintenance_windows:
        wins = _clip(wins, ms, me)
    # 加班窗（如 E08 班次调整）与基础日历取并集（与 calendar.py 同语义）
    wins = wins + list(getattr(m, "extra_windows", ()) or ())
    # 合并相邻/重叠
    merged: list[list[int]] = []
    for s, e in sorted(wins):
        if merged and s <= merged[-1][1]:
            merged[-1][1] = max(merged[-1][1], e)
        else:
            merged.append([s, e])
    return [(s, e) for s, e in merged]


def _work_between(windows: list[tuple[int, int]], a: int, b: int) -> int:
    """[a, b) 内可用（班内）分钟数：跨班（夜间/休息）不计入。"""
    if b <= a:
        return 0
    total = 0
    for ws, we in windows:
        if we <= a:
            continue
        if ws >= b:
            break
        total += min(we, b) - max(ws, a)
    return total


# ------------------------------------------------------------- 校验主流程
def validate_plan(dataset: Dataset, plan: dict[str, dict[str, Any]],
                  extra_windows: Optional[dict[str, list[tuple[int, int]]]] = None,
                  skip_release_ops: Optional[set[str]] = None,
                  ) -> list[dict[str, Any]]:
    """逐条规则校验计划，返回违反列表（空 = 通过）。

    plan: {op_id: {"machine_id": str, "start": int, "end": int}}
    extra_windows: 事件注入的设备加班窗（重排场景），machine_id -> [(s, e)]
    skip_release_ops: 冻结工序集合（E06 物料延期前已开工/完工的历史工序），
        这些工序豁免 RELEASE 检查——冻结历史不可改，物料口径仅约束未开工首工序。
    """
    violations: list[dict[str, Any]] = []
    skip_release_ops = skip_release_ops or frozenset()

    def vio(rule_id: str, resource: str, tasks: list[str], start: int, end: int, msg: str) -> None:
        assert rule_id in RULES, f"未知 rule_id: {rule_id}"
        violations.append({
            "rule_id": rule_id, "resource": resource, "tasks": tasks,
            "start": start, "end": end, "message": msg,
        })

    # ---- 完整性：每道工序恰好一次
    all_ops = {op.op_id: op for op in dataset.all_operations()}
    seen: dict[str, int] = defaultdict(int)
    for op_id in plan:
        seen[op_id] += 1
    for op_id, op in all_ops.items():
        if seen.get(op_id, 0) == 0:
            vio("MISSING_OP", op_id, [op_id], 0, 0, f"工序 {op_id} 未排产")
    for op_id in plan:
        if op_id not in all_ops:
            # 计划中出现数据集中不存在的工序（如取消后仍排）→ 按重复/多余记录
            vio("DUPLICATE_OP", op_id, [op_id], plan[op_id].get("start", 0),
                plan[op_id].get("end", 0), f"工序 {op_id} 不在数据集中")

    placed = {op: p for op, p in plan.items() if op in all_ops}

    # ---- 设备能力 + 记录字段完整性
    for op_id, p in placed.items():
        op = all_ops[op_id]
        mid = p.get("machine_id")
        if mid not in dataset.machines:
            vio("MACHINE_CAP", str(mid), [op_id], p.get("start", 0), p.get("end", 0),
                f"设备 {mid} 不存在")
            continue
        if mid not in op.eligible_machines:
            vio("MACHINE_CAP", mid, [op_id], p["start"], p["end"],
                f"工序 {op_id} 不在设备 {mid} 的可选集中")
        if not (isinstance(p.get("start"), int) and isinstance(p.get("end"), int) and p["start"] < p["end"]):
            vio("MACHINE_CAP", mid, [op_id], p.get("start", 0), p.get("end", 0),
                f"工序 {op_id} 时间区间非法")
        elif _work_between(_machine_windows(dataset, mid, p["end"]), p["start"], p["end"]) != op.proc_min:
            vio("MACHINE_CAP", mid, [op_id], p["start"], p["end"],
                f"工序 {op_id} 班内有效工时与标准工时 {op.proc_min} 不符")

    # ---- 工序先后 + 物料
    for order in dataset.orders.values():
        seq_ops = sorted(order.operations, key=lambda x: x.seq)
        prev = None
        for op in seq_ops:
            p = placed.get(op.op_id)
            if p is None:
                continue
            if op.seq == 1 and p["start"] < order.release_min and op.op_id not in skip_release_ops:
                vio("RELEASE", order.order_id, [op.op_id], p["start"], p["end"],
                    f"首工序 {op.op_id} 开工 {p['start']} 早于物料到达 {order.release_min}")
            if prev is not None:
                q = placed.get(prev.op_id)
                if q is not None and p["start"] < q["end"]:
                    vio("PRECEDENCE", order.order_id, [prev.op_id, op.op_id], p["start"], q["end"],
                        f"工序 {op.op_id} 开工 {p['start']} 早于前序 {prev.op_id} 完工 {q['end']}")
            prev = op

    # ---- 设备重叠（产能上限）
    by_machine: dict[str, list[tuple[int, int, str]]] = defaultdict(list)
    for op_id, p in placed.items():
        by_machine[p["machine_id"]].append((p["start"], p["end"], op_id))
    for mid, items in by_machine.items():
        items.sort()
        par = dataset.machines[mid].parallelism
        # 扫描线求最大并发
        points: list[tuple[int, int, str]] = []
        for s, e, op in items:
            points.append((s, 1, op))
            points.append((e, -1, op))
        points.sort(key=lambda x: (x[0], x[1]))  # 结束(-1)先于开始(+1)
        cur: list[str] = []
        for t, delta, op in points:
            if delta == 1:
                cur.append(op)
                if len(cur) > par:
                    vio("MACHINE_OVERLAP", mid, sorted(cur), t, t,
                        f"设备 {mid} 时刻 {t} 并发 {len(cur)} 超过并行度 {par}")
            else:
                if op in cur:
                    cur.remove(op)

    # ---- 设备可用窗口（先物化，供换型/日历/停表校验共用）
    max_end = max((p["end"] for p in placed.values()), default=0)
    win_cache: dict[str, list[tuple[int, int]]] = {}
    for mid in by_machine:
        wins = _machine_windows(dataset, mid, max_end)
        for s, e in getattr(dataset.machines[mid], "extra_windows", ()) or ():
            wins.append((s, e))  # 数据集自带（事件注入）的加班窗
        for s, e in (extra_windows or {}).get(mid, []):
            wins.append((s, e))
        # 排序 + 合并相邻/重叠，保证有效分钟只计一次
        merged2: list[list[int]] = []
        for s, e in sorted(wins):
            if merged2 and s <= merged2[-1][1]:
                merged2[-1][1] = max(merged2[-1][1], e)
            else:
                merged2.append([s, e])
        win_cache[mid] = [(s, e) for s, e in merged2]

    # ---- 换型时间（同设备相邻，按班内有效分钟计）
    for mid, items in by_machine.items():
        seq_items = sorted(items)
        for (s1, e1, op1), (s2, e2, op2) in zip(seq_items, seq_items[1:]):
            if s2 < e1:
                continue  # 重叠已由 MACHINE_OVERLAP 报告
            need = dataset.setup_for_ops(all_ops[op1], all_ops[op2])
            if _work_between(win_cache[mid], e1, s2) < need:
                vio("SETUP_TIME", mid, [op1, op2], e1, s2,
                    f"设备 {mid} 上 {op1}→{op2} 换型需 {need} 有效分钟，"
                    f"实际间隔可用 {_work_between(win_cache[mid], e1, s2)} 分钟")

    # ---- 生产日历：开工必须落在班内，且区间内有效分钟恰为标准工时
    for op_id, p in placed.items():
        mid = p["machine_id"]
        wins = win_cache[mid]
        started = any(ws <= p["start"] < we for ws, we in wins)
        work = _work_between(wins, p["start"], p["end"])
        if not started:
            vio("CALENDAR_FIT", mid, [op_id], p["start"], p["end"],
                f"工序 {op_id} 开工 {p['start']} 不在设备 {mid} 的班次窗口内")
        elif work != all_ops[op_id].proc_min:
            vio("CALENDAR_FIT", mid, [op_id], p["start"], p["end"],
                f"工序 {op_id} 区间内有效分钟 {work} 与标准工时 "
                f"{all_ops[op_id].proc_min} 不符（跨班停表口径）")

    # ---- 模具互斥 + 维修窗
    by_mold: dict[str, list[tuple[int, int, str, str]]] = defaultdict(list)
    for op_id, p in placed.items():
        mold = all_ops[op_id].mold_id
        if mold:
            by_mold[mold].append((p["start"], p["end"], op_id, p["machine_id"]))
    for mold, items in by_mold.items():
        items.sort()
        for i in range(len(items)):
            s1, e1, op1, m1 = items[i]
            for j in range(i + 1, len(items)):
                s2, e2, op2, m2 = items[j]
                if s2 >= e1:
                    break
                vio("MOLD_MUTEX", mold, [op1, op2], max(s1, s2), min(e1, e2),
                    f"模具 {mold} 被 {op1}@{m1} 与 {op2}@{m2} 同时占用")
        for (bs, be) in dataset.mold_blackouts.get(mold, []):
            for s1, e1, op1, m1 in items:
                if s1 < be and e1 > bs:
                    vio("MOLD_BLACKOUT", mold, [op1], max(s1, bs), min(e1, be),
                        f"模具 {mold} 维修窗 [{bs},{be}) 内被 {op1} 占用")

    # ---- 硬交期（默认软；订单声明 hard_due=true 才启用）
    for order in dataset.orders.values():
        if not getattr(order, "hard_due", False):
            continue
        ends = [placed[op.op_id]["end"] for op in order.operations if op.op_id in placed]
        if ends and max(ends) > order.due_min:
            vio("HARD_DUE", order.order_id, [op.op_id for op in order.operations],
                order.due_min, max(ends),
                f"硬交期订单 {order.order_id} 完工 {max(ends)} 超过交期 {order.due_min}")

    # ---- 镀槽批处理（官方 H5）：单槽单批 ≤120 件
    for op_id, p in placed.items():
        op = all_ops[op_id]
        if op.capability == "plate" and op.batch_qty > 120:
            vio("PLATE_BATCH", op.mold_id or "plate", [op_id], p["start"], p["end"],
                f"工序 {op_id} 单批 {op.batch_qty} 件超过镀槽上限 120 件")

    # ---- 交期规则（官方 H8）：P0 红线单不得延期（按 parent_id 汇总到官方订单）
    comp: dict[str, int] = {}
    for oid, order in dataset.orders.items():
        ends = [placed[op.op_id]["end"] for op in order.operations if op.op_id in placed]
        if ends:
            comp[oid] = max(ends)
    pcomp: dict[str, int] = {}
    for pid, lots in dataset.parents().items():
        ends = [comp[lot] for lot in lots if lot in comp]
        if ends:
            pcomp[pid] = max(ends)
    for pid, lots in dataset.parents().items():
        order = dataset.orders[lots[0]]
        if order.priority >= 3 and pid in pcomp and pcomp[pid] > order.due_min:
            vio("DUE_RULE", pid, [op.op_id for lot in lots
                                  for op in dataset.orders[lot].operations],
                order.due_min, pcomp[pid],
                f"P0 红线单 {pid} 完工 {pcomp[pid]} 超过交期 {order.due_min}"
                f"（延期 {pcomp[pid] - order.due_min} 分钟）")

    violations.sort(key=lambda v: (v["rule_id"], v["resource"], v["start"]))
    return violations
