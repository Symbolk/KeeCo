# -*- coding: utf-8 -*-
"""由官方 1.2 数据包（V2.8，计划期 D1—D31）生成标准数据集。

来源目录：ai4s_code/data/有限产能智能排产与动态重排智能体1.2版本/上报文件1030
（orders / routing / resources / production_calendar / events）。
23 台一次资源、120 个订单、3,240 件、31 个工作日、单班有效 450 min。
化验窗和交期以 1.2 的日历与订单表为准，不再使用延长窗口之前的 D20 口径。

流转批（lot streaming）：订单按不超过 20 件拆成子批，前一批做完即可进入下一道，
不必等整单做完。子批 order_id 形如 ORD-001-L1，parent_id 归到官方订单。
交付指标在订单层汇总。三头螺纹和铣削另占壳体专用工装（每壳体 1 套），同壳体不能并行。

生成三份文件：
- dataset.json      标准格式数据集（订单/工序/设备/模具/日历/换型）
- events.json       10 个事件（E1/E2 为官方场景事件，E3—E10 覆盖 F-09 其余类型）
- ground_truth.json 结构不变量与事件预期（仅 eval.py 读取，推理链路禁止读取）

时间口径：相对 horizon_start（2026-11-02 00:00，周一）的整数分钟。
D1—D31 只排周一至周五。D31 = 2026-12-14。
"""
from __future__ import annotations

import csv
import json
import math
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
import config as _cfg  # noqa: E402
DATA_DIR = os.path.normpath(os.path.join(
    HERE, "..", "..", "..", "data",
    "有限产能智能排产与动态重排智能体1.2版本", "上报文件1030"))
CSV_PATH = os.path.join(DATA_DIR, "orders.csv")
CAL_PATH = os.path.join(DATA_DIR, "production_calendar.csv")

HORIZON_START = "2026-11-02T00:00:00"  # 周一 00:00，D1
# D31 = 2026-12-14，相对 D1 的日历天偏移是 42，视野需覆盖该日班末
HORIZON_DAYS = 43

DAY = 24 * 60
# 单班：名义 08:00—16:00（480 min），班前会与日保养扣 30 min → 有效 08:30—16:00（450 min）
SHIFT_START = 8 * 60 + 30
SHIFT_END = 16 * 60
SHIFTS = [[SHIFT_START, SHIFT_END]]
WORK_DAYS = [0, 1, 2, 3, 4]

WORK_DAY_IDX = list(_cfg.WORK_DAY_IDX)

# ---- 工艺路线（工艺路线.docx 4.1 节：工序号 / 资源 / 准备时间 / 单件工时）
UNIT_TURN = 12      # 05 车削（粗+精）
UNIT_THREAD = 9     # 20 三头螺纹（瓶颈）
UNIT_MILL = 7       # 35 铣方盘法兰/键槽/五键位孔
UNIT_DRILL = 4      # 60 钻孔
UNIT_DEBURR = 5     # 65 去毛刺
UNIT_PLATE = 4      # 50 表面处理（批处理 4 min/件）
UNIT_INSPECT = 3    # 70 镀后检验

SETUP_SHELL_TURN = 30    # 车削壳体号切换
SETUP_SHELL_THREAD = 20  # 三头螺纹分度工装换装（工装随机床配置 → 设备本地换型组）
SETUP_SHELL_MILL = 15    # 铣削夹具换装
SETUP_BATH = 60          # 镀层体系切换（清槽）

SHELL_SIZES = ("09", "11", "13", "17", "21", "25")
PLATE_HANGER = 60       # 单挂 ≤60 件，多于 60 件按挂滚动入槽
PLATE_MAX_BATCH = 120   # 同槽同时在镀 ≤120 件（校验上限）

# 可拆批工序的转移批。1.2 路由写明 05/35/60 按 20 件转移；20 三头螺纹不拆。
# 这里仍把订单拆成流转批以便工序间重叠，批上限与转移批对齐。
LOT_MAX = 20

MACHINES = (
    [f"LAT-{i:02d}" for i in range(1, 7)]     # 6 台数控车床
    + [f"TX-{i:02d}" for i in range(1, 5)]     # 4 台车铣中心（三头螺纹）
    + [f"MC-{i:02d}" for i in range(1, 4)]     # 3 台加工中心
    + [f"DR-{i:02d}" for i in range(1, 3)]     # 2 台钻床
    + [f"DB-{i:02d}" for i in range(1, 4)]     # 3 个去毛刺工位
    + ["PL-A", "PL-B"]                         # 2 条电镀线
    + [f"QC-{i:02d}" for i in range(1, 4)]     # 3 个检验站
)

ELIGIBLE = {
    "turn": [m for m in MACHINES if m.startswith("LAT-")],
    "thread": [m for m in MACHINES if m.startswith("TX-")],
    "mill": [m for m in MACHINES if m.startswith("MC-")],
    "drill": [m for m in MACHINES if m.startswith("DR-")],
    "deburr": [m for m in MACHINES if m.startswith("DB-")],
    "plate": ["PL-A", "PL-B"],
    "inspect": [m for m in MACHINES if m.startswith("QC-")],
}

def _lab_windows() -> list[list[int]]:
    """生产日历里写明镀槽化验的时段。1.2 为每周三 10:00—12:00。"""
    days = []
    with open(CAL_PATH, encoding="utf-8-sig", newline="") as f:
        for row in csv.DictReader(f):
            if "化验" in (row.get("计划停机") or ""):
                days.append(int(str(row["日序"]).lstrip("D")))
    return [[WORK_DAY_IDX[d - 1] * DAY + 10 * 60, WORK_DAY_IDX[d - 1] * DAY + 12 * 60]
            for d in days]


BATH_CHECK_WINDOWS = _lab_windows()


def day_of(day_label: str) -> int:
    """'D5' → 工作日序号 5。"""
    return int(day_label[1:])


def cal_day(dn: int) -> int:
    """工作日序号 Dn → 日历天偏移。"""
    return WORK_DAY_IDX[dn - 1]


def due_min_of(dn: int) -> int:
    """Dn 交期 = 该日班次结束时刻（16:00）。"""
    return cal_day(dn) * DAY + SHIFT_END


def release_min_of(dn: int) -> int:
    """Dn 齐套 = 该日班次开始时刻（08:30）。"""
    return cal_day(dn) * DAY + SHIFT_START


def lots_of(qty: int, lot_max: int = LOT_MAX) -> list[int]:
    """把订单批量均分为若干流转批：批数 = ceil(qty/lot_max)，各批尽量均衡。"""
    n = max(1, math.ceil(qty / lot_max))
    base, rem = divmod(qty, n)
    return [base + (1 if i < rem else 0) for i in range(n)]


def _load_orders() -> list[dict]:
    """读 1.2 中文表头，收成求解器原来使用的字段名。"""
    with open(CSV_PATH, encoding="utf-8-sig", newline="") as f:
        rows = list(csv.DictReader(f))
    out = []
    for r in rows:
        prio = str(r["优先级"]).split()[0]
        out.append({
            "order_id": r["订单编号"],
            "product_code": r["产品编码"],
            "shell_size": str(r["壳体号"]),
            "plating": r["镀层"],
            "plating_line": r["镀线"],
            "qty": r["数量_件"],
            "due_day": r["交期_D日"],
            "priority": prio,
            "material_ready_day": r["齐套日_D日"],
            "route_id": r["工艺路线"],
            "window": r.get("交付窗口") or "",
            "note": r.get("备注") or "",
        })
    return out


def _ops_for(lot_id: str, shell: str, qty: int, plating: str,
             plating_line: str) -> list[dict]:
    """按工艺路线展开 7 道工序；镀槽按 H5 单批 ≤120 件拆批（流转批已远小于上限）。"""
    ops: list[dict] = []

    def add(seq: int, cap: str, proc: int, mold, eligible: list[str],
            group=None, batch_qty: int = 0) -> None:
        ops.append({
            "op_id": f"OP-{lot_id}-{seq}",
            "seq": seq,
            "capability": cap,
            "proc_min": proc,
            "mold_id": mold,
            "eligible_machines": eligible,
            **({"setup_group": group} if group else {}),
            **({"batch_qty": batch_qty} if batch_qty else {}),
        })

    add(1, "turn", UNIT_TURN * qty, None, ELIGIBLE["turn"], f"LAT-SHELL-{shell}")
    # 1.2：FIX-THR-{壳体}、FIX-MC-{壳体} 各 1 套，同壳体跨设备互斥。
    # 壳体号切换仍按设备本地换型组计时。
    add(2, "thread", UNIT_THREAD * qty, f"FIX-THR-{shell}", ELIGIBLE["thread"], f"TX-SHELL-{shell}")
    add(3, "mill", UNIT_MILL * qty, f"FIX-MC-{shell}", ELIGIBLE["mill"], f"MC-SHELL-{shell}")
    add(4, "drill", UNIT_DRILL * qty, None, ELIGIBLE["drill"])
    add(5, "deburr", UNIT_DEBURR * qty, None, ELIGIBLE["deburr"])
    seq = 6
    left = qty
    while left > 0:
        b = min(left, PLATE_HANGER)
        # 每条镀线有独立镀槽（W/F/K/S 各一槽），故槽编号带线号：跨线不构成工装互斥，
        # 仅同线切换镀层按 BATH 族计 60 min 清槽。
        add(seq, "plate", UNIT_PLATE * b, f"BATH-{plating_line}-{plating}",
            [plating_line], batch_qty=b)
        left -= b
        seq += 1
    add(seq, "inspect", UNIT_INSPECT * qty, None, ELIGIBLE["inspect"])
    return ops


def _lot_max_for(row: dict, prio: int) -> int:
    """全部订单按 20 件重叠转序。窗③④整批会把完工拖过 D31。"""
    _ = prio
    return min(LOT_MAX, int(row["qty"]))


def _make_lots(row: dict, parent_id: str, due_min: int, release_min: int,
               prio: int, tag: str = "", lot_max: int | None = None) -> list[dict]:
    """把一行官方订单（或插单）展开为若干流转批子订单。"""
    if lot_max is None:
        lot_max = _lot_max_for(row, prio)
    out: list[dict] = []
    for k, lq in enumerate(lots_of(int(row["qty"]), lot_max), start=1):
        lid = f"{parent_id}-L{k}"
        out.append({
            "order_id": lid,
            "parent_id": parent_id,
            "priority": prio,
            "priority_label": row["priority"],
            "shell_size": row["shell_size"],
            "plating": row["plating"],
            "quantity": lq,
            "due_min": due_min,
            "release_min": release_min,
            "due_label": row["due_day"],
            "release_label": row["material_ready_day"],
            "product_code": row["product_code"],
            "lot_index": k,
            "operations": _ops_for(lid, row["shell_size"], lq,
                                   row["plating"], row["plating_line"]),
            **({"note": tag} if tag else {}),
        })
    return out


def build_dataset() -> dict:
    calendars = [{
        "calendar_id": "cal-std",
        "work_days": WORK_DAYS,
        "shifts": SHIFTS,
        "timezone_note": "单班 08:30—16:00（名义 480 min，扣班前会/日保养 30 min 后有效 450 min）",
    }]

    machines = []
    for mid in MACHINES:
        cap = ("turn" if mid.startswith("LAT-") else
               "thread" if mid.startswith("TX-") else
               "mill" if mid.startswith("MC-") else
               "drill" if mid.startswith("DR-") else
               "deburr" if mid.startswith("DB-") else
               "plate" if mid.startswith("PL-") else "inspect")
        m = {"machine_id": mid, "capabilities": [cap], "calendar_id": "cal-std",
             "parallelism": 1}
        if cap == "plate":
            m["maintenance_windows"] = [list(w) for w in BATH_CHECK_WINDOWS]
        machines.append(m)

    molds = [{"mold_id": f"BATH-{line}-{p}", "applicable_caps": ["plate"]}
             for line in ("PL-A", "PL-B") for p in ("W", "F", "K", "S")]
    molds += [{"mold_id": f"FIX-THR-{s}", "applicable_caps": ["thread"]} for s in SHELL_SIZES]
    molds += [{"mold_id": f"FIX-MC-{s}", "applicable_caps": ["mill"]} for s in SHELL_SIZES]

    setup_groups: dict[str, int] = {}
    for s in SHELL_SIZES:
        setup_groups[f"LAT-SHELL-{s}"] = SETUP_SHELL_TURN
        setup_groups[f"TX-SHELL-{s}"] = SETUP_SHELL_THREAD
        setup_groups[f"MC-SHELL-{s}"] = SETUP_SHELL_MILL

    prio_map = {"P0": 3, "P1": 2, "P2": 1}
    orders: list[dict] = []
    for row in _load_orders():
        orders.extend(_make_lots(
            row, row["order_id"],
            due_min_of(day_of(row["due_day"])),
            release_min_of(day_of(row["material_ready_day"])),
            prio_map.get(row["priority"], 1)))

    return {
        "dataset_id": "ds-s6-opc-120-v12",
        "scene": "S6 J599Z 有限产能排产 V2.8（1.2 订单/路线/日历，计划期 D1—D31）",
        "horizon_start": HORIZON_START,
        "horizon_days": HORIZON_DAYS,
        "time_caliber": {
            "shift_effective_min": SHIFT_END - SHIFT_START,
            "daily_nominal_min": 480,
            "cross_shift": "工序整批不可中断，允许跨班连续占用，班外停表",
            "lot_streaming": "按 ≤20 件重叠转序；镀槽单挂 ≤60 件；E1 自产 40 件并借用成品 40 件",
        },
        "calendars": calendars,
        "machines": machines,
        "molds": molds,
        "setup_matrix": {
            "default_same": 0,
            "default_diff": 0,
            "pairs": {},
            "families": {"BATH": SETUP_BATH},
            "note": "镀槽换体系 60 min；车削/三头螺纹/铣削壳体号切换见 setup_groups",
        },
        "setup_groups": setup_groups,
        "orders": orders,
    }


def build_events(dataset: dict) -> list[dict]:
    """E1/E2 为官方场景事件；E3—E10 覆盖 F-09 其余 8 类事件类型。"""
    d4_0800 = cal_day(4) * DAY + 8 * 60          # D4 08:00
    d6_1800 = cal_day(6) * DAY + 18 * 60         # D6 18:00
    d8_1400 = cal_day(8) * DAY + 14 * 60         # D8 14:00
    sat = 5 * DAY + 12 * 60                      # 周六中午，无在制任务，语义干净

    # 交付 80 = 自产 40 + 借用成品 SF-25-W-40。自产部分按红线转移批。
    urgent_row = {"order_id": "ORD-121", "priority": "P0", "shell_size": "25",
                  "plating": "W", "plating_line": "PL-A", "qty": "40",
                  "product_code": "J599/25-128-W", "due_day": "D6",
                  "material_ready_day": "D4"}
    urgent_lots = _make_lots(urgent_row, "ORD-121", d6_1800, d4_0800, 3,
                             tag="官方 E1：自产 40 件，另借用成品 40 件", lot_max=5)
    events = [
        {"event_id": "E1", "type": "urgent_order_insert", "occurred_at": d4_0800,
         "params": {"orders": urgent_lots},
         "note": "官方 E1：D4 08:00 红线插单 ORD-121（J599/25-128-W，交付 80 = 自产 40 + 借用成品 40，D6 18:00 前完成）"},
        {"event_id": "E2", "type": "machine_breakdown", "occurred_at": d8_1400,
         "params": {"machine_id": "TX-02", "start": d8_1400, "duration": 8 * 60},
         "note": "官方 E2：D8 14:00 车铣中心 TX-02 主轴故障，停机 8 h"},
        {"event_id": "E3", "type": "machine_recovery", "occurred_at": sat,
         "params": {"machine_id": "PL-A",
                    "original_window": [cal_day(13) * DAY + 10 * 60, cal_day(13) * DAY + 12 * 60],
                    "new_window": [cal_day(13) * DAY + 10 * 60, cal_day(13) * DAY + 11 * 60]},
         "note": "PL-A 在 D13 化验窗由 2 h 缩短为 1 h"},
        {"event_id": "E4", "type": "order_cancel", "occurred_at": sat,
         "params": {"order_id": "ORD-015"},
         "note": "取消官方订单 ORD-015（其全部流转批一并移除）"},
        {"event_id": "E5", "type": "due_change", "occurred_at": sat,
         "params": {"order_id": "ORD-014", "new_due_min": due_min_of(15)},
         "note": "ORD-014 交期提前到 D15"},
        {"event_id": "E6", "type": "material_delay", "occurred_at": sat,
         "params": {"order_id": "ORD-008", "new_release_min": release_min_of(9)},
         "note": "ORD-008 毛坯齐套由 D2 推迟到 D9"},
        {"event_id": "E7", "type": "mold_maintenance", "occurred_at": sat,
         "params": {"mold_id": "BATH-PL-B-K",
                    "window": [cal_day(11) * DAY + SHIFT_START, cal_day(12) * DAY + SHIFT_END]},
         "note": "K 镀槽 D11—D12 停槽检修，K 镀层订单需改线或顺延"},
        {"event_id": "E8", "type": "shift_adjustment", "occurred_at": sat,
         "params": {"machine_id": "LAT-01",
                    "add_windows": [[cal_day(11) * DAY + SHIFT_END,
                                     cal_day(11) * DAY + SHIFT_END + 180]]},
         "note": "LAT-01 D11 加晚班 3 h（16:00—19:00）"},
        {"event_id": "E9", "type": "rework", "occurred_at": sat,
         "params": {"op_id": "OP-ORD-010-L1-2", "extra_ratio": 0.5},
         "note": "ORD-010 首流转批三头螺纹首检不合格，追加 50% 工时返工"},
        {"event_id": "E10", "type": "batch_change", "occurred_at": sat,
         "params": {"order_id": "ORD-012", "qty_factor": 1.2},
         "note": "ORD-012 全部流转批批量上调 20%，各工序工时同比例放大"},
    ]
    assert all(e["params"] for e in events)
    return events


def build_ground_truth(dataset: dict, events: list[dict]) -> dict:
    """结构不变量 + 事件预期受影响订单数下界 + 验收阈值副本。

    仅 eval.py 读取；run.py / serve.py / 求解链路一律禁止读取本文件。
    """
    n_ops = sum(len(o["operations"]) for o in dataset["orders"])
    total_qty = sum(o["quantity"] for o in dataset["orders"])
    parents = {o["parent_id"] for o in dataset["orders"]}
    return {
        "schema_version": "gt-s6-1.2",
        "structural": {
            "orders": len(parents),
            "lots": len(dataset["orders"]),
            "operations": n_ops,
            "machines": len(dataset["machines"]),
            "molds": len(dataset["molds"]),
            "events": len(events),
            "total_quantity": total_qty,
        },
        "event_expectations": {
            "E1": {"min_affected_orders": 1},
            "E2": {"min_affected_orders": 1},
            "E3": {"min_affected_orders": 0},
            "E4": {"min_affected_orders": 1},
            "E5": {"min_affected_orders": 1},
            "E6": {"min_affected_orders": 1},
            "E7": {"min_affected_orders": 1},
            "E8": {"min_affected_orders": 0},
            "E9": {"min_affected_orders": 1},
            "E10": {"min_affected_orders": 1},
        },
        "official_b0": {
            "on_time_rate": 0.608,
            "total_tardiness_order_hours": 1192.4,
            "late_orders": 47,
            "p0_all_on_time": True,
            "tx_utilization": 0.560,
            "plate_utilization": 0.534,
            "setups": 223,
            "max_completion_day": "D30",
            "source": "1.2 B0_推荐排程_KPI.json",
        },
        "acceptance": {
            "hard_violations": 0,
            "tardiness_reduction_min": 0.15,
            "changed_ratio_max": 0.20,
            "replan_wall_max_s": 120.0,
            "schedule_wall_max_s": 600.0,
            "replan_success_rate": 1.0,
        },
    }


def main() -> None:
    dataset = build_dataset()
    events = build_events(dataset)
    gt = build_ground_truth(dataset, events)
    for name, obj in [("dataset.json", dataset), ("events.json", events),
                      ("ground_truth.json", gt)]:
        path = os.path.join(HERE, name)
        with open(path, "w", encoding="utf-8") as f:
            json.dump(obj, f, ensure_ascii=False, indent=2)
        print(f"written: {path}")
    print(f"官方订单 {gt['structural']['orders']} / 流转批 {gt['structural']['lots']} / "
          f"工序 {gt['structural']['operations']} / 设备 {len(dataset['machines'])} / "
          f"模具 {len(dataset['molds'])} / 总件数 {gt['structural']['total_quantity']}")


if __name__ == "__main__":
    main()
