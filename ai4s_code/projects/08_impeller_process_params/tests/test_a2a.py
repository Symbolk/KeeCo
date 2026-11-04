# -*- coding: utf-8 -*-
"""08 A2A 传输层冒烟（unittest + 标准库）。

fixtures/_build.py 已生成 kb/cases/surrogate_samples/STL；用默认合成 STL
真实跑 model + optimize（约数秒），同步任务直接 completed。
"""
import json
import os
import sys
import threading
import time
import unittest
import urllib.error
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
for path in (ROOT, os.path.dirname(os.path.dirname(ROOT))):
    if path not in sys.path:
        sys.path.insert(0, path)

from http.server import ThreadingHTTPServer  # noqa: E402

import config  # noqa: E402
import serve  # noqa: E402


def _http(method, url, payload=None, timeout=180):
    data = None
    headers = {}
    if payload is not None:
        data = json.dumps(payload).encode("utf-8")
        headers["Content-Type"] = "application/json"
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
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
        raw = result["message"]["parts"][0]["text"]
        try:
            return json.loads(raw)
        except (json.JSONDecodeError, TypeError):
            return {"error": raw}

    def test_agent_card(self):
        code, card = _http("GET", self.base + "/a2a/agent-card.json")
        self.assertEqual(code, 200)
        self.assertTrue(card["url"].endswith("/a2a/v1"))
        self.assertEqual({s["id"] for s in card["skills"]}, {"model", "optimize"})

    def test_model_then_optimize(self):
        # model
        task = {"action": "model", "path": str(config.MODEL_STL)}
        _, resp = self._rpc("SendMessage",
                            {"messageId": "m-model-1", "text": json.dumps(task)})
        result = resp["result"]
        self.assertEqual(result["status"], "completed")
        parsed = self._text(result)
        self.assertTrue(parsed["part_id"])
        self.assertIn("features", parsed)
        part_id = parsed["part_id"]
        # optimize（同进程状态）
        t0 = time.time()
        task2 = {"action": "optimize", "part_id": part_id}
        _, resp2 = self._rpc("SendMessage",
                              {"messageId": "m-opt-1", "text": json.dumps(task2)})
        elapsed = time.time() - t0
        result2 = resp2["result"]
        self.assertEqual(result2["status"], "completed")
        plans = self._text(result2)
        self.assertIn("plans", plans)
        self.assertGreaterEqual(len(plans["plans"]), 3)
        self.assertIn("pareto_front", plans)
        print("\n[08] optimize 真实耗时 %.1fs" % elapsed)

    def test_idempotent_model(self):
        task = {"action": "model", "path": str(config.MODEL_STL)}
        body = {"messageId": "m-model-idem", "text": json.dumps(task)}
        _, r1 = self._rpc("SendMessage", body, "a")
        _, r2 = self._rpc("SendMessage", body, "b")
        self.assertEqual(r1["result"]["taskId"], r2["result"]["taskId"])

    def test_optimize_without_model_fails(self):
        task = {"action": "optimize", "part_id": "no-such-part"}
        _, resp = self._rpc("SendMessage",
                            {"messageId": "m-opt-bad", "text": json.dumps(task)})
        self.assertEqual(resp["result"]["status"], "failed")

    def test_get_unknown_task(self):
        _, resp = self._rpc("GetTask", {"taskId": "task-nope"})
        self.assertEqual(resp["error"]["code"], -32602)

    def test_cancel_terminal_task(self):
        task = {"action": "model", "path": str(config.MODEL_STL)}
        _, sent = self._rpc("SendMessage",
                            {"messageId": "m-model-cancel", "text": json.dumps(task)})
        _, resp = self._rpc("CancelTask", {"taskId": sent["result"]["taskId"]})
        self.assertIn(resp["result"]["status"], ("completed", "failed", "canceled"))


class InputPathGuardTest(unittest.TestCase):
    """A6：推理输入路径守卫——模型 path 指向 ground_truth.json / eval/ 必须被拒。"""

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

    def _rpc(self, method, params, req_id="tg1"):
        return _http("POST", self.base + "/a2a/v1",
                     {"jsonrpc": "2.0", "id": req_id, "method": method,
                      "params": params})

    def test_model_ground_truth_rejected(self):
        evil = os.path.join(ROOT, "fixtures", "ground_truth.json")
        task = {"action": "model", "path": evil}
        _, resp = self._rpc("SendMessage",
                           {"messageId": "m-guard-gt-08", "text": json.dumps(task)})
        result = resp["result"]
        self.assertEqual(result["status"], "failed")
        self.assertIn("ground_truth", result["message"]["parts"][0]["text"])

    def test_model_eval_dir_rejected(self):
        evil = os.path.join(ROOT, "eval", "evil.stl")
        task = {"action": "model", "path": evil}
        _, resp = self._rpc("SendMessage",
                           {"messageId": "m-guard-eval-08", "text": json.dumps(task)})
        result = resp["result"]
        self.assertEqual(result["status"], "failed")
        self.assertIn("eval", result["message"]["parts"][0]["text"])


if __name__ == "__main__":
    unittest.main(verbosity=2)
