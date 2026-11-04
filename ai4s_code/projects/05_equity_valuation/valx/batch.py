# -*- coding: utf-8 -*-
"""F-11 批量估值：线程池 + 单标的失败隔离 + 汇总表。

单个标的抛异常不影响其余标的；超时/解析失败都写入汇总表的 error 字段，
并保留 traceback 摘要供人工复核，不把失败标的混入成功统计。
"""
import json
import os
import time
import traceback
from concurrent.futures import ThreadPoolExecutor, as_completed

import config
from valx import ingest, pipeline


def _one(tf, out_dir, write_files):
    t0 = time.time()
    try:
        res = pipeline.analyze(tf, out_dir=out_dir, write_files=write_files)
        return {
            "target_id": tf.target_id,
            "status": "ok",
            "elapsed_sec": round(time.time() - t0, 3),
            "comparable_count": len((res.get("comparables") or {}).get("included") or []),
            "valuation_mid": (res.get("valuation") or {}).get("valuation", {}).get("mid"),
            "conclusion": (res.get("valuation") or {}).get("conclusion", {}).get("status"),
            "check_summary": (res.get("checks") or {}).get("summary"),
            "issue_count": len(res.get("issues") or []),
            "coverage": (res.get("audit") or {}).get("coverage"),
        }
    except Exception as exc:  # noqa: BLE001
        return {
            "target_id": tf.target_id,
            "status": "failed",
            "elapsed_sec": round(time.time() - t0, 3),
            "error": "%s: %s" % (type(exc).__name__, exc),
            "traceback": traceback.format_exc(limit=4),
        }


def run_batch(data_root=None, out_dir=None, workers=None, write_files=True, targets=None):
    """批量估值；返回汇总 dict 并落盘 batch_summary.json。"""
    t0 = time.time()
    out_dir = out_dir or config.OUT_DIR
    targets = targets or ingest.discover(data_root)
    workers = workers or config.BATCH_WORKERS
    rows = []
    with ThreadPoolExecutor(max_workers=workers) as pool:
        futs = {pool.submit(_one, tf, out_dir, write_files): tf for tf in targets}
        for fut in as_completed(futs):
            rows.append(fut.result())
    rows.sort(key=lambda r: r["target_id"])
    ok = [r for r in rows if r["status"] == "ok"]
    failed = [r for r in rows if r["status"] == "failed"]
    summary = {
        "generated_at": time.strftime("%Y-%m-%d %H:%M:%S"),
        "data_root": data_root or config.DATA_ROOT,
        "targets": len(targets),
        "ok": len(ok),
        "failed": len(failed),
        "success_rate": round(len(ok) / len(targets), 4) if targets else None,
        "elapsed_sec": round(time.time() - t0, 3),
        "workers": workers,
        "rows": rows,
    }
    os.makedirs(out_dir, exist_ok=True)
    path = os.path.join(out_dir, "batch_summary.json")
    with open(path, "w", encoding="utf-8") as f:
        json.dump(summary, f, ensure_ascii=False, indent=2)
    summary["summary_path"] = path
    return summary
