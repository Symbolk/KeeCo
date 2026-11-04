# -*- coding: utf-8 -*-
"""F-01~F-09 全链路编排。"""
from __future__ import annotations

import json
import os
from pathlib import Path

from . import anomaly, count, crop, karyotype, preprocess, render, segment
from .imageio import load_image


def analyze_slide(slide_path, out_dir, expected_count: int = 40) -> dict:
    """单张切片全链路分析，返回结果字典。"""
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    slide_id = Path(slide_path).stem

    # F-01 接入
    img = load_image(slide_path)
    metadata = {"slide_id": slide_id, "format": Path(slide_path).suffix,
                "width": img.width, "height": img.height,
                "pixels": img.width * img.height}

    # F-02 质量筛选
    qual = preprocess.quality_score(img)

    if not qual["passed"]:
        return {"slide_id": slide_id, "metadata": metadata, "quality": qual,
                "summary": {"chromosome_count": 0, "expected": expected_count,
                            "abnormal_count": 0, "suspicious_count": 0},
                "instances": [], "rendered": {},
                "audit": {"model_version": "", "rule_version": "",
                          "reviewed": False},
                "rejected": True}

    # F-03/F-04 检测与分割
    gray = preprocess.to_grayscale(img)
    thresh = preprocess.otsu_threshold(gray)
    mask = preprocess.binary_mask(gray, thresh)
    import config
    instances = segment.detect_instances(
        mask, img.width, img.height,
        min_area=config.MIN_CHROMOSOME_AREA,
        max_area=config.MAX_CHROMOSOME_AREA,
        split_overlap=config.SPLIT_OVERLAP)

    # F-05 裁剪
    crops_dir = out_dir / f"{slide_id}_crops"
    crop_paths = crop.crop_all(img, instances, crops_dir,
                               pad_ratio=config.CROP_PAD_RATIO,
                               size=config.CROP_SIZE)

    # F-06 分组配对
    groups = karyotype.group_and_pair(instances)
    group_map = {g["instance_id"]: g for g in groups}

    # F-07 异常识别
    anom = anomaly.detect_anomalies(instances, img.width, img.height,
                                    expected_count=expected_count)
    anom_map = {r["instance_id"]: r for r in anom["per_instance"]}

    # F-08 计数
    summary = count.count_summary(anom)

    # 组装实例
    inst_list = []
    for inst in instances:
        g = group_map.get(inst.instance_id, {})
        a = anom_map.get(inst.instance_id, {})
        inst_list.append({
            "instance_id": inst.instance_id,
            "bbox": list(inst.bbox),
            "centroid": [round(inst.centroid[0], 1), round(inst.centroid[1], 1)],
            "area": inst.area,
            "length": round(inst.length, 1),
            "group": g.get("group", "?"),
            "pair_id": g.get("pair_id", "?"),
            "abnormal": {"flag": a.get("flag", False), "type": a.get("type", "normal"),
                         "confidence": a.get("confidence", 0.0),
                         "review": a.get("review", "not_required")},
        })

    # F-09 渲染
    overlay_path = out_dir / f"{slide_id}_overlay.png"
    render.render_overlay(img, instances, anom, overlay_path)

    result = {
        "slide_id": slide_id,
        "metadata": metadata,
        "quality": qual,
        "summary": summary,
        "instances": inst_list,
        "rendered": {"overlay_png": str(overlay_path),
                     "crops_dir": str(crops_dir)},
        "audit": {"model_version": getattr(config, "MODEL_VERSION", ""),
                  "rule_version": getattr(config, "RULE_VERSION", ""),
                  "operator": None, "reviewed": False},
    }
    return result
