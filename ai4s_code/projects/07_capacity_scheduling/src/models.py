# -*- coding: utf-8 -*-
"""F-01 数据集读取与 schema 校验：数据模型 + 字段级错误。

所有错误输出为 [{path, message}]，path 定位到字段（如 orders[3].operations[1].proc_min）。
"""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Optional


class SchemaError(Exception):
    """数据集 schema 校验失败，携带字段级错误列表。"""

    def __init__(self, errors: list[dict[str, str]]):
        self.errors = errors
        super().__init__(f"数据集 schema 校验失败，共 {len(errors)} 处字段级错误")


@dataclass(frozen=True)
class Operation:
    op_id: str
    order_id: str
    seq: int
    capability: str
    proc_min: int
    mold_id: Optional[str]
    eligible_machines: tuple[str, ...]
    # 设备本地换型组（如「壳体号」，仅约束同一设备上的相邻任务），与 mold_id 的
    # 全局工装互斥是两个不同约束：官方场景 05 车削的 30 min 壳体号切换属前者。
    setup_group: Optional[str] = None
    # 本道工序承载的件数（用于 H5 单槽单批 ≤120 件校验；非镀槽工序可省略为 0）
    batch_qty: int = 0


@dataclass(frozen=True)
class Order:
    order_id: str
    due_min: int
    priority: int
    release_min: int
    quantity: int
    operations: tuple[Operation, ...]
    # 批次归属：官方订单可拆为多个流转批（transfer lot）以缩短制造周期，
    # 交付指标（准交率/延期）按 parent_id 汇总到订单层。
    parent_id: str = ""


@dataclass(frozen=True)
class Machine:
    machine_id: str
    capabilities: tuple[str, ...]
    calendar_id: str
    parallelism: int
    maintenance_windows: tuple[tuple[int, int], ...] = ()
    # 事件注入的加班窗（如班次调整）：[(s, e))
    extra_windows: tuple[tuple[int, int], ...] = ()


@dataclass(frozen=True)
class Mold:
    mold_id: str
    applicable_caps: tuple[str, ...]


@dataclass(frozen=True)
class CalendarSpec:
    calendar_id: str
    work_days: tuple[int, ...]
    shifts: tuple[tuple[int, int], ...]


@dataclass
class Dataset:
    dataset_id: str
    horizon_start: str
    horizon_days: int
    calendars: dict[str, CalendarSpec]
    machines: dict[str, Machine]
    molds: dict[str, Mold]
    orders: dict[str, Order]
    setup_same: int = 0
    setup_diff: int = 45
    setup_pairs: dict[str, int] = field(default_factory=dict)
    # 模具族换型：前缀族（如 FIX-THR / FIX-MC / BATH）→ 族内换装分钟数
    setup_families: dict[str, int] = field(default_factory=dict)
    # 设备本地换型组：组名（如 LAT-SHELL-17）→ 组间切换分钟数
    setup_groups: dict[str, int] = field(default_factory=dict)
    # 模具维修等造成的全局不可用窗：mold_id -> [(s, e)]（由事件注入，原始数据通常为空）
    mold_blackouts: dict[str, list[tuple[int, int]]] = field(default_factory=dict)

    def setup_between(self, mold_a: Optional[str], mold_b: Optional[str]) -> int:
        """换模时间：同模具 0，异模具查 pairs 矩阵，其次查族口径，最后用 default_diff。"""
        if not mold_a or not mold_b or mold_a == mold_b:
            return self.setup_same
        key = f"{mold_a}|{mold_b}"
        if key in self.setup_pairs:
            return self.setup_pairs[key]
        key_r = f"{mold_b}|{mold_a}"
        if key_r in self.setup_pairs:
            return self.setup_pairs[key_r]
        for fam in sorted(self.setup_families, key=len, reverse=True):
            if mold_a.startswith(fam + "-") and mold_b.startswith(fam + "-"):
                return self.setup_families[fam]
        return self.setup_diff

    def setup_for_ops(self, a: Optional[Operation], b: Optional[Operation]) -> int:
        """两道工序之间的换型时间 = max(工装换型, 设备本地换型组切换)。"""
        if a is None or b is None:
            return 0
        t_mold = self.setup_between(a.mold_id, b.mold_id)
        ga, gb = a.setup_group, b.setup_group
        t_group = self.setup_groups.get(ga, 0) if (ga and gb and ga != gb) else 0
        return max(t_mold, t_group)


    def all_operations(self) -> list[Operation]:
        ops: list[Operation] = []
        for o in self.orders.values():
            ops.extend(o.operations)
        return ops

    def parents(self) -> dict[str, list[str]]:
        """parent_id（官方订单）→ 其流转批 order_id 列表（按 order_id 升序）。"""
        out: dict[str, list[str]] = {}
        for oid in sorted(self.orders):
            o = self.orders[oid]
            out.setdefault(o.parent_id or oid, []).append(oid)
        return out


def _err(errors: list[dict[str, str]], path: str, message: str) -> None:
    errors.append({"path": path, "message": message})


def _is_int_nonneg(x: Any) -> bool:
    return isinstance(x, int) and not isinstance(x, bool) and x >= 0


def validate_dataset(raw: dict) -> list[dict[str, str]]:
    """对原始 JSON 做字段级 schema 校验，返回错误列表（空 = 通过）。"""
    errors: list[dict[str, str]] = []
    if not isinstance(raw, dict):
        return [{"path": "$", "message": "顶层必须是对象"}]

    # ---- 顶层必填
    for k in ("dataset_id", "horizon_start", "horizon_days", "calendars", "machines", "molds", "orders"):
        if k not in raw:
            _err(errors, f"$.{k}", "缺失必填字段")

    if "horizon_start" in raw:
        import datetime as _dt
        try:
            _dt.datetime.fromisoformat(str(raw["horizon_start"]))
        except ValueError:
            _err(errors, "$.horizon_start", "不是合法 ISO 时间")
    if "horizon_days" in raw and not (isinstance(raw["horizon_days"], int) and raw["horizon_days"] > 0):
        _err(errors, "$.horizon_days", "必须是正整数")

    # ---- 日历
    cal_ids: set[str] = set()
    for i, c in enumerate(raw.get("calendars", []) or []):
        p = f"$.calendars[{i}]"
        cid = c.get("calendar_id")
        if not cid:
            _err(errors, f"{p}.calendar_id", "缺失")
        elif cid in cal_ids:
            _err(errors, f"{p}.calendar_id", f"重复 calendar_id: {cid}")
        else:
            cal_ids.add(cid)
        wd = c.get("work_days")
        if not isinstance(wd, list) or not wd or any((not isinstance(d, int)) or d < 0 or d > 6 for d in wd):
            _err(errors, f"{p}.work_days", "必须是 0..6 的非空整数列表")
        last_e = -1
        for j, sh in enumerate(c.get("shifts", []) or []):
            sp = f"{p}.shifts[{j}]"
            if not (isinstance(sh, list) and len(sh) == 2 and _is_int_nonneg(sh[0]) and _is_int_nonneg(sh[1])):
                _err(errors, sp, "必须是 [开始分钟, 结束分钟] 非负整数对")
                continue
            if not sh[0] < sh[1] <= 1440:
                _err(errors, sp, "需满足 0 <= start < end <= 1440")
            if sh[0] < last_e:
                _err(errors, sp, "班次窗口重叠或乱序")
            last_e = sh[1]

    # ---- 设备
    machine_caps: dict[str, set[str]] = {}
    for i, m in enumerate(raw.get("machines", []) or []):
        p = f"$.machines[{i}]"
        mid = m.get("machine_id")
        if not mid:
            _err(errors, f"{p}.machine_id", "缺失")
            continue
        if mid in machine_caps:
            _err(errors, f"{p}.machine_id", f"重复 machine_id: {mid}")
        caps = m.get("capabilities")
        if not isinstance(caps, list) or not caps or any(not isinstance(x, str) for x in caps):
            _err(errors, f"{p}.capabilities", "必须是非空字符串列表")
            caps = []
        machine_caps[mid] = set(caps)
        if m.get("calendar_id") not in cal_ids:
            _err(errors, f"{p}.calendar_id", f"引用不存在的日历: {m.get('calendar_id')}")
        if not (isinstance(m.get("parallelism", 1), int) and m.get("parallelism", 1) >= 1):
            _err(errors, f"{p}.parallelism", "必须是 >=1 的整数")
        for j, w in enumerate(m.get("maintenance_windows", []) or []):
            if not (isinstance(w, list) and len(w) == 2 and _is_int_nonneg(w[0]) and w[0] < w[1]):
                _err(errors, f"{p}.maintenance_windows[{j}]", "必须是 [start, end) 且 start < end")
        for j, w in enumerate(m.get("extra_windows", []) or []):
            if not (isinstance(w, list) and len(w) == 2 and _is_int_nonneg(w[0]) and w[0] < w[1]):
                _err(errors, f"{p}.extra_windows[{j}]", "必须是 [start, end) 且 start < end")

    # ---- 模具全局不可用窗（事件注入）
    for mold_id, wins in (raw.get("mold_blackouts", {}) or {}).items():
        for j, w in enumerate(wins or []):
            if not (isinstance(w, list) and len(w) == 2 and _is_int_nonneg(w[0]) and w[0] < w[1]):
                _err(errors, f"$.mold_blackouts.{mold_id}[{j}]", "必须是 [start, end) 且 start < end")

    # ---- 模具
    mold_caps: dict[str, set[str]] = {}
    for i, mo in enumerate(raw.get("molds", []) or []):
        p = f"$.molds[{i}]"
        md = mo.get("mold_id")
        if not md:
            _err(errors, f"{p}.mold_id", "缺失")
            continue
        if md in mold_caps:
            _err(errors, f"{p}.mold_id", f"重复 mold_id: {md}")
        mold_caps[md] = set(mo.get("applicable_caps", []) or [])

    # ---- 换模矩阵
    sm = raw.get("setup_matrix", {}) or {}
    for k in ("default_same", "default_diff"):
        if k in sm and not _is_int_nonneg(sm[k]):
            _err(errors, f"$.setup_matrix.{k}", "必须是非负整数")
    for k, v in (sm.get("pairs", {}) or {}).items():
        if "|" not in k:
            _err(errors, f"$.setup_matrix.pairs.{k}", "键必须是 '模具A|模具B'")
        if not _is_int_nonneg(v):
            _err(errors, f"$.setup_matrix.pairs.{k}", "值必须是非负整数")
    for k, v in (sm.get("families", {}) or {}).items():
        if not _is_int_nonneg(v):
            _err(errors, f"$.setup_matrix.families.{k}", "值必须是非负整数")
    for k, v in (raw.get("setup_groups", {}) or {}).items():
        if not _is_int_nonneg(v):
            _err(errors, f"$.setup_groups.{k}", "值必须是非负整数")


    # ---- 订单与工序
    op_ids: set[str] = set()
    for i, o in enumerate(raw.get("orders", []) or []):
        p = f"$.orders[{i}]"
        oid = o.get("order_id")
        if not oid:
            _err(errors, f"{p}.order_id", "缺失")
            continue
        due, rel = o.get("due_min"), o.get("release_min", 0)
        if not _is_int_nonneg(due):
            _err(errors, f"{p}.due_min", "必须是非负整数分钟")
        if not _is_int_nonneg(rel):
            _err(errors, f"{p}.release_min", "必须是非负整数分钟")
        if _is_int_nonneg(due) and _is_int_nonneg(rel) and due < rel:
            _err(errors, f"{p}.due_min", "交期早于物料到达时间（越界）")
        if not (isinstance(o.get("priority", 1), int) and 1 <= o.get("priority", 1) <= 5):
            _err(errors, f"{p}.priority", "必须是 1..5 的整数")
        if not (isinstance(o.get("quantity", 1), int) and o.get("quantity", 1) > 0):
            _err(errors, f"{p}.quantity", "必须是正整数")
        ops = o.get("operations")
        if not isinstance(ops, list) or not ops:
            _err(errors, f"{p}.operations", "订单至少包含一道工序")
            continue
        seen_seq: set[int] = set()
        for j, op in enumerate(ops):
            qp = f"{p}.operations[{j}]"
            opid = op.get("op_id")
            if not opid:
                _err(errors, f"{qp}.op_id", "缺失")
            elif opid in op_ids:
                _err(errors, f"{qp}.op_id", f"重复 op_id: {opid}")
            else:
                op_ids.add(opid)
            sq = op.get("seq")
            if not (isinstance(sq, int) and sq >= 1):
                _err(errors, f"{qp}.seq", "必须是 >=1 的整数")
            elif sq in seen_seq:
                _err(errors, f"{qp}.seq", f"同订单内 seq 重复: {sq}")
            else:
                seen_seq.add(sq)
            if not (isinstance(op.get("proc_min"), int) and op.get("proc_min") > 0):
                _err(errors, f"{qp}.proc_min", "必须是正整数分钟")
            cap = op.get("capability")
            if not cap:
                _err(errors, f"{qp}.capability", "缺失")
            elig = op.get("eligible_machines")
            if not isinstance(elig, list) or not elig:
                _err(errors, f"{qp}.eligible_machines", "必须是非空列表")
            else:
                for k, mid in enumerate(elig):
                    if mid not in machine_caps:
                        _err(errors, f"{qp}.eligible_machines[{k}]", f"引用不存在的设备: {mid}")
                    elif cap and cap not in machine_caps[mid]:
                        _err(errors, f"{qp}.eligible_machines[{k}]",
                             f"设备 {mid} 不具备能力 {cap}（能力不匹配）")
            mold = op.get("mold_id")
            if mold is not None:
                if mold not in mold_caps:
                    _err(errors, f"{qp}.mold_id", f"引用不存在的模具: {mold}")
                elif cap and mold_caps[mold] and cap not in mold_caps[mold]:
                    _err(errors, f"{qp}.mold_id", f"模具 {mold} 不适用于工序能力 {cap}")
            sg = op.get("setup_group")
            if sg is not None and (not isinstance(sg, str) or not sg):
                _err(errors, f"{qp}.setup_group", "必须是非空字符串或省略")
            bq = op.get("batch_qty", 0)
            if not _is_int_nonneg(bq):
                _err(errors, f"{qp}.batch_qty", "必须是非负整数")

    return errors


def parse_dataset(raw: dict) -> Dataset:
    """校验并构建 Dataset；失败抛 SchemaError。"""
    errors = validate_dataset(raw)
    if errors:
        raise SchemaError(errors)

    calendars = {
        c["calendar_id"]: CalendarSpec(
            calendar_id=c["calendar_id"],
            work_days=tuple(c["work_days"]),
            shifts=tuple((s[0], s[1]) for s in c["shifts"]),
        )
        for c in raw.get("calendars", [])
    }
    machines = {
        m["machine_id"]: Machine(
            machine_id=m["machine_id"],
            capabilities=tuple(m["capabilities"]),
            calendar_id=m["calendar_id"],
            parallelism=int(m.get("parallelism", 1)),
            maintenance_windows=tuple((w[0], w[1]) for w in m.get("maintenance_windows", []) or []),
            extra_windows=tuple((w[0], w[1]) for w in m.get("extra_windows", []) or []),
        )
        for m in raw.get("machines", [])
    }
    molds = {
        mo["mold_id"]: Mold(mold_id=mo["mold_id"], applicable_caps=tuple(mo.get("applicable_caps", []) or []))
        for mo in raw.get("molds", [])
    }
    orders: dict[str, Order] = {}
    for o in raw.get("orders", []):
        ops = tuple(
            Operation(
                op_id=op["op_id"],
                order_id=o["order_id"],
                seq=int(op["seq"]),
                capability=op["capability"],
                proc_min=int(op["proc_min"]),
                mold_id=op.get("mold_id"),
                eligible_machines=tuple(op["eligible_machines"]),
                setup_group=op.get("setup_group"),
                batch_qty=int(op.get("batch_qty", 0)),
            )
            for op in sorted(o["operations"], key=lambda x: x["seq"])
        )
        orders[o["order_id"]] = Order(
            order_id=o["order_id"],
            due_min=int(o["due_min"]),
            priority=int(o.get("priority", 1)),
            release_min=int(o.get("release_min", 0)),
            quantity=int(o.get("quantity", 1)),
            operations=ops,
            parent_id=str(o.get("parent_id") or o["order_id"]),
        )
    sm = raw.get("setup_matrix", {}) or {}
    return Dataset(
        dataset_id=raw["dataset_id"],
        horizon_start=raw["horizon_start"],
        horizon_days=int(raw["horizon_days"]),
        calendars=calendars,
        machines=machines,
        molds=molds,
        orders=orders,
        setup_same=int(sm.get("default_same", 0)),
        setup_diff=int(sm.get("default_diff", 45)),
        setup_pairs={k: int(v) for k, v in (sm.get("pairs", {}) or {}).items()},
        setup_families={k: int(v) for k, v in (sm.get("families", {}) or {}).items()},
        setup_groups={k: int(v) for k, v in (raw.get("setup_groups", {}) or {}).items()},
        mold_blackouts={k: [(w[0], w[1]) for w in v] for k, v in (raw.get("mold_blackouts", {}) or {}).items()},
    )


# ---------------------------------------------------------------- 时间换算
def iso_to_min(iso: str, horizon_start: str) -> int:
    """ISO 时间 → 相对 horizon_start 的整数分钟。"""
    import datetime as _dt
    t0 = _dt.datetime.fromisoformat(horizon_start)
    t1 = _dt.datetime.fromisoformat(iso)
    return int((t1 - t0).total_seconds() // 60)


def min_to_iso(minutes: int, horizon_start: str) -> str:
    """相对分钟 → ISO 字符串（秒位为 00）。"""
    import datetime as _dt
    t0 = _dt.datetime.fromisoformat(horizon_start)
    return (t0 + _dt.timedelta(minutes=int(minutes))).strftime("%Y-%m-%dT%H:%M:%S")
