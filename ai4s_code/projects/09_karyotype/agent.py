# -*- coding: utf-8 -*-
"""染色体分析智能体：调度、复核、报告。检出数字仍来自本地图像程序。

用法：python agent.py
"""
from __future__ import annotations

import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parents[1]))

from agentkit import run_team


def case() -> str:
    batch = HERE / "out" / "batch_report.json"
    local = batch.read_text(encoding="utf-8") if batch.is_file() else "本地批量报告不存在"
    return f"""
数据处理：官方 .sdpc 由 run.py 裁成对照图画幅的细胞图，这一步不调用大模型。
本地批量报告（合成切片，不是官方玻片的染色体计数）：
{local}
识别程序对单张 PNG/BMP 做质量筛选、检出、异常标记和复核日志。
官方人类核型期望 46 条，异常可见 45 或 47；当前合成夹具的期望数不能当成官方结果。
单条染色体检测还没有达到可报告的 F1。低置信和未检出的图必须进入人工复核，不能直接写成临床结论。
"""


def main() -> int:
    result = run_team(
        track="09",
        title="染色体核型分析辅助",
        task="调度哪些图要分析、哪些结果必须复核，并生成辅助报告。不要编造染色体条数。",
        case=case(),
        roles=[
            {"id": "dispatch", "name": "任务调度智能体",
             "duty": "区分数据处理、合成切片回归和官方细胞图，决定先复核哪一批。"},
            {"id": "review", "name": "结果复核智能体",
             "duty": "标出不能自动放行的结果：质量不合格、计数偏离、结构异常疑似、尚未有检测模型的图。"},
            {"id": "report", "name": "报告智能体",
             "duty": "写辅助分析报告，写明计数来源、待复核项，以及这不是临床诊断。"},
        ],
        out_path=HERE / "out" / "agent_session.json",
    )
    print(f"[agent] {result['report'].get('decision', '')}")
    print(f"[out] {HERE / 'out' / 'agent_session.json'}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
