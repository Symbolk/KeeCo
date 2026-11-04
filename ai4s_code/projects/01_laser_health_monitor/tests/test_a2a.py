"""赛道 01 A2A 适配冒烟测试（unittest，纯标准库）。

在临时目录合成 300 分钟 ``telemetry_1min.csv``，本地起 serve（随机端口），
真实走 ``laser_monitor`` 回放流水线；不接触任何 fixtures / 标签 / 数据包。
"""

from __future__ import annotations

import json
import sys
import tempfile
import threading
import unittest
from pathlib import Path
from urllib.request import Request, urlopen

PROJECT_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(PROJECT_ROOT))

import serve  # noqa: E402

NUMERIC_FIELDS = (
    "osc_power_W", "pump_power_W", "drive_current_A", "head_temperature_C",
    "pump_setpoint_W", "osc_rms_pct", "repetition_frequency_Hz",
    "frequency_std_Hz", "last_lock_duration_s", "spectrum_center_nm",
    "spectrum_fwhm_nm", "osc_valid_samples", "counter_valid_gates",
    "cw_spike_ratio",
)

BASE_ROW = {
    "osc_power_W": "32.5", "pump_power_W": "210.0", "drive_current_A": "12.0",
    "head_temperature_C": "38.0", "pump_setpoint_W": "210.0", "osc_rms_pct": "0.8",
    "repetition_frequency_Hz": "80.0", "frequency_std_Hz": "0.2",
    "last_lock_duration_s": "120.0", "spectrum_center_nm": "1064.0",
    "spectrum_fwhm_nm": "0.12", "osc_valid_samples": "1000",
    "counter_valid_gates": "1000", "cw_spike_ratio": "0.05",
}

MINUTES = 300


def _make_data_dir(root: Path) -> Path:
    data = root / "data"
    data.mkdir()
    lines = [",".join(["timestamp", *NUMERIC_FIELDS])]
    for index in range(MINUTES):
        hour = 10 + index // 60
        minute = index % 60
        stamp = f"2026-08-26T{hour:02d}:{minute:02d}:00+08:00"
        row = [stamp] + [BASE_ROW[name] for name in NUMERIC_FIELDS]
        lines.append(",".join(row))
    (data / "telemetry_1min.csv").write_text("\n".join(lines), encoding="utf-8")
    return data


class A2ATest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls._tmp = tempfile.TemporaryDirectory()
        cls.data_dir = _make_data_dir(Path(cls._tmp.name))
        cls.httpd = serve.make_server("127.0.0.1", 0)
        cls.base = f"http://127.0.0.1:{cls.httpd.server_address[1]}"
        cls._thread = threading.Thread(target=cls.httpd.serve_forever, daemon=True)
        cls._thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.httpd.shutdown()
        cls.httpd.server_close()
        cls._tmp.cleanup()

    def _get(self, path):
        with urlopen(self.base + path, timeout=30) as resp:
            return resp.status, json.loads(resp.read().decode("utf-8"))

    def _rpc(self, method, params, req_id="r1"):
        payload = json.dumps({
            "jsonrpc": "2.0", "id": req_id, "method": method, "params": params,
        }).encode("utf-8")
        request = Request(self.base + "/a2a/v1", data=payload,
                          headers={"Content-Type": "application/json"})
        with urlopen(request, timeout=60) as resp:
            return json.loads(resp.read().decode("utf-8"))

    def _send(self, message_id, task):
        return self._rpc("message/send", {
            "messageId": message_id, "text": json.dumps(task, ensure_ascii=False),
        })

    def test_agent_card_fields(self):
        status, card = self._get("/a2a/agent-card.json")
        self.assertEqual(status, 200)
        self.assertEqual(card["protocolVersion"], "1.0")
        self.assertEqual(card["protocolBinding"], "JSONRPC")
        self.assertEqual(card["url"], self.base + "/a2a/v1")
        self.assertEqual(card["defaultInputModes"], ["text"])
        self.assertEqual(card["defaultOutputModes"], ["text"])
        self.assertTrue(card["skills"])
        self.assertTrue(card["name"])
        self.assertTrue(card["description"])

    def test_health_endpoint(self):
        status, body = self._get("/health")
        self.assertEqual(status, 200)
        self.assertEqual(body["status"], "ok")

    def test_send_completed_with_json_result(self):
        response = self._send("m-001", {"data_dir": str(self.data_dir)})
        task = response["result"]
        self.assertEqual(task["status"], "completed")
        message = task["message"]
        self.assertEqual(message["role"], "agent")
        self.assertEqual(message["parts"][0]["kind"], "text")
        result = json.loads(message["parts"][0]["text"])
        self.assertEqual(result["minutes_expected"], MINUTES)
        self.assertEqual(result["minutes_processed"], MINUTES)
        self.assertIsInstance(result["anomalies"], int)
        self.assertIsInstance(result["warnings"], int)
        self.assertIn("last_health", result)

    def test_idempotent_same_message_id(self):
        task = {"data_dir": str(self.data_dir), "limit": 120}
        first = self._send("m-idem", task)["result"]
        second = self._send("m-idem", task)["result"]
        self.assertEqual(first["taskId"], second["taskId"])
        self.assertEqual(first["status"], second["status"])

    def test_get_task_and_unknown_task(self):
        task = self._send("m-get", {"data_dir": str(self.data_dir)})["result"]
        fetched = self._rpc("tasks/get", {"taskId": task["taskId"]})["result"]
        self.assertEqual(fetched["taskId"], task["taskId"])
        self.assertEqual(fetched["status"], "completed")
        unknown = self._rpc("tasks/get", {"taskId": "task-not-exist"})
        self.assertEqual(unknown["error"]["code"], -32602)

    def test_unknown_method_and_cancel(self):
        bad = self._rpc("nope/wrong", {})
        self.assertEqual(bad["error"]["code"], -32601)
        task = self._send("m-cancel", {"data_dir": str(self.data_dir)})["result"]
        canceled = self._rpc("tasks/cancel", {"taskId": task["taskId"]})["result"]
        self.assertEqual(canceled["status"], "completed")  # 已终态保持原状

    def test_bad_data_dir_failed(self):
        response = self._send("m-bad", {"data_dir": str(self.data_dir.parent / "nope")})
        task = response["result"]
        self.assertEqual(task["status"], "failed")
        text = task["message"]["parts"][0]["text"]
        self.assertIn("telemetry_1min.csv", text)


class InputPathGuardTest(unittest.TestCase):
    """A6：推理输入路径守卫——data_dir 指向 ground_truth.json / eval/ 必须被拒。"""

    @classmethod
    def setUpClass(cls):
        cls.httpd = serve.make_server("127.0.0.1", 0)
        cls.base = f"http://127.0.0.1:{cls.httpd.server_address[1]}"
        cls._thread = threading.Thread(target=cls.httpd.serve_forever, daemon=True)
        cls._thread.start()
        # 跨项目指向 07 的 fixtures/ground_truth.json（任何 fixtures 下的真值都拒）
        cls.gt = str(PROJECT_ROOT.parent / "07_capacity_scheduling"
                     / "fixtures" / "ground_truth.json")
        cls.evil_eval = str(PROJECT_ROOT / "eval" / "evil.csv")

    @classmethod
    def tearDownClass(cls):
        cls.httpd.shutdown()
        cls.httpd.server_close()

    def _send(self, message_id, task):
        payload = json.dumps({
            "jsonrpc": "2.0", "id": "g1", "method": "message/send",
            "params": {"messageId": message_id, "text": json.dumps(task, ensure_ascii=False)},
        }).encode("utf-8")
        request = Request(self.base + "/a2a/v1", data=payload,
                          headers={"Content-Type": "application/json"})
        with urlopen(request, timeout=60) as resp:
            return json.loads(resp.read().decode("utf-8"))

    def test_data_dir_ground_truth_rejected(self):
        task = self._send("m-guard-gt-01", {"data_dir": self.gt})["result"]
        self.assertEqual(task["status"], "failed")
        self.assertIn("ground_truth", task["message"]["parts"][0]["text"])

    def test_data_dir_eval_rejected(self):
        task = self._send("m-guard-eval-01", {"data_dir": self.evil_eval})["result"]
        self.assertEqual(task["status"], "failed")
        self.assertIn("eval", task["message"]["parts"][0]["text"])


if __name__ == "__main__":
    unittest.main(verbosity=2)
