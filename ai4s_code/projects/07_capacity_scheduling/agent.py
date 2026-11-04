# -*- coding: utf-8 -*-
"""有限产能排产这场比赛内部的多智能体协同。

生产条件理解、排产优化、异常调度、结果解释依次交接。
求解器和重排器是对应岗位的工具，评测入口不走这里。

用法：python agent.py
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parents[1]))

from agentkit import run_team


def _load(path: Path):
    if not path.is_file():
        return None
    return json.loads(path.read_text(encoding="utf-8"))


def condition_card() -> str:
    data = _load(HERE / "fixtures" / "dataset.json")
    if not data:
        return "生产数据不在 fixtures/dataset.json，本岗不能编造订单数和设备数。"
    orders = data.get("orders") or []
    parents = {item.get("parent_id") or item.get("order_id") for item in orders}
    operations = sum(len(item.get("operations") or []) for item in orders)
    machines = data.get("machines") or []
    capability_count: dict[str, int] = {}
    for machine in machines:
        for name in machine.get("capabilities") or []:
            capability_count[name] = capability_count.get(name, 0) + 1
    return json.dumps({
        "dataset_id": data.get("dataset_id"),
        "scene": data.get("scene"),
        "horizon_start": data.get("horizon_start"),
        "horizon_days": data.get("horizon_days"),
        "calendar": data.get("time_caliber"),
        "official_orders": len(parents),
        "transfer_lots": len(orders),
        "operations": operations,
        "machines": len(machines),
        "capability_count": capability_count,
        "molds": [item.get("mold_id") for item in data.get("molds") or []],
        "note": "这里只有生产条件，还没有排产结果。",
    }, ensure_ascii=False, indent=2)


def schedule_card() -> str:
    summary = _load(HERE / "out" / "run_summary.json") or {}
    schedule = summary.get("schedule")
    if not schedule:
        return "求解器结果不在 out/run_summary.json 的 schedule。本岗不能编造准时率和延期。"
    return "排产求解器已经算出的初始方案，时刻和指标不能改：\n" + json.dumps(
        schedule, ensure_ascii=False, indent=2)


def event_card() -> str:
    events = _load(HERE / "fixtures" / "events.json") or []
    summary = _load(HERE / "out" / "run_summary.json") or {}
    brief = [{"event_id": item.get("event_id"), "type": item.get("type"),
              "occurred_at": item.get("occurred_at")} for item in events]
    replans = summary.get("replan")
    if not replans:
        return "重排结果不在 out/run_summary.json。本岗不能编造变更比例。\n待处理事件：\n" + json.dumps(
            brief, ensure_ascii=False, indent=2)
    return json.dumps({
        "events": brief,
        "replanner": replans,
        "replan_success": summary.get("replan_success"),
        "note": "变更比例和策略来自重排器，不能改。",
    }, ensure_ascii=False, indent=2)


def main() -> int:
    result = run_team(
        track="07",
        title="有限产能智能排产与动态重排",
        task="由本场的四类智能体协同完成：先理解生产条件，再优化排产，再处理异常并重排，最后解释结果。",
        case="",
        roles=[
            {"id": "conditions", "name": "生产条件理解智能体",
             "duty": "只阅读生产条件，整理订单、日历、设备和模具约束，交给排产优化。不要提前判断准时率。",
             "context": condition_card()},
            {"id": "optimize", "name": "排产优化智能体",
             "duty": "使用求解器给出的初始方案，对照基线决定是否接受。不要处理异常事件，不要改工序时刻。",
             "context": schedule_card()},
            {"id": "exception", "name": "异常调度智能体",
             "duty": "根据上一岗接受的方案，使用重排器结果说明每个异常事件怎么处理、影响多少订单。",
             "context": event_card()},
            {"id": "explain", "name": "结果解释智能体",
             "duty": "只根据前三岗交接，写给计划员的说明。每个数字都要能回到对应岗位，缺数就写未提供。",
             "context": "不再读取原始订单表和求解器文件。只使用上一岗交接。"},
        ],
        out_path=HERE / "out" / "agent_session.json",
    )
    print(f"[agent] {result['report'].get('decision', '')}")
    print(f"[out] {HERE / 'out' / 'agent_session.json'}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
