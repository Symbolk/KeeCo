# -*- coding: utf-8 -*-
"""F-04 知识库：设备 / 刀具 / 材料 / 工艺路线 / 规则的加载与维护接口。

五个 JSON 均带 version 字段；规则支持 enabled 开关（F-06 可关闭）。
"""
from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path


@dataclass
class KnowledgeBase:
    machines: dict
    tools: dict
    materials: dict
    routes: dict
    rules: dict

    def machine(self, machine_id: str) -> dict:
        for m in self.machines["machines"]:
            if m["machine_id"] == machine_id:
                return m
        raise KeyError(f"设备库无此设备：{machine_id}")

    def tool(self, tool_id: str) -> dict:
        for t in self.tools["tools"]:
            if t["tool_id"] == tool_id:
                return t
        raise KeyError(f"刀具库无此刀具：{tool_id}")

    def material(self, material_id: str) -> dict:
        for m in self.materials["materials"]:
            if m["material_id"] == material_id:
                return m
        raise KeyError(f"材料库无此材料：{material_id}")

    def route_template(self, route_id: str) -> dict:
        for r in self.routes["templates"]:
            if r["route_id"] == route_id:
                return r
        raise KeyError(f"工艺路线库无此模板：{route_id}")

    def enabled_rules(self) -> list[dict]:
        return [r for r in self.rules["rules"] if r.get("enabled", True)]

    def versions(self) -> dict:
        return {"kb": self.machines.get("version"),
                "rules": self.rules.get("version")}


def load_kb(kb_dir: str | Path) -> KnowledgeBase:
    d = Path(kb_dir)
    req = ["machines", "tools", "materials", "routes", "rules"]
    out = {}
    for name in req:
        p = d / f"{name}.json"
        if not p.exists():
            raise FileNotFoundError(f"知识库缺失：{p}")
        out[name] = json.loads(p.read_text(encoding="utf-8"))
    kb = KnowledgeBase(**out)
    _validate(kb)
    return kb


def _validate(kb: KnowledgeBase) -> None:
    """字段级校验：关键字段缺失即报错。"""
    for m in kb.machines["machines"]:
        for k in ("machine_id", "n_max_rpm", "p_rated_kw", "load_limit", "rate_yuan_per_min"):
            if k not in m:
                raise ValueError(f"设备 {m.get('machine_id')} 缺字段 {k}")
    for t in kb.tools["tools"]:
        for k in ("tool_id", "d_mm", "flutes", "vc_range", "price_yuan", "life_min", "stock"):
            if k not in t:
                raise ValueError(f"刀具 {t.get('tool_id')} 缺字段 {k}")
    for m in kb.materials["materials"]:
        for k in ("material_id", "kc_mpa", "price_yuan_per_kg"):
            if k not in m:
                raise ValueError(f"材料 {m.get('material_id')} 缺字段 {k}")
    for r in kb.rules["rules"]:
        for k in ("rule_id", "when", "then", "enabled"):
            if k not in r:
                raise ValueError(f"规则 {r.get('rule_id')} 缺字段 {k}")
