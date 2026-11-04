# -*- coding: utf-8 -*-
"""赛道 08 冒烟测试（标准库 unittest）。

运行：python -m pytest tests/test_smoke.py  或  python tests/test_smoke.py
覆盖 F-01~F-12 关键路径与边界。
"""
from __future__ import annotations

import json
import os
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

import config
from src import drawing, explain, export, features, kb, loopctl, machinability, modelio
from src import optimize, program, retrieve, rules, route, surrogate
from src.mesh import read_stl


class Base(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.bundle = modelio.load_model(config.MODEL_STL)
        cls.fs = features.extract_features(cls.bundle.mesh)
        cls.feat = cls.fs.to_dict()
        cls.kb = kb.load_kb(config.KB_DIR)
        cls.machine = cls.kb.machine("DMU-125P")
        cls.material = cls.kb.material("AL7075-T6")
        cls.tools = list(cls.kb.tools["tools"])
        cls.rule_list = cls.kb.enabled_rules()


# ---------------------------------------------------------------- F-01
class TestModelIO(Base):
    def test_stl_loads(self):
        self.assertEqual(self.bundle.fmt, "stl")
        self.assertEqual(len(self.bundle.mesh.split_shells()), 13)

    def test_step_iges_load(self):
        for p in (config.MODEL_STEP, config.MODEL_IGES):
            b = modelio.load_model(p)
            self.assertTrue(b.degraded)
            self.assertGreaterEqual(len(b.points), 40)

    def test_step_face_becomes_mesh(self):
        text = """ISO-10303-21;
HEADER;
FILE_DESCRIPTION((''),'2;1');
FILE_NAME('sq','2026-11-02T00:00:00',(''),(''),'','','');
FILE_SCHEMA(('AUTOMOTIVE_DESIGN'));
ENDSEC;
DATA;
#1=CARTESIAN_POINT('',(0.,0.,0.));
#2=CARTESIAN_POINT('',(10.,0.,0.));
#3=CARTESIAN_POINT('',(10.,10.,0.));
#4=CARTESIAN_POINT('',(0.,10.,0.));
#5=DIRECTION('',(0.,0.,1.));
#6=DIRECTION('',(1.,0.,0.));
#7=DIRECTION('',(0.,1.,0.));
#8=AXIS2_PLACEMENT_3D('',#1,#5,#6);
#9=PLANE('',#8);
#10=VERTEX_POINT('',#1);
#11=VERTEX_POINT('',#2);
#12=VERTEX_POINT('',#3);
#13=VERTEX_POINT('',#4);
#14=VECTOR('',#6,1.);
#15=VECTOR('',#7,1.);
#16=VECTOR('',#6,1.);
#17=VECTOR('',#7,1.);
#18=LINE('',#1,#14);
#19=LINE('',#2,#15);
#20=LINE('',#3,#16);
#21=LINE('',#4,#17);
#22=EDGE_CURVE('',#10,#11,#18,.T.);
#23=EDGE_CURVE('',#11,#12,#19,.T.);
#24=EDGE_CURVE('',#12,#13,#20,.T.);
#25=EDGE_CURVE('',#13,#10,#21,.T.);
#26=ORIENTED_EDGE('',*,*,#22,.T.);
#27=ORIENTED_EDGE('',*,*,#23,.T.);
#28=ORIENTED_EDGE('',*,*,#24,.T.);
#29=ORIENTED_EDGE('',*,*,#25,.T.);
#30=EDGE_LOOP('',(#26,#27,#28,#29));
#31=FACE_OUTER_BOUND('',#30,.T.);
#32=ADVANCED_FACE('',(#31),#9,.T.);
ENDSEC;
END-ISO-10303-21;
"""
        path = Path(tempfile.mkdtemp()) / "square.stp"
        path.write_text(text, encoding="ascii")
        bundle = modelio.load_model(path)
        self.assertFalse(bundle.degraded)
        self.assertIsNotNone(bundle.mesh)
        self.assertGreaterEqual(len(bundle.mesh.tris), 2)
        (lo, hi) = bundle.mesh.bbox()
        self.assertAlmostEqual(hi[0] - lo[0], 10.0, delta=0.05)
        self.assertAlmostEqual(hi[1] - lo[1], 10.0, delta=0.05)
        self.assertAlmostEqual(bundle.mesh.area(), 100.0, delta=1.0)

    def test_rational_step_face_becomes_mesh(self):
        text = """ISO-10303-21;
HEADER;
FILE_DESCRIPTION((''),'2;1');
FILE_NAME('rq','2026-11-02T00:00:00',(''),(''),'','','');
FILE_SCHEMA(('AUTOMOTIVE_DESIGN'));
ENDSEC;
DATA;
#1=CARTESIAN_POINT('',(0.,0.,0.));
#2=CARTESIAN_POINT('',(10.,0.,0.));
#3=CARTESIAN_POINT('',(10.,10.,0.));
#4=CARTESIAN_POINT('',(0.,10.,0.));
#5=DIRECTION('',(1.,0.,0.));
#6=DIRECTION('',(0.,1.,0.));
#7=VERTEX_POINT('',#1);
#8=VERTEX_POINT('',#2);
#9=VERTEX_POINT('',#3);
#10=VERTEX_POINT('',#4);
#11=VECTOR('',#5,1.);
#12=VECTOR('',#6,1.);
#13=LINE('',#1,#11);
#14=LINE('',#2,#12);
#15=LINE('',#3,#11);
#16=LINE('',#4,#12);
#17=EDGE_CURVE('',#7,#8,#13,.T.);
#18=EDGE_CURVE('',#8,#9,#14,.T.);
#19=EDGE_CURVE('',#9,#10,#15,.T.);
#20=EDGE_CURVE('',#10,#7,#16,.T.);
#21=ORIENTED_EDGE('',*,*,#17,.T.);
#22=ORIENTED_EDGE('',*,*,#18,.T.);
#23=ORIENTED_EDGE('',*,*,#19,.T.);
#24=ORIENTED_EDGE('',*,*,#20,.T.);
#25=EDGE_LOOP('',(#21,#22,#23,#24));
#26=FACE_OUTER_BOUND('',#25,.T.);
#27=(BOUNDED_SURFACE() B_SPLINE_SURFACE(1,1,((#1,#4),(#2,#3)),.UNSPECIFIED.,.F.,.F.,.F.) B_SPLINE_SURFACE_WITH_KNOTS((2,2),(2,2),(0.,1.),(0.,1.),.UNSPECIFIED.) RATIONAL_B_SPLINE_SURFACE(((1.,1.),(1.,1.))) REPRESENTATION_ITEM('') SURFACE());
#28=ADVANCED_FACE('',(#26),#27,.T.);
ENDSEC;
END-ISO-10303-21;
"""
        path = Path(tempfile.mkdtemp()) / "rational.stp"
        path.write_text(text, encoding="ascii")
        bundle = modelio.load_model(path)
        self.assertFalse(bundle.degraded)
        self.assertGreaterEqual(len(bundle.mesh.tris), 2)
        self.assertAlmostEqual(bundle.mesh.area(), 100.0, delta=1.0)

    def test_missing_file_raises(self):
        with self.assertRaises((FileNotFoundError, ValueError)):
            modelio.load_model("nonexistent.xyz")


# ---------------------------------------------------------------- F-02
class TestFeatures(Base):
    def test_blades(self):
        self.assertEqual(self.fs.blades, 12)

    def test_channel_min(self):
        self.assertAlmostEqual(self.fs.channel_min_mm, 8.0, delta=0.5)

    def test_wall_min(self):
        self.assertAlmostEqual(self.fs.wall_min_mm, 2.4, delta=0.2)

    def test_twist(self):
        self.assertAlmostEqual(self.fs.twist_deg, 38.0, delta=2.0)


# ---------------------------------------------------------------- F-03
class TestMachinability(Base):
    def test_index_range(self):
        r = machinability.analyze(self.bundle.mesh, self.fs, config.MACH_W,
                                  config.MACH_REF)
        self.assertTrue(0.0 <= r["index"] <= 1.0)
        self.assertIn(r["risk"], ("normal", "high"))

    def test_heatmap_svg(self):
        r = machinability.analyze(self.bundle.mesh, self.fs, config.MACH_W,
                                  config.MACH_REF)
        svg = machinability.heatmap_svg(r["field"])
        self.assertIn("<svg", svg)
        self.assertIn("rect", svg)


# ---------------------------------------------------------------- F-04/F-05/F-06/F-07
class TestKBRetrieveRules(Base):
    def test_kb_load(self):
        self.assertEqual(self.kb.versions()["rules"], "rules-1.0.0")

    def test_retrieve_topk(self):
        cases = retrieve.load_cases(config.CASES_JSON)
        hits = retrieve.search(self.feat, cases, top_k=config.RETRIEVE_TOP_K)
        self.assertEqual(len(hits), config.RETRIEVE_TOP_K)
        self.assertTrue(all(0 <= h["similarity"] <= 1.0 for h in hits))

    def test_tool_pruning(self):
        feasible = [t for t in self.tools
                    if rules.tool_feasible(self.rule_list, self.material, t,
                                           self.feat, self.machine)[0]]
        self.assertGreaterEqual(len(feasible), 3)

    def test_route_ops(self):
        template = self.kb.route_template("RT-IMPELLER-5AX")
        r = route.build_route(template, self.tools, self.feat)
        self.assertEqual(len(r), 7)
        semi = [op for op in r if op["type"] == "milling_semi"]
        self.assertAlmostEqual(semi[0]["allowance_mm"], 0.5)


# ---------------------------------------------------------------- F-08/F-09/F-10
class TestOptimizeLoop(Base):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.sur = surrogate.Surrogate()
        samples = json.loads((config.FIXTURES / "surrogate_samples.json").read_text(encoding="utf-8"))["samples"]
        cls.tool_by_d = {t["d_mm"]: t for t in cls.tools}
        cls.dev = cls.sur.train(samples, cls.material, cls.tool_by_d, seed=config.SEED)
        total_v = cls.fs.part_volume_mm3
        cls.env = optimize.EvalEnv(
            material=cls.material, machine=cls.machine, tools=cls.tools[:3],
            volumes={"open": total_v * 0.75, "narrow": total_v * 0.25},
            surrogate=cls.sur, fixed_time_min=78.0,
            fixed_machine_cost=546.0, material_cost=420.0,
            aux_cost=120.0, inspect_cost=90.0,
            quality_ref={"Fc_ref": 1200.0, "T_ref": 180.0},
            constraints={"cost_max": 1500.0, "rough_time_max": 45.0},
            finish_ra_um=1.6)
        cls.bounds = optimize.default_bounds(cls.env, 40.0, 60.0,
                                             2.0 * cls.fs.wall_min_mm)

    def test_surrogate_dev(self):
        self.assertLess(max(self.dev.values()), config.SURROGATE_MAX_DEV)

    def test_nsga2_runs(self):
        res = optimize.nsga2(self.env, self.bounds, pop_size=20, n_gen=10,
                             seed=config.SEED, time_limit_s=30)
        self.assertGreaterEqual(len(res["front"]), 1)

    def test_loop_converges(self):
        res = optimize.nsga2(self.env, self.bounds, pop_size=20, n_gen=5,
                             seed=config.SEED, time_limit_s=30)
        seeds = [list(r.x) for r in res["front"][:2]]
        lr = loopctl.run_loop(self.env, self.bounds, seeds, max_rounds=5, patience=2)
        self.assertLessEqual(lr["rounds"], 5)
        self.assertTrue(lr["converged"] or lr["rounds"] == 5)


# ---------------------------------------------------------------- F-11/F-12
class TestExplainExport(Base):
    def test_explain_basis(self):
        plan_detail = {"plan": {"tool": {"tool_id": "T-D20-EM"}, "vc": 55.0},
                       "zones": {"open": {"fz": 0.1, "ap": 15, "ae": 4,
                                          "n_rpm": 875, "vf": 350,
                                          "pred": {"Fc_N": 1050, "Pc_kW": 27.3,
                                                   "Ra_um": 1.2, "tool_life_min": 4},
                                          "spindle_load": 0.78}},
                       "cost_yuan": 1276, "time_min": 41, "quality": 0.86,
                       "max_load": 0.78, "n_viol": 0}
        ex = explain.explain_plan(plan_detail, self.feat, [], [],
                                  {"Fc_N": 0.06}, self.machine)
        self.assertIn("basis", ex)
        self.assertIn("risks", ex)

    def test_export_files(self):
        plan = {"plan_id": "P-TEST",
                "detail": {"plan": {"tool": {"tool_id": "T-D20-EM"}, "vc": 55.0},
                           "zones": {"open": {"fz": 0.1, "ap": 15, "ae": 4,
                                              "n_rpm": 875, "vf": 350,
                                              "pred": {"Fc_N": 1050, "Pc_kW": 27.3,
                                                       "Ra_um": 1.2, "tool_life_min": 4},
                                              "spindle_load": 0.78}},
                           "cost_yuan": 1276, "time_min": 41, "rough_time_min": 23.6,
                           "quality": 0.86, "max_load": 0.78}}
        with tempfile.TemporaryDirectory() as td:
            paths = export.export_plan(Path(td), "test_part", plan, [], self.feat,
                                       "<svg></svg>", {"basis": [], "risks": []})
            for p in paths.values():
                self.assertTrue(Path(p).exists())


class TestProgram(Base):
    def _report(self):
        plan = {"detail": {"plan": {"tool": {"tool_id": "T-D20-EM", "d_mm": 20}, "vc": 55.0},
                           "zones": {"narrow": {"fz": 0.08, "ap": 4.0, "ae": 2.0},
                                     "open": {"fz": 0.1, "ap": 12, "ae": 3.5}}}}
        return program.build_program(self.feat, plan, self.machine, self.tools, self.material)

    def test_program_checks_reread(self):
        report = self._report()
        self.assertEqual(report["tool_id"], "T-D6-BN")
        self.assertTrue(report["substituted"])
        self.assertLessEqual(1.2 * report["d_mm"], self.feat["channel_min_mm"] + 1e-6)
        self.assertTrue(report["syntax"]["ok"])
        self.assertEqual(report["syntax"]["pass_rate"], 1.0)
        self.assertEqual(report["collision"]["hits"], [])
        self.assertGreater(report["cutting_moves"], 0)

    def test_syntax_rejects_unknown_word(self):
        report = self._report()
        broken = report["text"].replace("M30", "G1 X1 Q9\nM30", 1)
        syn = program.check_syntax(broken)
        self.assertFalse(syn["ok"])
        self.assertLess(syn["pass_rate"], 1.0)

    def test_collision_rejects_hub_plunge(self):
        report = self._report()
        lines = []
        replaced = False
        for line in report["text"].splitlines():
            if not replaced and line.startswith("G1 X"):
                lines.append("G1 X2.000 Y0.000 F100.0")
                replaced = True
            else:
                lines.append(line)
        col = program.check_collision("\n".join(lines), self.feat,
                                      {"d_mm": report["d_mm"], "tool_id": report["tool_id"]},
                                      self.machine)
        self.assertTrue(any("进口眼" in h for h in col["hits"]))

    def test_drawing_rate(self):
        spec = json.loads(config.DRAWING.read_text(encoding="utf-8"))
        report = drawing.compare(self.feat, spec)
        self.assertGreaterEqual(report["rate"], 0.90)
        self.assertTrue(report["pass"])


if __name__ == "__main__":
    unittest.main(verbosity=2)
