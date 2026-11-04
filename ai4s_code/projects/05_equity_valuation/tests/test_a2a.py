# -*- coding: utf-8 -*-
"""05 A2A 传输层冒烟（unittest + 标准库）。

策略：本机无真实资料包，用不存在的 target / 缺失 data_root 走真实失败路径
（状态 failed + 明确错误），不伪造成功结果。
"""
import json
import os
import sys
import threading
import unittest
import urllib.error
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
for path in (ROOT, os.path.dirname(os.path.dirname(ROOT))):
    if path not in sys.path:
        sys.path.insert(0, path)

from http.server import ThreadingHTTPServer  # noqa: E402

import serve  # noqa: E402


def _http(method, url, payload=None):
    data = None
    headers = {}
    if payload is not None:
        data = json.dumps(payload).encode("utf-8")
        headers["Content-Type"] = "application/json"
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            return resp.status, json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        return exc.code, json.loads(exc.read().decode("utf-8"))


class A2ASmokeTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.srv = ThreadingHTTPServer(("127.0.0.1", 0), serve.Handler)
        cls.port = cls.srv.server_address[1]
        cls.base = "http://127.0.0.1:%d" % cls.port
        cls.thread = threading.Thread(target=cls.srv.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.srv.shutdown()

    def _rpc(self, method, params, req_id="t1"):
        return _http("POST", self.base + "/a2a/v1",
                     {"jsonrpc": "2.0", "id": req_id, "method": method,
                      "params": params})

    @staticmethod
    def _text(result):
        """任务 message.text：成功为 JSON 文本；失败可能是 plain 错误串，宽容解析。"""
        raw = result["message"]["parts"][0]["text"]
        try:
            return json.loads(raw)
        except (json.JSONDecodeError, TypeError):
            return {"error": raw}

    def test_agent_card(self):
        code, card = _http("GET", self.base + "/a2a/agent-card.json")
        self.assertEqual(code, 200)
        self.assertEqual(card["protocolVersion"], "1.0")
        self.assertEqual(card["protocolBinding"], "JSONRPC")
        self.assertTrue(card["url"].endswith("/a2a/v1"))
        self.assertTrue(card["skills"])
        self.assertEqual(card["defaultInputModes"], ["text"])

    def test_send_message_failed_for_unknown_target(self):
        task = {"target": "不存在的标的-NOPE"}
        code, resp = self._rpc("SendMessage",
                               {"messageId": "m-fail-1", "text": json.dumps(task)})
        self.assertEqual(code, 200)
        self.assertNotIn("error", resp)
        result = resp["result"]
        # 本机无资料根：同步任务直接终态 failed，错误信息明确
        self.assertEqual(result["status"], "failed")
        err = self._text(result)
        self.assertIn("error", err)
        self.assertTrue(err["error"])

    def test_idempotent_message_id(self):
        task = {"target": "不存在的标的-NOPE"}
        body = {"messageId": "m-idem-1", "text": json.dumps(task)}
        _, r1 = self._rpc("SendMessage", body, "a")
        _, r2 = self._rpc("SendMessage", body, "b")
        self.assertEqual(r1["result"]["taskId"], r2["result"]["taskId"])

    def test_get_unknown_task(self):
        _, resp = self._rpc("GetTask", {"taskId": "task-not-exist"})
        self.assertIn("error", resp)
        self.assertEqual(resp["error"]["code"], -32602)

    def test_cancel_terminal_task_keeps_state(self):
        task = {"target": "不存在的标的-NOPE"}
        _, sent = self._rpc("SendMessage",
                            {"messageId": "m-cancel-1", "text": json.dumps(task)})
        task_id = sent["result"]["taskId"]
        _, resp = self._rpc("CancelTask", {"taskId": task_id})
        self.assertNotIn("error", resp)
        self.assertIn(resp["result"]["status"], ("failed", "completed", "canceled"))


class InputPathGuardTest(unittest.TestCase):
    """A6：推理输入路径守卫——data_root 指向 ground_truth.json / eval/ 必须被拒。"""

    @classmethod
    def setUpClass(cls):
        cls.srv = ThreadingHTTPServer(("127.0.0.1", 0), serve.Handler)
        cls.port = cls.srv.server_address[1]
        cls.base = "http://127.0.0.1:%d" % cls.port
        cls.thread = threading.Thread(target=cls.srv.serve_forever, daemon=True)
        cls.thread.start()
        # 跨项目指向 07 的 fixtures/ground_truth.json
        cls.gt = os.path.join(ROOT, "..", "07_capacity_scheduling", "fixtures",
                               "ground_truth.json")
        cls.evil_eval = os.path.join(ROOT, "eval", "evil.json")

    @classmethod
    def tearDownClass(cls):
        cls.srv.shutdown()

    def _rpc(self, method, params, req_id="tg1"):
        return _http("POST", self.base + "/a2a/v1",
                     {"jsonrpc": "2.0", "id": req_id, "method": method,
                      "params": params})

    def test_data_root_ground_truth_rejected(self):
        task = {"target": "t", "data_root": self.gt}
        _, resp = self._rpc("SendMessage",
                           {"messageId": "m-guard-gt-05", "text": json.dumps(task)})
        result = resp["result"]
        self.assertEqual(result["status"], "failed")
        self.assertIn("ground_truth", result["message"]["parts"][0]["text"])

    def test_data_root_eval_rejected(self):
        task = {"target": "t", "data_root": self.evil_eval}
        _, resp = self._rpc("SendMessage",
                           {"messageId": "m-guard-eval-05", "text": json.dumps(task)})
        result = resp["result"]
        self.assertEqual(result["status"], "failed")
        self.assertIn("eval", result["message"]["parts"][0]["text"])

    def test_http_valuation_bad_data_root_400(self):
        code, body = _http("POST", self.base + "/valuation",
                            {"target": "t", "data_root": self.gt})
        self.assertEqual(code, 400)
        self.assertIn("ground_truth", body["error"])


if __name__ == "__main__":
    unittest.main(verbosity=2)
