# -*- coding: utf-8 -*-
"""F-12 批量处理：目录遍历，单例失败隔离，汇总报告。"""
from __future__ import annotations

import json
from pathlib import Path


def process_directory(input_dir, analyze_fn, out_dir) -> dict:
    """批量处理目录下所有支持的图像。失败隔离，不阻塞其他。"""
    input_dir = Path(input_dir)
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    results = []
    failures = []
    exts = (".png", ".bmp", ".jpg", ".jpeg", ".tif", ".tiff")
    files = [p for p in sorted(input_dir.iterdir()) if p.suffix.lower() in exts]
    for f in files:
        try:
            res = analyze_fn(str(f))
            results.append({"slide": f.name, "status": "ok", "result": res})
        except Exception as e:
            failures.append({"slide": f.name, "error": f"{type(e).__name__}: {e}"})
    report = {"total": len(files), "success": len(results),
              "failed": len(failures), "failures": failures,
              "slides": [r["slide"] for r in results]}
    (out_dir / "batch_report.json").write_text(
        json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    return report
