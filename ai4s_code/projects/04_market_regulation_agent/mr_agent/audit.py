"""F-08 审计留痕：每一步的输入/输出/耗时/截图/理由，可逐条回放。

审计是**追加写**的 JSONL：一行一步，进程崩溃也不丢已完成的步骤。
字段与开发文档 F-08 一致，另加 `round/status/error` 方便回放与控制台过滤。
"""

from __future__ import annotations

import json
import re
import time
from datetime import datetime
from pathlib import Path

from . import config

SECRET_KEYS = re.compile(r"(authorization|password|token|sign|ak)\b", re.I)


def _redact(obj, depth=0):
    if depth > 3:
        return "…"
    if isinstance(obj, dict):
        out = {}
        for k, v in obj.items():
            if SECRET_KEYS.search(str(k)):
                out[k] = "***"
            elif isinstance(v, str) and len(v) > 300:
                out[k] = v[:300] + "…"
            else:
                out[k] = _redact(v, depth + 1)
        return out
    if isinstance(obj, list):
        return [_redact(x, depth + 1) for x in obj[:20]]
    return obj


class Auditor:
    def __init__(self, task_id: str, dir_path: Path | str | None = None):
        self.task_id = task_id
        self.dir = Path(dir_path or config.AUDIT_DIR)
        self.dir.mkdir(parents=True, exist_ok=True)
        self.path = self.dir / f"{task_id}.jsonl"
        self.path.write_text("", encoding="utf-8")
        self.count = 0

    def record(self, tool: str, args: dict | None = None, result=None, duration_ms: int = 0,
               reason: str = "", screenshot: str = "", round_: int = 0,
               status: str = "ok", error: str = "") -> dict:
        self.count += 1
        item = {
            "step": self.count,
            "ts": datetime.now().strftime("%Y-%m-%d %H:%M:%S.%f")[:-3],
            "round": round_,
            "tool": tool,
            "args": _redact(args or {}),
            "result": _redact(result),
            "status": status,
            "duration_ms": int(duration_ms),
            "screenshot": screenshot,
            "reason": reason,
            "error": error,
        }
        with self.path.open("a", encoding="utf-8") as f:
            f.write(json.dumps(item, ensure_ascii=False) + "\n")
        return item

    def items(self) -> list[dict]:
        return load(self.task_id, self.dir)

    def verify(self) -> dict:
        rows = self.items()
        missing = [r["step"] for r in rows if "tool" not in r or "result" not in r]
        return {"steps": len(rows), "missing_fields": missing,
                "complete": not missing and len(rows) == self.count,
                "file": str(self.path)}


def load(task_id: str, dir_path: Path | str | None = None) -> list[dict]:
    p = Path(dir_path or config.AUDIT_DIR) / f"{task_id}.jsonl"
    if not p.exists():
        return []
    out = []
    for line in p.read_text(encoding="utf-8").splitlines():
        if line.strip():
            try:
                out.append(json.loads(line))
            except Exception:
                continue
    return out


def replay(task_id: str, dir_path: Path | str | None = None) -> dict:
    """回放：按步返回截图引用与请求/响应，前端直接渲染。"""
    rows = load(task_id, dir_path)
    return {
        "task_id": task_id,
        "steps": len(rows),
        "total_duration_ms": sum(int(r.get("duration_ms") or 0) for r in rows),
        "timeline": [{"step": r["step"], "round": r.get("round"), "tool": r.get("tool"),
                      "status": r.get("status"), "duration_ms": r.get("duration_ms"),
                      "screenshot": r.get("screenshot"), "reason": r.get("reason"),
                      "args": r.get("args"), "result": r.get("result")} for r in rows],
    }


def now_ms() -> int:
    return int(time.time() * 1000)
