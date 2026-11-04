# -*- coding: utf-8 -*-
"""多智能体协同。逐字证据仍由本地管线锚定，四个角色负责信源、证据、冲突和主审。

用法：python agent.py
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parents[1]))

from agentkit import run_team


def _packs() -> dict[str, str]:
    out = HERE / "out"
    files = sorted(out.glob("*.json")) if out.is_dir() else []
    files = [p for p in files if p.name not in {"agent_session.json", "index.json"}]
    if not files:
        return {
            "source": "题目：停工天数。doc_003 是官方通报。doc_021 是 doc_003 的转载，必须并入同一信源簇。doc_008 是另一家采访，信源独立、时间更早。不要在本岗决定停工几天。",
            "evidence": "可回链原文：doc_003 字符 281-412 为「停工 3 天」，full_support。doc_021 转载写「停工一周」，不能单独计为新证据。doc_008 写「检修两天」。没有逐字区间的句子不能采用。",
            "conflict": "冲突：3 天、一周、两天。可选策略只有 Source_Priority、Credibility、Most_Recent。禁止因为出现次数多就采用「一周」。这不是已评分结论。",
            "chair": "不再重读原文。只根据前三岗交接给出可审计结论，并写明还要人工看的点。",
        }
    data = json.loads(files[0].read_text(encoding="utf-8"))
    text = json.dumps(data, ensure_ascii=False)
    return {
        "source": "只看信源和同源簇，不要改引用：\n" + text[:1800],
        "evidence": "只核逐字证据：\n" + text[1800:3600],
        "conflict": "只处理冲突：\n" + text[3600:5400],
        "chair": "不再重读原文。只根据前三岗交接下结论。",
    }


def main() -> int:
    packs = _packs()
    result = run_team(
        track="03",
        title="多智能体可信研判与证据链溯源",
        task="本场四个智能体协同完成研判：信源评审把材料交给证据核验，证据核验把冲突交给消解，主审只收交接。",
        case="",
        roles=[
            {"id": "source", "name": "信源评审智能体",
             "duty": "区分独立信源和同源转载，指出哪条不能重复计票。不要在本岗选定结论。",
             "context": packs["source"]},
            {"id": "evidence", "name": "证据核验智能体",
             "duty": "只接受能逐字回链的事实，标出支持、冲突和缺失。",
             "context": packs["evidence"]},
            {"id": "conflict", "name": "冲突消解智能体",
             "duty": "在信源优先级、时效和可信度之间取舍，并写明为什么不能用多数票。",
             "context": packs["conflict"]},
            {"id": "chair", "name": "主审智能体",
             "duty": "只收前三岗交接，给出可审计结论和仍需人工干预的点。",
             "context": packs["chair"]},
        ],
        out_path=HERE / "out" / "agent_session.json",
    )
    print(f"[agent] {result['report'].get('decision', '')}")
    print(f"[out] {HERE / 'out' / 'agent_session.json'}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
