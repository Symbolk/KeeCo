# -*- coding: utf-8 -*-
"""F-11 解释与风险提示。

每个参数给出 basis（rule / case / sim 三选一）+ 置信度 + 风险提示。
"""
from __future__ import annotations


def _param_basis(param: str, value: float, zones: dict, cases_hit: list[dict],
                 clamped: dict, dev_report: dict) -> dict:
    """单参数依据推断。"""
    # 被规则 clamp 的变量
    if param in clamped:
        return {"type": "rule", "confidence": 0.95,
                "note": f"由规则 {clamped[param]['rule']} 限制为 {clamped[param]['value']}"}

    # 案例近似
    if cases_hit:
        top = cases_hit[0]
        cp = top.get("case", {}).get("params", {})
        if param in cp:
            v = cp[param]
            if isinstance(value, (int, float)) and isinstance(v, (int, float)):
                if abs(v) > 1e-9 and abs(value - v) / abs(v) < 0.12:
                    return {"type": "case", "confidence": round(top["similarity"], 4),
                            "ref": top["case_id"], "note": f"与历史案例 {top['case_id']} 的 {param}={v} 接近"}
            elif value == v:
                return {"type": "case", "confidence": round(top["similarity"], 4),
                        "ref": top["case_id"], "note": f"与历史案例 {top['case_id']} 一致（{param}={v}）"}

    # 默认仿真预测
    avg_dev = max(min(sum(dev_report.values()) / max(len(dev_report), 1), 0.5), 0.0)
    return {"type": "sim", "confidence": round(max(0.0, 1.0 - avg_dev), 4),
            "note": "由解析式基线+最小二乘校正模型预测"}


def explain_plan(plan_detail: dict, features: dict, cases_hit: list[dict],
                 rule_reports: list, surrogate_dev: dict, machine: dict,
                 windows: dict | None = None, program_note: str = "") -> dict:
    """为单条方案生成解释与风险提示。

    返回 {basis, risks, summary}。
    """
    zones = plan_detail.get("zones", {})
    p = plan_detail.get("plan", {})
    tool = p.get("tool", {})

    # 记录哪些参数被规则 clamp
    clamped: dict = {}
    for rr in rule_reports:
        if getattr(rr, "triggered", False) and getattr(rr, "action", "") == "clamp":
            # detail 形如 "ae <= 4.0（...）"
            d = getattr(rr, "detail", "")
            if "<=" in d:
                try:
                    parts = d.split("<=", 1)
                    param = parts[0].strip()
                    val = float(parts[1].split("（")[0].strip())
                    clamped[param] = {"rule": getattr(rr, "rule_id", ""), "value": val}
                except Exception:
                    pass

    basis: list[dict] = []
    # 全局参数
    for param, val in [("vc", p.get("vc")), ("tool_id", tool.get("tool_id"))]:
        if val is not None:
            b = _param_basis(param, val, zones, cases_hit, clamped, surrogate_dev)
            b["note"] = _tighten(b.get("note", ""), param, val, windows, p, tool, None)
            basis.append({"param": param, "value": val, **b})

    # 分区参数
    for zone, zz in zones.items():
        for param in ("fz", "ap", "ae", "n_rpm", "vf"):
            val = zz.get(param)
            if val is None:
                continue
            key = f"{zone}.{param}"
            b = _param_basis(param, val, zones, cases_hit, clamped, surrogate_dev)
            b["note"] = _tighten(b.get("note", ""), key, val, windows, p, tool, zz)
            basis.append({"param": key, "value": val, **b})

    # 风险提示
    risks: list[str] = []
    max_load = plan_detail.get("max_load", 0.0)
    load_limit = machine.get("load_limit", 0.9)
    if max_load >= 0.75 * load_limit:
        risks.append(f"主轴负载 {max_load*100:.0f}%，安全线 {load_limit*100:.0f}%，"
                     f"{'建议降 ae/ap' if max_load >= 0.9 * load_limit else '请关注'}")
    wall = features.get("wall_min_mm", 5.0)
    for zone, zz in zones.items():
        if zz.get("ap", 0) > 2 * wall:
            risks.append(f"{zone} 区 ap={zz['ap']}mm > 2·壁厚={2*wall}mm，薄壁变形风险")
    tl = zones.get("open", {}).get("pred", {}).get("tool_life_min", 9999)
    if tl < 20:
        risks.append(f"刀具寿命预测仅 {tl:.1f} min，换刀频繁，成本可能上升")
    channel = features.get("channel_min_mm", 20)
    d_tool = tool.get("d_mm") or 0
    if d_tool and channel < 1.2 * d_tool:
        risks.append(f"方案刀直径 {d_tool:g} mm，1.2·D={1.2 * d_tool:.2f} mm "
                     f"大于流道 {channel:g} mm，不能按这把刀进喉部")
    elif channel < 12:
        risks.append(f"流道最小宽度 {channel:g} mm，进刀直径须满足 1.2·D ≤ 该宽度")
    if program_note:
        risks.insert(0, program_note)

    summary = (f"方案{'可行' if plan_detail.get('n_viol', 0) == 0 else '有违反'}；"
               f"成本≈{plan_detail.get('cost_yuan', 0):.0f}元，"
               f"工时≈{plan_detail.get('time_min', 0):.0f}min，"
               f"质量分≈{plan_detail.get('quality', 0):.2f}")
    card = _card_note(features)
    if card:
        summary = summary + "。" + card
    return {"basis": basis, "risks": risks, "summary": summary}


def _card_note(features: dict) -> str:
    """7075 官方刀具卡只作对照。进给是 mm/r，折成每齿后落在现有搜索区间里。"""
    import json
    from pathlib import Path
    path = Path(__file__).resolve().parents[1] / "fixtures" / "kb" / "process_card_7075.json"
    if not path.exists():
        return ""
    card = json.loads(path.read_text(encoding="utf-8"))
    rough = card["rows"][0]
    per_tooth = rough["feed_mm_rev"] / rough["flutes"]
    channel = features.get("channel_min_mm")
    fit = ""
    if isinstance(channel, (int, float)):
        need = 1.2 * rough["d_mm"]
        if channel < need:
            fit = f"流道 {channel:g} mm 小于 1.2×D{rough['d_mm']}，开粗不能直接用这把刀。"
        else:
            fit = f"流道 {channel:g} mm 容得下 D{rough['d_mm']}。"
    return (f"官方 7075 开粗参考 {rough['tool']}：vc {rough['vc_m_min']} m/min，"
            f"进给 {rough['feed_mm_rev']} mm/r（约 {per_tooth:.3f} mm/齿），"
            f"ae {rough['ae_mm']}、ap {rough['ap_mm']}。" + fit)


def _tighten(note: str, param: str, value, windows: dict | None,
             plan: dict, tool: dict, zone: dict | None) -> str:
    """在原依据后面写上区间和运动学公式，避免只留“模型预测”。"""
    extra = []
    if windows and param in windows:
        lo, hi = windows[param]
        extra.append(f"搜索区间 [{_n(lo)}, {_n(hi)}]")
    leaf = param.split(".")[-1]
    d = tool.get("d_mm")
    if leaf == "n_rpm" and d and plan.get("vc") is not None:
        extra.append(f"n=1000·vc/(π·D)，vc={_n(plan['vc'])}，D={_n(d)}")
    if leaf == "vf" and zone is not None and d:
        extra.append(f"vf=n·z·fz，n={_n(zone.get('n_rpm'))}，z={tool.get('flutes')}，fz={_n(zone.get('fz'))}")
    if leaf == "vc" and d:
        extra.append("vc 先落在该刀对该材料的推荐区间，再保证转速不超过 0.95·机床上限")
    if not extra:
        return note
    return (note + "；" if note else "") + "；".join(extra)


def _n(v) -> str:
    if isinstance(v, (int, float)):
        return f"{v:.4g}"
    return str(v)
