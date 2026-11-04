# -*- coding: utf-8 -*-
"""叶轮工艺推荐智能体。路线、切削参数、程序校验结果仍由本地程序计算。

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
本地程序读入叶轮三维模型后，在成本、时间、质量权重下给出工艺路线、切削参数、
成本与时间预估、表面质量和变形风险。默认权重 cost=0.4，time=0.3，quality=0.3。
喉部进得去的刀会另写一条分度粗铣程序。语法通过率和碰撞条数以程序重读结果为准。
智能体不能改转速、进给、切深和 G 代码，也不能声称已经上机验证。
官方模型没有图纸时，不要引用合成叶轮的特征正确率。
"""


def _case() -> str:
    path = HERE / "out" / "summary.json"
    if not path.exists():
        return CASE
    data = json.loads(path.read_text(encoding="utf-8"))
    brief = {
        "features": data.get("features"),
        "drawing": data.get("drawing"),
        "programs": data.get("programs"),
        "plans": data.get("plans"),
    }
    return CASE + "\n本地结果：\n" + json.dumps(brief, ensure_ascii=False)[:5000]


def main() -> int:
    result = run_team(
        track="08",
        title="开式叶轮机加工工艺参数智能推荐",
        task="解释本地参数包的取舍，并复核加工程序的语法和碰撞结论。",
        case=_case(),
        roles=[
            {"id": "plan", "name": "工艺推荐智能体",
             "duty": "用成本、效率、质量三类权衡解释本地方案，不改任何切削数字和 G 代码。"},
            {"id": "check", "name": "约束复核智能体",
             "duty": "复核喉部换刀、语法通过率和碰撞条数是否来自程序重读，并列出仍要工艺员确认的项。不要声称已经上机验证。"},
        ],
        out_path=HERE / "out" / "agent_session.json",
    )
    print(f"[agent] {result['report'].get('decision', '')}")
    print(f"[out] {HERE / 'out' / 'agent_session.json'}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
