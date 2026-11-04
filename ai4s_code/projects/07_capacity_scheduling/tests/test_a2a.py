# -*- coding: utf-8 -*-
"""07 A2A 传输层冒烟（unittest + 标准库）。

用 fixtures/dataset.json 真实跑初始排产（约 20s），后台任务真实轮询 GetTask
至终态；不伪造、不跳过等待。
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
        cls.dataset_path = config.DATASET_PATH

    @classmethod
    def tearDownClass(cls):
        cls.srv.shutdown()

    def _rpc(self, method, params, req_id="t1"):
        return _http("POST", self.base + "/a2a/v1",
                     {"jsonrpc": "2.0", "id": req_id, "method": method,
                      "params": params})

    def _poll(self, task_id, timeout=180.0):
        deadline = time.time() + timeout
        while time.time() < deadline:
            _, resp = self._rpc("GetTask", {"taskId": task_id})
            task = resp.get("result")
            if task is not None and task["status"] in ("completed", "failed", "canceled"):
                return task
            time.sleep(1.0)
        raise AssertionError("任务未在超时内终态: %s" % task_id)

    def test_agent_card(self):
        code, card = _http("GET", self.base + "/a2a/agent-card.json")
        self.assertEqual(code, 200)
        self.assertEqual(card["protocolVersion"], "1.0")
        self.assertTrue(card["url"].endswith("/a2a/v1"))
        self.assertTrue(card["skills"])

    def test_schedule_long_task_completed(self):
        task = {"action": "schedule", "dataset": self.dataset_path}
        code, resp = self._rpc("SendMessage",
                               {"messageId": "m-sched-1", "text": json.dumps(task)})
        self.assertNotIn("error", resp)
        result = resp["result"]
        self.assertIn(result["status"], ("working", "submitted"))
        t0 = time.time()
        finished = self._poll(result["taskId"])
        elapsed = time.time() - t0
        self.assertEqual(finished["status"], "completed")
        payload = json.loads(finished["message"]["parts"][0]["text"])
        # 原 /schedule 输出结构：metrics / schedule / warnings / verification 齐全
        self.assertIn("metrics", payload)
        self.assertIn("schedule", payload)
        self.assertIn("verification", payload)
        self.assertIn("violations", payload["verification"])
        print("\n[07] schedule 真实轮询耗时 %.1fs" % elapsed)

    def test_idempotent_message_id(self):
        task = {"action": "schedule", "dataset": self.dataset_path}
        body = {"messageId": "m-sched-idem", "text": json.dumps(task)}
        _, r1 = self._rpc("SendMessage", body, "a")
        _, r2 = self._rpc("SendMessage", body, "b")
        self.assertEqual(r1["result"]["taskId"], r2["result"]["taskId"])

    def test_get_unknown_task(self):
        _, resp = self._rpc("GetTask", {"taskId": "task-nope"})
        self.assertEqual(resp["error"]["code"], -32602)

    def test_missing_dataset_fails(self):
        task = {"action": "schedule", "dataset": os.path.join(ROOT, "no_such.json")}
        _, resp = self._rpc("SendMessage",
                            {"messageId": "m-sched-bad", "text": json.dumps(task)})
        finished = self._poll(resp["result"]["taskId"])
        self.assertEqual(finished["status"], "failed")


class InputPathGuardTest(unittest.TestCase):
    """A6：推理输入路径守卫——dataset 指向 ground_truth.json / eval/ 必须被拒。"""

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

    def _poll(self, task_id, timeout=30.0):
        deadline = time.time() + timeout
        while time.time() < deadline:
            _, resp = self._rpc("GetTask", {"taskId": task_id})
            task = resp.get("result")
            if task is not None and task["status"] in ("completed", "failed", "canceled"):
                return task
            time.sleep(0.5)
        raise AssertionError("任务未在超时内终态: %s" % task_id)

    def test_dataset_ground_truth_rejected(self):
        evil = os.path.join(ROOT, "fixtures", "ground_truth.json")
        task = {"action": "schedule", "dataset": evil}
        _, resp = self._rpc("SendMessage",
                            {"messageId": "m-guard-gt-07", "text": json.dumps(task)})
        finished = self._poll(resp["result"]["taskId"])
        self.assertEqual(finished["status"], "failed")
        self.assertIn("ground_truth", finished["message"]["parts"][0]["text"])

    def test_dataset_eval_rejected(self):
        evil = os.path.join(ROOT, "eval", "evil.json")
        task = {"action": "schedule", "dataset": evil}
        _, resp = self._rpc("SendMessage",
                            {"messageId": "m-guard-eval-07", "text": json.dumps(task)})
        finished = self._poll(resp["result"]["taskId"])
        self.assertEqual(finished["status"], "failed")
        self.assertIn("eval", finished["message"]["parts"][0]["text"])

    def test_dataset_traversal_to_ground_truth_rejected(self):
        evil = os.path.join("..", "08_impeller_process_params", "fixtures",
                            "ground_truth.json")
        task = {"action": "schedule", "dataset": evil}
        _, resp = self._rpc("SendMessage",
                            {"messageId": "m-guard-cross-07", "text": json.dumps(task)})
        finished = self._poll(resp["result"]["taskId"])
        self.assertEqual(finished["status"], "failed")
        self.assertIn("ground_truth", finished["message"]["parts"][0]["text"])


class TokenAuthTest(unittest.TestCase):
    """A2：开启 token 鉴权后，无/错 token → 401；正确 token → 正常；card 公开。"""

    @classmethod
    def setUpClass(cls):
        serve._A2A_SERVER.token = "tok-07"
        cls.srv = ThreadingHTTPServer(("127.0.0.1", 0), serve.Handler)
        cls.port = cls.srv.server_address[1]
        cls.base = "http://127.0.0.1:%d" % cls.port
        cls.thread = threading.Thread(target=cls.srv.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        serve._A2A_SERVER.token = None
        cls.srv.shutdown()

    def _post_v1(self, token=None):
        payload = {"jsonrpc": "2.0", "id": "tok", "method": "tasks/list", "params": {}}
        req = urllib.request.Request(
            self.base + "/a2a/v1",
            data=json.dumps(payload).encode("utf-8"),
            headers={"Content-Type": "application/json"})
        if token:
            req.add_header("Authorization", "Bearer %s" % token)
        try:
            with urllib.request.urlopen(req, timeout=10) as resp:
                return resp.status, json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as exc:
            return exc.code, json.loads(exc.read().decode("utf-8"))

    def test_no_token_rejected(self):
        code, body = self._post_v1()
        self.assertEqual(code, 401)
        self.assertEqual(body["error"], "unauthorized")

    def test_wrong_token_rejected(self):
        code, body = self._post_v1("wrong")
        self.assertEqual(code, 401)

    def test_correct_token_ok(self):
        code, body = self._post_v1("tok-07")
        self.assertEqual(code, 200)
        self.assertIn("result", body)

    def test_agent_card_public_without_token(self):
        code, _ = _http("GET", self.base + "/a2a/agent-card.json")
        self.assertEqual(code, 200)

    def test_business_endpoint_no_token_rejected(self):
        code, body = _http("POST", self.base + "/schedule", {"dataset": "x"})
        self.assertEqual(code, 401)
        self.assertEqual(body["error"], "unauthorized")


if __name__ == "__main__":
    unittest.main(verbosity=2)
