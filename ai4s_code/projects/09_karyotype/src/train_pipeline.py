# -*- coding: utf-8 -*-
"""F-11 标注数据管理与训练流水线（零依赖，规则版）。

数据到位前：数据集版本登记、按切片分组的 train/val/test 划分逻辑（防同片泄漏）、
指标留档。不调用真实训练框架（无 torch/cv2 依赖），仅提供可复现的划分与登记接口。
"""
from __future__ import annotations

import hashlib
import json
import random
from pathlib import Path


def dataset_version(images: list[str]) -> str:
    """基于文件列表生成数据集版本哈希。"""
    h = hashlib.sha256()
    for s in sorted(images):
        h.update(s.encode())
    return "ds-" + h.hexdigest()[:12]


def split_by_slide(slides: list[str], train_ratio: float = 0.7,
                   val_ratio: float = 0.15, seed: int = 20261023) -> dict:
    """按切片分组划分（防同片泄漏）。返回 {train, val, test}。"""
    rng = random.Random(seed)
    items = list(slides)
    rng.shuffle(items)
    n = len(items)
    n_train = int(n * train_ratio)
    n_val = int(n * val_ratio)
    return {"train": items[:n_train],
            "val": items[n_train:n_train + n_val],
            "test": items[n_train + n_val:]}


def register_run(out_dir, model_version: str, rule_version: str,
                 dataset_ver: str, metrics: dict) -> str:
    """登记一次训练/评测运行，返回 run_id。"""
    import time
    run_id = f"run-{int(time.time())}"
    record = {"run_id": run_id, "model_version": model_version,
              "rule_version": rule_version, "dataset_version": dataset_ver,
              "metrics": metrics, "ts": time.time()}
    log_path = Path(out_dir) / "training_runs.json"
    runs = []
    if log_path.exists():
        runs = json.loads(log_path.read_text(encoding="utf-8"))
    runs.append(record)
    log_path.parent.mkdir(parents=True, exist_ok=True)
    log_path.write_text(json.dumps(runs, ensure_ascii=False, indent=2), encoding="utf-8")
    return run_id
