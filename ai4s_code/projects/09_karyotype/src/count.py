# -*- coding: utf-8 -*-
"""F-08 异常计数与定位。"""
from __future__ import annotations


def count_summary(anomaly_result: dict) -> dict:
    """汇总计数与异常统计。"""
    per = anomaly_result["per_instance"]
    total = len(per)
    abnormal = sum(1 for r in per if r["flag"])
    suspicious = sum(1 for r in per if r["type"] == "suspicious")
    by_type: dict[str, int] = {}
    for r in per:
        if r["flag"]:
            by_type[r["type"]] = by_type.get(r["type"], 0) + 1
    return {
        "count_total": total,
        "expected": anomaly_result["expected_count"],
        "count_anomaly": anomaly_result["count_anomaly"],
        "abnormal_count": abnormal,
        "suspicious_count": suspicious,
        "by_type": by_type,
    }
