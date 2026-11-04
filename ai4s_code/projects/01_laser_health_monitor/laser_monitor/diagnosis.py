"""F-06 原因 Top-3 诊断。

核心设计（相对基线的关键改进）
------------------------------
基线在"固定诊断时刻"取**单分钟快照**做候选排序，当该时刻恰好处于
非稳态（例如热保护已停机）时会退化为默认候选，导致真实原因被挤出 Top-3。

本实现改为**因果滚动后验**：

- 逐分钟计算 6 类原因的无量纲得分；
- 仅在可评价分钟更新 EMA（半衰期可配，默认 20 分钟）；
- 输出始终取滚动后验的 Top-3。

这样诊断反映的是"最近一段时间的证据"，而不是某一分钟的瞬时状态，
在故障已导致停机时依然能给出正确原因。
"""

from __future__ import annotations

import math
from dataclasses import dataclass

from .config import CAUSE_CODES, DEFAULT_PRIOR, Params
from .features import Features
from .io_utils import clamp01


@dataclass(frozen=True)
class Cause:
    code: str
    confidence: float

    def to_dict(self) -> dict:
        return {"code": self.code, "confidence": self.confidence}


def instantaneous_scores(feat: Features, event_sev: dict) -> dict[str, float]:
    """单分钟 6 类原因得分，全部落在 [0, 1]。"""
    s_osc = feat.osc_loss_sev
    s_pump = feat.pump_loss_sev
    s_temp = feat.temp_sev
    s_rms = feat.rms_sev
    s_lock = feat.lock_sev
    s_curr = feat.current_sev
    s_narrow = feat.fwhm_narrow_sev
    s_coh = feat.coherence_sev
    s_jump = feat.jump_sev
    s_timeout = clamp01(event_sev.get("startup_timeout", 0.0))

    # 泵浦侧健康时，振荡器侧的损失才倾向归因于光路/腔体问题
    osc_gate = 1.0 - 0.5 * s_pump

    scores = {
        # 光路/耦合偏移：振荡器相对输出下降，泵浦本身正常，锁模耗时轻微上升
        "ALIGNMENT": clamp01((0.65 * s_osc + 0.35 * s_lock) * osc_gate),
        # 腔内损耗/污染：输出下降叠加谱宽明显收窄
        "CONTAMINATION": clamp01((0.45 * s_osc + 0.55 * s_narrow) * osc_gate),
        # 泵浦效率退化：设定-实际偏差扩大且驱动电流上升
        "PUMP_EFFICIENCY": clamp01(0.60 * s_pump + 0.30 * s_curr + 0.10 * s_osc),
        # 热管理异常：头温残差为主，伴随输出波动
        "THERMAL": clamp01(0.60 * s_temp + 0.40 * s_rms),
        # 锁模能力退化：锁模耗时、功率波动、启动超时
        "MODELOCK_DEGRADATION": clamp01(
            0.50 * s_lock + 0.25 * s_rms + 0.10 * s_narrow + 0.30 * s_timeout
        ),
        # 测量链路异常：物理不连贯、非物理跳变
        "MEASUREMENT_CHAIN": clamp01(
            0.50 * s_coh + 0.30 * s_jump + 0.20 * s_osc * (1.0 - s_narrow)
        ),
    }
    return scores


class DiagnosisEngine:
    """滚动原因后验。"""

    def __init__(self, params: Params) -> None:
        self._params = params
        self._alpha = 1.0 - 0.5 ** (1.0 / max(params.cause_halflife_min, 1e-6))
        self._posterior: dict[str, float] = {code: 0.0 for code in CAUSE_CODES}
        self._has_history = False

    def update(self, eligible: bool, feat: Features, event_sev: dict) -> None:
        """仅可评价分钟进入后验更新；不可评价分钟保持上一状态（不被停机稀释）。"""
        if not eligible:
            return
        instant = instantaneous_scores(feat, event_sev)
        for code in CAUSE_CODES:
            self._posterior[code] += self._alpha * (instant[code] - self._posterior[code])
        self._has_history = True

    def top_k(self, k: int | None = None) -> list[Cause]:
        """返回置信度降序、长不超过 k 的原因列表。"""
        k = k or self._params.cause_top_k
        ranked = sorted(
            ((code, score) for code, score in self._posterior.items() if score > 0.0),
            key=lambda item: (-item[1], item[0]),
        )[:k]
        if not ranked:
            weights = (0.5, 0.3, 0.2)
            return [
                Cause(code, weights[i]) for i, code in enumerate(DEFAULT_PRIOR[:k])
            ]
        total = sum(score for _, score in ranked)
        if total <= 0 or not math.isfinite(total):
            weights = (0.5, 0.3, 0.2)
            return [Cause(code, weights[i]) for i, code in enumerate(DEFAULT_PRIOR[:k])]
        out = [Cause(code, round(score / total, 6)) for code, score in ranked]
        # 归一化后仍保证非增；四舍五入不会破坏降序，但显式排序更稳
        out.sort(key=lambda c: -c.confidence)
        return out

    def snapshot(self) -> dict[str, float]:
        return {code: round(value, 6) for code, value in self._posterior.items()}


__all__ = ["Cause", "DiagnosisEngine", "instantaneous_scores"]
