"""F-11 评估指标：样本外（交叉验证）口径。

指标与开发文档验收项一一对应：

===============  ==================================================
normal_fp_rate   正常样本被判为故障的比例（要求 ≤10%）
type_macro_f1    故障类型宏平均 F1（每设备单独算再取均值）
severity_mae     严重度平均绝对误差（1~5 有序）
risk_agreement   风险等级与标签“设备状态”的一致率
root_top3        根因 Top-3 命中率（要求 ≥75%）
location_accuracy 部位预测准确率（部分设备部位本身不可辨，如实报告）
evidence_completeness 故障输出中证据齐备（≥3 条）的比例
===============  ==================================================
"""

from __future__ import annotations

from collections import Counter, defaultdict

from .config import NORMAL_LABEL, NO_LOCATION


def _ratio(numerator: int, denominator: int) -> float | None:
    return numerator / denominator if denominator else None


def evaluate(predictions: list[tuple[object, dict]], root_k: int = 3) -> dict:
    """``predictions`` 为 ``[(record, prediction), ...]``，record 需带 labels。"""
    if not predictions:
        return {"counts": {}, "metrics": {}, "per_device": {}}

    tp = fp = fn = tn = 0
    normal_total = normal_flagged = 0
    severity_abs_error = 0.0
    severity_exact = severity_within_one = severity_total = 0
    risk_hits = risk_total = 0
    root_hits = root_total = 0
    location_hits = location_total = 0
    evidence_ok = evidence_total = 0

    per_device_truth: dict[str, list[str]] = defaultdict(list)
    per_device_pred: dict[str, list[str]] = defaultdict(list)
    per_device_counts: dict[str, Counter] = defaultdict(Counter)
    per_device_errors: dict[str, Counter] = defaultdict(Counter)

    for record, prediction in predictions:
        device = getattr(record, "device", "")
        truth_fault = not record.is_normal
        pred_fault = bool(prediction.get("is_fault"))
        truth_type = record.labels.get("故障类型", NORMAL_LABEL)
        pred_type = prediction.get("fault_type", NORMAL_LABEL)

        per_device_truth[device].append(truth_type)
        per_device_pred[device].append(pred_type)
        per_device_counts[device]["n"] += 1

        if truth_fault and pred_fault:
            tp += 1
        elif truth_fault and not pred_fault:
            fn += 1
            per_device_counts[device]["miss"] += 1
        elif not truth_fault and pred_fault:
            fp += 1
            per_device_counts[device]["false_alarm"] += 1
        else:
            tn += 1

        if not truth_fault:
            normal_total += 1
            normal_flagged += int(pred_fault)

        truth_severity = record.severity or 1
        pred_severity = int(prediction.get("severity", 1))
        severity_abs_error += abs(truth_severity - pred_severity)
        severity_total += 1
        severity_exact += int(truth_severity == pred_severity)
        severity_within_one += int(abs(truth_severity - pred_severity) <= 1)

        truth_state = record.labels.get("设备状态", "正常")
        risk_total += 1
        risk_hits += int(prediction.get("risk_level") == truth_state)
        if prediction.get("risk_level") != truth_state:
            per_device_errors[device][f"{truth_state}->{prediction.get('risk_level')}"] += 1

        if truth_fault:
            truth_root = record.root_cause
            predicted = [item["cause"] for item in prediction.get("root_causes", [])][:root_k]
            if truth_root:
                root_total += 1
                root_hits += int(truth_root in predicted)
            truth_location = record.location
            if truth_location and truth_location != NO_LOCATION:
                location_total += 1
                location_hits += int(prediction.get("location") == truth_location)

            if "evidence" in prediction:
                evidence_total += 1
                evidence_ok += int(len(prediction.get("evidence", [])) >= 3)

    def macro_f1(truth: list[str], pred: list[str], device: str) -> float | None:
        labels = sorted(set(truth) | set(pred))
        if not labels:
            return None
        scores = []
        for label in labels:
            tp_l = sum(1 for t, p in zip(truth, pred) if t == label and p == label)
            fp_l = sum(1 for t, p in zip(truth, pred) if t != label and p == label)
            fn_l = sum(1 for t, p in zip(truth, pred) if t == label and p != label)
            precision = _ratio(tp_l, tp_l + fp_l)
            recall = _ratio(tp_l, tp_l + fn_l)
            if precision is None or recall is None or precision + recall == 0:
                scores.append(0.0)
            else:
                scores.append(2 * precision * recall / (precision + recall))
        return sum(scores) / len(scores)

    per_device: dict[str, dict] = {}
    device_f1: list[float] = []
    for device in sorted(per_device_truth):
        truth = per_device_truth[device]
        pred = per_device_pred[device]
        f1 = macro_f1(truth, pred, device)
        counts = per_device_counts[device]
        per_device[device] = {
            "n": counts["n"],
            "missed_faults": counts["miss"],
            "false_alarms": counts["false_alarm"],
            "type_macro_f1": round(f1, 4) if f1 is not None else None,
            "top_confusions": dict(per_device_errors[device].most_common(5)),
        }
        if f1 is not None:
            device_f1.append(f1)

    precision = _ratio(tp, tp + fp)
    recall = _ratio(tp, tp + fn)
    f1_overall = (
        2 * precision * recall / (precision + recall)
        if precision is not None and recall is not None and precision + recall
        else None
    )

    metrics = {
        "detection_precision": _round(precision),
        "detection_recall": _round(recall),
        "detection_f1": _round(f1_overall),
        "normal_false_positive_rate": _round(_ratio(normal_flagged, normal_total)),
        "type_macro_f1": _round(sum(device_f1) / len(device_f1) if device_f1 else None),
        "severity_mae": _round(severity_abs_error / severity_total if severity_total else None),
        "severity_exact_accuracy": _round(_ratio(severity_exact, severity_total)),
        "severity_within_one": _round(_ratio(severity_within_one, severity_total)),
        "risk_agreement": _round(_ratio(risk_hits, risk_total)),
        "root_cause_top3_hit_rate": _round(_ratio(root_hits, root_total)),
        "location_accuracy": _round(_ratio(location_hits, location_total)),
        "evidence_completeness": _round(_ratio(evidence_ok, evidence_total)),
    }
    counts = {
        "predictions": len(predictions),
        "true_faults": tp + fn,
        "predicted_faults": tp + fp,
        "tp": tp,
        "fp": fp,
        "fn": fn,
        "tn": tn,
        "normal_samples": normal_total,
        "root_cause_samples": root_total,
        "location_samples": location_total,
    }
    return {"counts": counts, "metrics": metrics, "per_device": per_device}


def acceptance_checks(metrics: dict, acceptance: dict, require_evidence: bool = True) -> dict:
    """把指标对照验收门槛，输出 PASS/FAIL。

    ``require_evidence=False`` 用于训练阶段：此时只评估模型本身，
    证据完备率由端到端诊断（``diagnose.py --eval``）单独核验。
    """
    root = metrics.get("root_cause_top3_hit_rate")
    fp = metrics.get("normal_false_positive_rate")
    f1 = metrics.get("type_macro_f1")
    mae = metrics.get("severity_mae")
    completeness = metrics.get("evidence_completeness")
    checks = {
        "normal_false_positive_le_10pct": bool(fp is not None and fp <= acceptance["normal_false_positive_rate_max"]),
        "type_macro_f1_ge_0_70": bool(f1 is not None and f1 >= acceptance["type_macro_f1_min"]),
        "root_cause_top3_ge_0_75": bool(root is not None and root >= acceptance["root_cause_top3_min"]),
        "severity_mae_le_0_60": bool(mae is not None and mae <= acceptance["severity_mae_max"]),
    }
    if require_evidence:
        checks["evidence_completeness_100pct"] = bool(
            completeness is not None and completeness >= acceptance["evidence_completeness_min"]
        )
    return checks


def _round(value: float | None) -> float | None:
    return round(value, 4) if value is not None else None


__all__ = ["evaluate", "acceptance_checks"]
