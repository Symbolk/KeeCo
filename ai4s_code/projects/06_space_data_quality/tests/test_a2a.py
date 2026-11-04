# -*- coding: utf-8 -*-
"""06 A2A 传输层冒烟（unittest + 标准库）。

仿照 tests/test_publish_scan.py 的方式在 tempdir 合成 3 个 AIA_AR 包，
走真实 scan_publish + score_scan 链路；长任务真实轮询 GetTask 至终态。
"""
import json
import os
import sys
import tempfile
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

import serve  # noqa: E402


def _http(method, url, payload=None):
    data = None
    headers = {}
    if payload is not None:
        data = json.dumps(payload).encode("utf-8")
        headers["Content-Type"] = "application/json"
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=120) as resp:
            return resp.status, json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        return exc.code, json.loads(exc.read().decode("utf-8"))


def _write(folder, stem, polygon, label, wave="0211", drop_data=False):
    data = os.path.join(folder, "data")
    labels = os.path.join(folder, "label")
    os.makedirs(data, exist_ok=True)
    os.makedirs(labels, exist_ok=True)
    if not drop_data:
        with open(os.path.join(data, stem + ".png"), "wb") as handle:
            handle.write(b"png")
    payload = {
        "label_header": {"identifier": stem},
        "basic_annotation": {"fileName": stem + ".png",
                             "startTime": "2011-01-01T00:00:00"},
        "science_annotation": {"wavelnth": wave, "dateObs": "2011-01-01T00:00:00"},
        "hek_event_annotation": {
            "event_types": [label],
            "matched_events": [{"event_type": label,
                                "bbox_polygon_pixel": polygon}],
        },
    }
    with open(os.path.join(labels, stem + ".png.json"), "w", encoding="utf-8") as handle:
        json.dump(payload, handle)


def _make_root(base):
    box = [[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]]
    moved = [[4, 0], [14, 0], [14, 10], [4, 10], [4, 0]]
    clean = os.path.join(base, "AIA_AR_sample_cleanaaaa")
    light = os.path.join(base, "AIA_AR_sample_lightaaaa")
    heavy = os.path.join(base, "AIA_AR_sample_heavyaaaa")
    _write(clean, "s1", box, "AR")
    _write(clean, "s2", box, "AR", wave="0193")
    _write(light, "s1", moved, "AR")
    _write(light, "s2", box, "AR", wave="0193")
    _write(heavy, "s1", box, "FL")
    _write(heavy, "s2", box, "AR", wave="0193", drop_data=True)
    return base


class A2ASmokeTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.srv = ThreadingHTTPServer(("127.0.0.1", 0), serve.Handler)
        cls.port = cls.srv.server_address[1]
        cls.base = "http://127.0.0.1:%d" % cls.port
        cls.thread = threading.Thread(target=cls.srv.serve_forever, daemon=True)
        cls.thread.start()
        cls._tmp = tempfile.TemporaryDirectory()
        cls.root = _make_root(cls._tmp.name)

    @classmethod
    def tearDownClass(cls):
        cls.srv.shutdown()
        cls._tmp.cleanup()

    def _rpc(self, method, params, req_id="t1"):
        return _http("POST", self.base + "/a2a/v1",
                     {"jsonrpc": "2.0", "id": req_id, "method": method,
                      "params": params})

    def _poll(self, task_id, timeout=90.0):
        deadline = time.time() + timeout
        while time.time() < deadline:
            _, resp = self._rpc("GetTask", {"taskId": task_id})
            task = resp.get("result")
            if task is not None and task["status"] in ("completed", "failed", "canceled"):
                return task
            time.sleep(0.5)
        raise AssertionError("任务未在超时内终态: %s" % task_id)

    def test_agent_card(self):
        code, card = _http("GET", self.base + "/a2a/agent-card.json")
        self.assertEqual(code, 200)
        self.assertEqual(card["protocolVersion"], "1.0")
        self.assertTrue(card["url"].endswith("/a2a/v1"))
        self.assertTrue(card["skills"])

    def test_scan_long_task_working_then_completed(self):
        task = {"root": self.root}
        code, resp = self._rpc("SendMessage",
                               {"messageId": "m-scan-1", "text": json.dumps(task)})
        self.assertNotIn("error", resp)
        result = resp["result"]
        # 长任务：立即 working + taskId
        self.assertIn(result["status"], ("working", "submitted"))
        task_id = result["taskId"]
        finished = self._poll(task_id)
        self.assertEqual(finished["status"], "completed")
        payload = json.loads(finished["message"]["parts"][0]["text"])
        scan = payload["scan"]
        metrics = payload["metrics"]
        names = {row["name"]: row for row in scan["packages"]}
        self.assertEqual(len(names), 3)
        for row in names.values():
            self.assertIn("quality", row)
            self.assertIn("counts", row)
        # metrics 字段存在（合成包非官方 30 包，D/S_Q/R 取值以真实算法为准）
        for key in ("D", "S_Q", "R", "total"):
            self.assertIn(key, metrics)
        # 重包质量低于干净包（真实算法方向）
        self.assertGreater(names["AIA_AR_sample_cleanaaaa"]["quality"],
                           names["AIA_AR_sample_heavyaaaa"]["quality"])

    def test_idempotent_message_id_reuses_task(self):
        task = {"root": self.root}
        body = {"messageId": "m-scan-idem", "text": json.dumps(task)}
        _, r1 = self._rpc("SendMessage", body, "a")
        _, r2 = self._rpc("SendMessage", body, "b")
        self.assertEqual(r1["result"]["taskId"], r2["result"]["taskId"])

    def test_get_unknown_task(self):
        _, resp = self._rpc("GetTask", {"taskId": "task-nope"})
        self.assertEqual(resp["error"]["code"], -32602)

    def test_scan_missing_root_fails(self):
        task = {"root": os.path.join(self._tmp.name, "no_such_dir")}
        _, resp = self._rpc("SendMessage",
                            {"messageId": "m-scan-bad", "text": json.dumps(task)})
        finished = self._poll(resp["result"]["taskId"])
        self.assertEqual(finished["status"], "failed")

    def test_cancel_unknown_task_error(self):
        _, resp = self._rpc("CancelTask", {"taskId": "task-nope"})
        self.assertEqual(resp["error"]["code"], -32602)


class InputPathGuardTest(unittest.TestCase):
    """A6：推理输入路径守卫——root/scan_json 指向 ground_truth.json / eval/ 必须被拒。"""

    @classmethod
    def setUpClass(cls):
        cls.srv = ThreadingHTTPServer(("127.0.0.1", 0), serve.Handler)
        cls.port = cls.srv.server_address[1]
        cls.base = "http://127.0.0.1:%d" % cls.port
        cls.thread = threading.Thread(target=cls.srv.serve_forever, daemon=True)
        cls.thread.start()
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

    def _poll(self, task_id, timeout=30.0):
        deadline = time.time() + timeout
        while time.time() < deadline:
            _, resp = self._rpc("GetTask", {"taskId": task_id})
            task = resp.get("result")
            if task is not None and task["status"] in ("completed", "failed", "canceled"):
                return task
            time.sleep(0.5)
        raise AssertionError("任务未在超时内终态: %s" % task_id)

    def test_root_ground_truth_rejected(self):
        _, resp = self._rpc("SendMessage",
                            {"messageId": "m-guard-gt-06",
                             "text": json.dumps({"root": self.gt})})
        finished = self._poll(resp["result"]["taskId"])
        self.assertEqual(finished["status"], "failed")
        self.assertIn("ground_truth", finished["message"]["parts"][0]["text"])

    def test_scan_json_eval_rejected(self):
        _, resp = self._rpc("SendMessage",
                            {"messageId": "m-guard-eval-06",
                             "text": json.dumps({"scan_json": self.evil_eval})})
        finished = self._poll(resp["result"]["taskId"])
        self.assertEqual(finished["status"], "failed")
        self.assertIn("eval", finished["message"]["parts"][0]["text"])


if __name__ == "__main__":
    unittest.main(verbosity=2)
