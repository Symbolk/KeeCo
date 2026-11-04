# -*- coding: utf-8 -*-
"""赛道 07 冒烟测试（12+ 项，纯标准库 unittest）。

运行：python -m unittest tests.test_smoke -v
说明：本测试可读 fixtures 下三份 JSON（含 ground_truth），生产链路不可读 GT。
"""
from __future__ import annotations

import copy
import json
import os
import sys
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

import config
from src.baseline import baseline_schedule
from src.calendar import build_machine_calendars
from src.events import EVENT_TYPES, apply_event_to_raw, impact_analysis
from src.explainer import explain_replan, explain_schedule, self_check_explanations
from src.metrics import build_warnings, compute_metrics
from src.models import SchemaError, iso_to_min, parse_dataset, validate_dataset
from src.ontology import Ontology
from src.replanner import replan
from src.solver import solve
from src.validator import validate_plan


def _load(name: str):
    with open(os.path.join(config.FIXTURES_DIR, name), encoding="utf-8") as f:
        return json.load(f)


class TestSmoke(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.raw = _load("dataset.json")
        cls.events = _load("events.json")
        cls.gt = _load("ground_truth.json")
        cls.ds = parse_dataset(cls.raw)
        cls.cals = build_machine_calendars(cls.ds)
        cls.base = baseline_schedule(cls.ds, cls.cals)
        cls.base_m = compute_metrics(cls.ds, cls.cals, cls.base)
        cls.res = solve(cls.ds, cls.cals,
                        guard_metrics={"on_time_rate": cls.base_m["on_time_rate"],
                                       "bottleneck_utilization": cls.base_m["bottleneck_utilization"]},
                        extra_candidates=(("baseline", {k: dict(v) for k, v in cls.base.items()}),))
        cls.plan, cls.m = cls.res["plan"], cls.res["metrics"]

    # 1 schema 字段级报错
    def test_schema_error_fields(self) -> None:
        bad = copy.deepcopy(self.raw)
        bad["orders"][2]["operations"][0]["proc_min"] = -5
        errs = validate_dataset(bad)
        self.assertTrue(any(e["path"] == "$.orders[2].operations[0].proc_min" for e in errs),
                        f"未定位到字段路径: {errs}")
        with self.assertRaises(SchemaError):
            parse_dataset(bad)

    # 2 本体节点/边计数与结构不变量
    def test_ontology_counts(self) -> None:
        onto = Ontology(self.ds)
        s = onto.summary()
        self.assertEqual(s["node_Operation"], self.gt["structural"]["operations"])
        # 数据集按流转批拆分（lot streaming），本体节点数为流转批数；官方订单数按 parent_id 汇总
        self.assertEqual(s["node_Order"], self.gt["structural"]["lots"])
        parents = {o.parent_id or o.order_id for o in self.ds.orders.values()}
        self.assertEqual(len(parents), self.gt["structural"]["orders"])
        self.assertGreater(s["edge_precedes"], 0)
        # 任取一个流转批，其链首工序的下游数应等于链长 - 1
        lot_id = sorted(self.ds.orders)[0]
        chain = self.ds.orders[lot_id].operations
        self.assertEqual(len(onto.downstream_ops(chain[0].op_id)), len(chain) - 1)

    # 3 日历对齐：开工在可用窗口内，且有效占用分钟恰为 proc_min（可跨班）
    def test_calendar_alignment(self) -> None:
        all_ops = {op.op_id: op for op in self.ds.all_operations()}
        for op_id, p in self.plan.items():
            cal = self.cals[p["machine_id"]]
            self.assertEqual(cal.next_start(p["start"]), p["start"],
                             f"{op_id} 开工时刻不在可用窗口内")
            self.assertEqual(cal.busy_minutes_between(p["start"], p["end"]),
                             all_ops[op_id].proc_min,
                             f"{op_id} 有效占用分钟 != proc_min（跨班消耗口径错误）")

    # 4 基线 0 违反
    def test_baseline_feasible(self) -> None:
        self.assertEqual(validate_plan(self.ds, self.base), [])

    # 5 求解器 0 违反
    def test_solver_feasible(self) -> None:
        self.assertEqual(validate_plan(self.ds, self.plan), [])

    # 6 延期降幅 ≥15% 且准时率不降
    def test_improvement(self) -> None:
        self.assertGreater(self.base_m["total_tardiness"], 0, "基线需存在真实延期才能验证降幅")
        drop = ((self.base_m["total_tardiness"] - self.m["total_tardiness"])
                / self.base_m["total_tardiness"])
        self.assertGreaterEqual(drop, 0.15)
        self.assertGreaterEqual(self.m["on_time_rate"], self.base_m["on_time_rate"])

    # 7 瓶颈利用率不降于基线
    def test_bottleneck_guard(self) -> None:
        self.assertGreaterEqual(self.m["bottleneck_utilization"] + config.BOTTLENECK_EPS,
                                self.base_m["bottleneck_utilization"])

    # 8 双跑一致（可复现）：固定迭代次数（墙钟限时仅兜底，不参与可复现性判定）
    def test_deterministic(self) -> None:
        kw = dict(guard_metrics={"on_time_rate": self.base_m["on_time_rate"],
                                 "bottleneck_utilization": self.base_m["bottleneck_utilization"]},
                  extra_candidates=(("baseline", {k: dict(v) for k, v in self.base.items()}),),
                  max_iter=20, time_limit_s=900.0)
        r1 = solve(self.ds, self.cals, **kw)
        r2 = solve(self.ds, self.cals, **kw)
        self.assertEqual(json.dumps(r1["plan"], sort_keys=True),
                         json.dumps(r2["plan"], sort_keys=True))
        self.assertEqual(r1["objective"], r2["objective"])

    # 9 十事件全部重排成功且 0 违反、占比 ≤20%
    def test_all_events_replan(self) -> None:
        for ev in self.events:
            r = replan(self.raw, self.plan, ev)
            self.assertEqual(r["violations"], [], f"{ev['event_id']} 存在违反")
            self.assertLessEqual(r["changed_ratio_total"], config.MAX_CHANGED_RATIO,
                                 f"{ev['event_id']} 变更工序占比超限")
            self.assertTrue(r["success"], f"{ev['event_id']} 未成功")

    # 10 事件类型全覆盖
    def test_event_type_coverage(self) -> None:
        self.assertEqual(sorted({e["type"] for e in self.events}), sorted(EVENT_TYPES))

    # 11 影响分析命中订单数 ≥ GT 下界
    def test_impact_lower_bound(self) -> None:
        for ev in self.events:
            imp = impact_analysis(self.ds, self.plan, ev)
            need = self.gt["event_expectations"][ev["event_id"]]["min_affected_orders"]
            self.assertGreaterEqual(len(imp["affected_orders"]), need, ev["event_id"])

    # 12 校验器能抓人造 SETUP_TIME 违反
    def test_validator_catches_setup(self) -> None:
        bad = {k: dict(v) for k, v in self.plan.items()}
        by_machine: dict[str, list] = {}
        for op_id, p in bad.items():
            by_machine.setdefault(p["machine_id"], []).append((p["start"], op_id))
        all_ops = {op.op_id: op for op in self.ds.all_operations()}
        created = False
        for mid, items in by_machine.items():
            items.sort()
            for (s1, o1), (s2, o2) in zip(items, items[1:]):
                need = self.ds.setup_for_ops(all_ops[o1], all_ops[o2])
                if need > 0 and s2 > s1:
                    # 把后一个任务紧贴前一个任务结束（吃掉换型时间）
                    shift = s2 - bad[o1]["end"]
                    if shift > 0:
                        for oid in bad:
                            if bad[oid]["start"] >= s2:
                                bad[oid]["start"] -= shift
                                bad[oid]["end"] -= shift
                        created = True
                        break
            if created:
                break
        self.assertTrue(created, "无法构造 SETUP_TIME 反例")
        rules = {v["rule_id"] for v in validate_plan(self.ds, bad)}
        self.assertIn("SETUP_TIME", rules)

    # 13 校验器能抓人造 MOLD_MUTEX 违反（跨设备同模具同时占用）
    def test_validator_catches_mold_mutex(self) -> None:
        raw = {
            "dataset_id": "synth-mold-mutex",
            "horizon_start": "2026-11-02T00:00:00",
            "horizon_days": 2,
            "calendars": [{"calendar_id": "C1", "work_days": [0, 1, 2, 3, 4, 5, 6],
                           "shifts": [[0, 1440]]}],
            "machines": [
                {"machine_id": "M1", "capabilities": ["cap"], "calendar_id": "C1", "parallelism": 1},
                {"machine_id": "M2", "capabilities": ["cap"], "calendar_id": "C1", "parallelism": 1},
            ],
            "molds": [{"mold_id": "FIX-X", "applicable_caps": ["cap"]}],
            "orders": [
                {"order_id": oid, "due_min": 2000, "priority": 1, "release_min": 0, "quantity": 10,
                 "operations": [{"op_id": f"OP-{oid}-1", "seq": 1, "capability": "cap",
                                 "proc_min": 60, "mold_id": "FIX-X",
                                 "eligible_machines": ["M1", "M2"]}]}
                for oid in ("A", "B")
            ],
        }
        ds = parse_dataset(raw)
        forced = {"OP-A-1": {"machine_id": "M1", "start": 0, "end": 60},
                  "OP-B-1": {"machine_id": "M2", "start": 0, "end": 60}}
        rules = {v["rule_id"] for v in validate_plan(ds, forced)}
        self.assertIn("MOLD_MUTEX", rules)

    # 14 输出契约键齐全
    def test_output_contract_keys(self) -> None:
        required = {"plan_id", "dataset_id", "objective", "metrics", "schedule",
                    "warnings", "verification", "explanations", "versions"}
        sr = _load_out("schedule_result.json") if os.path.exists(
            os.path.join(config.OUT_DIR, "schedule_result.json")) else None
        if sr is None:
            self.skipTest("未运行 run.py，跳过落盘契约检查")
        self.assertTrue(required <= set(sr), required - set(sr))
        self.assertTrue({"violations", "rule_version"} <= set(sr["verification"]))
        self.assertEqual(sr["versions"]["rule_version"], config.RULE_VERSION)

    # 15 解释含 evidence_refs 且结构自检覆盖 ≥80%
    def test_explanations(self) -> None:
        warnings = build_warnings(self.ds, self.plan, self.m)
        exps = explain_schedule(self.ds, self.plan, self.m, self.base_m, warnings)
        self.assertTrue(all(e["evidence_refs"] for e in exps))
        payload = {"metrics": self.m, "baseline": self.base_m, "warnings": warnings,
                   "plan": self.plan, "dataset": {}}
        chk = self_check_explanations(exps, payload)
        self.assertGreaterEqual(chk["coverage"], 0.8)
        self.assertTrue(chk["aspect_ok"])

        ev = self.events[0]
        r = replan(self.raw, self.plan, ev)
        exp_r = explain_replan(r, self.ds.horizon_start)
        aspects = {e["aspect"] for e in exp_r}
        self.assertTrue({"conclusion", "cause", "impact", "alternatives"} <= aspects)
        payload_r = {"metrics": r["metrics"], "impact": r["impact"], "strategy": r["strategy"],
                     "success": r["success"], "changed_ratio": r["changed_ratio"],
                     "frozen_count": r["frozen_count"], "added_ops": r["added_ops"],
                     "removed_ops": r["removed_ops"], "violations": r["violations"]}
        self.assertGreaterEqual(self_check_explanations(exp_r, payload_r)["coverage"], 0.8)

    # 16 冻结：start < occurred_at 的任务重排后不动
    def test_frozen_tasks_untouched(self) -> None:
        ev = self.events[0]
        now = ev["occurred_at"]
        r = replan(self.raw, self.plan, ev)
        for op_id, p in self.plan.items():
            if p["start"] < now and op_id in r["plan"]:
                self.assertEqual(r["plan"][op_id]["start"], p["start"], f"{op_id} 冻结任务被移动")
                self.assertEqual(r["plan"][op_id]["machine_id"], p["machine_id"])

    # 17 事件注入不改原 raw（深拷贝语义）
    def test_apply_event_pure(self) -> None:
        snapshot = json.dumps(self.raw, sort_keys=True, ensure_ascii=False)
        for ev in self.events:
            apply_event_to_raw(self.raw, ev)
        self.assertEqual(json.dumps(self.raw, sort_keys=True, ensure_ascii=False), snapshot)

    # 18 单次重排耗时 ≤120s
    def test_replan_wall_limit(self) -> None:
        for ev in self.events:
            r = replan(self.raw, self.plan, ev)
            self.assertLessEqual(r["wall_s"], config.REPLAN_WALL_MAX_S, ev["event_id"])


def _load_out(name: str):
    with open(os.path.join(config.OUT_DIR, name), encoding="utf-8") as f:
        return json.load(f)


if __name__ == "__main__":
    unittest.main(verbosity=2)
