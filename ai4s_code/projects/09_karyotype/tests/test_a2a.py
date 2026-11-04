# -*- coding: utf-8 -*-
"""09 A2A 传输层冒烟（unittest + 标准库）。

用 fixtures 里的合成 BMP 真实跑 analyze（纯标准库路径）；SDPC 通道因依赖
libde265/numpy 本机不可用，按 unsupported 如实断言，不伪造通过。
"""
import json
import os
import sys
import tempfile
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

import config  # noqa: E402
import serve  # noqa: E402


def _http(method, url, payload=None, timeout=120):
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
        cls.bmp = str(config.SAMPLE_SLIDE)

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

    def test_agent_card_declares_assist_boundary(self):
        code, card = _http("GET", self.base + "/a2a/agent-card.json")
        self.assertEqual(code, 200)
        self.assertTrue(card["url"].endswith("/a2a/v1"))
        blob = json.dumps(card, ensure_ascii=False)
        # 卡片与技能描述必须声明「辅助 + 人工复核」边界，不写成自动诊断
        self.assertIn("人工复核", blob)

    def test_analyze_bmp_completed(self):
        task = {"action": "analyze", "slide": self.bmp}
        _, resp = self._rpc("SendMessage",
                            {"messageId": "m-analyze-1", "text": json.dumps(task)})
        result = resp["result"]
        self.assertEqual(result["status"], "completed")
        out = self._text(result)
        self.assertIn("summary", out)
        self.assertIn("quality", out)
        # 边界声明：结果必须人工复核
        self.assertTrue(out.get("review_required"))

    def test_sdpc_unsupported(self):
        task = {"action": "analyze", "slide": "C:/fake/sample.sdpc"}
        _, resp = self._rpc("SendMessage",
                            {"messageId": "m-sdpc-1", "text": json.dumps(task)})
        out = self._text(resp["result"])
        self.assertTrue(out.get("unsupported"))
        self.assertIn("libde265", out.get("reason", ""))

    def test_idempotent(self):
        task = {"action": "analyze", "slide": self.bmp}
        body = {"messageId": "m-analyze-idem", "text": json.dumps(task)}
        _, r1 = self._rpc("SendMessage", body, "a")
        _, r2 = self._rpc("SendMessage", body, "b")
        self.assertEqual(r1["result"]["taskId"], r2["result"]["taskId"])

    def test_get_unknown_task(self):
        _, resp = self._rpc("GetTask", {"taskId": "task-nope"})
        self.assertEqual(resp["error"]["code"], -32602)

    def test_cancel_terminal_task(self):
        task = {"action": "analyze", "slide": self.bmp}
        _, sent = self._rpc("SendMessage",
                            {"messageId": "m-analyze-cancel", "text": json.dumps(task)})
        _, resp = self._rpc("CancelTask", {"taskId": sent["result"]["taskId"]})
        self.assertIn(resp["result"]["status"], ("completed", "failed", "canceled"))


class InputPathGuardTest(unittest.TestCase):
    """A6：推理输入路径守卫——slide 指向 ground_truth.json / eval/ / 系统目录必须被拒。"""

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

    def test_slide_ground_truth_rejected(self):
        evil = os.path.join(ROOT, "fixtures", "ground_truth.json")
        task = {"action": "analyze", "slide": evil}
        _, resp = self._rpc("SendMessage",
                           {"messageId": "m-guard-gt-09", "text": json.dumps(task)})
        result = resp["result"]
        self.assertEqual(result["status"], "failed")
        self.assertIn("ground_truth", result["message"]["parts"][0]["text"])

    def test_slide_eval_dir_rejected(self):
        evil = os.path.join(ROOT, "eval", "evil.bmp")
        task = {"action": "analyze", "slide": evil}
        _, resp = self._rpc("SendMessage",
                           {"messageId": "m-guard-eval-09", "text": json.dumps(task)})
        result = resp["result"]
        self.assertEqual(result["status"], "failed")
        self.assertIn("eval", result["message"]["parts"][0]["text"])

    def test_slide_system_path_rejected(self):
        evil = r"C:\Windows\System32\drivers\etc\hosts"
        task = {"action": "analyze", "slide": evil}
        _, resp = self._rpc("SendMessage",
                           {"messageId": "m-guard-sys-09", "text": json.dumps(task)})
        result = resp["result"]
        self.assertEqual(result["status"], "failed")
        self.assertIn("系统目录", result["message"]["parts"][0]["text"])


if __name__ == "__main__":
    unittest.main(verbosity=2)
