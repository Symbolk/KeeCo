"""赛道 04 A2A 适配冒烟测试（unittest，纯标准库）。

本地起 serve（随机端口），数据根指向空临时目录（无证据帧）：
- 任务走 ``working`` + ``GetTask`` 轮询的异步状态机；
- 数据根缺失路径真实走到 failed，错误文本明确。
不接触 extracted 截图、评测或标注集。
"""

from __future__ import annotations

import json
import sys
import tempfile
import threading
import time
import unittest
import urllib.error
from pathlib import Path
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT.parents[1]))

from agentkit.a2a import bind_server  # noqa: E402
import serve  # noqa: E402


class A2ATest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls._tmp = tempfile.TemporaryDirectory()
        data_root = Path(cls._tmp.name) / "extracted"
        data_root.mkdir()  # 空目录：存在但无任何帧
        cls.svc = serve.Service(str(data_root))
        cls.a2a = serve._make_a2a(cls.svc)
        cls.httpd = bind_server("127.0.0.1", 0, serve._handler(cls.svc, cls.a2a))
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
        with urlopen(request, timeout=30) as resp:
            return json.loads(resp.read().decode("utf-8"))

    def _send(self, message_id, task):
        return self._rpc("message/send", {
            "messageId": message_id, "text": json.dumps(task, ensure_ascii=False),
        })

    def _poll(self, task_id, timeout=15.0):
        deadline = time.time() + timeout
        task = None
        while time.time() < deadline:
            task = self._rpc("tasks/get", {"taskId": task_id})["result"]
            if task["status"] not in ("submitted", "working"):
                return task
            time.sleep(0.1)
        return task

    def test_agent_card_fields(self):
        status, card = self._get("/a2a/agent-card.json")
        self.assertEqual(status, 200)
        self.assertEqual(card["protocolVersion"], "1.0")
        self.assertEqual(card["url"], self.base + "/a2a/v1")
        self.assertTrue(card["skills"])

    def test_send_async_then_failed_on_missing_frames(self):
        response = self._send("m-001", {
            "instruction": "巡检摄像头", "max_cameras": 1, "frames_per_camera": 1,
        })
        task = response["result"]
        self.assertIn(task["status"], ("working", "submitted", "failed"))
        task = self._poll(task["taskId"])
        self.assertEqual(task["status"], "failed")
        text = task["message"]["parts"][0]["text"]
        self.assertIn("证据帧", text)

    def test_idempotent_same_message_id(self):
        task_input = {"instruction": "巡检", "max_cameras": 1, "frames_per_camera": 1}
        first = self._send("m-idem", task_input)["result"]
        second = self._send("m-idem", task_input)["result"]
        self.assertEqual(first["taskId"], second["taskId"])

    def test_error_and_cancel_paths(self):
        unknown = self._rpc("tasks/get", {"taskId": "task-no"})
        self.assertEqual(unknown["error"]["code"], -32602)
        bad_method = self._rpc("x/y", {})
        self.assertEqual(bad_method["error"]["code"], -32601)
        task = self._send("m-cancel", {"instruction": "巡检", "max_cameras": 1})["result"]
        canceled = self._rpc("tasks/cancel", {"taskId": task["taskId"]})["result"]
        self.assertEqual(canceled["taskId"], task["taskId"])
        # 后台 runner 会在取消标记后快速结束；终态保持 canceled 或 failed
        final = self._poll(task["taskId"])
        self.assertIn(final["status"], ("canceled", "failed"))


class TokenAuthTest(unittest.TestCase):
    """A2：开启 token 鉴权后，无/错 token → 401；正确 token → 正常；card 公开。"""

    @classmethod
    def setUpClass(cls):
        cls._tmp = tempfile.TemporaryDirectory()
        data_root = Path(cls._tmp.name) / "extracted"
        data_root.mkdir()
        cls.svc = serve.Service(str(data_root))
        cls.a2a = serve._make_a2a(cls.svc, token="tok-04")
        cls.httpd = bind_server("127.0.0.1", 0, serve._handler(cls.svc, cls.a2a))
        cls.base = f"http://127.0.0.1:{cls.httpd.server_address[1]}"
        cls._thread = threading.Thread(target=cls.httpd.serve_forever, daemon=True)
        cls._thread.start()
        cls.gt = str(ROOT.parent / "07_capacity_scheduling" / "fixtures"
                     / "ground_truth.json")

    @classmethod
    def tearDownClass(cls):
        cls.httpd.shutdown()
        cls.httpd.server_close()
        cls._tmp.cleanup()

    def _get(self, path):
        with urlopen(self.base + path, timeout=30) as resp:
            return resp.status, json.loads(resp.read().decode("utf-8"))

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
        code, body = self._post("/a2a/v1", {"jsonrpc": "2.0", "id": "t",
                                            "method": "tasks/list", "params": {}},
                                token="nope")
        self.assertEqual(code, 401)

    def test_correct_token_ok(self):
        code, body = self._post("/a2a/v1", {"jsonrpc": "2.0", "id": "t",
                                            "method": "tasks/list", "params": {}},
                                token="tok-04")
        self.assertEqual(code, 200)
        self.assertIn("result", body)

    def test_agent_card_public_without_token(self):
        status, card = self._get("/a2a/agent-card.json")
        self.assertEqual(status, 200)

    def test_business_endpoint_no_token_rejected(self):
        code, body = self._post("/task", {"instruction": "x"})
        self.assertEqual(code, 401)
        self.assertEqual(body["error"], "unauthorized")

    def test_eval_labels_ground_truth_rejected(self):
        code, body = self._post("/eval", {"labels": self.gt, "mode": "single"},
                                token="tok-04")
        self.assertEqual(code, 400)
        self.assertIn("ground_truth", body["error"])


if __name__ == "__main__":
    unittest.main(verbosity=2)
