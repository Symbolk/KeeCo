# -*- coding: utf-8 -*-
"""赛道 08 · 开式叶轮加工工艺参数智能推荐 — 一键全链路入口。

用法：
    python run.py [--model fixtures/impeller_AL_300.stl] [--weights cost=0.4,time=0.3,quality=0.3]
    python run.py --fast      # 降低 NSGA-II 种群/代数用于演示
"""
from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import config
from src import drawing, explain, export, features, kb, loopctl, machinability, modelio
from src import optimize, program, retrieve, rules, route, surrogate


def _parse_weights(s: str) -> dict:
    out = dict(config.DEFAULT_WEIGHTS)
    for kv in s.split(","):
        if "=" in kv:
            k, v = kv.split("=", 1)
            out[k.strip()] = float(v)
    total = sum(out.values()) or 1.0
    return {k: v / total for k, v in out.items()}


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="开式叶轮加工工艺参数智能推荐")
    ap.add_argument("--model", default=str(config.MODEL_STL), help="STEP/IGES/STL 模型路径")
    ap.add_argument("--weights", default="cost=0.4,time=0.3,quality=0.3")
    ap.add_argument("--top", type=int, default=config.PARETO_MAX_PLANS)
    ap.add_argument("--fast", action="store_true", help="演示模式：减小种群/代数")
    ap.add_argument("--out", default=str(config.OUT_DIR))
    ap.add_argument("--drawing", default="", help="图纸尺寸 JSON。默认只在合成叶轮上自动对照")
    args = ap.parse_args(argv)

    weights = _parse_weights(args.weights)
    out_dir = Path(args.out)
    out_dir.mkdir(parents=True, exist_ok=True)

    # F-01 模型导入
    bundle = modelio.load_model(args.model)
    if bundle.mesh is None or not bundle.mesh.tris:
        print("模型没有可用三角网格。只有坐标点的 STEP/IGES 不能计算叶片和流道。")
        for note in bundle.errors + bundle.warnings:
            print(note)
        return 2
    for note in bundle.warnings:
        print(f"[F-01] {note}")
    print(f"[F-01] 已加载 {bundle.fmt} 模型；壳数={len(bundle.mesh.split_shells())}")

    # F-02 几何特征
    fs = features.extract_features(bundle.mesh)
    feat_dict = fs.to_dict()
    print(f"[F-02] 叶片数={fs.blades} 流道宽={fs.channel_min_mm}mm 壁厚={fs.wall_min_mm}mm")

    # F-03 可加工性
    ma = machinability.analyze(bundle.mesh, fs, config.MACH_W, config.MACH_REF,
                               config.MACH_RISK_THRESHOLD)
    svg = machinability.heatmap_svg(ma["field"], w_ref=config.MACH_REF["channel_mm"])
    print(f"[F-03] 可加工性指数={ma['index']} 风险={ma['risk']} 风险格数={len(ma['risk_cells'])}")

    # F-04 知识库
    kb0 = kb.load_kb(config.KB_DIR)
    machine = kb0.machine("DMU-125P")
    material = kb0.material("AL7075-T6")
    tools_all = list(kb0.tools["tools"])
    print(f"[F-04] 知识库版本={kb0.versions()}")

    # F-05 案例检索
    cases = retrieve.load_cases(config.CASES_JSON)
    hits = retrieve.search(feat_dict, cases, top_k=config.RETRIEVE_TOP_K)
    print(f"[F-05] Top-{len(hits)} 相似案例: {[h['case_id'] for h in hits]}")

    # F-06 规则推理（刀具级剪枝）
    rule_list = kb0.enabled_rules()
    feasible_tools = []
    for t in tools_all:
        ok, reasons = rules.tool_feasible(rule_list, material, t, feat_dict, machine)
        if ok:
            feasible_tools.append(t)
    print(f"[F-06] 可行刀具 {len(feasible_tools)}/{len(tools_all)}")

    # F-07 工艺路线
    template = kb0.route_template("RT-IMPELLER-5AX")
    route_ops = route.build_route(template, feasible_tools, feat_dict,
                                  allowance_target=config.ALLOWANCE_TARGET)
    print(f"[F-07] 路线 {len(route_ops)} 工序")

    # F-09 代理模型
    sur = surrogate.Surrogate()
    samples = json.loads(Path("fixtures/surrogate_samples.json").read_text(encoding="utf-8"))["samples"]
    tool_by_d = {t["d_mm"]: t for t in tools_all}
    dev = sur.train(samples, material, tool_by_d, holdout=config.SURROGATE_HOLDOUT,
                    max_dev=config.SURROGATE_MAX_DEV, seed=config.SEED)
    print(f"[F-09] 代理模型偏差报告 {dev}")

    # 体积估算：开阔区 75% / 狭窄区 25%
    total_v = fs.part_volume_mm3
    volumes = {"open": total_v * 0.75, "narrow": total_v * 0.25}
    # 固定工序：总工时口径 78min（含去毛刺 5 + 检测 20）；
    # 机床费口径仅 53min（粗车15+半精12+精铣20+清根6，去毛刺/检测不占机床）
    fixed_time = 15.0 + 12.0 + 20.0 + 6.0 + 5.0 + 20.0
    fixed_cost = 53.0 * machine["rate_yuan_per_min"]
    aux, inspect, mat_cost = 120.0, 90.0, 420.0

    # F-08 NSGA-II
    env = optimize.EvalEnv(material=material, machine=machine, tools=feasible_tools,
                           volumes=volumes, surrogate=sur,
                           fixed_time_min=fixed_time, fixed_machine_cost=fixed_cost,
                           material_cost=mat_cost, aux_cost=aux, inspect_cost=inspect,
                           quality_ref={"Fc_ref": 1200.0, "T_ref": 180.0},
                           constraints={"cost_max": config.COST_LIMIT_YUAN,
                                        "rough_time_max": config.ROUGH_TIME_LIMIT_MIN},
                           finish_ra_um=1.6)
    vc_lo, vc_hi = tool_by_d[20.0]["vc_range"][material["material_id"]]
    ap_narrow_max = 2.0 * fs.wall_min_mm
    bounds = optimize.default_bounds(env, vc_lo, vc_hi, ap_narrow_max,
                                     channel_min_mm=fs.channel_min_mm,
                                     wall_min_mm=fs.wall_min_mm)
    windows = {name: pair for name, pair in zip(
        ("vc", "open.fz", "open.ap", "open.ae", "narrow.fz", "narrow.ap", "narrow.ae"),
        bounds)}

    pop, gen = (40, 30) if args.fast else (config.NSGA_POP, config.NSGA_GEN)
    nsga_res = optimize.nsga2(env, bounds, pop_size=pop, n_gen=gen, seed=config.SEED,
                              cx_p=config.NSGA_CX_P, cx_eta=config.NSGA_CX_ETA,
                              mut_eta=config.NSGA_MUT_ETA,
                              time_limit_s=config.NSGA_TIME_LIMIT_S)
    print(f"[F-08] 评估 {nsga_res['evaluations']} 次，耗时 {nsga_res['elapsed_s']}s，"
          f"可行前沿 {nsga_res['feasible_size']}/{nsga_res['front0_size']}")

    # 3–5 组帕累托代表方案 + 按权重推荐其中 1–2 组
    reps = nsga_res["front"][:args.top]
    recs = optimize.recommend(nsga_res["front"], weights)
    rec_ids = {id(r) for r in recs}
    print(f"[F-08] 帕累托方案 {len(reps)} 组，推荐 {len(recs)} 组")

    # F-10 迭代修正闭环
    seeds = [list(r.x) for r in reps]
    loop_res = loopctl.run_loop(env, bounds, seeds, max_rounds=5, patience=2)
    print(f"[F-10] 闭环 {loop_res['rounds']} 轮，收敛={loop_res['converged']}，"
          f"可行方案 {len(loop_res['feasible'])}")

    final_plans = []
    for i, r in enumerate(reps):
        final_plans.append({"plan_id": f"P-{i+1}", "source": "nsga2",
                            "recommended": id(r) in rec_ids,
                            "x": list(r.x), "detail": r.detail})
    for f in loop_res["feasible"]:
        if len(final_plans) >= config.PARETO_MAX_PLANS:
            break
        final_plans.append({"plan_id": f"P-{len(final_plans)+1}", "source": "loop",
                            "x": f["x"], "detail": f["detail"]})

    # 加工程序：每条方案按喉部能通过的刀重写一条程序，再重读做语法和碰撞检查
    programs = [program.build_program(feat_dict, p, machine, tools_all, material)
                for p in final_plans]
    for prog in programs:
        syn = prog["syntax"]
        col = prog["collision"]
        print(f"[program] {prog.get('tool_id')} 语法={syn['pass_rate']} "
              f"碰撞={len(col['hits'])} 切削段={prog['cutting_moves']}")

    # F-11 解释
    explains = []
    for p, prog in zip(final_plans, programs):
        ex = explain.explain_plan(p["detail"], feat_dict, hits, [],
                                  sur.dev_report.get(material["material_id"], {}), machine,
                                  windows=windows, program_note=_program_note(prog, feat_dict))
        explains.append(ex)

    drawing_report = _load_drawing(args.drawing, args.model, feat_dict)
    if drawing_report:
        print(f"[drawing] 特征正确率 {drawing_report['rate']:.2%} "
              f"({drawing_report['hits']}/{drawing_report['n']})")

    # F-12 导出
    part_id = Path(args.model).stem
    paths = export.export_top_plans(out_dir, part_id, final_plans, route_ops,
                                    feat_dict, svg, explains, programs)
    print(f"[F-12] 已导出 {len(paths)} 套工艺卡片/参数表/CNC 参数/加工程序")

    summary = {
        "part_id": part_id,
        "model": str(args.model),
        "features": feat_dict,
        "machinability": ma,
        "similar_cases": hits[:3],
        "feasible_tools": [t["tool_id"] for t in feasible_tools],
        "route": route_ops,
        "surrogate_dev": dev,
        "nsga": {"evaluations": nsga_res["evaluations"], "elapsed_s": nsga_res["elapsed_s"],
                 "front0_size": nsga_res["front0_size"], "feasible_size": nsga_res["feasible_size"]},
        "loop": {"rounds": loop_res["rounds"], "converged": loop_res["converged"],
                 "feasible_count": len(loop_res["feasible"]), "history": loop_res["history"]},
        "plans": [
            {"plan_id": p["plan_id"], "source": p["source"],
             "recommended": p.get("recommended", False),
             "cost_yuan": p["detail"]["cost_yuan"], "time_min": p["detail"]["time_min"],
             "rough_time_min": p["detail"]["rough_time_min"],
             "quality": p["detail"]["quality"], "max_load": p["detail"]["max_load"],
             "n_viol": p["detail"]["n_viol"]}
            for p in final_plans
        ],
        "exports": paths,
        "programs": [_public_program(p) for p in programs],
        "drawing": drawing_report,
    }
    (out_dir / "summary.json").write_text(json.dumps(summary, ensure_ascii=False, indent=2),
                                          encoding="utf-8")
    print(f"[done] 结果写入 {out_dir / 'summary.json'}")
    return 0


def _program_note(prog: dict, features: dict) -> str:
    if prog.get("refused"):
        return prog["refused"]
    channel = features.get("channel_min_mm", 0.0)
    common = (f"程序用量 vc={prog['vc']:.2f} m/min，n={prog['n_rpm']:.0f} r/min，"
              f"fz={prog['fz']:.3f} mm，ap={prog['ap']:.2f} mm，ae={prog['ae']:.2f} mm。"
              f"刀路是分度后的流道中线，每层一刀，两侧留 0.30 mm。")
    if prog.get("substituted"):
        return (f"方案刀 {prog.get('plan_tool_id')} 不满足 1.2·D ≤ 流道 {channel:.2f} mm，"
                f"加工程序改用 {prog.get('tool_id')}（D={prog.get('d_mm'):.0f} mm）。" + common)
    return f"加工程序使用 {prog.get('tool_id')}。" + common


def _public_program(prog: dict) -> dict:
    keep = ("dialect", "tool_id", "d_mm", "flutes", "plan_tool_id", "substituted",
            "vc", "n_rpm", "fz", "ap", "ae", "cutting_moves", "syntax", "collision",
            "machine", "material_id", "refused")
    return {k: prog.get(k) for k in keep}


def _load_drawing(path: str, model: str, features: dict):
    chosen = Path(path) if path else None
    if chosen is None and Path(model).resolve() == config.MODEL_STL.resolve():
        chosen = config.DRAWING
    if chosen is None or not chosen.exists():
        return None
    spec = json.loads(chosen.read_text(encoding="utf-8"))
    report = drawing.compare(features, spec)
    report["file"] = str(chosen)
    return report


if __name__ == "__main__":
    sys.exit(main())
