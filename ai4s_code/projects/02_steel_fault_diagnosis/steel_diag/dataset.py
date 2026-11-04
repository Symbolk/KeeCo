"""F-01 列白名单 + F-02 数据校验 + 数据集装载。

标签泄漏防线有三层：
1. 装载时只从白名单列取特征，标签列单独存进 ``labels``，物理上不进入特征向量；
2. :func:`assert_no_leakage` 在训练入口再做一次集合不相交断言；
3. 模型文件只记录 ``feature_names``，推理时按名称取值，不存在“多余列被吃进去”的可能。
"""

from __future__ import annotations

import math
from collections import Counter, defaultdict
from dataclasses import dataclass, field
from pathlib import Path

from .config import (
    DERIVED_FEATURES,
    DEVICES,
    LABEL_COLUMNS,
    META_COLUMNS,
    NORMAL_LABEL,
    NO_LOCATION,
    RAW_FEATURES,
)
from .xlsx_reader import read_workbook

#: 特征列与标签列必须完全不相交（F-01 的硬约束）
LEAK_PRONE = set(RAW_FEATURES) & set(LABEL_COLUMNS)


@dataclass
class Record:
    record_id: str
    device: str
    device_id: str
    timestamp: str
    raw: dict[str, float | None]
    labels: dict[str, str]

    @property
    def is_normal(self) -> bool:
        return self.labels.get("故障类型", NORMAL_LABEL) == NORMAL_LABEL

    @property
    def severity(self) -> int | None:
        text = self.labels.get("故障严重度", "")
        try:
            return int(float(text))
        except (TypeError, ValueError):
            return None

    @property
    def root_cause(self) -> str:
        return self.labels.get("根因分析", "")

    @property
    def location(self) -> str:
        return self.labels.get("故障位置", NO_LOCATION)

    @property
    def measured_confidence(self) -> float | None:
        text = self.labels.get("诊断置信度", "")
        try:
            value = float(text)
        except (TypeError, ValueError):
            return None
        return value if math.isfinite(value) else None


@dataclass
class ValidationReport:
    """F-02 校验结果：供报告与答辩说明使用。"""

    devices: dict[str, int] = field(default_factory=dict)
    missing_rate: dict[str, float] = field(default_factory=dict)
    duplicate_ids: list[str] = field(default_factory=list)
    parse_errors: dict[str, int] = field(default_factory=dict)
    out_of_range: dict[str, int] = field(default_factory=dict)
    unknown_columns: list[str] = field(default_factory=list)
    label_columns_present: list[str] = field(default_factory=list)
    total_rows: int = 0

    def to_dict(self) -> dict:
        return {
            "total_rows": self.total_rows,
            "devices": self.devices,
            "missing_rate_over_20pct": {
                k: round(v, 4) for k, v in self.missing_rate.items() if v > 0.20
            },
            "duplicate_record_ids": self.duplicate_ids[:20],
            "duplicate_record_id_count": len(self.duplicate_ids),
            "numeric_parse_errors": self.parse_errors,
            "out_of_range": self.out_of_range,
            "unknown_columns": self.unknown_columns,
            "label_columns_present": self.label_columns_present,
        }


#: 物理合理区间，用于 F-02 越界检查
_RANGE_CHECKS: tuple[tuple[str, float, float], ...] = (
    ("转速(rpm)", 1.0, 20000.0),
    ("转频(Hz)", 0.0, 400.0),
    ("电机电流(A)", 0.0, 20000.0),
    ("X向振动(mm/s)", 0.0, 200.0),
    ("Y向振动(mm/s)", 0.0, 200.0),
    ("最大振动(mm/s)", 0.0, 200.0),
    ("振动均方根", 0.0, 200.0),
    ("驱动端轴承温度(°C)", -40.0, 250.0),
    ("非驱动端轴承温度(°C)", -40.0, 250.0),
    ("包络谱峰值(g)", 0.0, 100.0),
    ("BPFO幅值(g)", 0.0, 100.0),
    ("BPFI幅值(g)", 0.0, 100.0),
    ("BSF幅值(g)", 0.0, 100.0),
    ("啮合频率幅值(g)", 0.0, 100.0),
    ("1X转频幅值(mm/s)", 0.0, 200.0),
)


def _parse_float(text: str) -> float | None:
    if text is None:
        return None
    text = str(text).strip()
    if not text:
        return None
    try:
        value = float(text)
    except ValueError:
        return None
    return value if math.isfinite(value) else None


def assert_no_leakage(columns: list[str] | tuple[str, ...]) -> None:
    """训练入口的硬断言：标签列出现在特征列清单里就直接失败。"""
    leaked = sorted(set(columns) & set(LABEL_COLUMNS))
    if leaked:
        raise AssertionError(f"标签泄漏：以下列不得进入模型 {leaked}")
    allowed = set(RAW_FEATURES) | set(DERIVED_FEATURES)
    unknown = sorted(set(columns) - allowed)
    if unknown:
        raise AssertionError(f"白名单外特征：{unknown}")


def load_dataset(path: str | Path) -> tuple[dict[str, list[Record]], ValidationReport]:
    """读取 xlsx/csv，按设备分组返回记录，并给出校验报告。"""
    workbook = read_workbook(path)
    report = ValidationReport()
    grouped: dict[str, list[Record]] = defaultdict(list)
    seen_ids: Counter[str] = Counter()

    for sheet_name, (header, rows) in workbook.items():
        if not header:
            continue
        index = {name: position for position, name in enumerate(header)}
        missing_required = [c for c in RAW_FEATURES if c not in index]
        if missing_required:
            # 允许 sheet 缺少非核心列，但它们会以缺失计；核心标签缺了才算错
            report.unknown_columns.extend(missing_required)
        report.label_columns_present.extend(c for c in LABEL_COLUMNS if c in index)
        report.unknown_columns.extend(
            c for c in header if c and c not in RAW_FEATURES and c not in LABEL_COLUMNS and c not in META_COLUMNS
        )

        device = sheet_name
        column_missing = Counter()
        for row in rows:
            def cell(name: str) -> str:
                position = index.get(name)
                return row[position] if position is not None and position < len(row) else ""

            raw: dict[str, float | None] = {}
            for name in RAW_FEATURES:
                text = cell(name)
                if text == "":
                    column_missing[name] += 1
                    raw[name] = None
                    continue
                value = _parse_float(text)
                if value is None:
                    column_missing[name] += 1
                    report.parse_errors[name] = report.parse_errors.get(name, 0) + 1
                raw[name] = value

            for name, low, high in _RANGE_CHECKS:
                value = raw.get(name)
                if value is None:
                    continue
                if value < low or value > high:
                    report.out_of_range[name] = report.out_of_range.get(name, 0) + 1

            record_id = cell("记录编号")
            seen_ids[record_id] += 1
            labels = {name: cell(name) for name in LABEL_COLUMNS if name in index}
            grouped[device].append(
                Record(
                    record_id=record_id,
                    device=device,
                    device_id=cell("设备编号"),
                    timestamp=cell("采集时间"),
                    raw=raw,
                    labels=labels,
                )
            )
            report.total_rows += 1

        total = len(rows)
        if total:
            for name, count in column_missing.items():
                report.missing_rate[name] = max(
                    report.missing_rate.get(name, 0.0), count / total
                )
        report.devices[device] = total

    report.duplicate_ids = sorted(rid for rid, count in seen_ids.items() if count > 1 and rid)
    _validate_devices(grouped)
    return dict(grouped), report


def _validate_devices(grouped: dict[str, list[Record]]) -> None:
    unknown = sorted(set(grouped) - set(DEVICES))
    if unknown:
        raise ValueError(f"未知设备类别：{unknown}；合法取值 {list(DEVICES)}")
    for device, records in grouped.items():
        for record in records:
            declared = record.labels.get("故障类型")
            if declared and declared not in _KNOWN_FAULT_TYPES:
                raise ValueError(f"{device} 出现未知故障类型：{declared!r}")


_KNOWN_FAULT_TYPES: frozenset[str] = frozenset(
    {NORMAL_LABEL, "轴承磨损", "转子不平衡", "齿轮异常", "润滑故障"}
)


def rated_speed(records: list[Record]) -> float:
    """额定转速的稳健估计：取训练集转速中位数。

    用中位数而非均值，避免个别降速样本把比值特征的标尺整体拉偏。
    """
    values = sorted(
        record.raw["转速(rpm)"]
        for record in records
        if record.raw.get("转速(rpm)") is not None
    )
    if not values:
        return 1500.0
    middle = len(values) // 2
    if len(values) % 2:
        return float(values[middle])
    return (values[middle - 1] + values[middle]) / 2.0


__all__ = [
    "Record",
    "ValidationReport",
    "load_dataset",
    "assert_no_leakage",
    "rated_speed",
    "LEAK_PRONE",
]
