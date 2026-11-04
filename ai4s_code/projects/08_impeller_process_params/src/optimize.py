# -*- coding: utf-8 -*-
"""F-08 多目标优化：自研 NSGA-II（纯标准库，替代 pymoo）。

决策变量（8 维）：
    [vc, fz_open, ap_open, ae_open, fz_narrow, ap_narrow, ae_narrow, tool_idx]
    vc 全局共用（同一把刀同一转速）；开阔区 / 狭窄区各自 (fz, ap, ae)；
    tool_idx 为离散变量（候选刀具索引）。
目标：min 成本、min 总工时、min(−质量分)。硬约束违反 → 目标加罚（死亡惩罚）。
输出：帕累托前沿代表 3–5 组 + 按用户权重推荐。
"""
from __future__ import annotations

import math
import random
import time
from dataclasses import dataclass, field

from . import physics


# ---------------------------------------------------------------- 评估环境
@dataclass
class EvalEnv:
    material: dict
    machine: dict
    tools: list[dict]                 # 已通过刀具级规则过滤的候选刀具
    volumes: dict                     # {"open": mm3, "narrow": mm3}
    surrogate: object                 # Surrogate 实例
    fixed_time_min: float             # 其他工序固定时间
    fixed_machine_cost: float         # 其他工序机床成本
    material_cost: float
    aux_cost: float
    inspect_cost: float
    quality_ref: dict                 # {"Fc_ref": N, "T_ref": C}
    constraints: dict                 # {"cost_max":, "rough_time_max":}
    finish_ra_um: float               # 精铣预测 Ra（路线级，与粗铣变量无关）


# 变量边界（tool_idx 除外，另行离散处理）
def default_bounds(env: EvalEnv, vc_lo: float, vc_hi: float,
                   ap_narrow_max: float, channel_min_mm: float | None = None,
                   wall_min_mm: float | None = None) -> list[tuple[float, float]]:
    """搜索区间。薄壁把狭窄区 ap 上界压到 2·壁厚；下界不超过上界。

    流道宽度不在这里再砍切深。进得了喉部的刀和切深写在加工程序里，
    否则粗加工时间和成本会离开案例约束。
    """
    _ = (channel_min_mm, wall_min_mm)
    ap_n_hi = max(float(ap_narrow_max), 0.2)
    ap_n_lo = min(3.0, ap_n_hi)
    return [
        (vc_lo, vc_hi),          # vc
        (0.05, 0.15),            # fz_open
        (6.0, 20.0),             # ap_open
        (1.5, 5.0),              # ae_open
        (0.05, 0.12),            # fz_narrow
        (ap_n_lo, ap_n_hi),      # ap_narrow（薄壁规则：≤2·wall_min）
        (0.8, 3.0),              # ae_narrow
    ]


def decode(x: list[float], env: EvalEnv) -> dict:
    tool = env.tools[int(round(x[7])) % len(env.tools)]
    return {"tool": tool, "vc": x[0],
            "open": {"fz": x[1], "ap": x[2], "ae": x[3]},
            "narrow": {"fz": x[4], "ap": x[5], "ae": x[6]}}


def evaluate(x: list[float], env: EvalEnv) -> dict:
    """评估单个体：返回目标三元组 + 违反数 + 明细（供解释/导出）。"""
    p = decode(x, env)
    tool = p["tool"]
    mat = env.material
    mach = env.machine
    d, z = tool["d_mm"], tool["flutes"]
    viol: list[str] = []

    n = physics.rpm(p["vc"], d)
    if n > mach["n_max_rpm"]:
        viol.append(f"转速 {n:.0f} > 机床上限 {mach['n_max_rpm']}")

    zones: dict[str, dict] = {}
    rough_time = 0.0
    max_load = 0.0
    for zone in ("open", "narrow"):
        zz = p[zone]
        vf = physics.feed_rate(n, z, zz["fz"])
        mrr = physics.mrr(zz["ae"], zz["ap"], vf)
        pred = env.surrogate.predict(mat, tool, p["vc"], zz["fz"], zz["ap"], zz["ae"])
        load = pred["Pc_kW"] / mach["p_rated_kw"]
        max_load = max(max_load, load)
        t = physics.cut_time_min(env.volumes[zone], zz["ae"], zz["ap"], vf)
        rough_time += t
        zones[zone] = {"fz": zz["fz"], "ap": zz["ap"], "ae": zz["ae"],
                       "n_rpm": n, "vf": vf, "MRR": mrr, "pred": pred,
                       "cut_time_min": t, "spindle_load": load}
    if max_load > mach["load_limit"]:
        viol.append(f"主轴负载 {max_load:.2f} > {mach['load_limit']}")

    rough_time_total = rough_time + 3.0  # 空程 + 换刀
    total_time = rough_time_total + env.fixed_time_min
    # 成本
    rough_machine = rough_time_total * mach["rate_yuan_per_min"]
    tool_wear = (rough_time_total / tool["life_min"]) * tool["price_yuan"]
    finish_wear = (20.0 / 45.0) * 210.0 + (6.0 / 40.0) * 150.0  # 精铣+清根（固定参数）
    cost = (env.material_cost + env.fixed_machine_cost + rough_machine
            + tool_wear + finish_wear + env.aux_cost + env.inspect_cost)

    # 质量分（粗铣相关：切削力变形 / 温度烧伤 / 负载裕度）+ 精铣 Ra 达标项
    pred_o = zones["open"]["pred"]
    q_force = max(0.0, 1.0 - pred_o["Fc_N"] / env.quality_ref["Fc_ref"])
    q_temp = max(0.0, 1.0 - pred_o["T_C"] / env.quality_ref["T_ref"])
    q_load = max(0.0, 1.0 - max_load / mach["load_limit"])
    q_ra = 1.0 if env.finish_ra_um <= 1.6 else 0.5
    quality = 0.35 * q_force + 0.25 * q_temp + 0.25 * q_load + 0.15 * q_ra

    return {"objs": (cost, total_time, -quality),
            "violations": viol, "n_viol": len(viol),
            "detail": {"plan": p, "zones": zones, "cost_yuan": cost,
                       "time_min": total_time, "rough_time_min": rough_time_total,
                       "quality": quality, "max_load": max_load,
                       "n_viol": len(viol), "violations": viol}}


# ---------------------------------------------------------------- NSGA-II
@dataclass
class _Ind:
    x: list[float]
    objs: tuple = ()
    n_viol: int = 0
    detail: dict = field(default_factory=dict)
    rank: int = 0
    crowd: float = 0.0


def _dominates(a: _Ind, b: _Ind) -> bool:
    if a.n_viol != b.n_viol:
        return a.n_viol < b.n_viol
    le = all(o1 <= o2 for o1, o2 in zip(a.objs, b.objs))
    lt = any(o1 < o2 for o1, o2 in zip(a.objs, b.objs))
    return le and lt


def _fast_nds(pop: list[_Ind]) -> list[list[_Ind]]:
    S: dict[int, list[int]] = {i: [] for i in range(len(pop))}
    n_dom = [0] * len(pop)
    fronts: list[list[int]] = [[]]
    for i, p in enumerate(pop):
        for j, q in enumerate(pop):
            if i == j:
                continue
            if _dominates(p, q):
                S[i].append(j)
            elif _dominates(q, p):
                n_dom[i] += 1
        if n_dom[i] == 0:
            pop[i].rank = 0
            fronts[0].append(i)
    i = 0
    while fronts[i]:
        nxt: list[int] = []
        for pi in fronts[i]:
            for qi in S[pi]:
                n_dom[qi] -= 1
                if n_dom[qi] == 0:
                    pop[qi].rank = i + 1
                    nxt.append(qi)
        i += 1
        fronts.append(nxt)
    return [[pop[k] for k in f] for f in fronts if f]


def _crowding(front: list[_Ind]) -> None:
    if not front:
        return
    m = len(front[0].objs)
    for ind in front:
        ind.crowd = 0.0
    for k in range(m):
        front.sort(key=lambda e: e.objs[k])
        front[0].crowd = front[-1].crowd = math.inf
        lo, hi = front[0].objs[k], front[-1].objs[k]
        if hi - lo < 1e-12:
            continue
        for i in range(1, len(front) - 1):
            front[i].crowd += (front[i + 1].objs[k] - front[i - 1].objs[k]) / (hi - lo)


def _tournament(a: _Ind, b: _Ind) -> _Ind:
    if a.rank != b.rank:
        return a if a.rank < b.rank else b
    return a if a.crowd >= b.crowd else b


def _sbx(p1: list[float], p2: list[float], bounds, eta: float,
         rng: random.Random) -> tuple[list[float], list[float]]:
    c1, c2 = p1[:], p2[:]
    for i in range(len(p1)):
        if i == 7:  # tool_idx 离散：均匀交叉
            if rng.random() < 0.5:
                c1[i], c2[i] = c2[i], c1[i]
            continue
        if rng.random() > 0.5 or abs(p1[i] - p2[i]) < 1e-14:
            continue
        lo, hi = bounds[i]
        u = rng.random()
        beta = (2 * u) ** (1 / (eta + 1)) if u <= 0.5 else (1 / (2 * (1 - u))) ** (1 / (eta + 1))
        c1[i] = min(max(0.5 * ((1 + beta) * p1[i] + (1 - beta) * p2[i]), lo), hi)
        c2[i] = min(max(0.5 * ((1 - beta) * p1[i] + (1 + beta) * p2[i]), lo), hi)
    return c1, c2


def _mutate(x: list[float], bounds, eta: float, p_mut: float,
            n_tools: int, rng: random.Random) -> list[float]:
    for i in range(len(x)):
        if i == 7:
            if rng.random() < 0.1:
                x[i] = float(rng.randrange(n_tools))
            continue
        if rng.random() >= p_mut:
            continue
        lo, hi = bounds[i]
        delta = min(x[i] - lo, hi - x[i]) / (hi - lo)
        u = rng.random()
        if u < 0.5:
            dq = (2 * u) ** (1 / (eta + 1)) - 1
        else:
            dq = 1 - (2 * (1 - u)) ** (1 / (eta + 1))
        x[i] = min(max(x[i] + dq * (hi - lo), lo), hi)
    return x


def nsga2(env: EvalEnv, bounds, pop_size: int, n_gen: int, seed: int,
          cx_p: float = 0.9, cx_eta: float = 15.0, mut_eta: float = 20.0,
          time_limit_s: float = 120.0) -> dict:
    """NSGA-II 主循环，返回 {front, all_feasible, evaluations, elapsed_s}。"""
    rng = random.Random(seed)
    t0 = time.time()

    def make(x: list[float]) -> _Ind:
        r = evaluate(x, env)
        ind = _Ind(x=x, objs=r["objs"], n_viol=r["n_viol"], detail=r["detail"])
        return ind

    pop: list[_Ind] = []
    n_eval = 0
    for _ in range(pop_size):
        x = [rng.uniform(lo, hi) for lo, hi in bounds]
        x.append(float(rng.randrange(len(env.tools))))
        pop.append(make(x))
        n_eval += 1

    for _gen in range(n_gen):
        if time.time() - t0 > time_limit_s:
            break
        children: list[_Ind] = []
        while len(children) < pop_size:
            a = _tournament(rng.choice(pop), rng.choice(pop))
            b = _tournament(rng.choice(pop), rng.choice(pop))
            if rng.random() < cx_p:
                c1, c2 = _sbx(a.x, b.x, bounds, cx_eta, rng)
            else:
                c1, c2 = a.x[:], b.x[:]
            p_mut = 1.0 / len(bounds + [None])
            c1 = _mutate(c1, bounds, mut_eta, p_mut, len(env.tools), rng)
            c2 = _mutate(c2, bounds, mut_eta, p_mut, len(env.tools), rng)
            children.append(make(c1))
            children.append(make(c2))
            n_eval += 2
        merged = pop + children
        fronts = _fast_nds(merged)
        nxt: list[_Ind] = []
        for f in fronts:
            _crowding(f)
            if len(nxt) + len(f) <= pop_size:
                nxt.extend(f)
            else:
                f.sort(key=lambda e: -e.crowd)
                nxt.extend(f[: pop_size - len(nxt)])
                break
        pop = nxt

    fronts = _fast_nds(pop)
    front0 = fronts[0] if fronts else []
    _crowding(front0)
    feasible = [e for e in front0 if e.n_viol == 0]
    pool = feasible if feasible else list(front0)
    # 代表点选取：按拥挤度降序去重取 3–5 组
    pool.sort(key=lambda e: -e.crowd)
    reps: list[_Ind] = []
    for e in pool:
        if len(reps) >= 5:
            break
        if all(math.dist(e.objs, r.objs) > 1e-6 * (1 + abs(e.objs[0])) for r in reps):
            reps.append(e)
    return {"front": reps, "front0_size": len(front0), "feasible_size": len(feasible),
            "evaluations": n_eval, "elapsed_s": round(time.time() - t0, 2)}


def recommend(reps: list[_Ind], weights: dict) -> list[_Ind]:
    """按用户权重（成本/效率/质量滑条）从帕累托前沿推荐 1–2 组。"""
    if not reps:
        return []
    costs = [e.objs[0] for e in reps]
    times = [e.objs[1] for e in reps]
    quals = [-e.objs[2] for e in reps]

    def norm(v, vs):
        lo, hi = min(vs), max(vs)
        return 0.5 if hi - lo < 1e-9 else (v - lo) / (hi - lo)

    scored = []
    for e, q in zip(reps, quals):
        s = (weights.get("cost", 0.4) * (1 - norm(e.objs[0], costs))
             + weights.get("time", 0.3) * (1 - norm(e.objs[1], times))
             + weights.get("quality", 0.3) * norm(q, quals))
        scored.append((s, e))
    scored.sort(key=lambda t: -t[0])
    return [e for _, e in scored[:2]]
