"""F-07 证据登记与自检。

契约（发榜方 tools/score.py 强制）
--------------------------------
- 每条 ``anomaly`` / ``warning`` 记录必须有非空 ``evidence``；
- 每条证据含 ``parameter`` / ``timestamp`` / ``value``；
- ``timestamp <= 记录 timestamp``（禁止用未来数据解释过去）；
- ``parameter`` 必须是遥测中真实存在的列名，``value`` 必须与遥测**完全一致**
  （容差 ``max(1e-6, |a|·1e-9)``）。

证据来源策略
------------
优先用当前分钟；当前分钟不可评价（如热保护已停机）时，回退到**最近一个
可评价分钟**登记证据 —— 时间戳仍取该分钟本身，因此完全因果且可被评分脚本
在同一份遥测中逐值核对。
"""

from __future__ import annotations

import math

from .config import Params

#: 证据参数优先级：越靠前越能支撑"泵浦 vs 振荡器"的分流判断
EVIDENCE_PRIORITY: tuple[str, ...] = (
    "osc_power_W",
    "pump_power_W",
    "pump_setpoint_W",
    "head_temperature_C",
    "drive_current_A",
    "osc_rms_pct",
    "last_lock_duration_s",
    "spectrum_fwhm_nm",
    "spectrum_center_nm",
    "repetition_frequency_Hz",
)


def collect(sources: list[tuple[str, dict]], params: Params) -> list[dict]:
    """按来源顺序登记证据；同名参数只取最先出现的那一次。

    ``sources`` 为 ``[(timestamp, signals), ...]``，调用方保证先近后远。
    缺测、非有限值一律跳过，不做插补。
    """
    out: list[dict] = []
    seen: set[str] = set()
    for timestamp, signals in sources:
        for name in EVIDENCE_PRIORITY:
            if len(out) >= params.evidence_max:
                return out
            if name in seen:
                continue
            value = signals.get(name)
            if not isinstance(value, float) or not math.isfinite(value):
                continue
            out.append({"parameter": name, "timestamp": timestamp, "value": value})
            seen.add(name)
    return out


def verify(
    evidence: list[dict], sources: dict[str, dict], timestamp: str
) -> tuple[list[dict], list[str]]:
    """独立自检；返回（通过的证据, 失败原因列表）。

    ``sources`` 为 ``timestamp -> signals`` 的映射（同一份规范化遥测）。
    任何一条不满足契约即被剔除并记录原因，调用方据此降级诊断而不是硬撑。
    """
    good: list[dict] = []
    problems: list[str] = []
    for item in evidence:
        name = item.get("parameter")
        item_ts = item.get("timestamp", "")
        if item_ts > timestamp:
            problems.append(f"证据时间越界：{item_ts!r}")
            continue
        source_row = sources.get(item_ts)
        if source_row is None:
            problems.append(f"证据时间戳不在遥测中：{item_ts!r}")
            continue
        if not name or name not in source_row:
            problems.append(f"参数不存在：{name!r}")
            continue
        source = source_row.get(name)
        value = item.get("value")
        if not isinstance(source, (int, float)) or not math.isfinite(float(source)):
            problems.append(f"源值不可用：{name}")
            continue
        if not isinstance(value, (int, float)) or not math.isfinite(float(value)):
            problems.append(f"证据值非有限数：{name}")
            continue
        tolerance = max(1e-6, abs(float(source)) * 1e-9)
        if abs(float(value) - float(source)) > tolerance:
            problems.append(f"证据值与遥测不一致：{name}")
            continue
        good.append({"parameter": name, "timestamp": item_ts, "value": float(source)})
    return good, problems


__all__ = ["EVIDENCE_PRIORITY", "collect", "verify"]
