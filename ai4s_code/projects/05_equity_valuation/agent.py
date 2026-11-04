# -*- coding: utf-8 -*-
"""股权估值智能体。金额仍由本地公式计算，这里做参数校核和底稿说明。

用法：python agent.py
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parents[1]))

from agentkit import run_team

CASE = """
本地估值程序输出区间低/中/高（万元）、可比公司入选名单、账面权益、修正系数、DLOM、非经营净资产。
勾稽只报问题，不静默改报表。流动性折扣、非经营资产和最终结论必须由评估师确认。
本智能体不得另算一个估值数字，也不得写成可盖章的正式评估报告。
"""


def _case() -> str:
    blobs = []
    for path in sorted((HERE / "out").glob("*/valuation.json"))[:4]:
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            continue
        val = data.get("valuation") or {}
        adj = data.get("adjustments") or {}
        numbers = val.get("valuation") or {}
        blobs.append({
            "target": path.parent.name,
            "status": (val.get("conclusion") or {}).get("status"),
            "low": numbers.get("low"),
            "mid": numbers.get("mid"),
            "high": numbers.get("high"),
            "dlom": adj.get("dlom"),
            "dlom_mode": adj.get("dlom_mode"),
            "non_operating": adj.get("non_operating"),
            "non_operating_mode": adj.get("non_operating_mode"),
        })
    if not blobs:
        return CASE
    return CASE + "\n本地底稿摘录（金额以这些数字为准，不能另算）：\n" + json.dumps(
        blobs, ensure_ascii=False)


def main() -> int:
    result = run_team(
        track="05",
        title="股权投资被投企业估值",
        task="校核本地估值底稿里哪些参数必须人工确认，并起草给评估师看的初步说明。",
        case=_case(),
        roles=[
            {"id": "check", "name": "参数校核智能体",
             "duty": "列出修正系数、DLOM、非经营净资产和可比公司选择里需要评估师确认的项。"},
            {"id": "draft", "name": "底稿智能体",
             "duty": "用本地区间起草初步底稿说明，文末声明不是正式评估报告。"},
        ],
        out_path=HERE / "out" / "agent_session.json",
    )
    print(f"[agent] {result['report'].get('decision', '')}")
    print(f"[out] {HERE / 'out' / 'agent_session.json'}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
