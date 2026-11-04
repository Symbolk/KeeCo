# -*- coding: utf-8 -*-
"""市场监管自主执行智能体的规划与复核。工具调用和视觉判定仍走本地编排器。

用法：python agent.py
"""
from __future__ import annotations

import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parents[1]))

from agentkit import run_team

CASE = """
已有本地编排器：自然语言指令 → 8 到 10 个节点的计划 DAG → 调平台工具 →
观察结果 → 401 重登、501 降级历史截图、超时退避；恢复不了就转人工。
视觉工具对语义不清的画面返回 UNKNOWN，并标记 requires_vlm，不允许猜。
默认指令：巡检今日摄像头，找出防鼠板缺失和门长时间开启，证据充分就生成预警并写回平台。
本智能体只审计划和复核结论，不代替摄像头检测。
"""


def main() -> int:
    result = run_team(
        track="04",
        title="市场监管业务平台自主执行",
        task="把检查指令拆成可执行计划，并复核哪些结果可以写回、哪些必须转人工。",
        case=CASE,
        roles=[
            {"id": "plan", "name": "任务规划智能体",
             "duty": "把指令拆成查找摄像头、判定防鼠板、判定门状态、生成预警、写回平台，并写明失败后的重试或转人工。"},
            {"id": "review", "name": "执行复核智能体",
             "duty": "检查计划是否覆盖证据不足就停手。UNKNOWN 不能写成违规。"},
        ],
        out_path=HERE / "out" / "agent_session.json",
    )
    print(f"[agent] {result['report'].get('decision', '')}")
    print(f"[out] {HERE / 'out' / 'agent_session.json'}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
