"""赛道 04 冒烟测试：签名、重登、501、白名单、状态机、FSM、ROI、审计、控制台。

运行：``python -m unittest discover -s tests -v``（在项目根目录）
"""

from __future__ import annotations

import hashlib
import hmac
import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from mr_agent import config, console, evaluate, fsm, planner, platform
from mr_agent.actions import ActionBlocked, ActionExecutor, StateConflict
from mr_agent.audit import Auditor, load
from mr_agent.mock_server import MockPlatform
from mr_agent.roi import ROIStore, iou
from mr_agent.vision import BOARD_ABSENT, BOARD_PRESENT, SCENE_DOOR_CLOSED, SCENE_DOOR_OPEN


def _client(strict: bool = True, faults=None):
    mp = MockPlatform(strict=strict)
    if faults is not None:
        faults.platform = mp
    return (platform.PlatformClient(platform.InProcessTransport(mp, faults=faults)), mp)


class SignatureTest(unittest.TestCase):
    def test_headers_follow_contract(self):
        h = platform.sign_headers("/api/facility/camera/management/page", "POST",
                                  b'{"pageNum":1,"pageSize":10}', "token-abc")
        self.assertEqual(h["ak"], config.MOCK_AK)
        self.assertEqual(h["Authorization"], "token-abc")
        self.assertEqual(len(h["rs"]), 32)
        body = b'{"pageNum":1,"pageSize":10}'
        expect = platform.content_md5(body, h["ts"])
        self.assertEqual(h["Content-MD5"], expect)
        msg = f"/api/facility/camera/management/page;{h['ts']};POST;{h['rs']};{expect};token-abc"
        expect_sign = hmac.new(config.MOCK_SECRET.encode(), msg.encode(),
                               hashlib.sha256).hexdigest()
        self.assertEqual(h["sign"], expect_sign)

    def test_strict_rejects_bad_sign_and_accepts_good(self):
        mp = MockPlatform(strict=True)
        path = "/api/earlyWarn/earlyWarning/event/statusCount"
        body = b""
        good = platform.sign_headers(path, "POST", body, "tok")
        bad = dict(good)
        bad["sign"] = "0" * 64
        ok, msg = mp._check_sign(path, "POST", body, {k.lower(): v for k, v in bad.items()})
        self.assertFalse(ok)
        self.assertIn("校验失败", msg)
        ok, _ = mp._check_sign(path, "POST", body, {k.lower(): v for k, v in good.items()})
        self.assertTrue(ok)


class ClientRecoveryTest(unittest.TestCase):
    def test_token_revoked_relogin_and_replay(self):
        client, mp = _client()
        client.login()
        mp.revoke_all_tokens()
        data = client.status_count()
        self.assertIn("pendingCount", data)
        self.assertGreaterEqual(client.stats.reauth, 1)

    def test_live_video_501_degrades(self):
        client, _ = _client()
        with self.assertRaises(platform.Unavailable):
            client.live_start("cam1523")

    def test_timeout_retry(self):
        faults = platform.FaultInjector()
        client, _ = _client(faults=faults)
        faults.arm_timeout("/api/facility/camera/management/page", 1)
        data = client.camera_page(1, 10)
        self.assertEqual(data["total"], 800)
        self.assertGreaterEqual(client.stats.retried, 1)


class ActionTest(unittest.TestCase):
    def setUp(self):
        self.client, self.mp = _client()
        self.executor = ActionExecutor(self.client)

    def test_denylist_blocked(self):
        with self.assertRaises(ActionBlocked):
            self.executor.check_allowed("shop.delShopById")
        with self.assertRaises(ActionBlocked):
            self.executor.check_allowed("camera.stream.delete")

    def test_apply_only_pending(self):
        page = self.client.warn_page(1, 100)
        pending = next(w for w in page["list"] if w["status"] == config.WARN_PENDING)
        done = next(w for w in page["list"] if w["status"] != config.WARN_PENDING)
        out = self.executor.apply(pending["id"], 2, detail="已现场整改")
        self.assertEqual(out["status"], config.WARN_PROCESSED)
        with self.assertRaises(StateConflict):
            self.executor.apply(pending["id"], 2)      # 已处理，不可再次操作
        with self.assertRaises(StateConflict):
            self.executor.approve(done["id"], True)    # 非“已申诉”不可审核

    def test_approve_appealed_only(self):
        page = self.client.warn_page(1, 100)
        appealed = next((w for w in page["list"] if w["status"] == config.WARN_APPEALED), None)
        if appealed is None:
            self.skipTest("mock 首页无已申诉事件")
        out = self.executor.approve(appealed["id"], False, "证据不足")
        self.assertEqual(out["status"], config.WARN_REJECTED)


class FSMDoorTest(unittest.TestCase):
    def _obs(self, states, start=0.0, step=60.0):
        return [fsm.Obs(ts=start + i * step, verdict=v, confidence=0.9, frame=f"f{i}.jpg")
                for i, v in enumerate(states)]

    def test_long_open_becomes_violation(self):
        # 0/60/120... 关闭 2 帧后开 5 帧（4 分钟），再关 2 帧
        states = [SCENE_DOOR_CLOSED] * 2 + [SCENE_DOOR_OPEN] * 5 + [SCENE_DOOR_CLOSED] * 2
        events = fsm.run_door("cam1", self._obs(states))
        self.assertTrue(events)
        self.assertEqual(events[0].verdict, "VIOLATION")
        self.assertGreaterEqual(events[0].duration_s, config.DOOR_OPEN_LIMIT_SEC)

    def test_short_open_no_event(self):
        states = [SCENE_DOOR_CLOSED] * 2 + [SCENE_DOOR_OPEN] * 2 + [SCENE_DOOR_CLOSED] * 2
        self.assertEqual(fsm.run_door("cam1", self._obs(states, step=30.0)), [])

    def test_gap_resets_state(self):
        first = self._obs([SCENE_DOOR_OPEN] * 2, start=0.0, step=60.0)
        second = self._obs([SCENE_DOOR_OPEN] * 2,
                           start=config.FSM_MAX_GAP_SEC + 120, step=60.0)
        events = fsm.run_door("cam1", first + second)
        self.assertEqual(events, [])


class FSMBoardTest(unittest.TestCase):
    def test_three_absent_frames_trigger(self):
        obs = [fsm.Obs(ts=i * 60.0, verdict=BOARD_ABSENT, confidence=0.9, frame=f"b{i}.jpg")
               for i in range(3)]
        events = fsm.run_board("cam1", obs)
        self.assertEqual(events[0].scene, config.SCENE_BOARD)

    def test_present_frames_quiet(self):
        obs = [fsm.Obs(ts=i * 60.0, verdict=BOARD_PRESENT, confidence=0.9, frame=f"b{i}.jpg")
               for i in range(4)]
        self.assertEqual(fsm.run_board("cam1", obs), [])


class ROITest(unittest.TestCase):
    def test_clip_and_validate(self):
        with tempfile.TemporaryDirectory() as tmp:
            store = ROIStore(Path(tmp) / "roi.json")
            rec = store.set_roi("cam1", "r1", [-0.1, 0.1, 0.4, 0.5])
            self.assertGreaterEqual(rec["bbox"][0], 0.0)
            bad = store.validate("cam1", [{"roi_id": "a", "bbox": [0.0, 0.0, 0.1, 0.1]},
                                          {"roi_id": "b", "bbox": [0.05, 0.05, 0.1, 0.1]}])
            self.assertFalse(bad["valid"])
            self.assertTrue(any("覆盖不足" in p for p in bad["problems"]))
            ok = store.validate("cam1", [{"roi_id": "a", "bbox": [0.1, 0.1, 0.8, 0.8]}])
            self.assertTrue(ok["valid"])

    def test_iou(self):
        self.assertAlmostEqual(iou([0, 0, 1, 1], [0, 0, 1, 1]), 1.0)
        self.assertEqual(iou([0, 0, 0.1, 0.1], [0.9, 0.9, 0.1, 0.1]), 0.0)


class PlannerTest(unittest.TestCase):
    def test_plan_shape_and_round_limit(self):
        plan = planner.build_plan("巡检 2026-08-30 摄像头，找防鼠板缺失和门长时间开启，写回平台")
        self.assertLessEqual(plan["rounds"], config.MAX_ROUNDS)
        self.assertTrue(plan["within_limit"])
        ids = {n["id"] for n in plan["nodes"]}
        for n in plan["nodes"]:
            self.assertTrue(set(n["deps"]) <= ids)
        kinds = {n["kind"] for n in plan["nodes"]}
        self.assertTrue({"auth", "list_cameras", "vision", "fsm", "apply"} <= kinds)
        self.assertEqual(plan["intent"]["date_hint"], "2026-08-30")

    def test_stats_intent_branch(self):
        plan = planner.build_plan("统计待反馈预警数量")
        kinds = [n["kind"] for n in plan["nodes"]]
        self.assertIn("stats", kinds)
        self.assertNotIn("vision", kinds)


class AuditTest(unittest.TestCase):
    def test_redaction_and_completeness(self):
        with tempfile.TemporaryDirectory() as tmp:
            a = Auditor("t1", dir_path=tmp)
            a.record("x", {"authorization": "Bearer secret", "password": "p",
                           "token": "t", "ok": 1}, {"data": 1}, 3, reason="r")
            rows = load("t1", tmp)
            self.assertEqual(rows[0]["args"]["authorization"], "***")
            self.assertEqual(rows[0]["args"]["ok"], 1)
            self.assertTrue(a.verify()["complete"])


class ConsoleTest(unittest.TestCase):
    def test_render_embeds_data(self):
        result = {
            "task_id": "t", "instruction": "i", "created_at": "2026-10-22",
            "plan": {"rounds": 1, "within_limit": True,
                     "nodes": [{"id": "1", "name": "登录", "kind": "auth"}]},
            "rounds": 1, "handoff": False, "handoff_reason": "",
            "cameras_scanned": 0, "frames_judged": 0, "events": [], "actions": [],
            "platform": {"success_rate": 1.0},
            "vision": {"latency_ms_max": 1, "latency_ok": True, "unknown_ratio": 0.0},
            "recovery": {"incidents": 0, "recovered": 0, "details": []},
            "memory": {"baselines": 0, "false_positives": 0, "experience": 0},
            "timeline": [], "audit": {"task_id": "t", "file": "audit/t.jsonl", "steps": 0},
        }
        html = console.render(result, {}, [])
        self.assertIn("t · 自主执行报告", html)
        self.assertIn("证据链", html)
        self.assertIn("审计回放", html)


class LabelSchemaTest(unittest.TestCase):
    def test_labels_resolve_to_real_frames(self):
        labels, meta = evaluate.load_labels()
        if not meta.get("found"):
            self.skipTest("未提供标注集")
        self.assertEqual(len(labels), meta["raw"])
        self.assertTrue(all(Path(x["frame"]).exists() for x in labels))
        self.assertTrue(all(x["camera"].startswith("cam") for x in labels))


if __name__ == "__main__":
    unittest.main()
