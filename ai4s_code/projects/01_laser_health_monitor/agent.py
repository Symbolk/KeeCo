# -*- coding: utf-8 -*-
"""激光器健康监测智能体。健康分仍由本地回放模型给出，这里组织诊断和维护建议。

用法：python agent.py
"""
from __future__ import annotations

import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parents[1]))

from agentkit import run_team

CASE = """
本地回放模型（不是本智能体）对公开 90 天、43200 分钟的验收口径：
health_agreement=0.975，event_detection=1.0，early_warning_rate=1.0，
normal_window_false_positive_rate=0.00617，top3_hit_rate=1.0。七项门槛 PASS。
原因闭集来自 cause_taxonomy，Top-3 用滚动因果后验。
停机分钟不可评价时，证据回退到最近一个可评价分钟。
禁止输出控制指令，禁止自动降额或停机。备件目录中的件号、交期、价格均为 UNCONFIRMED。
示例：热致停机 2025-03-04T15:05，本地后验把 THERMAL 留在 Top-3，而不是改判成 ALIGNMENT。
"""


def main() -> int:
    result = run_team(
        track="01",
        title="激光器健康监测与故障预测",
        task="依据本地模型已经给出的健康分、预警和原因 Top-3，组织原因说明与维护建议。不得改判，不得发控制指令。",
        case=CASE,
        roles=[
            {"id": "diagnosis", "name": "诊断智能体",
             "duty": "只解释本地模型的健康分、预警和原因排序，指出哪一项必须由工程师复核。"},
            {"id": "maintenance", "name": "维护建议智能体",
             "duty": "给出排查顺序和备件检索建议，明确不能下控制指令、不能按未确认件号直接采购。"},
        ],
        out_path=HERE / "runs" / "agent_session.json",
    )
    print(f"[agent] {result['report'].get('decision', '')}")
    print(f"[out] {HERE / 'runs' / 'agent_session.json'}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
