"""F-04 三路健康评分。

物理口径（与发榜方声明的开发配置一致）：

- 泵浦侧严重度 ``q_p`` = max(泵浦输出损失归一, 温度残差归一)
- 振荡器侧严重度 ``q_o`` = max(振荡输出损失归一, 功率波动归一, 锁模耗时归一)
- 系统 ``q_sys`` = max(q_o, q_p)
- ``score = 100 - 80·q``，``q≥0.65 → ALERT``，``q≥0.25 → WATCH``，否则 ``NORMAL``

在基线之上增加两处工程化改进：
1. 逐子系统趋势（stable / degrading / improving）由因果 EMA 比较得到；
2. 非稳态分钟输出 ``UNAVAILABLE`` 且 ``score=None``（契约强制）。
"""

from __future__ import annotations

from collections import deque
from dataclasses import dataclass

from .config import Params, SUBSYSTEMS
from .features import Features
from .quality import Gate


@dataclass(frozen=True)
class SubsystemHealth:
    score: float | None
    risk: str
    trend: str
    severity: float

    def to_dict(self) -> dict:
        return {"score": self.score, "risk": self.risk, "trend": self.trend}


class HealthScorer:
    """带因果 EMA 的三路健康评分器。"""

    def __init__(self, params: Params) -> None:
        self._params = params
        self._ema: dict[str, float] = {name: 0.0 for name in SUBSYSTEMS}
        self._lag: dict[str, deque] = {name: deque(maxlen=31) for name in SUBSYSTEMS}
        self._alpha = 1.0 - 0.5 ** (1.0 / 20.0)  # 半衰期 20 分钟

    # ---------- 内部 ----------

    def severities(self, feat: Features) -> dict[str, float]:
        q_pump = max(feat.pump_loss_sev, feat.temp_sev)
        q_osc = max(feat.osc_loss_sev, feat.rms_sev, feat.lock_sev)
        if feat.lost_lock:
            # 掉锁是确定的失效态，直接置满量程
            q_osc = 1.0
        return {"oscillator": q_osc, "pump": q_pump, "system": max(q_osc, q_pump)}

    def _trend(self, name: str, q: float) -> str:
        history = self._lag[name]
        history.append(q)
        if len(history) < 31:
            return "stable"
        past = history[0]
        if q - past >= 0.08:
            return "degrading"
        if past - q >= 0.08:
            return "improving"
        return "degrading" if q >= self._params.watch_q else "stable"

    # ---------- 对外 ----------

    def update(self, gate: Gate, feat: Features) -> dict[str, SubsystemHealth]:
        """更新内部状态并返回三路结果。非稳态分钟不更新 EMA（避免被停机段稀释）。"""
        if not gate.eligible:
            return {
                name: SubsystemHealth(None, "UNAVAILABLE", "not_evaluable", 0.0)
                for name in SUBSYSTEMS
            }

        raw = self.severities(feat)
        out: dict[str, SubsystemHealth] = {}
        for name in SUBSYSTEMS:
            q = raw[name]
            self._ema[name] += self._alpha * (q - self._ema[name])
            trend = self._trend(name, q)
            out[name] = SubsystemHealth(
                score=round(100.0 - 80.0 * q, 2),
                risk=self._risk(q),
                trend=trend,
                severity=q,
            )
        return out

    def _risk(self, q: float) -> str:
        if q >= self._params.alert_q:
            return "ALERT"
        if q >= self._params.watch_q:
            return "WATCH"
        return "NORMAL"

    def smooth(self, name: str) -> float:
        """因果 EMA 严重度，供异常检测与诊断复用（平滑掉单分钟噪声）。"""
        return self._ema[name]


__all__ = ["HealthScorer", "SubsystemHealth"]
