"""赛道 01 冒烟测试：契约不变量 + 因果性（前缀一致性）。

运行::

    python -m unittest discover -s tests -v        # 在项目根目录执行

只依赖 Python 标准库；回放窗口取前若干分钟，秒级完成。
"""

from __future__ import annotations

import json
import sys
import unittest
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parent.parent
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

from laser_monitor import Model, Params  # noqa: E402
from laser_monitor.config import (  # noqa: E402
    CAUSE_CODES,
    KNOWLEDGE_DIR,
    REQUIRED_FAULT_TYPES,
    REQUIRED_SPARE_LINKS,
    RISK_LEVELS,
    SUBSYSTEMS,
)
from laser_monitor.ingest import NUMERIC_FIELDS, iter_packets  # noqa: E402
from laser_monitor.knowledge import KnowledgeBase  # noqa: E402

#: 默认数据包位置（可用环境变量 LASER_DATA 覆盖）
DEFAULT_DATA = (
    PROJECT_ROOT.parent.parent
    / "激光器健康监测与故障预测智能体数据材料-24"
    / "参赛数据包"
    / "data"
)

WINDOW = 2400  # 回放前 2400 分钟，覆盖首日基线冻结与早期事件


def _data_dir() -> Path:
    import os

    raw = os.environ.get("LASER_DATA")
    return Path(raw) if raw else DEFAULT_DATA


def _replay(minutes: int) -> list[dict]:
    model = Model()
    out: list[dict] = []
    for packet in iter_packets(_data_dir()):
        out.append(model.predict(packet))
        if len(out) >= minutes:
            break
    return out


class ContractTest(unittest.TestCase):
    """逐条校验 protocol/input_output_contract.json 的必填字段。"""

    @classmethod
    def setUpClass(cls) -> None:
        if not _data_dir().exists():
            raise unittest.SkipTest(f"未找到数据包：{_data_dir()}")
        cls.records = _replay(WINDOW)

    def test_required_fields_present(self) -> None:
        required = (
            "timestamp",
            "observed_until",
            "model_version",
            "health",
            "anomaly",
            "warning",
            "target_subsystem",
            "causes",
            "evidence",
            "troubleshooting_order",
            "baseline_deviation",
            "advice",
            "spare_recommendations",
        )
        for record in self.records:
            for key in required:
                self.assertIn(key, record, f"{record['timestamp']} 缺少字段 {key}")

    def test_causal_timestamp(self) -> None:
        for record in self.records:
            self.assertEqual(record["observed_until"], record["timestamp"])
            self.assertTrue(record["model_version"])

    def test_booleans(self) -> None:
        for record in self.records:
            self.assertIs(type(record["anomaly"]), bool)
            self.assertIs(type(record["warning"]), bool)

    def test_health_shape(self) -> None:
        for record in self.records:
            self.assertEqual(set(record["health"]), set(SUBSYSTEMS))
            for name, item in record["health"].items():
                self.assertIn(item["risk"], RISK_LEVELS)
                self.assertTrue(item["trend"])
                score = item["score"]
                if item["risk"] == "UNAVAILABLE":
                    self.assertIsNone(score, f"{record['timestamp']}/{name}")
                else:
                    self.assertIsInstance(score, float)
                    self.assertGreaterEqual(score, 0.0)
                    self.assertLessEqual(score, 100.0)

    def test_risk_matches_score(self) -> None:
        """同一子系统内，风险等级必须随分数单调（ALERT < WATCH < NORMAL）。"""
        for record in self.records:
            for item in record["health"].values():
                if item["risk"] == "UNAVAILABLE":
                    continue
                score = item["score"]
                if score <= 100 - 80 * 0.65 + 1e-9:
                    self.assertEqual(item["risk"], "ALERT")
                elif score <= 100 - 80 * 0.25 + 1e-9:
                    self.assertIn(item["risk"], ("WATCH", "ALERT"))

    def test_causes_shape(self) -> None:
        for record in self.records:
            causes = record["causes"]
            self.assertLessEqual(len(causes), 3)
            codes = [c["code"] for c in causes]
            self.assertEqual(len(codes), len(set(codes)))
            for code in codes:
                self.assertIn(code, CAUSE_CODES)
            confidences = [c["confidence"] for c in causes]
            self.assertEqual(confidences, sorted(confidences, reverse=True))
            for value in confidences:
                self.assertGreaterEqual(value, 0.0)
                self.assertLessEqual(value, 1.0)

    def test_alert_records_have_valid_evidence(self) -> None:
        telemetry = _telemetry_index()
        for record in self.records:
            if not (record["anomaly"] or record["warning"]):
                continue
            evidence = record["evidence"]
            self.assertTrue(evidence, f"{record['timestamp']} 报警缺证据")
            self.assertTrue(record["troubleshooting_order"])
            for item in evidence:
                self.assertLessEqual(item["timestamp"], record["timestamp"])
                self.assertIn(item["parameter"], NUMERIC_FIELDS)
                row = telemetry.get(item["timestamp"])
                self.assertIsNotNone(row, item["timestamp"])
                source = row[item["parameter"]]
                self.assertNotEqual(source, "")
                self.assertAlmostEqual(
                    float(item["value"]),
                    float(source),
                    delta=max(1e-6, abs(float(source)) * 1e-9),
                )

    def test_spare_recommendations_bounded(self) -> None:
        params = Params()
        for record in self.records:
            spares = record["spare_recommendations"]
            self.assertLessEqual(len(spares), params.spare_max)
            self.assertEqual(len(spares), len(set(spares)))
            if record["anomaly"] or record["warning"]:
                self.assertTrue(spares)

    def test_baseline_deviation_is_mapping(self) -> None:
        for record in self.records:
            self.assertIsInstance(record["baseline_deviation"], dict)


class CausalityTest(unittest.TestCase):
    """前缀一致性：短回放的输出必须与长回放的同一前缀逐条相同。

    若模型偷看了未来数据，该断言必然失败。这是无需人工检查的因果性回归。
    """

    def test_prefix_stability(self) -> None:
        if not _data_dir().exists():
            raise unittest.SkipTest(f"未找到数据包：{_data_dir()}")
        short = _replay(WINDOW)
        model = Model()
        long_records: list[dict] = []
        for packet in iter_packets(_data_dir()):
            long_records.append(model.predict(packet))
            if len(long_records) >= WINDOW * 2:
                break
        self.assertEqual(len(short), WINDOW)
        for index, (a, b) in enumerate(zip(short, long_records)):
            if _core(a) != _core(b):
                self.fail(f"第 {index} 条记录受未来数据影响：{a['timestamp']}")

    def test_determinism(self) -> None:
        if not _data_dir().exists():
            raise unittest.SkipTest(f"未找到数据包：{_data_dir()}")
        self.assertEqual(_replay(600), _replay(600))


class KnowledgeTest(unittest.TestCase):
    """验收 R10：≥5 类故障、≥10 项故障-备件关联。"""

    def test_coverage(self) -> None:
        coverage = KnowledgeBase.load(KNOWLEDGE_DIR).coverage()
        self.assertGreaterEqual(coverage["fault_modes"], REQUIRED_FAULT_TYPES)
        self.assertGreaterEqual(coverage["spare_links"], REQUIRED_SPARE_LINKS)
        self.assertTrue(coverage["fault_types_ok"])
        self.assertTrue(coverage["spare_links_ok"])


def _core(record: dict) -> str:
    """去掉审计字段后比较（审计字段含离线自检信息，不影响判定结论）。"""
    return json.dumps(
        {k: v for k, v in record.items() if k != "audit"}, sort_keys=True, ensure_ascii=False
    )


def _telemetry_index() -> dict[str, dict]:
    from laser_monitor.io_utils import read_csv

    return {
        row["timestamp"]: row for row in read_csv(_data_dir() / "telemetry_1min.csv")
    }


if __name__ == "__main__":
    unittest.main(verbosity=2)
