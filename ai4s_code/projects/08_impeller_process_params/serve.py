# -*- coding: utf-8 -*-
"""赛道 08 HTTP 服务（stdlib http.server）。

接口（对齐 dev 文档第 7 节）：
    POST /model           上传模型路径并解析特征
    POST /optimize        传权重与约束，返回方案集
    GET  /plans/{part_id} 方案与帕累托前沿
    POST /feedback        实测回写（成本/时间/质量）
    GET  /export/{plan_id} 工艺卡片 / 参数表 / CNC 参数文件

启动：python serve.py [--host 127.0.0.1] [--port 8088]
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import config
from src import explain, export, features, kb, loopctl, machinability, modelio
from src import optimize, retrieve, rules, route, surrogate

_STATE: dict = {"parts": {}, "feedback": []}


def _json(handler: BaseHTTPRequestHandler, code: int, obj: dict) -> None:
    body = json.dumps(obj, ensure_ascii=False, indent=2).encode("utf-8")
    handler.send_response(code)
    handler.send_header("Content-Type", "application/json; charset=utf-8")
    handler.send_header("Content-Length", str(len(body)))
    handler.end_headers()
    handler.wfile.write(body)


def _read_body(handler: BaseHTTPRequestHandler) -> dict:
    n = int(handler.headers.get("Content-Length", "0"))
    if n <= 0:
        return {}
    return json.loads(handler.rfile.read(n).decode("utf-8"))


def _optimize_core(part: dict, weights: dict | None, constraints: dict | None) -> dict:
    """对已解析特征的零件执行 F-04~F-12 主链路，返回方案集。"""
    kb0 = kb.load_kb(config.KB_DIR)
    machine = kb0.machine(part.get("machine_id", "DMU-125P"))
    material = kb0.material(part.get("material", "AL7075-T6"))
    tools_all = list(kb0.tools["tools"])
    feat_dict = part["features"]

    cases = retrieve.load_cases(config.CASES_JSON)
    hits = retrieve.search(feat_dict, cases, top_k=config.RETRIEVE_TOP_K)

    rule_list = kb0.enabled_rules()
    feasible_tools = []
    for t in tools_all:
        ok, _ = rules.tool_feasible(rule_list, material, t, feat_dict, machine)
        if ok:
            feasible_tools.append(t)

    template = kb0.route_template("RT-IMPELLER-5AX")
    route_ops = route.build_route(template, feasible_tools, feat_dict,
                                  allowance_target=config.ALLOWANCE_TARGET)

    sur = surrogate.Surrogate()
    samples = json.loads((config.FIXTURES / "surrogate_samples.json").read_text(encoding="utf-8"))["samples"]
    tool_by_d = {t["d_mm"]: t for t in tools_all}
    dev = sur.train(samples, material, tool_by_d, holdout=config.SURROGATE_HOLDOUT,
                    max_dev=config.SURROGATE_MAX_DEV, seed=config.SEED)

    total_v = feat_dict["part_volume_mm3"]
    volumes = {"open": total_v * 0.75, "narrow": total_v * 0.25}
    # 总工时口径 78min；机床费口径 53min（去毛刺/检测不占机床）
    fixed_time = 15.0 + 12.0 + 20.0 + 6.0 + 5.0 + 20.0
    fixed_cost = 53.0 * machine["rate_yuan_per_min"]
    cons = {"cost_max": config.COST_LIMIT_YUAN, "rough_time_max": config.ROUGH_TIME_LIMIT_MIN}
    if constraints:
        cons.update({k: float(v) for k, v in constraints.items() if v is not None})

    env = optimize.EvalEnv(material=material, machine=machine, tools=feasible_tools,
                           volumes=volumes, surrogate=sur,
                           fixed_time_min=fixed_time, fixed_machine_cost=fixed_cost,
                           material_cost=420.0, aux_cost=120.0, inspect_cost=90.0,
                           quality_ref={"Fc_ref": 1200.0, "T_ref": 180.0},
                           constraints=cons, finish_ra_um=1.6)
    vc_lo, vc_hi = tool_by_d[20.0]["vc_range"][material["material_id"]]
    bounds = optimize.default_bounds(env, vc_lo, vc_hi, 2.0 * feat_dict["wall_min_mm"])
    nsga_res = optimize.nsga2(env, bounds, pop_size=config.NSGA_POP, n_gen=config.NSGA_GEN,
                              seed=config.SEED, time_limit_s=config.NSGA_TIME_LIMIT_S)
    reps = nsga_res["front"][:config.PARETO_MAX_PLANS]
    recs = optimize.recommend(nsga_res["front"], weights or config.DEFAULT_WEIGHTS)
    rec_ids = {id(r) for r in recs}
    seeds = [list(r.x) for r in reps]
    loop_res = loopctl.run_loop(env, bounds, seeds, max_rounds=config.LOOP_MAX_ROUNDS,
                                patience=config.LOOP_PATIENCE)

    plans = []
    for i, r in enumerate(reps):
        plans.append({"plan_id": f"P-{i+1}", "source": "nsga2",
                      "recommended": id(r) in rec_ids, "x": list(r.x),
                      "detail": r.detail})
    for f in loop_res["feasible"]:
        if len(plans) >= config.PARETO_MAX_PLANS:
            break
        plans.append({"plan_id": f"P-{len(plans)+1}", "source": "loop",
                      "x": f["x"], "detail": f["detail"]})

    explains = [explain.explain_plan(p["detail"], feat_dict, hits, [],
                                     sur.dev_report.get(material["material_id"], {}),
                                     machine) for p in plans]
    svg = part.get("heatmap_svg", "")
    paths = export.export_top_plans(config.OUT_DIR, part["part_id"], plans,
                                    route_ops, feat_dict, svg, explains)

    return {"part_id": part["part_id"], "features": feat_dict, "route": route_ops,
            "plans": [{"plan_id": p["plan_id"], "source": p["source"],
                       "cost_yuan": p["detail"]["cost_yuan"],
                       "time_min": p["detail"]["time_min"],
                       "quality": p["detail"]["quality"],
                       "feasible": p["detail"]["n_viol"] == 0,
                       "violations": p["detail"]["violations"]} for p in plans],
            "pareto_front": [{"cost": p["detail"]["cost_yuan"],
                              "time": p["detail"]["time_min"],
                              "quality": p["detail"]["quality"]} for p in plans],
            "loop": loop_res["history"], "surrogate_dev": dev, "exports": paths}


class Handler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *a):  # 静默默认日志
        pass

    # ------------------------------------------------------------ POST
    def do_POST(self):
        try:
            if self.path == "/model":
                body = _read_body(self)
                path = body.get("path") or str(config.MODEL_STL)
                part_id = body.get("part_id") or Path(path).stem
                bundle = modelio.load_model(path)
                fs = features.extract_features(bundle.mesh)
                ma = machinability.analyze(bundle.mesh, fs, config.MACH_W,
                                           config.MACH_REF, config.MACH_RISK_THRESHOLD)
                svg = machinability.heatmap_svg(ma["field"],
                                                w_ref=config.MACH_REF["channel_mm"])
                _STATE["parts"][part_id] = {
                    "part_id": part_id, "path": path, "features": fs.to_dict(),
                    "machinability": {k: ma[k] for k in ("index", "parts", "risk")},
                    "heatmap_svg": svg,
                    "material": body.get("material", "AL7075-T6"),
                    "machine_id": body.get("machine_id", "DMU-125P"),
                }
                _json(self, 200, {"part_id": part_id, "features": fs.to_dict(),
                                  "machinability": _STATE["parts"][part_id]["machinability"],
                                  "warnings": bundle.warnings})
            elif self.path == "/optimize":
                body = _read_body(self)
                part_id = body.get("part_id")
                part = _STATE["parts"].get(part_id)
                if part is None:
                    _json(self, 404, {"error": f"part_id={part_id} 未解析，请先 POST /model"})
                    return
                t0 = time.time()
                result = _optimize_core(part, body.get("weights"), body.get("constraints"))
                result["elapsed_s"] = round(time.time() - t0, 2)
                _STATE["parts"][part_id]["result"] = result
                _json(self, 200, result)
            elif self.path == "/feedback":
                body = _read_body(self)
                body["ts"] = time.time()
                _STATE["feedback"].append(body)
                _json(self, 200, {"ok": True, "count": len(_STATE["feedback"])})
            else:
                _json(self, 404, {"error": f"未知路径 {self.path}"})
        except Exception as e:
            _json(self, 500, {"error": f"{type(e).__name__}: {e}"})

    # ------------------------------------------------------------ GET
    def do_GET(self):
        try:
            m = re.fullmatch(r"/plans/([\w\-]+)", self.path)
            if m:
                part = _STATE["parts"].get(m.group(1))
                if part is None or "result" not in part:
                    _json(self, 404, {"error": "无方案，请先 POST /optimize"})
                    return
                r = part["result"]
                _json(self, 200, {"part_id": part["part_id"],
                                  "plans": r["plans"], "pareto_front": r["pareto_front"]})
                return
            m = re.fullmatch(r"/export/([\w\-]+)", self.path)
            if m:
                pid = m.group(1)
                for part in _STATE["parts"].values():
                    res = part.get("result")
                    if res and pid in res["exports"]:
                        _json(self, 200, {"plan_id": pid, "files": res["exports"][pid]})
                        return
                _json(self, 404, {"error": f"plan_id={pid} 不存在"})
                return
            _json(self, 404, {"error": f"未知路径 {self.path}"})
        except Exception as e:
            _json(self, 500, {"error": f"{type(e).__name__}: {e}"})


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--host", default=config.SERVE_HOST)
    ap.add_argument("--port", type=int, default=config.SERVE_PORT)
    args = ap.parse_args(argv)
    srv = ThreadingHTTPServer((args.host, args.port), Handler)
    print(f" serving http://{args.host}:{args.port}  (POST /model, /optimize, /feedback; GET /plans/<part_id>, /export/<plan_id>)")
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
    return 0


if __name__ == "__main__":
    sys.exit(main())
