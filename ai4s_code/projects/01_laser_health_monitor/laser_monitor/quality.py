"""F-02 质量门控。

只在"稳态 + 数据有效"的分钟参与评分；其余分钟输出 ``UNAVAILABLE``，
既不产生告警，也不计入误报（与发榜方 ``normal_windows`` 口径一致）。

同时产出偏移原因码，供审计与人工复核定位"为什么这一段没给分"。
"""

from __future__ import annotations

from dataclasses import dataclass

STEADY_REGIME = "STEADY"
VALID_QUALITY = "VALID"


@dataclass(frozen=True)
class Gate:
    """门控结果。``eligible`` 为 False 时不得产生任何告警。"""

    eligible: bool
    reason: str

    @property
    def evaluable(self) -> bool:
        return self.eligible


def evaluate(signals: dict) -> Gate:
    """判定当前分钟是否可评价。

    规则（与发榜方 exclusions 口径对齐，但**由数据自身推导**，
    不读取 development_labels/exclusions.csv，避免标签泄漏）：

    - ``operating_regime != STEADY`` → 暖机/停机段，不可评价；
    - ``data_quality != VALID`` → 功率/温度缺测段，不可评价。
    """
    regime = str(signals.get("operating_regime", "")).strip()
    if regime != STEADY_REGIME:
        return Gate(False, regime or "UNKNOWN_REGIME")

    quality = str(signals.get("data_quality", "")).strip()
    if quality != VALID_QUALITY:
        return Gate(False, quality or "UNKNOWN_QUALITY")

    return Gate(True, "STEADY_VALID")


__all__ = ["Gate", "evaluate", "STEADY_REGIME", "VALID_QUALITY"]
