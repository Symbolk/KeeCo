# -*- coding: utf-8 -*-
"""F-06/F-07 排产求解器：多规则串行调度生成（SGS）+ 大邻域搜索（LNS）。

零第三方依赖硬约束下不使用 OR-Tools CP-SAT，改为自研启发式：
- 候选池：edd / spt / lpt / cr / mwr / edd_tail 六种优先规则各生成一个可行解；
- 改进：毁坏-修复大邻域搜索，迭代次数硬上限 + 限时双保险，固定随机种子；
- 目标：w_t·总延期 + w_m·最大完工 + w_s·换模次数 + w_c·变更任务数（F-07 均可调）；
- 护栏：候选解须满足 准时率≥基准 且 瓶颈利用率≥基准（基准由调用方传入；
  候选池中可含基线副本，保证求解结果不劣于基线）。

可复现性：所有随机选择来自固定种子的 random.Random；迭代以次数硬上限为主、
墙钟限时为兜底，正常机器上迭代上限先触达，同输入必得同输出。
"""
from __future__ import annotations

import random
import time
from typing import Any, Optional

import config
from .calendar import build_machine_calendars
from .metrics import _work_minutes, compute_metrics
from .models import Dataset, Operation
from .placement import Placer

RULES = ("edd", "edd_seq", "mold_edd", "est", "campaign", "family", "edd_fam",
         "p0_edd", "prio_edd", "prio_fam_day", "spt", "cr", "mwr")

_EPS = 1e-9


# ----------------------------------------------------------------- 目标与护栏
def objective_of(metrics: dict[str, Any], w: dict[str, float]) -> float:
    return (w["tardiness"] * metrics["total_tardiness"]
            + w["makespan"] * metrics["makespan"]
            + w["setup"] * metrics["setups"]
            + w["change"] * metrics["changed"])


def default_weights() -> dict[str, float]:
    return {"tardiness": config.W_TARDINESS, "makespan": config.W_MAKESPAN,
            "setup": config.W_SETUP, "change": config.W_CHANGE}


def replan_weights() -> dict[str, float]:
    w = default_weights()
    w["change"] = config.REPLAN_W_CHANGE
    return w


def guard_ok(m: dict[str, Any], guard: Optional[dict[str, Any]]) -> bool:
    if guard is None:
        return True
    return (m["on_time_rate"] >= guard["on_time_rate"] - _EPS
            and m["bottleneck_utilization"] >= guard["bottleneck_utilization"] - config.BOTTLENECK_EPS)


def _tie_key(m: dict[str, Any], obj: float) -> tuple:
    """合格档：准交 ≥70% 且总延期 ≤835 订单·小时，同时完工落在 D31 内。

    只追准交率会把少数订单拖到一百多小时。交期优先的方案总延期大约 454
    订单·小时，但准交只有约 57%。搜索从延期不超上限的方案出发，把差一点
    的订单拉回准交，而不是从高准交方案往回砍延期。
    """
    _ = obj
    on = m["on_time_rate"]
    tard = m["total_tardiness"]
    over = 0 if m["makespan"] <= config.HORIZON_END_MIN else 1
    on_ok = on + _EPS >= config.QUALIFIED_ON_TIME
    hour_ok = tard <= config.QUALIFIED_TARDINESS_MIN
    if on_ok and hour_ok and over == 0:
        return (0, -on, tard, m["setups"], m["makespan"])
    return (1, over, 0 if hour_ok else 1, -on, tard, m["setups"], m["makespan"])


# ----------------------------------------------------------------- SGS
def _choose_slot(placer: Placer, op: Operation, est: int, slot: str,
                 base_plan: Optional[dict[str, dict]], keep_slack: int) -> tuple[str, int, int]:
    """设备选择：默认全部兼容设备中完工最早；有基准计划时偏好留在原设备/原位置。

    原位置复用必须满足硬下界：bp["start"] >= est。否则说明前序/物料已推迟，
    原位复用会直接违反 PRECEDENCE/RELEASE，必须走正常搜索。
    """
    if base_plan is not None and op.op_id in base_plan:
        bp = base_plan[op.op_id]
        if bp["machine_id"] in op.eligible_machines and bp["start"] >= est:
            finder = placer.find_slot if slot == "gap" else placer.find_slot_tail
            s0, e0 = finder(op, bp["start"], bp["machine_id"])
            if s0 == bp["start"]:
                return bp["machine_id"], s0, e0  # 原位可行 → 零变更
            s1, e1 = finder(op, est, bp["machine_id"])
            mid2, s2, e2 = placer.earliest_finish(op, est, slot_fn=slot)
            if e1 <= e2 + keep_slack:
                return bp["machine_id"], s1, e1
            return mid2, s2, e2
    return placer.earliest_finish(op, est, slot_fn=slot)


def _preload(placer: Placer, op_index: dict[str, Operation], fixed: dict[str, dict]) -> None:
    for op_id, p in sorted(fixed.items(), key=lambda kv: (kv[1]["start"], kv[0])):
        placer.place(op_index[op_id], p["machine_id"], p["start"])


def sgs(dataset: Dataset, calendars, rule: str,
        base_plan: Optional[dict[str, dict]] = None,
        fixed_ops: Optional[dict[str, dict]] = None,
        keep_slack: int = 0,
        est_override: Optional[dict[str, int]] = None,
        p0_only: bool = False) -> dict[str, dict]:
    """串行调度生成：按优先规则逐个把可调度工序放到最早可行位置。

    est_override: 指定工序的最早开工下界（如 E06 物料延期传导到首道未完成工序）。
    p0_only: 只排红线单（P0）——用于两阶段排产，先把 P0 锁死再排其余订单。
    """
    if rule not in RULES:
        raise ValueError(f"未知调度规则: {rule}")
    slot = "tail" if rule.endswith("_tail") else "gap"
    placer = Placer(dataset, calendars)
    fixed_ops = fixed_ops or {}
    op_index = {op.op_id: op for op in dataset.all_operations()}
    _preload(placer, op_index, fixed_ops)

    chains = {oid: list(o.operations) for oid, o in dataset.orders.items()}
    if p0_only:
        chains = {oid: c for oid, c in chains.items()
                  if dataset.orders[oid].priority >= 3}
    done_end: dict[str, int] = {op_id: p["end"] for op_id, p in fixed_ops.items()}
    cursor: dict[str, int] = {}
    for oid, chain in chains.items():
        i = 0
        while i < len(chain) and chain[i].op_id in done_end:
            i += 1
        cursor[oid] = i

    due = {oid: o.due_min for oid, o in dataset.orders.items()}
    prio = {oid: o.priority for oid, o in dataset.orders.items()}
    rem_work = {oid: sum(op.proc_min for op in chain) for oid, chain in chains.items()}
    release = {oid: o.release_min for oid, o in dataset.orders.items()}

    def fam_of(op: Operation) -> str:
        """工艺族键：镀槽按镀层、车/螺纹/铣按壳体号（换型时间按族计算）。"""
        return op.mold_id or op.setup_group or op.capability

    def key_of(t: tuple) -> tuple:
        op, est, oid = t
        if rule in ("edd", "edd_tail"):
            return (due[oid], op.proc_min, op.op_id)
        if rule in ("edd_seq", "mold_edd"):
            # 按交期分层的广搜派工：同交期先排前道工序，避免「逐单深度优先」把
            # 流水线压成串行（否则各工位大量空转、制造周期被拉长数倍）。
            # mold_edd 另外禁止后交期订单插进同工装上仍未做完的更早订单。
            return (due[oid], op.seq, op.op_id)
        if rule == "est":
            # 按最早可开工时间派工（时间驱动），天然形成流水节拍
            return (est, due[oid], op.seq, op.op_id)
        if rule in ("campaign", "campaign_tail"):
            # 分阶段按工艺族集中排产（壳体号/镀层族内连排，摊薄换型）
            return (op.seq, fam_of(op), due[oid], op.op_id)
        if rule in ("family", "family_tail"):
            # 全局按工艺族聚合，族内按交期
            return (fam_of(op), due[oid], op.seq, op.op_id)
        if rule == "edd_fam":
            # 交期优先、同交期按壳体号/镀层族合批（官方 B0 规则的直接实现）
            return (due[oid], fam_of(op), op.seq, op.op_id)
        if rule == "edd_fam_day":
            # 按交期日分层，同日内按工艺族合批，再按精确交期
            return (due[oid] // 1440, fam_of(op), due[oid], op.seq, op.op_id)
        if rule == "prio_edd":
            # 官方 4.3 优先级：红线单（P0）绝对优先，其后按承诺交期
            return (-prio[oid], due[oid], op.seq, op.op_id)
        if rule == "prio_fam_day":
            # 红线单优先 + 交期日分层 + 同族合批（B0 规则 + 红线保护）
            return (-prio[oid], due[oid] // 1440, fam_of(op), due[oid], op.seq, op.op_id)
        if rule == "p0_edd":
            # 红线单提前 3 个日历日的等效交期优先（既保 P0 又不让 P0 挤压早交期单）
            lead = 3 * 1440 if prio[oid] >= 3 else 0
            return (due[oid] - lead, due[oid], op.seq, op.op_id)
        if rule == "spt":
            return (op.proc_min, due[oid], op.op_id)
        if rule == "lpt":
            return (-op.proc_min, due[oid], op.op_id)
        if rule == "cr":
            return ((due[oid] - est) / max(rem_work[oid], 1), due[oid], op.op_id)
        # mwr
        return (-rem_work[oid], due[oid], op.op_id)

    while True:
        ready: list[tuple] = []
        for oid, chain in chains.items():
            i = cursor[oid]
            if i >= len(chain):
                continue
            op = chain[i]
            est = release[oid] if i == 0 else done_end[chain[i - 1].op_id]
            if est_override and op.op_id in est_override:
                est = max(est, est_override[op.op_id])
            ready.append((op, est, oid))
        if not ready:
            break
        ready.sort(key=key_of)
        if rule == "mold_edd":
            def _jumps_earlier(item: tuple) -> bool:
                op_i, _est_i, oid_i = item
                if not op_i.mold_id:
                    return False
                my_due = due[oid_i]
                my_parent = dataset.orders[oid_i].parent_id
                for oid2, chain2 in chains.items():
                    if oid2 == oid_i or due[oid2] >= my_due:
                        continue
                    if dataset.orders[oid2].parent_id == my_parent:
                        continue
                    for op2 in chain2:
                        if op2.mold_id == op_i.mold_id and op2.op_id not in done_end:
                            return True
                return False

            kept_ready = [item for item in ready if not _jumps_earlier(item)]
            if kept_ready:
                ready = kept_ready
        op, est, oid = ready[0]
        mid, s, e = _choose_slot(placer, op, est, slot, base_plan, keep_slack)
        placer.place(op, mid, s)
        done_end[op.op_id] = e
        cursor[oid] += 1
    return placer.plan


def repair(dataset: Dataset, calendars, kept: dict[str, dict],
           removed: list[Operation], fixed_ops: Optional[dict[str, dict]] = None,
           base_plan: Optional[dict[str, dict]] = None,
           keep_slack: int = 0,
           est_override: Optional[dict[str, int]] = None) -> dict[str, dict]:
    """LNS 修复：保留 kept（含冻结），把 removed 按给定顺序回插（间隙插入）。

    removed 必须满足同订单内 seq 升序，保证前序先落地。
    est_override: 指定工序的最早开工下界（E06 物料延期语义）。

    级联规则：若某订单内 seq=s 的工序被移除，则同订单 seq>s 的下游工序
    即便在 kept 中也必须一并移除重插（否则被移除工序重插后完工变晚，
    会与原位保留的下游工序违反 PRECEDENCE）。冻结工序除外（不可动；
    由先后约束可知被移除工序的下游不可能已被冻结）。
    """
    fixed_ops = fixed_ops or {}
    chains_all = {oid: list(o.operations) for oid, o in dataset.orders.items()}
    removed_ids = {op.op_id for op in removed}
    # 级联扩展 removed
    min_removed_seq: dict[str, int] = {}
    for op in removed:
        cur = min_removed_seq.get(op.order_id)
        if cur is None or op.seq < cur:
            min_removed_seq[op.order_id] = op.seq
    cascaded: list[Operation] = []
    for oid, min_seq in min_removed_seq.items():
        for op in chains_all[oid]:
            if op.seq >= min_seq and op.op_id not in removed_ids \
                    and op.op_id in kept and op.op_id not in fixed_ops:
                cascaded.append(op)
                removed_ids.add(op.op_id)
    if cascaded:
        due_map = {oid: o.due_min for oid, o in dataset.orders.items()}
        removed = sorted(list(removed) + cascaded,
                         key=lambda op: (due_map[op.order_id], op.seq, op.op_id))
        kept = {op_id: p for op_id, p in kept.items() if op_id not in removed_ids}

    placer = Placer(dataset, calendars)
    op_index = {op.op_id: op for op in dataset.all_operations()}
    merged: dict[str, dict] = dict(kept)
    if fixed_ops:
        merged.update(fixed_ops)
    _preload(placer, op_index, merged)
    done_end: dict[str, int] = {op_id: p["end"] for op_id, p in merged.items()}
    chains = {oid: list(o.operations) for oid, o in dataset.orders.items()}
    seq_pos = {oid: [op.seq for op in chain] for oid, chain in chains.items()}

    for op in removed:
        if op.op_id in done_end:
            continue
        chain = chains[op.order_id]
        pos = seq_pos[op.order_id].index(op.seq)
        if pos == 0:
            est = dataset.orders[op.order_id].release_min
        else:
            est = done_end[chain[pos - 1].op_id]
        if est_override and op.op_id in est_override:
            est = max(est, est_override[op.op_id])
        mid, s, e = _choose_slot(placer, op, est, "gap", base_plan, keep_slack)
        placer.place(op, mid, s)
        done_end[op.op_id] = e
    return placer.plan


def _pull_barely_late(dataset, cals, plan, metrics, fixed_ops, op_index, movable_set,
                      base_plan, keep_slack, est_override, evaluate, acceptable, rule):
    """把只晚了一小段的订单往前挪，直到准交达到 70% 或延期碰到 835 小时。

    大邻域随机毁坏不容易正好命中「差几分钟」的订单。这里按延期从短到长逐张试。
    """
    skipped: set[str] = set()
    for _attempt in range(80):
        if metrics["on_time_rate"] + _EPS >= config.QUALIFIED_ON_TIME:
            break
        if metrics["total_tardiness"] > config.QUALIFIED_TARDINESS_MIN:
            break
        pcomp = metrics["parent_completion"]
        ranked: list[tuple[int, str]] = []
        for pid, lots in dataset.parents().items():
            if pid in skipped or pid not in pcomp:
                continue
            order = dataset.orders[lots[0]]
            if pcomp[pid] <= order.due_min:
                continue
            tard = _work_minutes(order.due_min, pcomp[pid])
            if tard > 0:
                ranked.append((tard, pid))
        if not ranked:
            break
        ranked.sort()
        _tard, pid = ranked[0]
        lots = dataset.parents()[pid]
        destroy = {op.op_id for lot in lots for op in dataset.orders[lot].operations
                   if op.op_id in movable_set and op.op_id in plan}
        if not destroy:
            skipped.add(pid)
            continue
        finish = pcomp[pid]
        due_m = dataset.orders[lots[0]].due_min
        machines = {plan[op_id]["machine_id"] for op_id in destroy}
        wall_late = max(0, finish - due_m)
        window_s = finish - max(wall_late, 240)
        blocker_orders: list[str] = []
        for op_id, placed in plan.items():
            if op_id in destroy or op_id not in movable_set:
                continue
            if placed["machine_id"] not in machines:
                continue
            if placed["end"] <= window_s or placed["start"] >= finish:
                continue
            blocker_orders.append(op_index[op_id].order_id)
        for oid in list(dict.fromkeys(blocker_orders))[:6]:
            for op in dataset.orders[oid].operations:
                if op.op_id in movable_set and op.op_id in plan:
                    destroy.add(op.op_id)
        removed = sorted(
            (op_index[op_id] for op_id in destroy),
            key=lambda op: (0 if dataset.orders[op.order_id].parent_id == pid else 1,
                            dataset.orders[op.order_id].due_min, op.seq, op.op_id))
        kept = {op_id: placed for op_id, placed in plan.items() if op_id not in destroy}
        cand = repair(dataset, cals, kept, removed, fixed_ops,
                      base_plan=base_plan, keep_slack=keep_slack,
                      est_override=est_override)
        _obj, nxt = evaluate(cand)
        under = nxt["total_tardiness"] <= config.QUALIFIED_TARDINESS_MIN
        inside = nxt["makespan"] <= config.HORIZON_END_MIN
        better_on = nxt["on_time_rate"] > metrics["on_time_rate"] + _EPS
        tighter = (abs(nxt["on_time_rate"] - metrics["on_time_rate"]) <= _EPS
                   and nxt["total_tardiness"] < metrics["total_tardiness"])
        if acceptable(nxt, cand) and under and inside and (better_on or tighter):
            plan, metrics, rule = cand, nxt, "lns"
        else:
            skipped.add(pid)
    return plan, metrics, rule


# ----------------------------------------------------------------- 主入口
def solve(dataset: Dataset, calendars=None,
          base_plan: Optional[dict[str, dict]] = None,
          weights: Optional[dict[str, float]] = None,
          time_limit_s: Optional[float] = None,
          max_iter: Optional[int] = None,
          seed: Optional[int] = None,
          guard_metrics: Optional[dict[str, Any]] = None,
          extra_candidates: tuple = (),
          fixed_ops: Optional[dict[str, dict]] = None,
          keep_slack: int = 0,
          est_override: Optional[dict[str, int]] = None,
          change_cap: Optional[float] = None) -> dict[str, Any]:
    """候选池 + LNS。返回 {plan, metrics, objective, rule, iterations, wall_s}。

    change_cap：重排时给出的「被变更工序占比」上限（官方硬要求 ≤20%）。给出后
    候选池与 LNS 只接受占比达标的方案；若全部候选都不达标则退化为不限占比（
    保证至少返回一个可行方案，由调用方按 success 标记如实报告）。
    """
    t0 = time.monotonic()
    cals = calendars or build_machine_calendars(dataset)
    w = weights or default_weights()
    limit = config.SOLVER_TIME_LIMIT_S if time_limit_s is None else time_limit_s
    it_cap = config.LNS_MAX_ITER if max_iter is None else max_iter
    rng = random.Random(config.RANDOM_SEED if seed is None else seed)
    fixed_ops = fixed_ops or {}

    def evaluate(plan: dict[str, dict]) -> tuple[float, dict[str, Any]]:
        m = compute_metrics(dataset, cals, plan, base_plan)
        return objective_of(m, w), m

    def feasible(m: dict[str, Any]) -> bool:
        """硬约束口径：护栏指标不劣于基准，且红线单（P0）零延期。"""
        return guard_ok(m, guard_metrics) and not m["p0_late_orders"]

    def acceptable(m: dict[str, Any], plan: dict[str, dict]) -> bool:
        """重排验收口径：可行 + 被变更工序占比 ≤ change_cap（未给定时只看可行）。"""
        if not feasible(m):
            return False
        if change_cap is None:
            return True
        return (m["changed"] / len(plan)) <= change_cap if plan else True

    def run_rule(rule: str) -> dict[str, dict]:
        """两阶段排产：先把 P0 红线单锁死，其余订单围绕其占位排入。"""
        p0 = sgs(dataset, cals, rule, fixed_ops=fixed_ops, keep_slack=keep_slack,
                 est_override=est_override, p0_only=True)
        locked = dict(fixed_ops)
        locked.update(p0)
        return sgs(dataset, cals, rule, base_plan=base_plan, fixed_ops=locked,
                   keep_slack=keep_slack, est_override=est_override)

    # ---- 候选池：规则族 + 外部候选（如基线副本）
    pool: list[tuple[tuple, dict[str, dict], dict[str, Any], str]] = []
    for rule in RULES:
        plan = run_rule(rule)
        obj, m = evaluate(plan)
        if acceptable(m, plan):
            pool.append((_tie_key(m, obj), plan, m, rule))
    for tag, cand in extra_candidates:
        if set(cand) != {op.op_id for op in dataset.all_operations()}:
            continue  # 工序集合不一致的外部候选不纳入（如事件后工序已变）
        obj, m = evaluate(cand)
        if acceptable(m, cand):
            pool.append((_tie_key(m, obj), {k: dict(v) for k, v in cand.items()}, m, tag))
    if not pool:
        # 占比上限收紧后无候选达标 → 退化为不限占比（如实报告 success=False 由调用方处理）
        for rule in ("edd", "spt"):
            plan = run_rule(rule)
            obj, m = evaluate(plan)
            if feasible(m):
                pool.append((_tie_key(m, obj), plan, m, rule))
    if not pool:
        # 护栏全部不满足时兜底：取目标最优（正常不会发生，候选池含基线副本）
        for rule in ("edd", "spt"):
            plan = run_rule(rule)
            obj, m = evaluate(plan)
            pool.append((_tie_key(m, obj), plan, m, rule + "!noguard"))

    pool.sort(key=lambda x: x[0])
    best_key, best_plan, best_metrics, best_rule = pool[0]
    cur_plan, cur_metrics, cur_key = best_plan, best_metrics, best_key

    # ---- LNS 改进
    # 红线单（P0）在选优后整体冻结，LNS 只动其余订单，保证硬约束不被搜索破坏
    p0_ids = {op.op_id for op in dataset.all_operations()
              if dataset.orders[op.order_id].priority >= 3}
    fixed_ops = dict(fixed_ops)
    fixed_ops.update({k: dict(v) for k, v in best_plan.items() if k in p0_ids})
    movable_set = {op_id for op_id in cur_plan if op_id not in fixed_ops}
    movable = sorted(movable_set)
    op_index = {op.op_id: op for op in dataset.all_operations()}
    due = {oid: o.due_min for oid, o in dataset.orders.items()}
    iterations = 0
    if movable:
        for _ in range(it_cap):
            if time.monotonic() - t0 > limit:
                break
            iterations += 1
            # 毁坏集：优先当前延期最长的流转批，把长尾拉回来。
            order_pool = [oid for oid in dataset.orders
                          if any(op.op_id in movable_set for op in dataset.orders[oid].operations)]

            def _late_min(oid: str) -> int:
                ends = [cur_plan[op.op_id]["end"] for op in dataset.orders[oid].operations
                        if op.op_id in cur_plan]
                if not ends:
                    return 0
                return max(ends) - dataset.orders[oid].due_min

            focus = [oid for oid in cur_metrics["late_lots"] if oid in order_pool]
            focus.sort(key=_late_min)
            if focus and cur_metrics["on_time_rate"] + _EPS < config.QUALIFIED_ON_TIME:
                # 准交还没到 70% 时，先救只晚了一小段的订单。
                pick_from = focus[:max(8, len(focus) // 5)]
            elif focus and rng.random() < 0.7:
                pick_from = focus[-max(8, len(focus) // 4):]
            else:
                pick_from = order_pool
            k = min(config.LNS_DESTROY_ORDERS, len(pick_from))
            chosen_orders = rng.sample(pick_from, k) if k else []
            destroy = {op.op_id for oid in chosen_orders
                       for op in dataset.orders[oid].operations
                       if op.op_id in movable_set}
            others = [op_id for op_id in movable if op_id not in destroy]
            if others:
                destroy |= set(rng.sample(others, min(config.LNS_DESTROY_TASKS, len(others))))
            if not destroy:
                continue
            removed = sorted((op_index[o] for o in destroy),
                             key=lambda op: (due[op.order_id], op.seq, op.op_id))
            kept = {o: p for o, p in cur_plan.items() if o not in destroy}
            cand_plan = repair(dataset, cals, kept, removed, fixed_ops,
                               base_plan=base_plan, keep_slack=keep_slack,
                               est_override=est_override)
            obj, m = evaluate(cand_plan)
            if not acceptable(m, cand_plan):
                continue
            key = _tie_key(m, obj)
            if key <= cur_key:  # 侧移接受，保持多样性
                cur_plan, cur_metrics, cur_key = cand_plan, m, key
            if key < best_key:
                best_key, best_plan, best_metrics, best_rule = key, cand_plan, m, "lns"
        best_plan, best_metrics, best_rule = _pull_barely_late(
            dataset, cals, best_plan, best_metrics, fixed_ops, op_index,
            movable_set, base_plan, keep_slack, est_override, evaluate, acceptable,
            best_rule)

    return {
        "plan": best_plan,
        "metrics": best_metrics,
        "objective": round(objective_of(best_metrics, w), 6),
        "rule": best_rule,
        "iterations": iterations,
        "wall_s": round(time.monotonic() - t0, 3),
    }
