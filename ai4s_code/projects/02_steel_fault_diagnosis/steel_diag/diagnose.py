"""F-07/F-08/F-09/F-10 诊断编排、证据生成与批量输出。

单条输出遵循开发文档第 5 节的契约，并在其后追加 ``audit`` 审计块：
- ``evidence`` 每条都带 ``feature/value/baseline/ratio/reason``，可直接复核；
- ``shap_top3`` 是线性（朴素贝叶斯）模型的精确加性分解，不是采样近似；
- ``measures`` 由知识库按（类型, 严重度）生成，严重度 5 绝不会出现“继续观察”。
"""

from __future__ import annotations

import math

from .config import (
    MODEL_VERSION,
    NORMAL_LABEL,
    NO_LOCATION,
    RISK_TO_PRIORITY,
    SEVERITY_TO_RISK,
)
from .dataset import Record
from .features import derived, feature_names, untransform
from .knowledge import KnowledgeBase
from .model import DeviceModel


def diagnose(
    record: Record,
    model: DeviceModel,
    kb: KnowledgeBase,
    evidence_min: int = 3,
    evidence_max: int = 6,
) -> dict:
    result = model.predict(record.raw)
    values = _physical_values(record, model)
    evidence = _evidence(result, values, model, kb, evidence_min, evidence_max)

    root_causes = []
    for item in result["root_causes"]:
        root_causes.append(
            {
                "cause": item["cause"],
                "confidence": item["confidence"],
                "evidence": _root_evidence(result, evidence, kb, item["cause"]),
            }
        )

    measures = kb.measures(result["fault_type"], result["severity"])
    shap_top3 = [
        {"feature": item["feature"], "contribution": item["contribution"]}
        for item in result["attributions"][:3]
    ]

    return {
        "record_id": record.record_id,
        "device_id": record.device_id,
        "device_type": record.device,
        "timestamp": record.timestamp,
        "is_fault": result["is_fault"],
        "fault_type": result["fault_type"],
        "fault_prob": result["fault_prob"],
        "severity": result["severity"],
        "risk_level": result["risk_level"],
        "location": result["location"] if result["location"] != NO_LOCATION else "-",
        "root_causes": root_causes,
        "measures": measures,
        "priority": RISK_TO_PRIORITY[result["risk_level"]],
        "evidence": evidence,
        "shap_top3": shap_top3,
        "model_version": MODEL_VERSION,
        "audit": {
            "type_probabilities": result["type_probabilities"],
            "device_state_predicted": result["device_state_predicted"],
            "damage_score": result["damage_score"],
            "location_confidence": result["location_confidence"],
            "detect_threshold": round(model.detect_threshold, 6),
            "evidence_method": "additive_logit_decomposition",
            "risk_mapping": SEVERITY_TO_RISK[result["severity"]],
            "knowledge_sources": kb.sources,
        },
    }


def _physical_values(record: Record, model: DeviceModel) -> dict[str, float]:
    """构造“特征名 → 物理值”映射，供证据展示（已做逆变换）。"""
    values: dict[str, float] = {}
    for name in feature_names():
        if name in record.raw:
            value = record.raw.get(name)
            values[name] = float(value) if value is not None else 0.0
    derived_values = derived(record.raw, model.rated_speed)
    values.update(derived_values)
    return values


def _evidence(
    result: dict,
    values: dict[str, float],
    model: DeviceModel,
    kb: KnowledgeBase,
    minimum: int,
    maximum: int,
) -> list[dict]:
    """证据优先取“支持判定的前三个特征”，再用规程限值补齐。"""
    entries: list[dict] = []
    seen: set[str] = set()

    for item in result["attributions"]:
        name = item["feature"]
        if name in seen:
            continue
        stats = model.baseline.get(name)
        if not stats:
            continue
        value = values.get(name, 0.0)
        median = stats.get("median", 0.0)
        p95 = stats.get("p95", 0.0)
        ratio = value / median if abs(median) > 1e-9 else None
        if ratio is None:
            reason = "正常基线与当前值同为零，比值不可用"
        elif ratio >= 1.0:
            reason = f"为正常基线中位数的 {ratio:.2f} 倍（正常 p95={p95:.3g}）"
        else:
            reason = f"为正常基线中位数的 {ratio:.2f} 倍（低于基线，说明该通道未被激活）"
        entries.append(
            {
                "feature": name,
                "value": round(float(value), 6),
                "baseline": round(float(median), 6),
                "ratio": round(float(ratio), 4) if ratio is not None else None,
                "reason": reason,
                "direction": "up" if ratio is not None and ratio >= 1.0 else "down",
            }
        )
        seen.add(name)
        if len(entries) >= maximum:
            return entries

    # 规程限值类证据（KB-03）：振动与轴承温度是现场最认可的判据
    for name, key, label in (
        ("最大振动(mm/s)", "振动报警", "振动报警限值"),
        ("最大振动(mm/s)", "振动危险", "振动危险限值"),
        ("驱动端轴承温度(°C)", "轴承温度报警", "轴承温度报警限值"),
        ("驱动端轴承温度(°C)", "轴承温度危险", "轴承温度危险限值"),
    ):
        if name in seen:
            continue
        limit = kb.limits.get(key)
        value = values.get(name)
        if limit is None or value is None or value < limit:
            continue
        entries.append(
            {
                "feature": name,
                "value": round(float(value), 6),
                "baseline": round(float(limit), 6),
                "ratio": round(float(value) / limit, 4) if limit else None,
                "reason": f"超过{label} {limit:g}（规程 KB-03）",
                "direction": "up",
            }
        )
        seen.add(name)
        if len(entries) >= maximum:
            break

    # 兜底：证据必须至少 minimum 条，否则用幅值类特征与中位数比较补齐
    if len(entries) < minimum:
        for name in ("振动均方根", "包络谱峰值(g)", "驱动端轴承温度(°C)", "1X转频幅值(mm/s)"):
            if len(entries) >= minimum or name in seen:
                continue
            stats = model.baseline.get(name)
            if not stats:
                continue
            value = values.get(name, 0.0)
            median = stats.get("median", 0.0)
            entries.append(
                {
                    "feature": name,
                    "value": round(float(value), 6),
                    "baseline": round(float(median), 6),
                    "ratio": round(float(value) / median, 4) if abs(median) > 1e-9 else None,
                    "reason": "补齐基线对比证据（判定依据见 shap_top3）",
                    "direction": "up" if value >= median else "down",
                }
            )
            seen.add(name)

    return entries


def _root_evidence(result: dict, evidence: list[dict], kb: KnowledgeBase, cause: str) -> list[dict]:
    """根因证据 = 支撑该类故障的机理说明 + 前 3 条数值证据。"""
    rows = []
    for item in evidence[:3]:
        rows.append(
            {
                "feature": item["feature"],
                "value": item["value"],
                "baseline": item["baseline"],
                "reason": item["reason"],
            }
        )
    rows.append(
        {
            "feature": "故障机理",
            "value": result["fault_type"],
            "baseline": None,
            "reason": kb.mechanism(result["fault_type"]),
        }
    )
    return rows


def summary_from_predictions(predictions: list[dict]) -> dict:
    """批量诊断的轻量汇总（供 F-10 报告使用）。"""
    total = len(predictions)
    faults = sum(1 for p in predictions if p["is_fault"])
    by_type: dict[str, int] = {}
    by_risk: dict[str, int] = {}
    by_priority: dict[str, int] = {}
    for item in predictions:
        by_type[item["fault_type"]] = by_type.get(item["fault_type"], 0) + 1
        by_risk[item["risk_level"]] = by_risk.get(item["risk_level"], 0) + 1
        by_priority[item["priority"]] = by_priority.get(item["priority"], 0) + 1
    top_risk = sorted(
        (p for p in predictions if p["is_fault"]),
        key=lambda p: (-p["severity"], -p["fault_prob"]),
    )[:10]
    return {
        "total": total,
        "faults": faults,
        "normal": total - faults,
        "fault_rate": round(faults / total, 4) if total else None,
        "by_fault_type": dict(sorted(by_type.items(), key=lambda kv: -kv[1])),
        "by_risk_level": by_risk,
        "by_priority": by_priority,
        "top_risk_records": [
            {
                "record_id": p["record_id"],
                "device_type": p["device_type"],
                "fault_type": p["fault_type"],
                "severity": p["severity"],
                "risk_level": p["risk_level"],
                "priority": p["priority"],
                "root_cause": p["root_causes"][0]["cause"] if p["root_causes"] else None,
            }
            for p in top_risk
        ],
    }


__all__ = ["diagnose", "summary_from_predictions"]
