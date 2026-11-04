# -*- coding: utf-8 -*-
"""F-06 规则推理与剪枝：结构化条件解释执行，每条规则可解释、可关闭。

规则 DSL（rules.json）：
- when.all: [{var, op, value | expr}]，expr 支持引用上下文变量的安全表达式；
- then.action:
    clamp       —— 参数边界收紧（输出 bound，供优化器作为硬边界）
    forbid_tool —— 禁用当前刀具（从候选刀具集剔除）
    violation   —— 硬约束违反（feasible=False 的判据）
    derate      —— 参数缩放建议（n/fz 缩放 + 策略切换）
表达式求值使用受限命名空间（仅数学函数与上下文变量），禁用内建函数。
"""
from __future__ import annotations

import math
from dataclasses import dataclass, field

_SAFE_FUNCS = {"min": min, "max": max, "abs": abs, "sqrt": math.sqrt,
               "pow": pow, "pi": math.pi}


@dataclass
class RuleReport:
    rule_id: str
    name: str
    enabled: bool
    triggered: bool
    action: str
    detail: str
    source: str
    version: str


@dataclass
class RuleContext:
    """规则求值上下文（点路径取值：material.family / tool.d_mm / ...）。"""
    material: dict
    tool: dict
    machine: dict
    features: dict
    params: dict          # vc / fz / ap / ae
    derived: dict         # n_rpm / vf / MRR ...
    pred: dict            # 代理模型预测 Pc_kW / Fc_N ...
    zone: str = "open"    # open / narrow
    op_type: str = "milling_rough"

    def ns(self) -> dict:
        return {"material": _Ns(self.material), "tool": _Ns(self.tool),
                "machine": _Ns(self.machine), "features": _Ns(self.features),
                "params": _Ns(self.params), "derived": _Ns(self.derived),
                "pred": _Ns(self.pred), "zone": self.zone, "op_type": self.op_type}


class _Ns:
    """把 dict 包装成属性访问（供受限 eval 使用）。"""

    def __init__(self, d: dict):
        self._d = d

    def __getattr__(self, k):
        v = self._d.get(k)
        if isinstance(v, dict):
            return _Ns(v)
        return v

    def __getitem__(self, k):
        return self._d[k]


def _get(ctx: dict, path: str):
    cur = ctx[path.split(".")[0]]
    for part in path.split(".")[1:]:
        if isinstance(cur, _Ns):
            cur = getattr(cur, part)
        elif isinstance(cur, dict):
            cur = cur[part]
        else:
            cur = getattr(cur, part)
    return cur


def _eval_expr(expr: str, ns: dict):
    return eval(expr, {"__builtins__": {}, **_SAFE_FUNCS}, ns)  # noqa: S307 - 受限命名空间


def _check(cond: dict, ctx: dict, ns: dict) -> bool:
    var_path = cond["var"]
    op = cond["op"]
    lhs = _get(ctx, var_path)
    if "expr" in cond:
        rhs = _eval_expr(cond["expr"], ns)
    else:
        rhs = cond.get("value")
    if op == "==":
        return lhs == rhs
    if op == "!=":
        return lhs != rhs
    if op == "<":
        return lhs < rhs
    if op == "<=":
        return lhs <= rhs
    if op == ">":
        return lhs > rhs
    if op == ">=":
        return lhs >= rhs
    if op == "outside":
        lo, hi = rhs[0], rhs[1]
        return not (lo <= lhs <= hi)
    if op == "inside":
        lo, hi = rhs[0], rhs[1]
        return lo <= lhs <= hi
    raise ValueError(f"未知比较符：{op}")


def evaluate_rules(rules: list[dict], ctx: RuleContext) -> dict:
    """对单个 (刀具, 分区, 参数) 组合评估全部规则。

    返回 {reports, violations, clamps, forbid_tool, derate}：
    - violations: 硬约束违反列表（非空则方案不可行）
    - clamps: {param: (op, value)} 供优化器收紧边界
    - derate: {n_scale, fz_scale, strategy} 深腔降速建议
    """
    ns = ctx.ns()
    ctx_dict = {"material": ctx.material, "tool": ctx.tool, "machine": ctx.machine,
                "features": ctx.features, "params": ctx.params, "derived": ctx.derived,
                "pred": ctx.pred, "zone": ctx.zone, "op_type": ctx.op_type}
    reports: list[RuleReport] = []
    violations: list[dict] = []
    clamps: dict = {}
    forbid = False
    derate: dict = {}
    for r in rules:
        rid = r["rule_id"]
        if not r.get("enabled", True):
            reports.append(RuleReport(rid, r["name"], False, False, "-",
                                      "规则已关闭（enabled=false）",
                                      r.get("source", ""), r.get("version", "")))
            continue
        conds = r["when"].get("all", [])
        try:
            triggered = all(_check(c, ctx_dict, ns) for c in conds)
        except Exception as e:  # 表达式求值失败按未触发处理并记录
            reports.append(RuleReport(rid, r["name"], True, False, "error",
                                      f"条件求值失败：{e}", r.get("source", ""),
                                      r.get("version", "")))
            continue
        then = r["then"]
        action = then["action"]
        detail = ""
        if triggered:
            if action == "clamp":
                val = _eval_expr(then["expr"], ns) if "expr" in then else then.get("value")
                clamps[then["param"]] = (then["op"], val)
                detail = f"{then['param']} {then['op']} {val}（{r.get('note', '')}）"
            elif action == "forbid_tool":
                forbid = True
                detail = f"禁用刀具 {ctx.tool.get('tool_id')}（{r.get('note', '')}）"
            elif action == "violation":
                violations.append({"rule_id": rid, "param": then.get("param"),
                                   "note": r.get("note", "")})
                detail = f"违反：{r.get('note', '')}"
            elif action == "derate":
                derate = {"n_scale": then.get("n_scale", 1.0),
                          "fz_scale": then.get("fz_scale", 1.0),
                          "strategy": then.get("strategy", "")}
                detail = f"降转速×{derate['n_scale']}、提进给×{derate['fz_scale']}、" \
                         f"策略 {derate['strategy']}（{r.get('note', '')}）"
            else:
                detail = f"未知动作 {action}"
        else:
            detail = "条件未触发"
        reports.append(RuleReport(rid, r["name"], True, triggered, action, detail,
                                  r.get("source", ""), r.get("version", "")))
    return {"reports": reports, "violations": violations, "clamps": clamps,
            "forbid_tool": forbid, "derate": derate}


def tool_feasible(rules: list[dict], material: dict, tool: dict, features: dict,
                  machine: dict) -> tuple[bool, list[str]]:
    """刀具级可行性（与切削参数无关的规则：如流道宽约束）。"""
    ctx = RuleContext(material=material, tool=tool, machine=machine,
                      features=features, params={}, derived={}, pred={})
    res = evaluate_rules(rules, ctx)
    reasons = [rep.detail for rep in res["reports"] if rep.triggered]
    return (not res["forbid_tool"]), [r for r in reasons if "禁用" in r]
