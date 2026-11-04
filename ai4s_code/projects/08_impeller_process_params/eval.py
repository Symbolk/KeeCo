# -*- coding: utf-8 -*-
"""赛道 08 验收清单核对脚本。

唯一允许读取 ground_truth.json 的入口（除 tests 外）。
逐项输出 PASS/FAIL 与实测值。
"""
from __future__ import annotations

import json
import os
import sys
from pathlib import Path

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import config
from src import drawing, program


def _rel_ok(actual: float, target: float, tol: float) -> bool:
    if abs(target) < 1e-12:
        return abs(actual) < tol
    return abs(actual - target) / abs(target) <= tol


def main() -> int:
    gt = json.loads(Path(config.GROUND_TRUTH).read_text(encoding="utf-8"))
    summary_path = config.OUT_DIR / "summary.json"
    if not summary_path.exists():
        print("FAIL: 未找到 out/summary.json，请先运行 python run.py --fast")
        return 1
    summary = json.loads(summary_path.read_text(encoding="utf-8"))

    checks: list[dict] = []

    # 1. 几何特征
    g = gt["geometry"]
    tol = g["tol"]
    f = summary["features"]
    checks.append({"item": "叶片数", "pass": f["blades"] == g["blades"],
                   "actual": f["blades"], "expected": g["blades"]})
    checks.append({"item": "进口直径", "pass": _rel_ok(f["inlet_d_mm"], g["inlet_d_mm"], tol["diameter_rel"]),
                   "actual": round(f["inlet_d_mm"], 2), "expected": g["inlet_d_mm"]})
    checks.append({"item": "出口直径", "pass": _rel_ok(f["outlet_d_mm"], g["outlet_d_mm"], tol["diameter_rel"]),
                   "actual": round(f["outlet_d_mm"], 2), "expected": g["outlet_d_mm"]})
    checks.append({"item": "流道宽", "pass": _rel_ok(f["channel_min_mm"], g["channel_min_mm"], tol["channel_rel"]),
                   "actual": round(f["channel_min_mm"], 3), "expected": g["channel_min_mm"]})
    checks.append({"item": "最小壁厚", "pass": _rel_ok(f["wall_min_mm"], g["wall_min_mm"], tol["wall_rel"]),
                   "actual": round(f["wall_min_mm"], 3), "expected": g["wall_min_mm"]})
    checks.append({"item": "扭曲角", "pass": abs(f["twist_deg"] - g["twist_deg"]) <= tol["twist_deg"],
                   "actual": round(f["twist_deg"], 2), "expected": g["twist_deg"]})
    checks.append({"item": "根部圆角", "pass": _rel_ok(f["fillet_r_mm"], g["fillet_r_mm"], tol["fillet_rel"]),
                   "actual": round(f["fillet_r_mm"], 3), "expected": g["fillet_r_mm"]})

    # 2. 代理模型偏差
    dev = summary["surrogate_dev"]
    max_dev = max(dev.values()) if dev else 1.0
    checks.append({"item": "代理模型留出集最大偏差<10%",
                   "pass": max_dev < gt["surrogate"]["max_holdout_dev"],
                   "actual": round(max_dev, 4), "expected": f"<{gt['surrogate']['max_holdout_dev']}"})

    # 3. 闭环收敛轮数
    checks.append({"item": "闭环≤5轮收敛",
                   "pass": summary["loop"]["converged"] and summary["loop"]["rounds"] <= gt["loop"]["max_rounds"],
                   "actual": summary["loop"]["rounds"], "expected": f"≤{gt['loop']['max_rounds']}"})

    # 4. 帕累托方案数量
    n_plans = len(summary["plans"])
    checks.append({"item": "帕累托方案 3–5 组",
                   "pass": gt["pareto"]["min_plans"] <= n_plans <= gt["pareto"]["max_plans"],
                   "actual": n_plans, "expected": f"{gt['pareto']['min_plans']}–{gt['pareto']['max_plans']}"})

    # 5. 方案可行性（规则违反为 0）
    feasible_ok = all(p["n_viol"] == 0 for p in summary["plans"])
    checks.append({"item": "推荐方案规则违反数=0", "pass": feasible_ok,
                   "actual": [p["n_viol"] for p in summary["plans"]], "expected": "全 0"})

    # 6. 案例级约束（成本/粗加工/余量）
    best = min(summary["plans"], key=lambda p: p["cost_yuan"])
    cc = gt["case_check"]
    checks.append({"item": "案例成本 ≤1500 元",
                   "pass": best["cost_yuan"] <= cc["cost_max_yuan"],
                   "actual": round(best["cost_yuan"], 2), "expected": f"≤{cc['cost_max_yuan']}"})
    checks.append({"item": "粗加工 ≤45 min",
                   "pass": best["rough_time_min"] <= cc["rough_time_max_min"],
                   "actual": round(best["rough_time_min"], 2), "expected": f"≤{cc['rough_time_max_min']}"})

    # 7. 导出文件
    exp_files = gt["export"]["files"]
    all_exist = True
    for pid, paths in summary["exports"].items():
        for p in paths.values():
            if not Path(p).exists():
                all_exist = False
    checks.append({"item": "工艺卡片/参数表/CNC 参数可导出", "pass": all_exist,
                   "actual": f"{len(summary['exports'])} 套", "expected": f"{len(summary['exports'])} 套存在"})

    # 8. 图纸特征正确率（对照验收真值里的设计尺寸，不看 run.py 自己写的通过标记）
    geom = {k: g[k] for k in drawing.KEYS}
    drawn = drawing.compare(f, {"items": geom, "tol": g["tol"], "min_rate": 0.90})
    checks.append({"item": "图纸特征正确率≥90%", "pass": drawn["pass"],
                   "actual": f"{drawn['hits']}/{drawn['n']}={drawn['rate']}",
                   "expected": "≥0.90"})

    # 9. 加工程序：重读 nc，不采信 summary 里的 syntax.ok
    nc_ok = True
    nc_note = "无程序"
    programs = summary.get("programs") or []
    if len(programs) != len(summary.get("exports") or {}):
        nc_ok = False
        nc_note = "程序条数和导出方案数不一致"
    for prog, (pid, paths) in zip(programs, summary["exports"].items()):
        nc_path = Path(paths.get("nc", ""))
        if not nc_path.exists() or prog.get("tool_id") is None:
            nc_ok = False
            nc_note = f"{pid} 没有程序或没有可用刀具"
            break
        text = nc_path.read_text(encoding="utf-8")
        tool = {"tool_id": prog["tool_id"], "d_mm": prog["d_mm"], "flutes": prog.get("flutes") or 2}
        machine = prog.get("machine") or {}
        syn = program.check_syntax(text)
        col = program.check_collision(text, f, tool, machine)
        if not (syn["ok"] and syn["pass_rate"] == 1.0 and col["ok"] and col["cutting_moves"] > 0):
            nc_ok = False
            nc_note = f"{pid} 语法={syn['pass_rate']} 碰撞={col['hits'][:1]} 超限={col['limits'][:1]}"
            break
        nc_note = f"{len(programs)} 条，语法 100%，碰撞 0，切削段 {col['cutting_moves']}"
    checks.append({"item": "加工程序语法100%且无碰撞", "pass": nc_ok,
                   "actual": nc_note, "expected": "重读 nc 通过"})

    # 输出
    print("=" * 60)
    print("验收清单核对结果")
    print("=" * 60)
    passed = 0
    for c in checks:
        mark = "PASS" if c["pass"] else "FAIL"
        print(f"[{mark}] {c['item']}  实测={c['actual']}  期望={c['expected']}")
        passed += 1 if c["pass"] else 0
    print("=" * 60)
    print(f"通过 {passed}/{len(checks)}")
    return 0 if passed == len(checks) else 1


if __name__ == "__main__":
    sys.exit(main())
