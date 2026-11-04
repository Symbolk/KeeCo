# -*- coding: utf-8 -*-
"""赛道 05 冒烟测试（零第三方依赖，直接 python tests/test_smoke.py 运行）。

覆盖：OOXML 读写、期间排序、可比识别、筛选权重、修正系数兜底、
历史底稿解析、DLOM 识别、端到端估值、勾稽校验、审计覆盖率。
"""
import os
import sys
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
if ROOT not in sys.path:
    sys.path.insert(0, ROOT)

import config  # noqa: E402
from valx import (adjustments, checks, comps, diff, docxio, ingest, mapping,  # noqa: E402
                  multiples, pipeline, valuation, xlsxio)

DATA = config.DATA_ROOT
HAS_DATA = os.path.isdir(DATA)
TF1 = ingest.scan_target(os.path.join(DATA, "标的1-JYHNT")) if HAS_DATA else None
TF5 = ingest.scan_target(os.path.join(DATA, "标的5-QAKJ")) if HAS_DATA else None
TF18 = ingest.scan_target(os.path.join(DATA, "标的18-GTJY")) if HAS_DATA else None
HIST1 = next((p for p in (TF1.historical if TF1 else []) if p.endswith((".xlsx", ".xlsm"))), None)
HIST5 = next((p for p in (TF5.historical if TF5 else []) if p.endswith((".xlsx", ".xlsm"))), None)


class TestOOXML(unittest.TestCase):
    def test_xlsx_roundtrip_with_formula(self):
        tmp = os.path.join(tempfile.mkdtemp(), "t.xlsx")
        xlsxio.write_workbook(tmp, [{
            "name": "测算",
            "rows": [["科目", "金额"],
                     ["净资产", 100.0],
                     ["乘数", (1.2, "B2/100")],
                     ["评估值", (120.0, "B2*B3")]],
        }])
        wb = xlsxio.read_workbook(tmp)
        xs = wb.sheet("测算")
        self.assertEqual(xs.text(1, 1), "科目")
        self.assertEqual(xs.num(2, 2), 100.0)
        self.assertAlmostEqual(xs.num(4, 2), 120.0)
        self.assertIn("B2*B3", xs.get(4, 2).formula)


class TestPeriod(unittest.TestCase):
    def test_period_sort_newest_first(self):
        periods = ["2023-12-31", "2025-01~05", "2024-12-31", "2025-05-31"]
        ordered = sorted(periods, key=mapping.period_sort_key)
        self.assertEqual(ordered[0], "2025-05-31")
        self.assertEqual(ordered[-1], "2023-12-31")


@unittest.skipUnless(HAS_DATA, "缺少赛道数据目录")
class TestUniverseAndSelect(unittest.TestCase):
    def test_load_universe_horizontal(self):
        rows, meta, issues = comps.load_universe(
            TF1.historical, target_id=TF1.target_id, target_name="")
        self.assertGreaterEqual(len(rows), 2)
        self.assertEqual(meta.get("mode"), "horizontal")
        self.assertTrue(any(r.get("pb") for r in rows))

    def test_select_weights_sum_to_one(self):
        rows, _meta, _ = comps.load_universe(TF1.historical, target_id=TF1.target_id)
        prof = {"business_scope": "混凝土、水泥制品生产销售", "main_business": ["商品混凝土"]}
        details, included = comps.select(rows, comps.make_context(
            mapping.load_financials(TF1), prof))
        self.assertGreaterEqual(len(included), 2)
        self.assertAlmostEqual(sum(c["weight"] for c in included), 1.0, places=3)
        for d in details:
            self.assertTrue(d["reason"])


class TestMultiples(unittest.TestCase):
    def test_correction_without_indicators_is_one(self):
        corr, detail = multiples.candidate_correction({}, {})
        self.assertEqual(corr, 1.0)
        self.assertEqual(detail["categories"], {})

    def test_score_direction(self):
        self.assertGreater(multiples.score_indicator(10.0, 20.0), 100.0)
        self.assertLess(multiples.score_indicator(20.0, 10.0), 100.0)


@unittest.skipUnless(HAS_DATA, "缺少赛道数据目录")
class TestHistoricalAndDiscount(unittest.TestCase):
    def test_read_historical_value(self):
        hist = diff.read_historical(HIST1)
        self.assertAlmostEqual(hist["values"].get("value", 0), 132667.12, places=2)
        self.assertEqual(hist.get("method"), "PB")

    def test_dlom_trade_table(self):
        disc = adjustments.load_discount(HIST1, scope="建筑材料 混凝土")
        self.assertAlmostEqual(disc["dlom"], 0.0775, places=4)

    def test_dlom_industry_table(self):
        disc = adjustments.load_discount(HIST5, scope="半导体 集成电路 测试")
        self.assertAlmostEqual(disc["dlom"], 0.291116, places=4)


@unittest.skipUnless(HAS_DATA, "缺少赛道数据目录")
class TestPipeline(unittest.TestCase):
    def test_full_run_target1(self):
        res = pipeline.analyze(TF1, write_files=False)
        self.assertEqual(res["valuation"]["conclusion"]["status"], "初步结论")
        self.assertGreater(res["valuation"]["valuation"]["mid"], 0)
        self.assertGreaterEqual(res["audit"]["coverage"], 0.95)
        self.assertTrue(res["comparables"]["included"])

    def test_gap_target18(self):
        res = pipeline.analyze(TF18, write_files=False)
        self.assertEqual(res["valuation"]["conclusion"]["status"], "数据不足")
        self.assertEqual(len(res["comparables"]["included"]), 0)

    def test_checks_five_rules(self):
        fd = mapping.load_financials(TF1)
        items, summary = checks.run_checks(fd)
        self.assertEqual(len(items), 5)
        self.assertIn("asset=liab+equity", [i["rule"] for i in items])


QAKJ_HIST = os.path.normpath(os.path.join(
    ROOT, "..", "..", "data", "标的5-QAKJ-历史估值底稿.xlsx"))


class TestBookEquityBase(unittest.TestCase):
    def test_pb_multiplies_full_book_equity(self):
        book = 63159.85
        weighted = 3.682481
        dlom = 0.334657
        non_op = 21684.59
        fd = mapping.FinancialData("")
        fd.periods = ["2024"]
        fd.accounts = {"equity": {"2024": book}}
        mult = {
            "correction": {"overall": 1.0},
            "candidates": [],
            "valuation_candidates": [{
                "name": "可比", "PB": weighted, "correction": 1.0,
            }],
            "by_multiple": {"PB": {"median": weighted, "weighted_adj": weighted}},
        }
        adj = {"dlom": dlom, "dloc": 0.0, "non_operating": non_op}
        valu = valuation.run_valuation(fd, mult, adj, 4)
        expected = book * weighted * (1 - dlom) + non_op
        self.assertFalse(valu["reconciliation"]["operating_separated"])
        self.assertAlmostEqual(valu["valuation"]["mid"], expected, places=2)

    @unittest.skipUnless(os.path.isfile(QAKJ_HIST), "缺少标的5重建底稿")
    def test_qakj_draft_labels(self):
        hist = diff.read_historical(QAKJ_HIST)
        self.assertEqual(hist.get("method"), "PB")
        self.assertAlmostEqual(hist["values"]["value"], 123303.60, places=2)
        self.assertAlmostEqual(hist["values"]["operating_equity"], 41475.25, places=2)
        self.assertAlmostEqual(hist["values"]["non_operating"], 21684.59, places=2)
        self.assertAlmostEqual(hist["values"]["dlom"], 0.334657, places=6)


if __name__ == "__main__":
    unittest.main(verbosity=2)
