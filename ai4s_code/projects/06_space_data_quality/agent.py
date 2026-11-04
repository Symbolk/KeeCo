# -*- coding: utf-8 -*-
"""空间科学数据质量智能体。评分仍由离线评价程序计算，这里组织检查和整改说明。

用法：python agent.py
官方 run.py / eval 不会调用本文件，也不会访问模型网关。
"""
from __future__ import annotations

import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parents[1]))

from agentkit import run_team

CASE = """
离线评价程序已经对官方公开包给出质量分，智能体不能重算、不能改分。
最近一次公开包口径：D=0.9399，S_Q=0.9399，R=1.0，技术均值 0.9599，
完成度 1.0，关键项召回 0.9231（48/52）。
检查项包括缺失损坏、重复样本、标注引用错误、类别错标、漏标、时空不对应、划分泄漏。
每条缺陷要能回到样本和工具结果。本文件不在官方评分入口里。
"""


def main() -> int:
    result = run_team(
        track="06",
        title="空间科学智能就绪数据集质量评价",
        task="按已有评分卡组织问题清单和整改复核建议，不重新打分。",
        case=CASE,
        roles=[
            {"id": "inspect", "name": "检查组织智能体",
             "duty": "把已有分数对应到缺陷类型，写明哪些结论还缺逐样本回查。"},
            {"id": "remediate", "name": "整改复核智能体",
             "duty": "给出整改顺序和复核方式，明确分数以离线评价程序为准。"},
        ],
        out_path=HERE / "out" / "agent_session.json",
    )
    print(f"[agent] {result['report'].get('decision', '')}")
    print(f"[out] {HERE / 'out' / 'agent_session.json'}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
