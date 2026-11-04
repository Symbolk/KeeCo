"""赛道 02 A2A 适配冒烟测试（unittest，纯标准库）。

本地起 serve（随机端口），构造 19 维原始特征，真实走 ``steel_diag`` 诊断链路；
不接触开发集 xlsx、评测或标签文件。
"""

from __future__ import annotations

import json
import sys
import threading
import unittest
import urllib.error
from pathlib import Path
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT.parents[1]))

import serve  # noqa: E402
from agentkit.a2a import bind_server  # noqa: E402

DEVICE = "主轧机电机"
RAW = {
    "转速(rpm)": 1480.0, "转频(Hz)": 24.67, "电机电流(A)": 45.0,
    "X向振动(mm/s)": 1.8, "Y向振动(mm/s)": 1.6, "最大振动(mm/s)": 2.2,
    "振动均方根": 1.5, "驱动端轴承温度(°C)": 62.0, "非驱动端轴承温度(°C)": 55.0,
    "包络谱峰值(g)": 0.35, "BPFO幅值(g)": 0.1, "BPFI幅值(g)": 0.12,
    "BSF幅值(g)": 0.08, "啮合频率幅值(g)": 0.15, "1X转频幅值(mm/s)": 1.2,
    "BPFO频率(Hz)": 120.0, "BPFI频率(Hz)": 150.0, "BSF频率(Hz)": 80.0,
    "啮合频率(Hz)": 300.0,
}


class A2ATest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.httpd = bind_server("127.0.0.1", 0, serve.Handler)
        cls.base = f"http://127.0.0.1:{cls.httpd.server_address[1]}"
        cls._thread = threading.Thread(target=cls.httpd.serve_forever, daemon=True)
        cls._thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.httpd.shutdown()
        cls.httpd.server_close()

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
        self.assertEqual(card["url"], self.base + "/a2a/v1")
        self.assertTrue(card["skills"])

    def test_legacy_routes_still_work(self):
        status, body = self._get("/health")
        self.assertEqual(status, 200)
        self.assertEqual(body["status"], "ok")
        status, body = self._get("/models")
        self.assertEqual(status, 200)
        self.assertIn(DEVICE, body["devices"])

    def test_send_single_diagnosis(self):
        response = self._send("m-001", {"device_type": DEVICE, "raw": RAW})
        task = response["result"]
        self.assertEqual(task["status"], "completed")
        result = json.loads(task["message"]["parts"][0]["text"])
        self.assertEqual(result["device_type"], DEVICE)
        self.assertIn(result["severity"], (1, 2, 3, 4, 5))
        self.assertIn("evidence", result)
        self.assertIn("root_causes", result)
        self.assertIn("measures", result)

    def test_send_batch(self):
        response = self._send("m-batch", {
            "device_type": DEVICE, "records": [{"raw": RAW}, {"raw": RAW}],
        })
        task = response["result"]
        self.assertEqual(task["status"], "completed")
        result = json.loads(task["message"]["parts"][0]["text"])
        self.assertEqual(result["count"], 2)
        self.assertEqual(len(result["results"]), 2)

    def test_idempotent(self):
        task = {"device_type": DEVICE, "raw": RAW}
        first = self._send("m-idem", task)["result"]
        second = self._send("m-idem", task)["result"]
        self.assertEqual(first["taskId"], second["taskId"])

    def test_get_unknown_unknown_method_cancel(self):
        task = self._send("m-get", {"device_type": DEVICE, "raw": RAW})["result"]
        fetched = self._rpc("tasks/get", {"taskId": task["taskId"]})["result"]
        self.assertEqual(fetched["status"], "completed")
        unknown = self._rpc("tasks/get", {"taskId": "task-no"})
        self.assertEqual(unknown["error"]["code"], -32602)
        bad = self._rpc("foo/bar", {})
        self.assertEqual(bad["error"]["code"], -32601)
        canceled = self._rpc("tasks/cancel", {"taskId": task["taskId"]})["result"]
        self.assertEqual(canceled["status"], "completed")

    def test_unknown_device_failed(self):
        task = self._send("m-bad", {"device_type": "不存在的设备", "raw": RAW})["result"]
        self.assertEqual(task["status"], "failed")
        self.assertIn("未知设备类型", task["message"]["parts"][0]["text"])


class TokenAuthTest(unittest.TestCase):
    """A2：开启 token 鉴权后，无/错 token → 401；正确 token → 正常；card 公开。"""

    @classmethod
    def setUpClass(cls):
        serve._A2A_SERVER.token = "tok-02"
        cls.httpd = bind_server("127.0.0.1", 0, serve.Handler)
        cls.base = f"http://127.0.0.1:{cls.httpd.server_address[1]}"
        cls._thread = threading.Thread(target=cls.httpd.serve_forever, daemon=True)
        cls._thread.start()

    @classmethod
    def tearDownClass(cls):
        serve._A2A_SERVER.token = None
        cls.httpd.shutdown()
        cls.httpd.server_close()

    def _post(self, path, payload, token=None):
        request = Request(self.base + path,
                          data=json.dumps(payload).encode("utf-8"),
                          headers={"Content-Type": "application/json"})
        if token:
            request.add_header("Authorization", "Bearer %s" % token)
        try:
            with urlopen(request, timeout=30) as resp:
                return resp.status, json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as exc:
            return exc.code, json.loads(exc.read().decode("utf-8"))

    def test_no_token_rejected(self):
        code, body = self._post("/a2a/v1", {"jsonrpc": "2.0", "id": "t",
                                            "method": "tasks/list", "params": {}})
        self.assertEqual(code, 401)
        self.assertEqual(body["error"], "unauthorized")

    def test_wrong_token_rejected(self):
        code, _ = self._post("/a2a/v1", {"jsonrpc": "2.0", "id": "t",
                                         "method": "tasks/list", "params": {}},
                             token="nope")
        self.assertEqual(code, 401)

    def test_correct_token_ok(self):
        code, body = self._post("/a2a/v1", {"jsonrpc": "2.0", "id": "t",
                                            "method": "tasks/list", "params": {}},
                                token="tok-02")
        self.assertEqual(code, 200)
        self.assertIn("result", body)

    def test_agent_card_public_without_token(self):
        with urlopen(self.base + "/a2a/agent-card.json", timeout=30) as resp:
            self.assertEqual(resp.status, 200)

    def test_business_endpoint_no_token_rejected(self):
        code, body = self._post("/diagnose", {"device_type": DEVICE, "raw": RAW})
        self.assertEqual(code, 401)
        self.assertEqual(body["error"], "unauthorized")


if __name__ == "__main__":
    unittest.main(verbosity=2)
