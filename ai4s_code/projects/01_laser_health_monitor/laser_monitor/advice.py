"""F-08 / F-09 排查顺序、安全建议与备件建议。

安全边界（验收 R12：离线、无控制指令）
------------------------------------
- 不输出任何控制指令，不自动降额或停机；
- 备件建议只给"检索路径 + 适用条件 + 确认动作"，不承诺库存与交期，
  不生成专家评分；
- 所有结论都指回授权工程师复核。
"""

from __future__ import annotations

from .config import Params
from .diagnosis import Cause
from .knowledge import KnowledgeBase

#: 与手册确认边界一致的通用前置步骤（先排除测量与工况，再看部件）
BASE_STEPS: tuple[str, ...] = (
    "核对工况与测量链路：确认非 OFF/暖机/非稳态，且功率计与温度读数在有效窗口内",
    "比较泵浦与振荡器两侧趋势：用同一时段的相对输出比判断损失发生在哪一侧",
)


def troubleshooting_order(causes: list[Cause], kb: KnowledgeBase) -> list[str]:
    """按原因置信度拼接排查顺序；保证非空（契约要求）。"""
    steps = list(BASE_STEPS)
    for cause in causes[:2]:
        for extra in kb.steps_for(cause.code, limit=2):
            if extra not in steps:
                steps.append(extra)
    steps.append("由授权工程师依据设备规程复核候选原因并复测；本系统不输出控制指令")
    return steps


def advice_text(causes: list[Cause], alarm: bool, kb: KnowledgeBase) -> str:
    """面向运行人员的中文建议；无告警时只做观察提示。"""
    if not alarm:
        return (
            "当前无异常或预警。继续按分钟观察泵浦与振荡器相对输出趋势；"
            "风险等级上升时由运行工程师依据设备规程决定处置。"
        )
    top = causes[0] if causes else None
    if top is None:
        return "检测到异常，但证据不足以下达原因判断；建议由授权工程师现场核查。"
    return (
        f"疑似原因：{kb.name_of(top.code)}（置信度 {top.confidence:.2f}）。"
        "建议先按排查顺序核对工况与测量链路，再比较两侧趋势；"
        "需检修或降额时由授权工程师依据设备规程执行，必要时联系原厂。"
    )


def spare_recommendations(
    causes: list[Cause], alarm: bool, kb: KnowledgeBase, params: Params
) -> list[dict]:
    """按 Top-1/Top-2 原因给出备件/服务检索结果；无告警时为空。"""
    if not alarm:
        return []
    out: list[dict] = []
    seen: set[str] = set()
    for cause in causes[:2]:
        for item in kb.spares_for(cause.code, limit=params.spare_max):
            key = f"{item['cause_code']}:{item['spare_id']}"
            if key in seen:
                continue
            seen.add(key)
            out.append(item)
            if len(out) >= params.spare_max:
                return out
    return out


__all__ = ["BASE_STEPS", "troubleshooting_order", "advice_text", "spare_recommendations"]
