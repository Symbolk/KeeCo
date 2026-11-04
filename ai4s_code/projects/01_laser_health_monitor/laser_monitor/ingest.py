"""F-01 数据接入与时间对齐。

与发榜方 ``tools/replay.py`` 的因果语义保持一致，但可独立运行
（``run_replay.py`` 不依赖发榜方工具即可回放）。

因果约束
--------
每条数据包只暴露 ``available_at <= 当前模拟时钟`` 的记录；
频谱/RF 索引向前保持（最近一次快照），事件按可用时间出队。
"""

from __future__ import annotations

from datetime import datetime, timedelta
from pathlib import Path
from typing import Iterator

from .io_utils import num, parse_ts, read_csv

#: 与发榜方 replay.py 保持一致的数值列集合
NUMERIC_FIELDS: tuple[str, ...] = (
    "osc_power_W",
    "pump_power_W",
    "drive_current_A",
    "head_temperature_C",
    "pump_setpoint_W",
    "osc_rms_pct",
    "repetition_frequency_Hz",
    "frequency_std_Hz",
    "last_lock_duration_s",
    "spectrum_center_nm",
    "spectrum_fwhm_nm",
    "osc_valid_samples",
    "counter_valid_gates",
    "cw_spike_ratio",
)

#: 事件文件（顺序无关，最终按 available_at 全局排序）
EVENT_FILES: tuple[str, ...] = (
    "operation_log.csv",
    "startup_events.csv",
    "maintenance.csv",
    "inspection_log.csv",
)


def _load_events(data_dir: Path) -> list[dict]:
    events: list[dict] = []
    for name in EVENT_FILES:
        path = data_dir / "events" / name
        if not path.exists():
            continue
        for row in read_csv(path):
            events.append({"kind": name, **row})
    events.sort(key=lambda r: (r.get("available_at", ""), r.get("event_id", "")))
    return events


def _load_index(path: Path, key: str) -> dict[str, dict]:
    if not path.exists():
        return {}
    return {row[key]: row for row in read_csv(path)}


def count_minutes(data_dir: str | Path) -> int:
    """预期输出行数 = 遥测分钟数（评分脚本据此判定"完整分钟输出"）。"""
    return len(read_csv(Path(data_dir) / "telemetry_1min.csv"))


def iter_packets(data_dir: str | Path, include_raw: bool = False) -> Iterator[dict]:
    """按分钟产出输入数据包，字段与 protocol/input_output_contract.json 一致。"""
    root = Path(data_dir)
    events = _load_events(root)
    spectra = _load_index(root / "indexes" / "spectra.csv", "capture_time")
    rf_index = _load_index(root / "indexes" / "rf.csv", "capture_time") if include_raw else {}

    cursor = 0
    last_spectrum: dict | None = None
    for row in read_csv(root / "telemetry_1min.csv"):
        timestamp = row["timestamp"]
        clock = parse_ts(timestamp)

        due: list[dict] = []
        while cursor < len(events):
            head = events[cursor]
            available = head.get("available_at")
            if not available or parse_ts(available) > clock:
                break
            due.append(head)
            cursor += 1

        signals: dict = {}
        for key, value in row.items():
            if key == "timestamp":
                continue
            signals[key] = num(value) if key in NUMERIC_FIELDS else value

        if timestamp in spectra:
            last_spectrum = spectra[timestamp]

        packet = {
            "timestamp": timestamp,
            "signals": signals,
            "new_events": due,
            "spectrum_metadata": last_spectrum,
            "rf_metadata": rf_index.get(timestamp),
        }
        if include_raw:
            if timestamp in rf_index:
                packet["rf_trace"] = read_csv(root / rf_index[timestamp]["file_path"])
            packet["new_spectrum"] = (
                read_csv(root / spectra[timestamp]["file_path"]) if timestamp in spectra else None
            )
        yield packet


def startup_events(packet: dict) -> list[dict]:
    return [e for e in packet.get("new_events", []) if e.get("kind") == "startup_events.csv"]


def maintenance_events(packet: dict) -> list[dict]:
    return [e for e in packet.get("new_events", []) if e.get("kind") == "maintenance.csv"]


def operation_events(packet: dict) -> list[dict]:
    return [e for e in packet.get("new_events", []) if e.get("kind") == "operation_log.csv"]


def inspection_events(packet: dict) -> list[dict]:
    return [e for e in packet.get("new_events", []) if e.get("kind") == "inspection_log.csv"]


__all__ = [
    "NUMERIC_FIELDS",
    "EVENT_FILES",
    "count_minutes",
    "iter_packets",
    "startup_events",
    "maintenance_events",
    "operation_events",
    "inspection_events",
    "timedelta",
    "datetime",
]
