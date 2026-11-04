"""冒烟测试：只用标准库 unittest，验证模型与推理链路的硬约束。

运行：``python -m unittest discover -s tests -v``（在项目根目录执行）。
若本机没有开发集 xlsx，依赖数据的用例会自动跳过，纯逻辑用例照常执行。
"""

from __future__ import annotations

import json
import os
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from steel_diag.config import (  # noqa: E402
    LABEL_COLUMNS,
    NORMAL_LABEL,
    RISK_TO_PRIORITY,
    SEVERITY_TO_RISK,
)
from steel_diag.dataset import (  # noqa: E402
    LEAK_PRONE,
    assert_no_leakage,
    load_dataset,
)
from steel_diag.diagnose import diagnose  # noqa: E402
from steel_diag.features import feature_names  # noqa: E402
from steel_diag.knowledge import KnowledgeBase  # noqa: E402
from steel_diag.model import DeviceModel, load_all  # noqa: E402
from steel_diag.xlsx_reader import read_workbook  # noqa: E402

DATA = Path(
    os.environ.get(
        "STEEL_DATA",
        ROOT.parents[1]
        / "钢铁设备故障预测与根因诊断智能体数据材料-29"
        / "钢铁设备数据集_开发集.xlsx",
    )
)
MODELS = ROOT / "models"
KNOWLEDGE = ROOT / "knowledge"


def _require_data() -> None:
    if not DATA.exists():
        raise unittest.SkipTest(f"开发集不存在：{DATA}")


def _require_models() -> None:
    if not MODELS.exists() or not list(MODELS.glob("*.json")):
        raise unittest.SkipTest("尚未训练模型（先执行 train.py）")


class TestLeakageGuard(unittest.TestCase):
    def test_whitelist_disjoint_from_labels(self) -> None:
        self.assertFalse(LEAK_PRONE, f"特征列与标签列相交：{sorted(LEAK_PRONE)}")
        assert_no_leakage(list(feature_names()))

    def test_label_column_rejected(self) -> None:
        for column in LABEL_COLUMNS:
            with self.assertRaises(AssertionError):
                assert_no_leakage([*feature_names(), column])

    def test_unknown_feature_rejected(self) -> None:
        with self.assertRaises(AssertionError):
            assert_no_leakage([*feature_names(), "记录编号"])


class TestWorkbookRead(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        _require_data()
        cls.workbook = read_workbook(DATA)

    def test_sheet_count_and_rows(self) -> None:
        self.assertEqual(len(self.workbook), 6)
        self.assertEqual(sum(len(rows) for _, rows in self.workbook.values()), 24000)
        for name, (header, rows) in self.workbook.items():
            self.assertEqual(len(rows), 4000, name)
            self.assertIn("故障类型", header)
            self.assertIn("转速(rpm)", header)


class TestDatasetGuards(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        _require_data()
        cls.grouped, cls.report = load_dataset(DATA)

    def test_six_devices(self) -> None:
        self.assertEqual(len(self.grouped), 6)
        self.assertEqual(self.report.total_rows, 24000)
        self.assertFalse(self.report.duplicate_ids)

    def test_features_never_include_labels(self) -> None:
        for records in self.grouped.values():
            for record in records[:50]:
                self.assertFalse(set(record.raw) & set(LABEL_COLUMNS))


class TestKnowledgeBase(unittest.TestCase):
    def test_loads_and_has_limits(self) -> None:
        kb = KnowledgeBase.load(KNOWLEDGE)
        self.assertGreaterEqual(len(kb.sources), 1)
        for key in ("振动报警", "振动危险", "轴承温度报警", "轴承温度危险"):
            self.assertIn(key, kb.limits)

    def test_severity_five_never_observes(self) -> None:
        kb = KnowledgeBase.load(KNOWLEDGE)
        for measures in (kb.measures("轴承磨损", 5), kb.measures("润滑故障", 5)):
            self.assertFalse(any("继续观察" in item for item in measures))
            self.assertTrue(any("停机" in item for item in measures))


class TestModelLoading(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        _require_models()
        cls.models = load_all(MODELS)

    def test_all_devices_loaded(self) -> None:
        self.assertEqual(len(self.models), 6)
        for model in self.models.values():
            self.assertTrue(model.severity_cuts_by_type)
            self.assertTrue(model.state_cuts_by_type)

    def test_round_trip_is_lossless(self) -> None:
        for device, model in self.models.items():
            payload = model.to_dict()
            restored = DeviceModel.from_dict(json.loads(json.dumps(payload)))
            self.assertEqual(restored.to_dict(), payload, device)


class TestDiagnosisContract(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        _require_data()
        _require_models()
        cls.grouped, _ = load_dataset(DATA)
        cls.models = load_all(MODELS)
        cls.kb = KnowledgeBase.load(KNOWLEDGE)
        cls.samples = []
        for device, records in cls.grouped.items():
            faults = [r for r in records if not r.is_normal]
            normals = [r for r in records if r.is_normal]
            if faults:
                cls.samples.append(faults[0])
            if normals:
                cls.samples.append(normals[0])

    def test_output_contract(self) -> None:
        for record in self.samples:
            out = diagnose(record, self.models[record.device], self.kb)
            self.assertEqual(out["device_type"], record.device)
            self.assertIn(out["severity"], (1, 2, 3, 4, 5))
            self.assertEqual(out["risk_level"], SEVERITY_TO_RISK[out["severity"]])
            self.assertEqual(out["priority"], RISK_TO_PRIORITY[out["risk_level"]])
            self.assertGreaterEqual(len(out["evidence"]), 3)
            self.assertLessEqual(len(out["root_causes"]), 3)
            self.assertLessEqual(len(out["shap_top3"]), 3)
            self.assertTrue(out["measures"])
            confidences = [item["confidence"] for item in out["root_causes"]]
            self.assertEqual(confidences, sorted(confidences, reverse=True))
            for cause in out["root_causes"]:
                self.assertTrue(cause["evidence"])
            self.assertFalse(out["is_fault"] and out["severity"] == 1)
            if not out["is_fault"]:
                self.assertEqual(out["fault_type"], NORMAL_LABEL)

    def test_deterministic(self) -> None:
        for record in self.samples[:3]:
            model = self.models[record.device]
            first = diagnose(record, model, self.kb)
            second = diagnose(record, model, self.kb)
            self.assertEqual(json.dumps(first, sort_keys=True, ensure_ascii=False),
                             json.dumps(second, sort_keys=True, ensure_ascii=False))


if __name__ == "__main__":
    unittest.main(verbosity=2)
