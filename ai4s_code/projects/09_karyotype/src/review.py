# -*- coding: utf-8 -*-
"""F-10 人工复核与回写（审计日志，JSON 持久化）。

所有修改写审计日志（谁、何时、原值、新值），复核结果进入“高置信训练集”。
"""
from __future__ import annotations

import json
import os
import time
from pathlib import Path

_AUDIT_FILE = "review_audit.json"


def _audit_path(out_dir) -> Path:
    return Path(out_dir) / _AUDIT_FILE


def load_audit(out_dir) -> list[dict]:
    p = _audit_path(out_dir)
    if not p.exists():
        return []
    return json.loads(p.read_text(encoding="utf-8"))


def record_review(out_dir, slide_id: str, operator: str,
                  instance_id: str, action: str, old_value, new_value) -> dict:
    """记录一条复核操作。action: confirm / relabel / delete / add。"""
    entry = {"ts": time.time(), "slide_id": slide_id, "operator": operator,
             "instance_id": instance_id, "action": action,
             "old": old_value, "new": new_value}
    audit = load_audit(out_dir)
    audit.append(entry)
    _audit_path(out_dir).parent.mkdir(parents=True, exist_ok=True)
    _audit_path(out_dir).write_text(json.dumps(audit, ensure_ascii=False, indent=2),
                                    encoding="utf-8")
    return entry


def apply_reviews(result: dict, out_dir, slide_id: str) -> dict:
    """将该 slide 的复核修改应用到推理结果，返回更新后的结果。"""
    audit = load_audit(out_dir)
    relevant = [e for e in audit if e["slide_id"] == slide_id]
    if not relevant:
        return result
    by_id = {inst["instance_id"]: inst for inst in result.get("instances", [])}
    for e in relevant:
        iid = e["instance_id"]
        if e["action"] == "delete":
            by_id.pop(iid, None)
        elif e["action"] == "relabel" and iid in by_id:
            by_id[iid]["abnormal"] = e["new"]
        elif e["action"] == "add":
            by_id[iid] = e["new"]
    result["instances"] = list(by_id.values())
    result["reviewed"] = True
    return result
