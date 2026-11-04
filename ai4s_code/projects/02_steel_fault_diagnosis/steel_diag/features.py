"""F-03 特征工程。

输入只允许 :data:`steel_diag.config.RAW_FEATURES` 中的 19 列，输出
19 原始 + 11 衍生 = 30 维定长向量。所有比值都加了分母下限，
避免零除与“振动为 0”时的数值爆炸。

向量顺序由 :func:`feature_names` 唯一决定，训练与推理共用同一定义，
因此模型文件里只存名称就能保证对齐。
"""

from __future__ import annotations

import math

from .config import DERIVED_FEATURES, LOG1P_FEATURES, RAW_FEATURES


def feature_names() -> tuple[str, ...]:
    return RAW_FEATURES + DERIVED_FEATURES


def _safe_div(numerator: float, denominator: float, floor: float = 1e-9) -> float:
    """分母趋零时比值无物理意义，按 0 处理（例如全零的幅值列）。"""
    if denominator is None or abs(denominator) < floor:
        return 0.0
    return numerator / denominator


def derived(raw: dict[str, float | None], rated_speed: float) -> dict[str, float]:
    """计算 11 个工程化特征；缺失值按 0 处理并在数据校验阶段单独报警。"""

    def get(name: str) -> float:
        value = raw.get(name)
        return float(value) if isinstance(value, (int, float)) and math.isfinite(value) else 0.0

    speed = get("转速(rpm)")
    freq = get("转频(Hz)")
    current = get("电机电流(A)")
    max_vib = get("最大振动(mm/s)")
    rms = get("振动均方根")
    temp_drive = get("驱动端轴承温度(°C)")
    temp_nd = get("非驱动端轴承温度(°C)")
    envelope = get("包络谱峰值(g)")
    bpfo = get("BPFO幅值(g)")
    bpfi = get("BPFI幅值(g)")
    bsf = get("BSF幅值(g)")
    mesh = get("啮合频率幅值(g)")
    one_x = get("1X转频幅值(mm/s)")

    rated = rated_speed if rated_speed > 1e-6 else 1.0
    return {
        "1X占比": _safe_div(one_x, rms),
        "包络能量比": _safe_div(envelope, rms),
        "BPFO相对": _safe_div(bpfo, envelope),
        "BPFI相对": _safe_div(bpfi, envelope),
        "BSF相对": _safe_div(bsf, envelope),
        "啮合占比": _safe_div(mesh, max_vib),
        "温差": temp_drive - temp_nd,
        "温升归一": temp_drive / max(speed / rated, 0.2),
        "电流转速比": _safe_div(current, speed),
        "振动裕度": max_vib - rms,
        "转频归一": _safe_div(freq, speed / 60.0),
    }


def transform(name: str, value: float) -> float:
    """按配置对单个特征做数值变换（幅值类取 log1p 以改善高斯性）。"""
    if name in LOG1P_FEATURES:
        return math.log1p(max(value, 0.0))
    return value


def build_vector(raw: dict[str, float | None], rated_speed: float) -> list[float]:
    """产出定长特征向量；顺序严格等于 :func:`feature_names`。"""
    values = {name: raw.get(name) for name in RAW_FEATURES}
    values.update(derived(raw, rated_speed))
    vector: list[float] = []
    for name in feature_names():
        value = values.get(name)
        numeric = float(value) if isinstance(value, (int, float)) and math.isfinite(float(value)) else 0.0
        vector.append(transform(name, numeric))
    return vector


def untransform(name: str, value: float) -> float:
    """逆变换，用于把证据里的特征值还原成物理单位。"""
    if name in LOG1P_FEATURES:
        return math.expm1(value)
    return value


__all__ = ["feature_names", "derived", "transform", "build_vector", "untransform"]
