# -*- coding: utf-8 -*-
"""加工程序：按流道宽度收紧后的定位粗铣程序，以及与生成分开的语法、碰撞检查。

方言是绝对坐标的 Fanuc 风格 ISO 6983。工作台 C 把每条流道转到 +X，刀轴保持直立（A0）。
这不是同时五轴侧刃铣，也没有上机试切。语法检查只认字和模态；碰撞检查重读运动，
按叶片包络和流道最小宽度判断，不采信生成时写下的“无碰撞”字样。
"""
from __future__ import annotations

import math
import re

from . import physics

DIALECT = "iso6983-indexed-channel-1"
FIT_RATIO = 1.2
FLOOR_STOCK_MM = 0.30
SIDE_STOCK_MM = 0.30
SAFE_CLEAR_MM = 5.0

_WORD = re.compile(r"([A-Za-z])\s*([+\-]?(?:\d+(?:\.\d*)?|\.\d+))")
_COMMENT = re.compile(r"\([^)]*\)")
_TOOL_D = re.compile(r"\(TOOL_D\s+([0-9.]+)\)")

_GROUPS = {
    "motion": {0, 1, 2, 3},
    "plane": {17, 18, 19},
    "units": {20, 21},
    "comp": {40, 41, 42},
    "length": {43, 44, 49},
    "work": {54, 55, 56, 57, 58, 59},
    "cycle": {80, 81, 82, 83, 84, 85},
    "dist": {90, 91},
    "feed": {93, 94, 95},
}
_ALLOWED_G = set().union(*_GROUPS.values())
_ALLOWED_M = {0, 1, 2, 3, 4, 5, 6, 8, 9, 30}
_ALLOWED_ADDR = set("ONGMSTFXYZACIJKHRDP")


def passage_tool(tools: list[dict], channel_min_mm: float) -> dict | None:
    """最大的一把能通过喉部的刀。判定是 1.2·D ≤ 流道最小宽度。"""
    fit = [t for t in tools if float(t["d_mm"]) * FIT_RATIO <= channel_min_mm + 1e-9]
    if not fit:
        return None
    return max(fit, key=lambda t: float(t["d_mm"]))


def build_program(features: dict, plan: dict, machine: dict, tools: list[dict],
                  material: dict) -> dict:
    """由几何和一条方案生成程序文本，并立刻用独立检查器重读。"""
    detail = plan.get("detail", plan)
    chosen = (detail.get("plan") or {}).get("tool") or {}
    channel = float(features.get("channel_min_mm") or 0.0)
    tool = passage_tool(tools, channel)
    if tool is None or int(features.get("blades") or 0) < 2:
        text = _empty_program(features, chosen)
        report = _pack(text, features, None, chosen, machine, material, None)
        report["refused"] = "没有刀具满足 1.2·D ≤ 流道最小宽度，或叶片数不足"
        return report

    params = _clamp_params(features, detail, tool, machine, material)
    text = _emit(features, tool, chosen, machine, params)
    return _pack(text, features, tool, chosen, machine, material, params)


def check_syntax(text: str) -> dict:
    """重读程序文本。通过率是无错误程序段占全部程序段的比例。"""
    errors: list[str] = []
    blocks = _parse(text)
    code_blocks = [b for b in blocks if not b["skip"]]
    if not text.lstrip().startswith("%"):
        errors.append("程序没有以 % 开始")
    saw_m30 = False
    feed = None
    spindle = False
    dist_abs = False
    for b in blocks:
        if b["skip"]:
            if b["junk"]:
                errors.append(f"第 {b['line']} 行有无法识别的字符")
            continue
        if b["dup"]:
            errors.append(f"第 {b['line']} 行地址重复：{','.join(b['dup'])}")
        groups_seen: dict[str, int] = {}
        motion = None
        for addr, val in b["words"]:
            if addr not in _ALLOWED_ADDR:
                errors.append(f"第 {b['line']} 行地址 {addr} 不在本方言内")
                continue
            if addr == "G":
                g = int(round(val))
                if abs(val - g) > 1e-6 or g not in _ALLOWED_G:
                    errors.append(f"第 {b['line']} 行 G{val:g} 不在本方言内")
                    continue
                if g == 91:
                    errors.append(f"第 {b['line']} 行使用了增量 G91，本方言只接受 G90")
                grp = next(name for name, codes in _GROUPS.items() if g in codes)
                if grp in groups_seen:
                    errors.append(f"第 {b['line']} 行同一模态组出现两个 G 代码")
                groups_seen[grp] = g
                if grp == "motion":
                    motion = g
                if g == 90:
                    dist_abs = True
            elif addr == "M":
                m = int(round(val))
                if abs(val - m) > 1e-6 or m not in _ALLOWED_M:
                    errors.append(f"第 {b['line']} 行 M{val:g} 不在本方言内")
                if m in (3, 4):
                    spindle = True
                if m == 5:
                    spindle = False
                if m == 30:
                    saw_m30 = True
            elif addr == "F":
                if val <= 0:
                    errors.append(f"第 {b['line']} 行进给不是正数")
                feed = val
        if motion in (2, 3):
            addrs = {a for a, _ in b["words"]}
            if "R" not in addrs and not {"I", "J"} <= addrs:
                errors.append(f"第 {b['line']} 行圆弧缺少 I J 或 R")
        if motion == 1:
            if not dist_abs:
                errors.append(f"第 {b['line']} 行切削时还没有 G90")
            if feed is None or feed <= 0:
                errors.append(f"第 {b['line']} 行切削时没有进给")
            if not spindle:
                errors.append(f"第 {b['line']} 行切削时主轴未正转或反转")
    if not saw_m30:
        errors.append("程序没有 M30")
    n = len(code_blocks)
    bad = len({e.split("行")[0] for e in errors if e.startswith("第 ")})
    # 文件级错误算进分母，避免一段都没有却通过
    denom = n if n else 1
    rate = max(0.0, (denom - min(bad, denom)) / denom) if not errors else max(0.0, (n - bad) / denom)
    if errors and rate == 1.0:
        rate = 0.0
    return {"ok": not errors, "blocks": n, "errors": errors,
            "pass_rate": 1.0 if not errors else round(rate, 4)}


def check_collision(text: str, features: dict, tool: dict | None, machine: dict) -> dict:
    """按程序运动重放。刀径以传入刀具为准，并要求正文声明的 TOOL_D 与它一致。"""
    hits: list[str] = []
    limits: list[str] = []
    if tool is None:
        return {"ok": False, "hits": ["没有可检查的刀具"], "limits": [],
                "cutting_moves": 0, "samples": 0}
    declared = _TOOL_D.search(text)
    if declared is None:
        hits.append("程序没有声明 TOOL_D")
    elif abs(float(declared.group(1)) - float(tool["d_mm"])) > 1e-3:
        hits.append("程序声明的刀径与所用刀具不一致")

    radius = float(tool["d_mm"]) / 2.0
    blades = int(features.get("blades") or 0)
    channel = float(features.get("channel_min_mm") or 0.0)
    inlet_r = float(features.get("inlet_d_mm") or 0.0) / 2.0
    outlet_r = float(features.get("outlet_d_mm") or 0.0) / 2.0
    z_min = float(features.get("z_min_mm") or 0.0)
    z_max = float(features.get("z_max_mm") or 0.0)
    travel = list(machine.get("travel_mm") or [1250.0, 900.0, 800.0])
    a_lim = abs(float((machine.get("a_travel_deg") or [-120.0, 120.0])[1]))
    n_max = float(machine.get("n_max_rpm") or 0.0)
    safe_z = z_max + SAFE_CLEAR_MM

    x = y = a = c = None
    z = None
    motion = 0
    samples = 0
    cutting = 0
    spindle_s = None
    spindle_on = False
    for b in _parse(text):
        if b["skip"]:
            continue
        words = dict(b["words"])
        if "S" in words:
            spindle_s = words["S"]
            if n_max and spindle_s > n_max + 1e-6:
                limits.append(f"第 {b['line']} 行转速 {spindle_s:.0f} 超过机床 {n_max:.0f}")
        for addr, val in b["words"]:
            if addr == "M" and int(round(val)) in (3, 4):
                spindle_on = True
            if addr == "M" and int(round(val)) == 5:
                spindle_on = False
            if addr == "G" and int(round(val)) in _GROUPS["motion"]:
                motion = int(round(val))
        if not any(addr in words for addr in "XYZAC"):
            continue
        nx = words.get("X", x if x is not None else 0.0)
        ny = words.get("Y", y if y is not None else 0.0)
        nz = words.get("Z", z)
        na = words.get("A", a if a is not None else 0.0)
        nc = words.get("C", c if c is not None else 0.0)
        if motion == 1:
            cutting += 1
        if nz is None:
            hits.append(f"第 {b['line']} 行还没有 Z")
            x, y, a, c = nx, ny, na, nc
            continue
        if z is not None and abs(nc - (c or 0.0)) > 0.05 and min(z, nz) < safe_z:
            hits.append(f"第 {b['line']} 行在叶片高度内转动工作台")
        if z is not None and abs(na - (a or 0.0)) > 0.05:
            hits.append(f"第 {b['line']} 行改变了摆角，直立刀轴模型不能证明无干涉")
        if motion == 0 and z is not None:
            xy_move = abs(nx - (x or 0.0)) > 1e-4 or abs(ny - (y or 0.0)) > 1e-4
            down = nz < z - 1e-6
            if (xy_move or down) and min(z, nz) < safe_z - 1e-6:
                hits.append(f"第 {b['line']} 行快移进入叶片高度")
        p0 = None if z is None else (x or 0.0, y or 0.0, z, a or 0.0, c or 0.0)
        p1 = (nx, ny, nz, na, nc)
        kind = "rapid" if motion == 0 else "cut"
        for pt in _segment(p0, p1):
            samples += 1
            hits.extend(_hit_at(pt, kind, blades, channel, inlet_r, outlet_r,
                                z_min, z_max, safe_z, radius, travel, a_lim, b["line"]))
        x, y, z, a, c = nx, ny, nz, na, nc
        if spindle_on and spindle_s is None and kind == "cut":
            limits.append(f"第 {b['line']} 行切削没有转速")
    # 同一段上的重复描述只留一条
    hits = list(dict.fromkeys(hits))
    limits = list(dict.fromkeys(limits))
    return {"ok": not hits and not limits, "hits": hits, "limits": limits,
            "cutting_moves": cutting, "samples": samples}


def _pack(text, features, tool, chosen, machine, material, params) -> dict:
    syn = check_syntax(text)
    col = check_collision(text, features, tool, machine)
    substituted = bool(tool) and chosen.get("tool_id") != tool.get("tool_id")
    return {
        "dialect": DIALECT,
        "text": text,
        "tool_id": None if tool is None else tool["tool_id"],
        "d_mm": None if tool is None else float(tool["d_mm"]),
        "flutes": None if tool is None else int(tool["flutes"]),
        "plan_tool_id": chosen.get("tool_id"),
        "substituted": substituted,
        "vc": None if params is None else params["vc"],
        "n_rpm": None if params is None else params["n"],
        "fz": None if params is None else params["fz"],
        "ap": None if params is None else params["ap"],
        "ae": None if params is None else params["ae"],
        "cutting_moves": col["cutting_moves"],
        "syntax": {k: syn[k] for k in ("ok", "blocks", "errors", "pass_rate")},
        "collision": {k: col[k] for k in ("ok", "hits", "limits", "cutting_moves", "samples")},
        "machine": {"n_max_rpm": machine.get("n_max_rpm"),
                    "travel_mm": machine.get("travel_mm"),
                    "a_travel_deg": machine.get("a_travel_deg")},
        "material_id": material.get("material_id"),
    }


def _clamp_params(features, detail, tool, machine, material) -> dict:
    """把方案里的狭窄区用量收到这把刀和这条流道上。"""
    zones = detail.get("zones") or {}
    zone = zones.get("narrow") or zones.get("open") or {}
    plan = detail.get("plan") or {}
    d = float(tool["d_mm"])
    channel = float(features["channel_min_mm"])
    wall = float(features.get("wall_min_mm") or d)
    ranges = tool.get("vc_range") or {}
    vc_lo, vc_hi = ranges.get(material.get("material_id")) or next(iter(ranges.values()))
    vc = float(plan.get("vc") or (vc_lo + vc_hi) / 2.0)
    vc = min(max(vc, float(vc_lo)), float(vc_hi))
    n = min(physics.rpm(vc, d), 0.95 * float(machine["n_max_rpm"]))
    vc = n * math.pi * d / 1000.0
    fz = min(max(float(zone.get("fz") or 0.06), 0.04), 0.10)
    ae_cap = min(0.40 * d, max(channel - d - SIDE_STOCK_MM, 0.2))
    ae = min(max(float(zone.get("ae") or ae_cap), 0.2), ae_cap)
    ap_cap = min(2.0 * wall, 0.50 * d)
    ap = min(max(float(zone.get("ap") or ap_cap), 0.2), max(ap_cap, 0.2))
    vf = physics.feed_rate(n, int(tool["flutes"]), fz)
    return {"vc": vc, "n": n, "fz": fz, "ap": ap, "ae": ae, "vf": vf,
            "plunge": max(vf * 0.3, 20.0)}


def _emit(features, tool, chosen, machine, p) -> str:
    blades = int(features["blades"])
    d = float(tool["d_mm"])
    z_min = float(features["z_min_mm"])
    z_max = float(features["z_max_mm"])
    z_floor = z_min + FLOOR_STOCK_MM
    z_safe = z_max + max(15.0, d)
    r_in = float(features["inlet_d_mm"]) / 2.0 + d / 2.0 + SIDE_STOCK_MM
    r_out = float(features["outlet_d_mm"]) / 2.0 - d / 2.0 - SIDE_STOCK_MM
    if r_out <= r_in:
        r_out = r_in + 1.0
    step = min(p["ap"], max(z_max - z_floor, 0.2))
    layers = []
    z = z_max - step
    while z >= z_floor - 1e-6:
        layers.append(z)
        z -= step
    if not layers:
        layers = [z_floor]
    lines = [
        "%",
        "O8001 (IMPELLER CHANNEL ROUGH)",
        f"(DIALECT {DIALECT})",
        f"(TOOL_ID {tool['tool_id']})",
        f"(TOOL_D {d:.3f})",
        f"(PLAN_TOOL {chosen.get('tool_id') or '-'})",
        f"(SUBSTITUTED {1 if chosen.get('tool_id') != tool['tool_id'] else 0})",
        f"(MACHINE {machine.get('machine_id', '-')})",
        "G21",
        "G90",
        "G17",
        "G40",
        "G49",
        "G80",
        "G94",
        "G54",
        "T1 M6",
        f"S{p['n']:.0f} M3",
        f"G0 G43 H1 Z{z_safe:.3f}",
    ]
    for k in range(blades):
        theta = (k + 0.5) * 360.0 / blades
        lines.append(f"(CHANNEL {k + 1})")
        lines.append(f"G0 A0. C{-theta:.3f}")
        lines.append(f"G0 X{r_in:.3f} Y0.000")
        for zcut in layers:
            lines.append(f"G1 Z{zcut:.3f} F{p['plunge']:.1f}")
            lines.append(f"G1 X{r_out:.3f} Y0.000 F{p['vf']:.1f}")
            lines.append(f"G0 Z{z_safe:.3f}")
            lines.append(f"G0 X{r_in:.3f} Y0.000")
    lines.extend([
        "M5",
        f"G0 G49 Z{z_safe:.3f}",
        "G0 A0. C0.000",
        "M30",
        "%",
    ])
    return "\n".join(lines) + "\n"


def _empty_program(features, chosen) -> str:
    return "\n".join([
        "%",
        "O8001 (NO PASSAGE TOOL)",
        f"(PLAN_TOOL {chosen.get('tool_id') or '-'})",
        f"(BLADES {int(features.get('blades') or 0)})",
        f"(CHANNEL_MIN {float(features.get('channel_min_mm') or 0):.3f})",
        "M30",
        "%",
        "",
    ])


def _parse(text: str) -> list[dict]:
    out = []
    for i, raw in enumerate(text.splitlines(), start=1):
        comments = _COMMENT.findall(raw)
        code = _COMMENT.sub("", raw.split(";")[0]).strip()
        if not code or code == "%":
            out.append({"line": i, "skip": True, "words": [], "dup": [], "junk": False,
                        "comments": comments})
            continue
        words = [(a.upper(), float(v)) for a, v in _WORD.findall(code)]
        junk = _WORD.sub("", code).strip()
        seen: dict[str, int] = {}
        for a, _v in words:
            seen[a] = seen.get(a, 0) + 1
        dup = [a for a, n in seen.items() if n > 1 and a != "G" and a != "M"]
        out.append({"line": i, "skip": False, "words": words, "dup": dup,
                    "junk": bool(junk), "comments": comments})
    return out


def _segment(p0, p1, n: int = 9) -> list[tuple]:
    if p0 is None:
        return [p1]
    pts = []
    for i in range(n):
        t = i / (n - 1)
        pts.append(tuple(a + (b - a) * t for a, b in zip(p0, p1)))
    return pts


def _hit_at(pt, kind, blades, channel, inlet_r, outlet_r, z_min, z_max, safe_z,
            radius, travel, a_lim, line) -> list[str]:
    x, y, z, a, _c = pt
    found = []
    if abs(x) > float(travel[0]) / 2.0 or abs(y) > float(travel[1]) / 2.0 or z > float(travel[2]) or z < -1.0:
        found.append(f"第 {line} 行超出机床行程")
    if abs(a) > a_lim + 1e-6:
        found.append(f"第 {line} 行摆角超出行程")
    if kind == "rapid":
        return found
    if z < z_min - 0.05:
        found.append(f"第 {line} 行刀尖低于叶片根部")
    if z <= z_max + 1e-6:
        r = math.hypot(x, y)
        ang = math.atan2(y, x) - math.radians(pt[4])
        off = r * _nearest_channel(ang, blades) if blades >= 2 else 0.0
        if r < inlet_r - 0.05:
            found.append(f"第 {line} 行刀心进入进口眼")
        if channel <= 0 or off + radius > channel / 2.0 + 1e-6:
            found.append(f"第 {line} 行刀具超出流道最小宽度")
        if r > outlet_r + radius + 2.0:
            found.append(f"第 {line} 行刀具离开叶轮外圆")
    return found


def _nearest_channel(angle: float, blades: int) -> float:
    period = 2.0 * math.pi / blades
    best = period
    for k in range(blades):
        center = (k + 0.5) * period
        d = (angle - center + math.pi) % (2.0 * math.pi) - math.pi
        best = min(best, abs(d))
    return best
