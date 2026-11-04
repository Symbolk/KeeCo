# -*- coding: utf-8 -*-
"""钢铁根因诊断智能体，并把结论交给维修策略智能体。故障类别仍以本地模型为准。

用法：python agent.py
"""
from __future__ import annotations

import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parents[1]))

from agentkit import run_team

CASE = """
本地诊断模型按设备读取振动时序，输出四类闭集故障之一：
轴承磨损、转子不平衡、齿轮异常、润滑故障。证据来自该设备模型的特征贡献，不是大模型重判。
弱证据工况下准确率约 0.49–0.52，必须照实标成低置信，不能升成确定根因。
下游需要一份可交接的维修策略：风险等级、影响范围、处置优先级、建议工单字段。
本智能体不改类别，不补造频谱峰值。
"""


def main() -> int:
    result = run_team(
        track="02",
        title="钢铁设备故障预测与根因诊断",
        task="阅读本地模型的故障类别和证据强度，生成可交给维修策略与工单流程的诊断说明。",
        case=CASE,
        roles=[
            {"id": "cause", "name": "根因诊断智能体",
             "duty": "复述本地模型给出的故障类别、证据强弱和不能下结论的条件。"},
            {"id": "repair", "name": "维修策略智能体",
             "duty": "把诊断转成风险等级、影响范围、处置优先级和工单交接，不新增故障类别。"},
        ],
        out_path=HERE / "reports" / "agent_session.json",
    )
    print(f"[agent] {result['report'].get('decision', '')}")
    print(f"[out] {HERE / 'reports' / 'agent_session.json'}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
