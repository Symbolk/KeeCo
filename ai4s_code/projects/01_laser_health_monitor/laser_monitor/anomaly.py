"""F-05 异常检测与预警。

判定链（全部因果，只用当前及更早的分钟）：

1. **严重度**：``q_sys = max(q_osc, q_pump)``，与健康评分同源。
2. **投票门控**：最近 5 分钟内至少 3 分钟超过阈值 —— 抑制单分钟毛刺。
3. **冷却**：启动/维护事件后 30 分钟内只评分、不告警（避免把维修复测段当故障）。
4. **失效保护**：非稳态分钟一律不告警（``UNAVAILABLE`` 不计误报）。

``warning`` 与 ``anomaly`` 使用同一投票逻辑但阈值可分别配置：
默认两者一致，等价于已验证的基线口径；下调 ``warn_q`` 可换取更早的退化预警。
"""

from __future__ import annotations

from collections import deque
from dataclasses import dataclass
from datetime import datetime, timedelta

from .config import Params
from .health import HealthScorer
from .quality import Gate


@dataclass(frozen=True)
class AlarmState:
    anomaly: bool
    warning: bool
    target_subsystem: str
    cooldown_remaining: int


class AlarmDetector:
    """投票式异常/预警判定器。"""

    def __init__(self, params: Params) -> None:
        self._params = params
        self._warn_votes: deque[bool] = deque(maxlen=params.vote_window)
        self._alert_votes: deque[bool] = deque(maxlen=params.vote_window)
        self._cooldown_until: datetime | None = None

    # ---------- 冷却 ----------

    def note_events(self, due_events: list[dict], clock: datetime) -> None:
        """收到启动/维护事件后进入冷却期。"""
        if self._params.cooldown_min <= 0:
            return
        for event in due_events:
            kind = event.get("kind", "")
            if kind in ("startup_events.csv", "maintenance.csv"):
                until = clock + timedelta(minutes=self._params.cooldown_min)
                if self._cooldown_until is None or until > self._cooldown_until:
                    self._cooldown_until = until

    def _in_cooldown(self, clock: datetime) -> int:
        if self._cooldown_until is None:
            return 0
        remaining = self._cooldown_until - clock
        if remaining.total_seconds() <= 0:
            return 0
        return int(remaining.total_seconds() // 60) + 1

    # ---------- 判定 ----------

    def update(
        self,
        clock: datetime,
        gate: Gate,
        scorer: HealthScorer,
        q_osc: float,
        q_pump: float,
    ) -> AlarmState:
        params = self._params
        q_sys = max(q_osc, q_pump)
        target = "pump" if q_pump > q_osc else "oscillator"

        if gate.eligible:
            self._warn_votes.append(q_sys >= params.warn_q)
            self._alert_votes.append(q_sys >= params.anomaly_q)
        else:
            # 非稳态分钟投票为否：不放大风险，但也不清空历史（保留投票窗口语义）
            self._warn_votes.append(False)
            self._alert_votes.append(False)

        filled = len(self._warn_votes) == params.vote_window
        warning = gate.eligible and filled and sum(self._warn_votes) >= params.vote_need
        anomaly = gate.eligible and filled and sum(self._alert_votes) >= params.vote_need

        remaining = self._in_cooldown(clock)
        if remaining:
            warning = False
            anomaly = False

        return AlarmState(
            anomaly=bool(anomaly),
            warning=bool(warning),
            target_subsystem=target,
            cooldown_remaining=remaining,
        )


__all__ = ["AlarmDetector", "AlarmState"]
