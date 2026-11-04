"""智能体主体：逐分钟因果推理的编排层。

:class:`Model` 与发榜方 ``tools/replay.py`` 的插件协议一致
（模块内提供 ``Model`` 类，含 ``version`` 属性与 ``predict(packet) -> dict``），
因此既可用本项目 ``run_replay.py`` 回放，也可直接：

    python tools/replay.py --data data --out out.jsonl --model laser_monitor.model

流程：质量门控 → 特征/残差 → 健康评分 → 异常/预警 → 原因后验 → 证据 → 建议。
全过程不使用未来数据，不使用任何 ``development_labels`` 标签文件。
"""

from __future__ import annotations

import hashlib
import json
from collections import deque
from datetime import datetime, timedelta
from pathlib import Path

from . import evidence as evidence_mod
from . import features as features_mod
from . import quality
from .advice import advice_text, spare_recommendations, troubleshooting_order
from .anomaly import AlarmDetector
from .config import CAUSE_CODES, MODEL_VERSION, Params
from .diagnosis import DiagnosisEngine
from .health import HealthScorer
from .io_utils import rnd, parse_ts
from .knowledge import KnowledgeBase

#: 启动事件超时计入 MODELOCK 证据的时间窗
_STARTUP_WINDOW = timedelta(hours=24)
#: 判定"启动超时严重度"满量程所需的事件数
_TIMEOUT_SATURATION = 3.0


class Model:
    """激光器健康监测与故障预测智能体。"""

    version = MODEL_VERSION

    def __init__(self, params: Params | None = None, knowledge_dir: str | Path | None = None):
        self.params = params or Params()
        self.kb = KnowledgeBase.load(knowledge_dir)

        self._baseline = features_mod.ReferenceBaseline(self.params)
        self._scorer = HealthScorer(self.params)
        self._detector = AlarmDetector(self.params)
        self._diagnosis = DiagnosisEngine(self.params)

        self._startup_timeouts: deque[datetime] = deque()
        self._prev_signals: dict | None = None
        self._last_eligible: tuple[str, dict] | None = None

        self._params_digest = hashlib.sha256(
            json.dumps(self.params.to_dict(), sort_keys=True).encode("utf-8")
        ).hexdigest()[:12]

    # ------------------------------------------------------------------ 事件

    def _ingest_events(self, due_events: list[dict], clock: datetime) -> dict:
        """抽取事件侧证据：启动超时 → 锁模能力；维护 → 只做冷却（见 AlarmDetector）。"""
        for event in due_events:
            if event.get("kind") != "startup_events.csv":
                continue
            result = str(event.get("result", "")).upper()
            available = event.get("available_at")
            when = clock
            if available:
                try:
                    when = parse_ts(available)
                except ValueError:
                    when = clock
            if result in ("TIMEOUT", "FAILED", "FAIL"):
                self._startup_timeouts.append(when)

        cutoff = clock - _STARTUP_WINDOW
        while self._startup_timeouts and self._startup_timeouts[0] < cutoff:
            self._startup_timeouts.popleft()

        timeout_sev = min(1.0, len(self._startup_timeouts) / _TIMEOUT_SATURATION)
        return {"startup_timeout": timeout_sev, "timeout_events": len(self._startup_timeouts)}

    # ------------------------------------------------------------------ 主流程

    def predict(self, packet: dict) -> dict:
        timestamp = packet["timestamp"]
        clock = parse_ts(timestamp)
        signals = packet.get("signals", {}) or {}
        due_events = packet.get("new_events", []) or []

        self._detector.note_events(due_events, clock)
        event_sev = self._ingest_events(due_events, clock)

        gate = quality.evaluate(signals)
        self._baseline.observe(signals, gate)
        feat = features_mod.compute(signals, self._baseline, self.params, self._prev_signals)

        health = self._scorer.update(gate, feat)
        q_osc = health["oscillator"].severity
        q_pump = health["pump"].severity

        alarm = self._detector.update(clock, gate, self._scorer, q_osc, q_pump)
        self._diagnosis.update(gate.eligible, feat, event_sev)

        causes = self._diagnosis.top_k()
        is_alarm = bool(alarm.anomaly or alarm.warning)

        ev_sources = self._evidence_sources(gate, timestamp, signals)
        raw = evidence_mod.collect(ev_sources, self.params)
        sources_map = dict(ev_sources)
        ev_good, ev_problems = evidence_mod.verify(raw, sources_map, timestamp)

        recommendations = spare_recommendations(causes, is_alarm, self.kb, self.params)

        record = {
            "timestamp": timestamp,
            "observed_until": timestamp,
            "model_version": self.version,
            "health": {name: health[name].to_dict() for name in ("system", "oscillator", "pump")},
            "anomaly": bool(alarm.anomaly),
            "warning": bool(alarm.warning),
            "target_subsystem": alarm.target_subsystem,
            "causes": [c.to_dict() for c in causes],
            "evidence": ev_good,
            "baseline_deviation": feat.deviations,
            "troubleshooting_order": troubleshooting_order(causes, self.kb),
            "advice": advice_text(causes, is_alarm, self.kb),
            "spare_recommendations": recommendations,
            # ---- 以下为审计扩展字段，评分脚本不校验，但便于答辩与复核 ----
            "audit": {
                "params_digest": self._params_digest,
                "knowledge_coverage": self.kb.coverage(),
                "gate": gate.reason,
                "eligible": gate.eligible,
                "cooldown_remaining_min": alarm.cooldown_remaining,
                "severity": {"oscillator": rnd(q_osc, 4), "pump": rnd(q_pump, 4)},
                "cause_posterior": self._diagnosis.snapshot(),
                "baseline": feat.baseline,
                "event_severity": event_sev,
                "evidence_problems": ev_problems,
                "evidence_source": ev_sources[0][0] if ev_sources else None,
            },
        }

        self._prev_signals = signals
        if gate.eligible:
            self._last_eligible = (timestamp, signals)
        return record

    # ------------------------------------------------------------------ 证据来源

    def _evidence_sources(
        self, gate: quality.Gate, timestamp: str, signals: dict
    ) -> list[tuple[str, dict]]:
        """构造证据来源序列：当前分钟与最近可评价分钟。

        当前分钟可评价时以其为主；不可评价时先回退到最近可评价分钟，
        保证在"故障已导致停机"的时刻仍登记到真正有诊断价值的数值。
        """
        current = (timestamp, signals)
        if gate.eligible:
            chain = [current]
            if self._last_eligible and self._last_eligible[0] != timestamp:
                chain.append(self._last_eligible)
            return chain
        chain = []
        if self._last_eligible:
            chain.append(self._last_eligible)
        chain.append(current)
        return chain


__all__ = ["Model", "CAUSE_CODES"]
