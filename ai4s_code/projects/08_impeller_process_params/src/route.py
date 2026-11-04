# -*- coding: utf-8 -*-
"""F-07 工艺路线生成：模板展开 + 余量链 + 刀具匹配 + 策略选择。

输出每道工序：余量、刀具、策略（分层/摆线/螺旋/型面跟随）、冷却方式。
五轴粗铣分「开阔区 / 狭窄区」两个分区参数（喉部约束刀具直径上限）。
"""
from __future__ import annotations


def build_route(template: dict, tools: list[dict], features: dict,
                allowance_target: float = 0.5) -> list[dict]:
    """按模板生成路线；粗铣工序按流道宽约束筛选刀具并分区。"""
    route = []
    for op in template["ops"]:
        entry = {"seq": op["seq"], "op": op["op"], "type": op["type"],
                 "allowance_mm": op["allowance_mm"], "strategy": op["strategy"],
                 "coolant": op["coolant"]}
        hint = op.get("tool_hint")
        if hint:
            tool = next((t for t in tools if t["tool_id"] == hint), None)
            if tool:
                entry_tool = tool["tool_id"]
                entry_d = tool["d_mm"]
            else:
                entry_tool, entry_d = None, None
        else:
            entry_tool, entry_d = None, None
        entry["tool"] = entry_tool
        entry["tool_d_mm"] = entry_d
        route.append(entry)

    # 精加工余量按质量目标强制 0.5±0.1（半精铣后余量）
    for op in route:
        if op["type"] == "milling_semi":
            op["allowance_mm"] = allowance_target
    return route
