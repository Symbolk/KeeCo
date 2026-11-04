"""设备级模型：把 5 个判定任务打包成一个可序列化的对象。

每类设备独立训练（开发文档 F-05：分设备建模），模型文件为单个 JSON，
不含任何 pickle，加载时不执行代码，适合离线与审计场景。
"""

from __future__ import annotations

import json
from dataclasses import dataclass, field
from pathlib import Path

from .config import (
    MODEL_VERSION,
    NORMAL_LABEL,
    SEVERITY_TO_RISK,
    SEVERITY_LEVELS,
    RISK_LEVELS,
)
from .features import build_vector, feature_names
from .naive_bayes import GaussianNB, apply_thresholds

#: 二分类损伤模型的类别名
_NORMAL_KEY = "__NORMAL__"
_FAULT_KEY = "__FAULT__"


@dataclass
class DeviceModel:
    device: str
    rated_speed: float
    detect_threshold: float
    type_model: GaussianNB
    damage_model: GaussianNB
    severity_cuts: list[float]
    state_cuts: list[float]
    severity_cuts_by_type: dict[str, list[float]] = field(default_factory=dict)
    state_cuts_by_type: dict[str, list[float]] = field(default_factory=dict)
    root_model: GaussianNB | None = None
    location_model: GaussianNB | None = None
    root_priors_by_type: dict[str, dict[str, float]] = field(default_factory=dict)
    location_priors_by_type: dict[str, dict[str, float]] = field(default_factory=dict)
    baseline: dict[str, dict[str, float]] = field(default_factory=dict)
    version: str = MODEL_VERSION

    # ---------------------------------------------------------------- 推理

    def damage_score(self, vector: list[float]) -> float:
        """对数似然比，越大越异常；用于严重度分级的连续尺度。"""
        totals = self.damage_model.log_joint(vector)
        index = {name: i for i, name in enumerate(self.damage_model.classes)}
        return totals[index[_FAULT_KEY]] - totals[index[_NORMAL_KEY]]

    def predict(self, raw: dict[str, float | None]) -> dict:
        vector = build_vector(raw, self.rated_speed)

        fault_prob = self.damage_model.posterior(vector).get(_FAULT_KEY, 0.0)
        is_fault = fault_prob >= self.detect_threshold
        score = self.damage_score(vector)

        if is_fault:
            type_probs = self._type_posterior(vector)
            fault_type = max(type_probs, key=lambda name: type_probs[name])
            # 不同故障类型的振量级差很多（转子不平衡的 1X 远大于润滑故障的宽频抬升），
            # 严重度必须按预测类型取各自的切分点，否则高严重度会被系统性低估。
            cuts = self.severity_cuts_by_type.get(fault_type, self.severity_cuts)
            state_cuts = self.state_cuts_by_type.get(fault_type, self.state_cuts)
            # 判为故障时严重度至少为 2，避免出现“有故障但风险=正常”的自相矛盾输出
            severity = max(2, int(apply_thresholds(score, cuts)) + 1)
        else:
            type_probs = {NORMAL_LABEL: 1.0}
            fault_type = NORMAL_LABEL
            severity = 1
            state_cuts = self.state_cuts

        severity = min(max(severity, 1), 5)
        risk = SEVERITY_TO_RISK[severity]
        state_level = int(apply_thresholds(score, state_cuts))
        state_level = min(max(state_level, 0), len(RISK_LEVELS) - 1)

        root_causes: list[tuple[str, float]] = []
        location, location_confidence = "-", 0.0
        if is_fault and severity >= 2:
            root_causes = self._root_candidates(vector, fault_type)
            location, location_confidence = self._location(vector, fault_type)

        return {
            "is_fault": bool(is_fault),
            "fault_type": fault_type,
            "fault_prob": round(float(fault_prob), 4),
            "type_probabilities": {name: round(v, 4) for name, v in type_probs.items()},
            "severity": severity,
            "risk_level": risk,
            "device_state_predicted": RISK_LEVELS[state_level],
            "damage_score": round(float(score), 4),
            "location": location,
            "location_confidence": round(location_confidence, 4),
            "root_causes": [
                {"cause": name, "confidence": round(conf, 4)} for name, conf in root_causes
            ],
            "attributions": self._attributions(vector, fault_type if is_fault else NORMAL_LABEL),
            "model_version": self.version,
        }

    def _type_posterior(self, vector: list[float]) -> dict[str, float]:
        probs = self.type_model.posterior(vector)
        # 已判为故障时，不再把“正常”作为类型候选，避免自相矛盾的输出
        fault_probs = {k: v for k, v in probs.items() if k != NORMAL_LABEL}
        if not fault_probs:
            return probs
        total = sum(fault_probs.values())
        if total <= 0:
            return {k: 1.0 / len(fault_probs) for k in fault_probs}
        return {k: v / total for k, v in fault_probs.items()}

    def _root_candidates(self, vector: list[float], fault_type: str) -> list[tuple[str, float]]:
        if self.root_model is None:
            return []
        allowed = self.root_priors_by_type.get(fault_type, {})
        if not allowed:
            allowed = self.root_priors_by_type.get("*", {})
        probs = self.root_model.masked_posterior(vector, allowed) if allowed else {}
        return sorted(probs.items(), key=lambda item: item[1], reverse=True)[:3]

    def _location(self, vector: list[float], fault_type: str) -> tuple[str, float]:
        if self.location_model is None:
            return "-", 0.0
        allowed = self.location_priors_by_type.get(fault_type, {})
        if not allowed:
            return "-", 0.0
        probs = self.location_model.masked_posterior(vector, allowed)
        if not probs:
            return "-", 0.0
        name, confidence = max(probs.items(), key=lambda item: item[1])
        return name, confidence

    def _attributions(self, vector: list[float], label: str) -> list[dict]:
        """相对其他类别的贡献边际，取前 3 个支持该判定的特征。"""
        totals, contributions = self.type_model.log_joint_with_contributions(vector)
        index = {name: i for i, name in enumerate(self.type_model.classes)}
        position = index.get(label, 0 if self.type_model.classes else None)
        if position is None:
            return []
        own = contributions[position]
        others = contributions[: position] + contributions[position + 1:]
        names = feature_names()
        ranked: list[tuple[float, int]] = []
        for feature_index, value in own.items():
            rivals = [contrib[feature_index] for contrib in others] or [0.0]
            rival_mean = sum(rivals) / len(rivals)
            ranked.append((value - rival_mean, feature_index))
        ranked.sort(reverse=True)
        out = []
        for margin, feature_index in ranked[:3]:
            out.append(
                {
                    "feature": names[feature_index],
                    "contribution": round(float(margin), 4),
                    "method": "additive_logit_decomposition",
                }
            )
        return out

    # ---------------------------------------------------------------- 序列化

    def to_dict(self) -> dict:
        n_features = len(feature_names())
        return {
            "version": self.version,
            "device": self.device,
            "rated_speed": self.rated_speed,
            "detect_threshold": self.detect_threshold,
            "features": list(feature_names()),
            "type_model": self.type_model.to_dict(n_features),
            "damage_model": self.damage_model.to_dict(n_features),
            "severity_cuts": self.severity_cuts,
            "state_cuts": self.state_cuts,
            "severity_cuts_by_type": self.severity_cuts_by_type,
            "state_cuts_by_type": self.state_cuts_by_type,
            "root_model": self.root_model.to_dict(n_features) if self.root_model else None,
            "location_model": self.location_model.to_dict(n_features) if self.location_model else None,
            "root_priors_by_type": self.root_priors_by_type,
            "location_priors_by_type": self.location_priors_by_type,
            "baseline": self.baseline,
        }

    @classmethod
    def from_dict(cls, payload: dict) -> "DeviceModel":
        stored = payload.get("features", [])
        if list(stored) != list(feature_names()):
            raise ValueError(
                f"特征清单不一致：模型 {len(stored)} 项，当前代码 {len(feature_names())} 项"
            )
        return cls(
            device=payload["device"],
            rated_speed=float(payload["rated_speed"]),
            detect_threshold=float(payload["detect_threshold"]),
            type_model=GaussianNB.from_dict(payload["type_model"]),
            damage_model=GaussianNB.from_dict(payload["damage_model"]),
            severity_cuts=[float(v) for v in payload["severity_cuts"]],
            state_cuts=[float(v) for v in payload["state_cuts"]],
            severity_cuts_by_type={
                name: [float(v) for v in cuts]
                for name, cuts in (payload.get("severity_cuts_by_type") or {}).items()
            },
            state_cuts_by_type={
                name: [float(v) for v in cuts]
                for name, cuts in (payload.get("state_cuts_by_type") or {}).items()
            },
            root_model=GaussianNB.from_dict(payload["root_model"]) if payload.get("root_model") else None,
            location_model=GaussianNB.from_dict(payload["location_model"]) if payload.get("location_model") else None,
            root_priors_by_type=payload.get("root_priors_by_type", {}),
            location_priors_by_type=payload.get("location_priors_by_type", {}),
            baseline=payload.get("baseline", {}),
            version=payload.get("version", MODEL_VERSION),
        )


def save_model(model: DeviceModel, directory: str | Path) -> Path:
    directory = Path(directory)
    directory.mkdir(parents=True, exist_ok=True)
    path = directory / f"{model.device}.json"
    path.write_text(
        json.dumps(model.to_dict(), ensure_ascii=False, indent=1, sort_keys=True),
        encoding="utf-8",
    )
    return path


def load_model(device: str, directory: str | Path) -> DeviceModel:
    path = Path(directory) / f"{device}.json"
    if not path.exists():
        raise FileNotFoundError(f"缺少设备模型：{path}")
    return DeviceModel.from_dict(json.loads(path.read_text(encoding="utf-8")))


def load_all(directory: str | Path) -> dict[str, DeviceModel]:
    directory = Path(directory)
    if not directory.exists():
        raise FileNotFoundError(f"模型目录不存在：{directory}")
    models: dict[str, DeviceModel] = {}
    for path in sorted(directory.glob("*.json")):
        if path.name == "manifest.json":
            continue
        payload = json.loads(path.read_text(encoding="utf-8"))
        model = DeviceModel.from_dict(payload)
        models[model.device] = model
    return models


__all__ = [
    "DeviceModel",
    "save_model",
    "load_model",
    "load_all",
    "SEVERITY_LEVELS",
    "_NORMAL_KEY",
    "_FAULT_KEY",
]
