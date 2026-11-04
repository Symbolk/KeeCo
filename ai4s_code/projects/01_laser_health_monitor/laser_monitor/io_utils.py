"""通用 I/O 工具：CSV 读取与数值/时间解析。

仅使用 Python 标准库，保证离线、零依赖、可复现（对应验收 R12）。
"""

from __future__ import annotations

import csv
import math
from datetime import datetime
from pathlib import Path
from typing import Any, Iterable, Iterator

#: 时间戳格式（Asia/Shanghai 偏移已含在字符串中）
_TS_FORMATS = ("%Y-%m-%dT%H:%M:%S%z", "%Y-%m-%dT%H:%M:%S.%f%z")


def read_csv(path: str | Path) -> list[dict[str, str]]:
    """读取 CSV；自动剥离 BOM（发榜方文件均为 utf-8-sig）。"""
    with open(path, encoding="utf-8-sig", newline="") as handle:
        return list(csv.DictReader(handle))


def num(value: Any) -> float | None:
    """把 CSV 单元格转成 float；空串/None/非数值一律返回 None（不静默填 0）。"""
    if value is None or value == "":
        return None
    if isinstance(value, bool):
        return None
    if isinstance(value, (int, float)):
        return float(value) if math.isfinite(float(value)) else None
    try:
        out = float(value)
    except (TypeError, ValueError):
        return None
    return out if math.isfinite(out) else None


def parse_ts(value: str) -> datetime:
    """解析发榜方时间戳；失败时给出明确错误而不是静默跳过。"""
    for fmt in _TS_FORMATS:
        try:
            return datetime.strptime(value, fmt)
        except ValueError:
            continue
    raise ValueError(f"无法解析时间戳：{value!r}")


def clamp01(value: float | None) -> float:
    """把严重度压到 [0, 1]；None 视为 0（缺测不放大也不缩小风险）。"""
    if value is None:
        return 0.0
    if value < 0.0:
        return 0.0
    if value > 1.0:
        return 1.0
    return float(value)


def median(values: Iterable[float]) -> float | None:
    """稳健中位数（不引入 numpy）。"""
    data = sorted(v for v in values if v is not None and math.isfinite(v))
    if not data:
        return None
    mid = len(data) // 2
    if len(data) % 2:
        return data[mid]
    return 0.5 * (data[mid - 1] + data[mid])


def rnd(value: float | None, digits: int = 6) -> float | None:
    """输出用四舍五入，避免 JSON 中出现超长浮点尾数。"""
    if value is None:
        return None
    return round(float(value), digits)


def finite_or_none(value: Any) -> float | None:
    """校验证据值：必须是有限数，否则返回 None。"""
    out = num(value)
    if out is None:
        return None
    return out if math.isfinite(out) else None


def write_jsonl(path: str | Path, records: Iterable[dict]) -> int:
    """按 JSONL 写出；禁止 NaN/Infinity（与官方 replay 约束一致）。"""
    import json

    target = Path(path)
    target.parent.mkdir(parents=True, exist_ok=True)
    count = 0
    with open(target, "w", encoding="utf-8") as handle:
        for record in records:
            handle.write(json.dumps(record, ensure_ascii=False, allow_nan=False) + "\n")
            count += 1
    return count


def iter_jsonl(path: str | Path) -> Iterator[dict]:
    import json

    with open(path, encoding="utf-8") as handle:
        for line in handle:
            line = line.strip()
            if line:
                yield json.loads(line)
