# -*- coding: utf-8 -*-
"""F-12 审计：所有进入底稿的数字登记来源（file/sheet/cell）与计算链路。"""
import hashlib
import json
import os


class SourceRegistry(object):
    def __init__(self, target_id):
        self.target_id = target_id
        self.items = {}     # key -> dict
        self.derived = {}   # key -> {"formula":..., "inputs":[...]}
        self.issues = []

    def put(self, key, value, file=None, sheet=None, cell=None, note=""):
        self.items[key] = {
            "key": key,
            "value": value,
            "file": file,
            "sheet": sheet,
            "cell": cell,
            "note": note,
            "hash": _hash(value) if isinstance(value, (int, float, str)) else None,
        }
        if value is not None and not (file and sheet and cell):
            self.issues.append({"key": key, "issue": "缺少原始位置"})
        return key

    def calced(self, key, value, formula, inputs):
        self.items[key] = {
            "key": key, "value": value, "file": None, "sheet": None, "cell": None,
            "note": "计算值", "formula": formula, "inputs": list(inputs),
            "hash": _hash(value) if isinstance(value, (int, float, str)) else None,
        }
        return key

    def coverage(self):
        values = [k for k, v in self.items.items() if v.get("value") is not None]
        traced = [k for k in values if self.items[k].get("file") or self.items[k].get("formula")]
        return (len(traced) / len(values)) if values else 1.0

    def to_dict(self):
        return {
            "target_id": self.target_id,
            "coverage": round(self.coverage(), 4),
            "count": len(self.items),
            "items": list(self.items.values()),
            "issues": self.issues,
        }

    def save(self, path):
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "w", encoding="utf-8") as f:
            json.dump(self.to_dict(), f, ensure_ascii=False, indent=2)
        return path


def _hash(value):
    return hashlib.md5(str(value).encode("utf-8")).hexdigest()[:12]


def walk_formula_deps(registry, key, seen=None):
    """回溯某数字的全部上游输入，供“点开来源”使用。"""
    seen = seen if seen is not None else set()
    if key in seen:
        return []
    seen.add(key)
    item = registry.items.get(key) or {}
    out = []
    for src in item.get("inputs", []):
        out.append(src)
        out.extend(walk_formula_deps(registry, src, seen))
    return out
