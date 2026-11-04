"""赛道 03 A2A 适配冒烟测试（unittest，纯标准库）。

临时目录构造最小专题语料（raw_documents.json / conclusions.json），
serve 以 ``--topics-root`` 指向它，/a2a/v1 真实跑 veri_chain 研判链路；
不接触样例集、评测或 conclusions 的标准答案字段。
"""

from __future__ import annotations

import json
import sys
import tempfile
import threading
import unittest
from pathlib import Path
from urllib.request import Request, urlopen

PROJECT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(PROJECT))
sys.path.insert(0, str(PROJECT.parents[1]))

from veri_chain.config import Params  # noqa: E402
import serve  # noqa: E402

BODY = (
    "2026年8月26日10时52分，尼泊尔境内蓝塘里壤峰北坡冰川断裂，"
    "高位冰岩崩坠落冲刷山体形成泥石流，七分钟后冲击吉隆口岸，造成27处建筑损毁。"
)
QUESTION = "灾害起始时刻应以10时52分为准，还是以通稿的10时30分许为准？"


def _make_topic(root: Path) -> Path:
    head = len("2026年8月26日10时52分，")
    topic = root / "合成专题"
    topic.mkdir(parents=True, exist_ok=True)
    documents = []
    for index in range(4):
        documents.append({
            "doc_id": f"doc_{index + 1:03d}",
            "title": "吉隆口岸泥石流" if index else "吉隆口岸泥石流灾害通稿",
            "publish_time": "2026-08-26 12:00:00",
            "content": BODY,
            "source_credibility": 0.8 if index == 0 else 0.4,
            "paragraphs": [
                {"para_id": f"doc_{index + 1:03d}#p1", "char_start": 0, "char_end": head},
                {"para_id": f"doc_{index + 1:03d}#p2", "char_start": head, "char_end": len(BODY)},
            ],
        })
    (topic / "raw_documents.json").write_text(
        json.dumps({"documents": documents}, ensure_ascii=False), encoding="utf-8"
    )
    (topic / "conclusions.json").write_text(
        json.dumps([{"question_id": "q_001", "question": QUESTION,
                     "conclusion": "应以10时52分冰岩崩启动为准。"}],
                   ensure_ascii=False), encoding="utf-8"
    )
    return topic


class A2ATest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls._tmp = tempfile.TemporaryDirectory()
        topics_root = Path(cls._tmp.name)
        _make_topic(topics_root)
        cls.httpd = serve.make_server("127.0.0.1", 0, topics_root, Params())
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
        self.assertEqual(card["url"], self.base + "/a2a/v1")
        self.assertTrue(card["skills"])

    def test_legacy_analyze_still_works(self):
        payload = json.dumps({"topic": "合成专题", "question": QUESTION}).encode("utf-8")
        request = Request(self.base + "/analyze", data=payload,
                          headers={"Content-Type": "application/json"})
        with urlopen(request, timeout=60) as resp:
            body = json.loads(resp.read().decode("utf-8"))
        self.assertIn("conclusion", body)

    def test_send_analyze_completed(self):
        response = self._send("m-001", {"topic": "合成专题", "question": QUESTION})
        task = response["result"]
        self.assertEqual(task["status"], "completed")
        output = json.loads(task["message"]["parts"][0]["text"])
        self.assertEqual(output["topic"], "合成专题")
        self.assertTrue(output["conclusion"])
        self.assertIn("supporting_facts", output)

    def test_idempotent_and_get_task(self):
        task_input = {"topic": "合成专题", "question": QUESTION}
        first = self._send("m-idem", task_input)["result"]
        second = self._send("m-idem", task_input)["result"]
        self.assertEqual(first["taskId"], second["taskId"])
        fetched = self._rpc("tasks/get", {"taskId": first["taskId"]})["result"]
        self.assertEqual(fetched["status"], "completed")

    def test_error_paths(self):
        unknown = self._rpc("tasks/get", {"taskId": "nope"})
        self.assertEqual(unknown["error"]["code"], -32602)
        bad_method = self._rpc("x/y", {})
        self.assertEqual(bad_method["error"]["code"], -32601)
        task = self._send("m-topic-unknown", {"topic": "不存在专题", "question": "什么？"})
        self.assertEqual(task["result"]["status"], "failed")

    def test_cancel_terminal_kept(self):
        task = self._send("m-cancel", {"topic": "合成专题", "question": QUESTION})["result"]
        canceled = self._rpc("tasks/cancel", {"taskId": task["taskId"]})["result"]
        self.assertEqual(canceled["status"], "completed")


class InputPathGuardUnitTest(unittest.TestCase):
    """A6：本项目 A2A 任务输入仅为 topic/question 名称，无运行时文件/目录路径输入点；
    此处对共享守卫 guard_input_path 直测，确认指向 ground_truth / eval 被拒、合法路径放行。"""

    def test_ground_truth_rejected(self):
        from agentkit.a2a import guard_input_path
        evil = str(PROJECT.parent / "07_capacity_scheduling" / "fixtures"
                   / "ground_truth.json")
        with self.assertRaises(ValueError) as ctx:
            guard_input_path(evil, str(PROJECT), kind="topics-root")
        self.assertIn("ground_truth", str(ctx.exception))

    def test_eval_dir_rejected(self):
        from agentkit.a2a import guard_input_path
        evil = str(PROJECT / "eval" / "evil.json")
        with self.assertRaises(ValueError) as ctx:
            guard_input_path(evil, str(PROJECT), kind="topics-root")
        self.assertIn("eval", str(ctx.exception))

    def test_legit_relative_path_passes(self):
        from agentkit.a2a import guard_input_path
        out = guard_input_path(str(PROJECT / "out"), str(PROJECT), kind="topics-root")
        self.assertTrue(out.endswith("out"))


if __name__ == "__main__":
    unittest.main(verbosity=2)
