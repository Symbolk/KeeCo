# -*- coding: utf-8 -*-
"""HTTP 服务入口（仅标准库 http.server，零依赖）。

接口：
- POST /schedule            请求体 {dataset: {...}, events?: [...]} → 初始排产结果
- POST /replan              请求体 {dataset, plan, event} → 单事件重排结果
- GET  /plan/{plan_id}      取已生成的计划（plan-v1 或 plan-E01..E10）
- GET  /plan/{plan_id}/diff/{rev}  重排差异（rev 目前仅支持 1，对照 plan-v1）
- POST /verify              请求体 {dataset, schedule} → 独立校验违反列表
- GET  /explain/{plan_id}   取计划解释条目

用法：python serve.py [--port 8077]
"""
from __future__ import annotations

import json
import os
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import unquote, urlparse

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import config
from src.calendar import build_machine_calendars
from src.explainer import explain_replan
from src.metrics import build_warnings
from src.models import iso_to_min, min_to_iso, parse_dataset
from src.replanner import replan as do_replan
from src.solver import solve
from src.validator import validate_plan

_CACHE: dict[str, dict] = {}


def _plan_min(schedule: dict, horizon_start: str) -> dict[str, dict]:
    return {op_id: {"machine_id": p["machine_id"],
                    "start": iso_to_min(p["start"], horizon_start),
                    "end": iso_to_min(p["end"], horizon_start)}
            for op_id, p in schedule.items()}


def _plan_iso(plan: dict[str, dict], horizon_start: str) -> dict[str, dict]:
    return {op_id: {"machine_id": p["machine_id"],
                    "start": min_to_iso(p["start"], horizon_start),
                    "end": min_to_iso(p["end"], horizon_start)}
            for op_id, p in sorted(plan.items())}


def _summarize(plan: dict[str, dict], metrics: dict, ds, horizon_start: str) -> dict:
    return {
        "metrics": {k: v for k, v in metrics.items() if k != "order_completion"},
        "schedule": _plan_iso(plan, horizon_start),
    }


def handle_schedule(body: dict) -> dict:
    raw = body.get("dataset")
    if not isinstance(raw, dict):
        raise ValueError("请求体缺少 dataset 对象")
    dataset = parse_dataset(raw)
    cals = build_machine_calendars(dataset)
    res = solve(dataset, cals,
                guard_metrics=body.get("guard_metrics"))
    plan, metrics = res["plan"], res["metrics"]
    plan_id = body.get("plan_id") or "plan-api"
    warnings = build_warnings(dataset, plan, metrics)
    out = {
        "plan_id": plan_id,
        "dataset_id": dataset.dataset_id,
        "objective": res["objective"],
        "rule": res["rule"],
        **_summarize(plan, metrics, dataset, dataset.horizon_start),
        "warnings": warnings,
        "verification": {"violations": validate_plan(dataset, plan),
                         "rule_version": config.RULE_VERSION},
        "versions": {"rule_version": config.RULE_VERSION, "solver": config.SOLVER_NAME},
    }
    _CACHE[plan_id] = {"kind": "schedule", "dataset": raw, "plan": plan, "metrics": metrics,
                       "result": out}
    return out


def handle_replan(body: dict) -> dict:
    raw, plan_iso, event = body.get("dataset"), body.get("plan"), body.get("event")
    if not isinstance(raw, dict) or not isinstance(plan_iso, dict) or not isinstance(event, dict):
        raise ValueError("请求体需同时包含 dataset / plan / event")
    ds = parse_dataset(raw)
    plan = _plan_min(plan_iso, ds.horizon_start)
    r = do_replan(raw, plan, event)
    plan_id = body.get("plan_id") or f"plan-{event.get('event_id', 'X')}"
    out = {
        "plan_id": plan_id,
        "dataset_id": ds.dataset_id,
        "event": event,
        "success": r["success"],
        "strategy": r["strategy"],
        "changed_list": r["changed_list"],
        "changed_ratio": r["changed_ratio"],
        "frozen_count": r["frozen_count"],
        **_summarize(r["plan"], r["metrics"], ds, ds.horizon_start),
        "impact": r["impact"],
        "warnings": r["warnings"],
        "verification": {"violations": r["violations"], "rule_version": config.RULE_VERSION},
        "explanations": explain_replan(r, ds.horizon_start),
        "wall_s": r["wall_s"],
    }
    _CACHE[plan_id] = {"kind": "replan", "dataset": raw, "plan": r["plan"],
                       "metrics": r["metrics"], "result": out}
    return out


def handle_verify(body: dict) -> dict:
    raw, schedule = body.get("dataset"), body.get("schedule")
    if not isinstance(raw, dict) or not isinstance(schedule, dict):
        raise ValueError("请求体需同时包含 dataset / schedule")
    ds = parse_dataset(raw)
    plan = _plan_min(schedule, ds.horizon_start)
    return {"violations": validate_plan(ds, plan,
                                        skip_release_ops=set(body.get("skip_release_ops", []))),
            "rule_version": config.RULE_VERSION}


def _plan_file(plan_id: str) -> dict:
    """缓存未命中时从 out/ 落盘结果读取。"""
    name = "schedule_result.json" if plan_id == "plan-v1" else f"replan_{plan_id[5:]}.json"
    path = os.path.join(config.OUT_DIR, name)
    if not os.path.exists(path):
        raise KeyError(plan_id)
    with open(path, encoding="utf-8") as f:
        return json.load(f)


class Handler(BaseHTTPRequestHandler):
    server_version = "SchedServe/1.0"

    def _send(self, code: int, payload) -> None:
        data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def _body(self) -> dict:
        n = int(self.headers.get("Content-Length", 0) or 0)
        if n <= 0:
            return {}
        return json.loads(self.rfile.read(n).decode("utf-8"))

    def do_GET(self) -> None:  # noqa: N802
        path = unquote(urlparse(self.path).path)
        try:
            parts = [p for p in path.split("/") if p]
            if len(parts) == 2 and parts[0] == "plan":
                plan_id = parts[1]
                if plan_id in _CACHE:
                    return self._send(200, _CACHE[plan_id]["result"])
                return self._send(200, _plan_file(plan_id))
            if len(parts) == 4 and parts[0] == "plan" and parts[2] == "diff":
                plan_id = parts[1]
                base = _plan_file("plan-v1")["schedule"]
                cur = (_CACHE[plan_id]["result"] if plan_id in _CACHE
                       else _plan_file(plan_id))["schedule"]
                changed = [op for op in cur
                           if op in base and (cur[op]["machine_id"] != base[op]["machine_id"]
                                              or cur[op]["start"] != base[op]["start"])]
                return self._send(200, {"plan_id": plan_id, "rev": parts[3],
                                        "base_plan_id": "plan-v1",
                                        "added": sorted(set(cur) - set(base)),
                                        "removed": sorted(set(base) - set(cur)),
                                        "moved": sorted(changed)})
            if len(parts) == 2 and parts[0] == "explain":
                plan_id = parts[1]
                if plan_id in _CACHE:
                    return self._send(200, {"plan_id": plan_id,
                                            "explanations": _CACHE[plan_id]["result"].get("explanations", [])})
                return self._send(200, {"plan_id": plan_id,
                                        "explanations": _plan_file(plan_id).get("explanations", [])})
            return self._send(404, {"error": f"未知路由 {path}"})
        except KeyError:
            return self._send(404, {"error": f"计划不存在: {path}"})
        except Exception as exc:  # noqa: BLE001
            return self._send(500, {"error": f"{type(exc).__name__}: {exc}"})

    def do_POST(self) -> None:  # noqa: N802
        path = unquote(urlparse(self.path).path)
        try:
            body = self._body()
            if path == "/schedule":
                return self._send(200, handle_schedule(body))
            if path == "/replan":
                return self._send(200, handle_replan(body))
            if path == "/verify":
                return self._send(200, handle_verify(body))
            return self._send(404, {"error": f"未知路由 {path}"})
        except Exception as exc:  # noqa: BLE001
            return self._send(400, {"error": f"{type(exc).__name__}: {exc}"})

    def log_message(self, fmt: str, *args) -> None:
        sys.stderr.write("[serve] " + fmt % args + "\n")


def main() -> int:
    port = config.SERVE_PORT
    if "--port" in sys.argv:
        port = int(sys.argv[sys.argv.index("--port") + 1])
    srv = ThreadingHTTPServer((config.SERVE_HOST, port), Handler)
    print(f"排产服务已启动：http://{config.SERVE_HOST}:{port}")
    print("路由：POST /schedule | POST /replan | POST /verify | "
          "GET /plan/{id} | GET /plan/{id}/diff/{rev} | GET /explain/{id}")
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        print("\n服务已停止")
    return 0


if __name__ == "__main__":
    sys.exit(main())
