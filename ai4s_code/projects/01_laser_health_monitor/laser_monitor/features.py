"""F-03 特征与物理残差。

两件事：

1. :class:`ReferenceBaseline` —— **因果**参考基线。用首个运行日
   （``warmup_min`` 个有效分钟）的稳健中位数估计"健康态"，
   之后冻结。既不使用未来数据，也不会被长周期退化拖偏。
2. :class:`Features` —— 由物理关系导出的无量纲严重度，全部落在 [0, 1]，
   供健康评分与诊断共用同一套证据口径。
"""

from __future__ import annotations

from dataclasses import dataclass, field

from .config import Params
from .io_utils import clamp01, median
from .quality import Gate

#: 基线冻结前的内置兜底值（来自发榜方声明的开发配置与首个运行日实测中位数）
FALLBACK_BASELINE: dict[str, float] = {
    "head_temperature_C": 24.07,
    "osc_rms_pct": 0.23,
    "last_lock_duration_s": 12.27,
    "spectrum_fwhm_nm": 107.67,
    "spectrum_center_nm": 800.38,
    "drive_current_A": 10.0,
    "repetition_frequency_Hz": 75_000_000.0,
}


class ReferenceBaseline:
    """因果参考基线：暖机期估计，随后冻结。"""

    def __init__(self, params: Params) -> None:
        self._params = params
        self._samples: dict[str, list[float]] = {k: [] for k in FALLBACK_BASELINE}
        self._values: dict[str, float] = dict(FALLBACK_BASELINE)
        self._samples_seen = 0
        self.frozen = False

    def observe(self, signals: dict, gate: Gate) -> None:
        """仅在暖机期且门控通过的分钟累积样本。"""
        if self.frozen or not gate.eligible:
            return
        for key in self._samples:
            value = signals.get(key)
            if isinstance(value, float):
                self._samples[key].append(value)
        self._samples_seen += 1
        if self._samples_seen >= self._params.warmup_min:
            self._finalize()

    def _finalize(self) -> None:
        for key, samples in self._samples.items():
            if len(samples) >= self._params.warmup_min_samples:
                value = median(samples)
                if value is not None:
                    self._values[key] = value
        self.frozen = True
        self._samples = {}

    def get(self, key: str) -> float:
        return self._values[key]

    def as_dict(self) -> dict:
        return {"frozen": self.frozen, "samples_seen": self._samples_seen, **self._values}


@dataclass
class Features:
    """单分钟特征与无量纲严重度。缺测项以 None 表示，不参与该通道评分。"""

    osc_loss: float | None = None
    pump_loss: float | None = None
    osc_loss_sev: float = 0.0
    pump_loss_sev: float = 0.0
    pump_output_sev: float = 0.0
    temp_sev: float = 0.0
    rms_sev: float = 0.0
    lock_sev: float = 0.0
    current_sev: float = 0.0
    fwhm_narrow_sev: float = 0.0
    coherence_sev: float = 0.0
    fwhm_nm: float | None = None
    head_temp_C: float | None = None
    oscillator_state: str = ""
    pump_state: str = ""
    lost_lock: bool = False
    jump_sev: float = 0.0
    deviations: dict = field(default_factory=dict)
    baseline: dict = field(default_factory=dict)

    def system_severity(self, q_osc: float, q_pump: float) -> float:
        return max(q_osc, q_pump)


def _expected_osc_power(pump_power: float | None, params: Params) -> float | None:
    """声明配置下的振荡器期望输出（主束功率折算）。"""
    if pump_power is None:
        return None
    expected = params.transfer_slope * (pump_power - params.transfer_offset_W)
    return max(0.0, expected)


def compute(
    signals: dict,
    baseline: ReferenceBaseline,
    params: Params,
    prev_signals: dict | None = None,
) -> Features:
    """由单分钟信号计算特征与严重度。"""
    feat = Features()

    pump_power = signals.get("pump_power_W")
    osc_power = signals.get("osc_power_W")
    setpoint = signals.get("pump_setpoint_W")
    head_temp = signals.get("head_temperature_C")
    rms = signals.get("osc_rms_pct")
    lock = signals.get("last_lock_duration_s")
    current = signals.get("drive_current_A")
    fwhm = signals.get("spectrum_fwhm_nm")

    feat.oscillator_state = str(signals.get("oscillator_state", ""))
    feat.pump_state = str(signals.get("pump_state", ""))
    feat.lost_lock = feat.oscillator_state == "LOST_LOCK"
    feat.head_temp_C = head_temp
    feat.fwhm_nm = fwhm
    feat.baseline = baseline.as_dict()

    # ---------- 物理残差 ----------
    if setpoint:
        if pump_power is not None:
            feat.pump_loss = max(0.0, 1.0 - pump_power / setpoint)
        coupled = _expected_osc_power(pump_power, params)
        if osc_power is not None and coupled is not None:
            feat.osc_loss = max(0.0, 1.0 - osc_power / max(coupled, params.osc_floor_W))

    # ---------- 无量纲严重度 ----------
    if feat.osc_loss is not None:
        feat.osc_loss_sev = clamp01(feat.osc_loss / params.osc_loss_scale)
    if feat.pump_loss is not None:
        feat.pump_loss_sev = clamp01(feat.pump_loss / params.pump_loss_scale)

    # 泵浦设定-实际输出偏差（与电流解耦，单独一维）
    if pump_power is not None and setpoint:
        feat.pump_output_sev = clamp01((setpoint - pump_power) / (params.pump_loss_scale * setpoint))

    temp_ref = baseline.get("head_temperature_C") + params.temp_margin_C
    if head_temp is not None:
        feat.temp_sev = clamp01((head_temp - temp_ref) / params.temp_scale_C)

    rms_ref = baseline.get("osc_rms_pct")
    if rms is not None:
        feat.rms_sev = clamp01((rms - rms_ref) / params.rms_scale_pct)

    lock_ref = baseline.get("last_lock_duration_s")
    if lock is not None:
        feat.lock_sev = clamp01((lock - lock_ref) / params.lock_scale_s)

    current_ref = baseline.get("drive_current_A")
    if current is not None:
        feat.current_sev = clamp01((current - current_ref) / params.current_scale_A)

    fwhm_ref = baseline.get("spectrum_fwhm_nm")
    if fwhm is not None and fwhm_ref:
        feat.fwhm_narrow_sev = clamp01(
            (fwhm_ref - fwhm) / (params.fwhm_scale_frac * fwhm_ref)
        )

    # ---------- 物理连贯性（用于 MEASUREMENT_CHAIN） ----------
    feat.coherence_sev = _coherence_severity(feat, signals)

    # ---------- 单分钟跳变 ----------
    if prev_signals:
        jump = 0.0
        for key, scale in (("osc_power_W", params.jump_osc_W), ("pump_power_W", params.jump_pump_W)):
            now = signals.get(key)
            before = prev_signals.get(key)
            if isinstance(now, float) and isinstance(before, float):
                jump = max(jump, abs(now - before) / scale)
        feat.jump_sev = clamp01(jump)

    feat.deviations = {
        "pump_loss_fraction": _round(feat.pump_loss),
        "osc_loss_given_pump_fraction": _round(feat.osc_loss),
        "head_temperature_deviation_C": _round(
            None if head_temp is None else head_temp - temp_ref
        ),
        "rms_excess_pct": _round(None if rms is None else rms - rms_ref),
        "lock_duration_excess_s": _round(None if lock is None else lock - lock_ref),
        "fwhm_shortfall_nm": _round(None if (fwhm is None or fwhm_ref is None) else fwhm_ref - fwhm),
    }
    return feat


def _coherence_severity(feat: Features, signals: dict) -> float:
    """物理不连贯程度：输出减少但泵浦未变、或状态位互相矛盾。

    这类情况更容易是测量链路问题而不是真实光学退化。
    """
    score = 0.0
    # 振荡器大幅下降但泵浦侧毫无异常 → 疑为测量或状态上报异常
    if feat.osc_loss_sev > 0.6 and feat.pump_output_sev < 0.05:
        loc = str(signals.get("oscillator_state", ""))
        if loc in ("OFF", "WARMUP", "STARTING"):
            score = max(score, 0.5)
    # 声称锁模但无有效门计数
    gates = signals.get("counter_valid_gates")
    if feat.oscillator_state == "ML" and isinstance(gates, float) and gates <= 0:
        score = max(score, 0.7)
    # 泵浦设定与状态位矛盾
    if feat.pump_state == "OUTPUT" and feat.pump_output_sev > 0.9:
        score = max(score, 0.6)
    return clamp01(score)


def _round(value: float | None, digits: int = 6) -> float | None:
    return None if value is None else round(float(value), digits)


__all__ = ["ReferenceBaseline", "Features", "compute", "FALLBACK_BASELINE"]
