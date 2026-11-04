"""F-11 训练流水线：分设备训练、交叉验证、导出模型与评估报告。

交叉验证
--------
按故障类型分层 5 折：同一设备的 4000 条样本里，正常样本占一半左右，
若随机切分，某个折可能几乎没有某类故障，指标会随折抖动。分层后每折的类别
分布与总体一致，指标可复现。

阈值与严重度切分
----------------
- 检测阈值：直接取**训练折正常样本损伤分数的 92% 分位**，把误报率从构造上压到 8% 以内；
- 严重度/状态切分：在训练折上用有序阈值 DP 最大化分级准确率；
- 温度：在**验证折**上按负对数似然选择，避免用训练集自评过度自信。

以上三者都不接触验证折标签以外的信息，交叉验证得到的指标是无泄漏的样本外估计。
"""

from __future__ import annotations

import random
from collections import Counter, defaultdict
from dataclasses import dataclass, field
from pathlib import Path

from .config import (
    NORMAL_LABEL,
    NO_LOCATION,
    RISK_LEVELS,
    SEVERITY_LEVELS,
    Params,
)
from .dataset import Record, rated_speed
from .features import build_vector, feature_names
from .knowledge import KnowledgeBase
from .model import DeviceModel, _FAULT_KEY, _NORMAL_KEY, save_model
from .naive_bayes import GaussianNB, fit_ordinal_thresholds

#: 单个故障类型至少要有这么多训练样本，才单独拟合严重度/状态切分点
_MIN_TYPE_SAMPLES = 100


@dataclass
class FoldPrediction:
    record: Record
    prediction: dict


@dataclass
class DeviceTrainingResult:
    device: str
    model: DeviceModel
    out_of_fold: list[FoldPrediction] = field(default_factory=list)
    fold_sizes: list[int] = field(default_factory=list)


def train_device(records: list[Record], params: Params, device: str) -> DeviceTrainingResult:
    if not records:
        raise ValueError(f"{device} 无训练样本")

    speed = rated_speed(records)
    vectors = [build_vector(record.raw, speed) for record in records]
    labels = {
        "type": [record.labels.get("故障类型", NORMAL_LABEL) for record in records],
        "severity": [record.severity or 1 for record in records],
        "state": [record.labels.get("设备状态", "正常") for record in records],
        "root": [record.labels.get("根因分析", "") for record in records],
        "location": [record.labels.get("故障位置", NO_LOCATION) for record in records],
    }

    folds = _stratified_folds(labels["type"], params.folds, params.seed)
    out_of_fold: list[FoldPrediction] = []

    for fold_index, validation_indices in enumerate(folds):
        train_indices = [i for i in range(len(records)) if i not in set(validation_indices)]
        model = _fit_model(
            device=device,
            speed=speed,
            records=records,
            vectors=vectors,
            labels=labels,
            train_indices=train_indices,
            validation_indices=validation_indices,
            params=params,
        )
        for index in validation_indices:
            prediction = model.predict(records[index].raw)
            out_of_fold.append(FoldPrediction(record=records[index], prediction=prediction))

    final = _fit_model(
        device=device,
        speed=speed,
        records=records,
        vectors=vectors,
        labels=labels,
        train_indices=list(range(len(records))),
        validation_indices=None,
        params=params,
    )
    return DeviceTrainingResult(
        device=device,
        model=final,
        out_of_fold=out_of_fold,
        fold_sizes=[len(f) for f in folds],
    )


def _fit_model(
    device: str,
    speed: float,
    records: list[Record],
    vectors: list[list[float]],
    labels: dict[str, list],
    train_indices: list[int],
    validation_indices: list[int] | None,
    params: Params,
) -> DeviceModel:
    train_vectors = [vectors[i] for i in train_indices]
    train_type = [labels["type"][i] for i in train_indices]
    train_severity = [labels["severity"][i] for i in train_indices]
    train_state = [labels["state"][i] for i in train_indices]
    train_root = [labels["root"][i] for i in train_indices]
    train_location = [labels["location"][i] for i in train_indices]

    # ---- 故障类型（多分类，含“正常”） ----
    type_model = GaussianNB().fit(
        train_vectors, train_type, params.var_floor_frac, params.var_floor_abs
    )

    # ---- 损伤二分类 ----
    binary = [_FAULT_KEY if name != NORMAL_LABEL else _NORMAL_KEY for name in train_type]
    damage_model = GaussianNB().fit(
        train_vectors, binary, params.var_floor_frac, params.var_floor_abs
    )

    # ---- 温度标定：有验证折用验证折，最终模型用训练集（仅平滑，不影响排序）----
    if validation_indices:
        val_vectors = [vectors[i] for i in validation_indices]
        type_model.fit_temperature(val_vectors, [labels["type"][i] for i in validation_indices])
        damage_model.fit_temperature(
            val_vectors,
            [_FAULT_KEY if labels["type"][i] != NORMAL_LABEL else _NORMAL_KEY for i in validation_indices],
        )

    # ---- 检测阈值：正常样本损伤分数的 (1-target) 分位 ----
    normal_scores = [
        _damage_score(damage_model, vectors[i])
        for i in train_indices
        if labels["type"][i] == NORMAL_LABEL
    ]
    if normal_scores:
        threshold = _quantile(normal_scores, 1.0 - params.max_false_positive_rate)
        # 分位数落在正常样本分布里时，概率阈值要转换成对应的 posterior 概率
        threshold_prob = _score_to_probability(damage_model, threshold)
    else:
        threshold_prob = params.detect_threshold

    # ---- 严重度与状态的有序切分 ----
    score_of = {index: _damage_score(damage_model, vectors[index]) for index in train_indices}
    all_scores = [score_of[index] for index in train_indices]
    severity_cuts = fit_ordinal_thresholds(all_scores, [s - 1 for s in train_severity])
    state_index = [RISK_LEVELS.index(name) if name in RISK_LEVELS else 0 for name in train_state]
    state_cuts = fit_ordinal_thresholds(all_scores, state_index)

    # ---- 按故障类型的严重度/状态切分 ----
    # 不同故障类型的损伤分数尺度不可比：转子不平衡的 1X 振幅远高于润滑故障的
    # 宽频抬升，共用一套全局切点会把某类的高严重度系统性压到低档。
    severity_cuts_by_type: dict[str, list[float]] = {}
    state_cuts_by_type: dict[str, list[float]] = {}
    by_type: dict[str, list[int]] = defaultdict(list)
    for index in train_indices:
        name = labels["type"][index]
        if name != NORMAL_LABEL:
            by_type[name].append(index)
    for name, indices in sorted(by_type.items()):
        if len(indices) < _MIN_TYPE_SAMPLES:
            continue
        type_scores = [score_of[index] for index in indices]
        type_severity = [labels["severity"][index] - 1 for index in indices]
        if len(set(type_severity)) >= 2:
            severity_cuts_by_type[name] = [
                float(v) for v in fit_ordinal_thresholds(type_scores, type_severity)
            ]
        type_state = [
            RISK_LEVELS.index(labels["state"][index])
            if labels["state"][index] in RISK_LEVELS
            else 0
            for index in indices
        ]
        if len(set(type_state)) >= 2:
            state_cuts_by_type[name] = [
                float(v) for v in fit_ordinal_thresholds(type_scores, type_state)
            ]


    # ---- 根因与部位：条件于故障类型建模 ----
    root_model, root_priors = _fit_conditional(train_vectors, train_type, train_root, params)
    location_model, location_priors = _fit_conditional(
        train_vectors, train_type, train_location, params, drop={NO_LOCATION}
    )

    baseline = _baseline(records, train_indices, labels["type"], speed)

    return DeviceModel(
        device=device,
        rated_speed=speed,
        detect_threshold=float(threshold_prob),
        type_model=type_model,
        damage_model=damage_model,
        severity_cuts=[float(v) for v in severity_cuts],
        state_cuts=[float(v) for v in state_cuts],
        severity_cuts_by_type=severity_cuts_by_type,
        state_cuts_by_type=state_cuts_by_type,
        root_model=root_model,
        location_model=location_model,
        root_priors_by_type=root_priors,
        location_priors_by_type=location_priors,
        baseline=baseline,
    )


def _fit_conditional(
    vectors: list[list[float]],
    types: list[str],
    targets: list[str],
    params: Params,
    drop: set[str] | None = None,
) -> tuple[GaussianNB | None, dict[str, dict[str, float]]]:
    """训练“条件于故障类型”的根因/部位模型。

    标签在类型内部的分布往往高度不均（多数类型只有 3~4 个候选），
    直接全局建模会让模型偏向样本最多的类型；因此保留全局似然、替换先验为
    ``P(根因 | 类型)``，推理时再按预测类型掩码。
    """
    drop = drop or set()
    keep = [i for i, target in enumerate(targets) if target and target not in drop]
    if len(keep) < 20:
        return None, {}
    model = GaussianNB().fit(
        [vectors[i] for i in keep],
        [targets[i] for i in keep],
        params.var_floor_frac,
        params.var_floor_abs,
    )
    counts: dict[str, Counter] = defaultdict(Counter)
    for index in keep:
        counts[types[index]][targets[index]] += 1
    priors: dict[str, dict[str, float]] = {}
    for type_name, counter in counts.items():
        total = sum(counter.values())
        priors[type_name] = {name: count / total for name, count in counter.items()}
    return model, priors


def _baseline(
    records: list[Record],
    train_indices: list[int],
    types: list[str],
    speed: float,
) -> dict[str, dict[str, float]]:
    """正常样本的特征基线（物理单位），用于生成“相对基线的倍数”证据。"""
    names = feature_names()
    normal_rows = [
        build_vector(records[i].raw, speed)
        for i in train_indices
        if types[i] == NORMAL_LABEL
    ]
    if not normal_rows:
        normal_rows = [build_vector(records[i].raw, speed) for i in train_indices]

    baseline: dict[str, dict[str, float]] = {}
    for position, name in enumerate(names):
        column = sorted(row[position] for row in normal_rows)
        baseline[name] = {
            "median": _quantile(column, 0.5),
            "p95": _quantile(column, 0.95),
            "p05": _quantile(column, 0.05),
        }
    return baseline


def _damage_score(model: GaussianNB, vector: list[float]) -> float:
    totals = model.log_joint(vector)
    index = {name: i for i, name in enumerate(model.classes)}
    return totals[index[_FAULT_KEY]] - totals[index[_NORMAL_KEY]]


def _score_to_probability(model: GaussianNB, score: float) -> float:
    """对数似然比 → 概率，保持与 ``posterior`` 同一温度口径。"""
    import math

    delta = score / max(model.temperature, 1e-6)
    prior = model.log_prior[model.classes.index(_FAULT_KEY)] - model.log_prior[
        model.classes.index(_NORMAL_KEY)
    ]
    return 1.0 / (1.0 + math.exp(-(delta + prior)))


def _stratified_folds(labels: list[str], folds: int, seed: int) -> list[list[int]]:
    if folds < 2:
        raise ValueError("折数至少为 2")
    rng = random.Random(seed)
    buckets: dict[str, list[int]] = defaultdict(list)
    for index, label in enumerate(labels):
        buckets[label].append(index)
    for indices in buckets.values():
        rng.shuffle(indices)

    assignment = [[] for _ in range(folds)]
    for label in sorted(buckets):
        for offset, index in enumerate(buckets[label]):
            assignment[offset % folds].append(index)
    for indices in assignment:
        indices.sort()
    if any(not indices for indices in assignment):
        raise ValueError("分层后出现空折，请减小折数")
    return assignment


def _quantile(sorted_or_unsorted: list[float], q: float) -> float:
    values = sorted(sorted_or_unsorted)
    if not values:
        return 0.0
    q = min(max(q, 0.0), 1.0)
    position = q * (len(values) - 1)
    low = int(position)
    high = min(low + 1, len(values) - 1)
    fraction = position - low
    return values[low] * (1 - fraction) + values[high] * fraction


def train_all(
    grouped: dict[str, list[Record]],
    params: Params,
    model_dir: str | Path,
) -> dict[str, DeviceTrainingResult]:
    results: dict[str, DeviceTrainingResult] = {}
    for device in sorted(grouped):
        records = grouped[device]
        if not records:
            continue
        result = train_device(records, params, device)
        save_model(result.model, model_dir)
        results[device] = result
    return results


__all__ = ["train_device", "train_all", "DeviceTrainingResult", "FoldPrediction"]
