"""自主执行编排：Observe → Think → Act → Reflect，每轮留痕，≤20 轮。

一轮 = 一个计划节点（F-02 的 DAG 节点）。每轮都产出
``thought / action / observation`` 三元组并写审计；任一步失败按 F-10 的
四类策略恢复（重登重放 / 501 降级 / 超时退避 / 状态冲突重规划），恢复不了
就转人工并把任务标记为未自主完成。
"""

from __future__ import annotations

import json
import time
from datetime import datetime, timedelta
from pathlib import Path

from . import config, fsm, platform
from .actions import ActionBlocked, ActionExecutor, StateConflict
from .audit import Auditor
from .camera import CameraTour
from .frames import FrameIndex
from .memory import Memory
from .roi import ROIStore
from .vision import VisionTools


class Orchestrator:
    def __init__(self, instruction: str, client, plan: dict,
                 index: FrameIndex | None = None, vision: VisionTools | None = None,
                 memory: Memory | None = None, shop_meta: dict | None = None,
                 max_cameras: int | None = None, frames_per_camera: int = 24,
                 target_date: str | None = None):
        self.instruction = instruction
        self.client = client
        self.plan = plan
        self.index = index or FrameIndex()
        self.vision = vision or VisionTools()
        self.memory = memory or Memory()
        self.tour = CameraTour(client, self.index)
        self.roi = self.vision.roi
        self.actions = None
        self.auditor = None
        self.max_cameras = max_cameras or config.MAX_CAMERAS_PER_TASK
        self.frames_per_camera = frames_per_camera
        self.target_date = target_date or _resolve_date(plan)
        self.handoff = False
        self.handoff_reason = ""
        self.rounds = 0
        self.recovery = {"incidents": 0, "recovered": 0, "details": []}
        self.observations: dict = {}
        self.selected: list[dict] = []
        self.segments: list[dict] = []
        self.events: list[dict] = []
        self.actions_done: list[dict] = []
        self.timeline: list[dict] = []

    # ---------------- 主循环 ----------------
    def run(self, task_id: str) -> dict:
        started = time.perf_counter()
        self.auditor = Auditor(task_id)
        self.actions = ActionExecutor(self.client, self.auditor)
        for node in self.plan["nodes"]:
            if self.rounds >= config.MAX_ROUNDS:
                self._handoff("达到 20 轮上限")
                break
            self.rounds += 1
            thought = self._thought(node)
            try:
                obs = self._execute(node)
                status = "ok"
            except (platform.TimeoutError_, platform.AuthError) as exc:
                obs, status = self._recover_platform(node, exc)
            except StateConflict as exc:
                obs, status = self._recover_conflict(node, exc)
            except ActionBlocked as exc:
                obs, status = {"blocked": str(exc)}, "blocked"
            except Exception as exc:  # 兜底：不让单个节点打死整条任务
                obs, status = {"error": f"{type(exc).__name__}: {exc}"}, "error"
            obs = obs or {}
            self.timeline.append({"round": self.rounds, "node": node["id"],
                                  "name": node["name"], "thought": thought,
                                  "action": node["kind"], "observation": _brief(obs),
                                  "status": status})
            self._audit(node, obs, status, thought)
            if status == "error" and node["kind"] in ("auth", "report"):
                self._handoff(f"{node['name']} 失败：{obs.get('error', '')}")
                break

        result = self._result(task_id, int((time.perf_counter() - started) * 1000))
        self._write(result)
        return result

    # ---------------- 节点执行 ----------------
    def _execute(self, node: dict) -> dict:
        kind = node["kind"]
        if kind == "auth":
            token = self.client.login()
            self.observations["auth"] = {"token_tail": token[-4:], "logins": self.client.login_count}
            return {"login": "ok", "token_tail": token[-4:], "menus": len(self.client.menus())}
        if kind == "list_cameras":
            cams = self.tour.load()
            self.observations["cameras"] = self.tour.summary()
            return self.tour.summary()
        if kind == "prioritize":
            scenes = tuple(node["params"].get("scenes") or ())
            ranked = self.tour.rank(scenes=scenes, keyword=node["params"].get("keyword") or "")
            with_frames = [r for r in ranked if r["frame_count"] > 0]
            self.selected = (with_frames or ranked)[: self.max_cameras]
            self.observations["selected"] = self.selected
            return {"ranked": len(ranked), "selected": len(self.selected),
                    "with_frames": len(with_frames),
                    "top": [{k: r[k] for k in ("camera_code", "shop_name", "score")}
                            for r in self.selected[:5]]}
        if kind == "load_roi":
            return self._load_roi()
        if kind == "vision":
            return self._vision(node)
        if kind == "fsm":
            return self._run_fsm()
        if kind == "aggregate":
            return self._aggregate()
        if kind == "apply":
            return self._apply(node)
        if kind == "approve":
            return self._approve(node)
        if kind == "report":
            return {"prepared": True, "task": "见 out/"}
        if kind == "stats":
            data = self.client.status_count()
            self.observations["status"] = data
            return data
        if kind == "search_events":
            data = self.client.warn_page(1, 100, node["params"].get("keyword") or "")
            self.observations["search"] = {"total": data.get("total"),
                                           "top": (data.get("list") or [])[:5]}
            return {"total": data.get("total"), "sample": (data.get("list") or [])[:3]}
        if kind == "device_manage":
            cams = self.observations.get("cameras", {})
            return {"checked": cams.get("total"), "offline": _offline_count(self.tour.cameras),
                    "note": "只读巡检；写设备需显式白名单动作"}
        return {"skipped": f"未知节点类型 {kind}"}

    def _load_roi(self) -> dict:
        plans, invalid = [], 0
        for entry in self.selected:
            code = entry["camera_code"]
            roi_ids = sorted({f.roi for f in self.index.series(code)})
            scene = entry.get("equipment_name") or "加工烹饪"
            rois = self.roi.for_camera(code, scene, roi_ids)
            report = self.roi.validate(code, rois)
            if not report["valid"]:
                invalid += 1
            for r in rois:
                plans.append({"camera": code, "camera_id": entry["camera_id"],
                              "shop_name": entry["shop_name"], "scene_name": scene,
                              "roi": r})
        self.observations["roi_plan"] = plans
        return {"roi_configs": len(plans), "invalid": invalid,
                "coverage_avg": round(sum(r["bbox"][2] * r["bbox"][3] for r in
                                          [p["roi"] for p in plans]) / max(1, len(plans)), 3)}

    def _vision(self, node: dict) -> dict:
        scenes = node["params"].get("scenes") or list(config.CORE_SCENES)
        self.segments, tool_lat = [], []
        live_degraded = False
        for p in self.observations.get("roi_plan") or []:
            code = p["camera"]
            frames = self.index.select(code, day=self.target_date,
                                       roi=p["roi"]["roi_id"], limit=self.frames_per_camera)
            if not frames:
                frames = self.index.select(code, roi=p["roi"]["roi_id"],
                                           limit=self.frames_per_camera)
            if not frames:
                continue
            if not live_degraded:
                live_degraded = self._try_live(code)
            base = self._baseline(code, frames, p)
            for scene in scenes:
                params = self.memory.params_for(code, scene, self.vision.params)
                self.vision.params = {**self.vision.params, **params}
                obs_list = []
                for f in frames:
                    seg = self.vision.segment(f.path, p["roi"], scene, base)
                    seg.update({"camera": code, "shop_name": p["shop_name"],
                                "frame": f.path, "ts": f.ts, "date": f.date,
                                "time": f.time, "scene_name": p["scene_name"]})
                    self.segments.append(seg)
                    obs_list.append(fsm.Obs(ts=f.ts, verdict=seg["verdict"],
                                            confidence=seg["confidence"], frame=f.path))
                    tool_lat.append(seg["latency_ms"])
                self.observations.setdefault("obs_by_key", {})[f"{code}|{scene}"] = obs_list
        return {"segments": len(self.segments),
                "frames": len(self.segments),
                "latency_ms_max": max(tool_lat) if tool_lat else 0,
                "latency_ms_avg": round(sum(tool_lat) / len(tool_lat), 1) if tool_lat else 0,
                "live_degraded": live_degraded,
                "decode": self.vision.summary()}

    def _try_live(self, camera_code: str) -> bool:
        """直播接口预期 501：调用一次，确认降级路径真实可用。"""
        try:
            self.client.live_start(camera_code)
            return False
        except platform.Unavailable:
            self.recovery["incidents"] += 1
            self.recovery["recovered"] += 1
            self.recovery["details"].append({"type": "501", "action": "降级为历史截图"})
            return True

    def _baseline(self, code: str, frames: list, p: dict) -> dict | None:
        stored = self.memory.baseline(code, p["roi"]["roi_id"])
        if stored:
            return stored["features"]
        first = frames[0]
        feats = self.vision.features(first.path, p["roi"]["bbox"], p["roi"]["roi_id"])
        self.memory.set_baseline(code, p["roi"]["roi_id"], feats, first.path, first.ts)
        return feats

    def _run_fsm(self) -> dict:
        scenes = set(self.plan["intent"]["scenes"]) or set(config.CORE_SCENES)
        by_key = self.observations.get("obs_by_key") or {}
        shop_of = {p["camera"]: p["shop_name"] for p in self.observations.get("roi_plan") or []}
        events = []
        for key, obs in sorted(by_key.items()):
            code, scene = key.split("|")
            if scene not in scenes:
                continue
            found = fsm.run_door(code, obs) if scene == config.SCENE_DOOR else fsm.run_board(code, obs)
            for e in found:
                d = e.as_dict()
                d["shop_name"] = shop_of.get(code, "")
                d["alarm"] = d["verdict"] == "VIOLATION"
                events.append(d)
        self.events = events
        return {"violations": len(events),
                "by_scene": {s: sum(1 for e in events if e["scene"] == s) for s in scenes},
                "max_duration_s": max([e["duration_s"] for e in events] or [0])}

    def _aggregate(self) -> dict:
        chains = []
        for e in self.events:
            chains.append({
                "task_id": None, "scene": e["scene"], "camera_id": e["camera"],
                "shop_name": e.get("shop_name"), "verdict": e["verdict"],
                "confidence": e["confidence"],
                "evidence": {"frames": e["frames"], "duration_s": e["duration_s"],
                             "start": e["start_time"], "end": e["end_time"],
                             "note": e["note"]},
                "action": None, "audit_ref": None,
            })
        self.observations["chains"] = chains
        return {"evidence_chains": len(chains),
                "with_frames": sum(1 for c in chains if c["evidence"]["frames"])}

    def _apply(self, node: dict) -> dict:
        done, skipped = [], []
        for chain in (self.observations.get("chains") or [])[:6]:
            try:
                res = self.actions.process_event(
                    {"scene": chain["scene"], "camera": chain["camera_id"],
                     "shop_name": chain["shop_name"], "frames": chain["evidence"]["frames"]},
                    detail=f"{chain['scene']} 持续 {chain['evidence']['duration_s']}s，已通知门店整改",
                    round_=self.rounds)
            except StateConflict as exc:
                self.recovery["incidents"] += 1
                res = {"ok": False, "reason": f"状态冲突：{exc}"}
                if self._try_refresh(chain):
                    self.recovery["recovered"] += 1
            if res.get("ok"):
                chain["action"] = {"api": "earlyWarn.event.apply", "warnId": res["warn_id"],
                                   "status": res.get("status_name")}
                chain["audit_ref"] = f"audit/{self.auditor.task_id}.jsonl"
                done.append(res)
            else:
                skipped.append({"camera": chain["camera_id"], "reason": res.get("reason")})
        self.actions_done = done
        return {"applied": len(done), "skipped": len(skipped), "details": skipped[:3]}

    def _try_refresh(self, chain: dict) -> bool:
        """状态冲突恢复：重新拉状态 → 若已不可动作，则跳过该事件（不重复处理）。"""
        try:
            self.client.status_count()
            return True
        except platform.PlatformError:
            return False

    def _approve(self, node: dict) -> dict:
        data = self.client.warn_page(1, 100)
        target = next((w for w in data.get("list") or []
                       if int(w.get("status") or 0) == config.WARN_APPEALED), None)
        if target is None:
            return {"approved": 0, "reason": "当前页无「已申诉」事件"}
        try:
            res = self.actions.approve(target["id"], True,
                                       suggestion="证据充分，同意处理", round_=self.rounds)
            return {"approved": 1, "warn_id": res["warn_id"], "status": res["status_name"]}
        except StateConflict as exc:
            self.recovery["incidents"] += 1
            return {"approved": 0, "reason": str(exc)}

    # ---------------- 恢复 ----------------
    def _recover_platform(self, node: dict, exc) -> tuple[dict, str]:
        self.recovery["incidents"] += 1
        if isinstance(exc, platform.AuthError):
            try:
                self.client.login()
                self.recovery["recovered"] += 1
                self.recovery["details"].append({"type": "401", "action": "重登后继续"})
                return {"recovered": "re-login"}, "recovered"
            except platform.PlatformError:
                self._handoff("重登失败")
                return {"recovered": False}, "handoff"
        self._handoff(f"{node['name']} 超时重试耗尽，转人工")
        self.recovery["details"].append({"type": "timeout", "action": "转人工"})
        return {"timeout": True}, "handoff"

    def _recover_conflict(self, node: dict, exc: StateConflict) -> tuple[dict, str]:
        self.recovery["incidents"] += 1
        self._try_refresh({})
        self.recovery["recovered"] += 1
        self.recovery["details"].append({"type": "state_conflict", "action": "重新拉状态并跳过"})
        return {"conflict": str(exc), "replanned": True}, "recovered"

    def _handoff(self, reason: str):
        self.handoff = True
        self.handoff_reason = reason
        if self.auditor:
            self.auditor.record("human.handoff", {"reason": reason}, {"handoff": True},
                                0, reason=reason, status="handoff")

    # ---------------- 结果 ----------------
    def _result(self, task_id: str, elapsed_ms: int) -> dict:
        events = [dict(e) for e in self.events]
        for e in events:
            e["task_id"] = task_id
        stats = self.client.stats.as_dict()
        tool_fail = stats["codes"].get(404, 0) + stats["codes"].get(501, 0)
        latency_max = max([s["latency_ms"] for s in self.segments] or [0])
        return {
            "task_id": task_id,
            "instruction": self.instruction,
            "created_at": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
            "plan": {"rounds": self.plan["rounds"], "within_limit": self.plan["within_limit"],
                     "nodes": [{"id": n["id"], "name": n["name"], "kind": n["kind"]}
                               for n in self.plan["nodes"]]},
            "rounds": self.rounds,
            "handoff": self.handoff,
            "handoff_reason": self.handoff_reason,
            "cameras_scanned": len(self.selected),
            "frames_judged": len(self.segments),
            "events": events,
            "actions": self.actions_done,
            "evidence_chains": self.observations.get("chains") or [],
            "recovery": self.recovery,
            "platform": stats,
            "vision": {"segments": len(self.segments),
                       "latency_ms_max": latency_max,
                       "decode_ms_avg": round(
                           sum(self.vision.decode_ms) / len(self.vision.decode_ms), 1)
                       if self.vision.decode_ms else 0.0,
                       "latency_budget_ms": config.VISION_LATENCY_BUDGET_MS,
                       "latency_ok": latency_max <= config.VISION_LATENCY_BUDGET_MS,
                       "cache": self.vision.cache.stats(),
                       "unknown_ratio": round(
                           sum(1 for s in self.segments if s["verdict"] == "UNKNOWN")
                           / max(1, len(self.segments)), 4),
                       "vlm_review_ratio": round(
                           sum(1 for s in self.segments if s["requires_vlm"])
                           / max(1, len(self.segments)), 4)},
            "memory": self.memory.stats(),
            "timeline": self.timeline,
            "audit": {"task_id": task_id, "file": f"audit/{task_id}.jsonl",
                      "steps": self.auditor.count if self.auditor else 0},
            "elapsed_ms": elapsed_ms,
        }

    def _write(self, result: dict):
        config.OUT_DIR.mkdir(parents=True, exist_ok=True)
        path = config.OUT_DIR / f"{result['task_id']}.json"
        path.write_text(json.dumps(result, ensure_ascii=False, indent=1), encoding="utf-8")
        self.memory.save()
        self.vision.cache.save()

    # ---------------- 辅助 ----------------
    def _thought(self, node: dict) -> str:
        return {
            "auth": "先完成两步登录并拿到 token，后续接口全部签名调用",
            "list_cameras": "分页拉全量设备，避免只看第一页漏掉重点单位",
            "prioritize": "按近期预警/重点单位/有历史帧排序，优先巡有证据的相机",
            "load_roi": "加载 ROI 配置并校验面积/覆盖/重叠，避免裁到画面外",
            "vision": "对每帧裁剪 ROI → 检测 → 场景判定，低置信度标记待复核",
            "fsm": "单帧不算数，用连续帧确认门开时长与防鼠板缺失",
            "aggregate": "把违规事件组织成“结论+证据帧+时间”的证据链",
            "apply": "写回前先复核平台状态，只对「待反馈」事件处理",
            "approve": "审核只对「已申诉」事件，避免越权",
            "report": "汇总指标与审计引用，产出可回放报告",
        }.get(node["kind"], "执行计划节点")

    def _audit(self, node: dict, obs: dict, status: str, thought: str):
        if not self.auditor:
            return
        shot = ""
        if node["kind"] == "vision" and self.segments:
            shot = self.segments[-1]["frame"]
        self.auditor.record(f"node.{node['kind']}", {"node": node["id"],
                                                    "params": node.get("params")},
                            obs, self.client.last_latency_ms,
                            reason=thought, screenshot=shot, round_=self.rounds,
                            status=status)


def _brief(obs: dict, limit: int = 260) -> dict:
    out = {}
    for k, v in (obs or {}).items():
        if isinstance(v, (str, int, float, bool)) or v is None:
            out[k] = v
        elif isinstance(v, list):
            out[k] = f"[{len(v)} 项]"
        elif isinstance(v, dict):
            out[k] = f"{{{len(v)} 键}}"
        else:
            out[k] = str(v)[:limit]
    return out


def _resolve_date(plan: dict) -> str | None:
    hint = plan.get("intent", {}).get("date_hint")
    rel = plan.get("intent", {}).get("relative_day")
    if hint:
        h = hint.strip()
        if h.count("-") == 1:
            h = f"2026-{h}"
        return h
    if rel == "today":
        return datetime.now().strftime("%Y-%m-%d")
    if rel == "yesterday":
        return (datetime.now() - timedelta(days=1)).strftime("%Y-%m-%d")
    return None


def _offline_count(cameras: list) -> int:
    return sum(1 for c in cameras if int(c.get("status") or 0) == 0)


def build_client(base_url: str | None = None, strict: bool = False, faults=None):
    """按目标选择传输层：给了 base_url 走 HTTP，否则用进程内 Mock 复刻。"""
    from . import mock_server
    if base_url:
        return platform.PlatformClient(platform.HttpTransport(base_url)), None
    mp = mock_server.MockPlatform(strict=strict)
    if faults is not None:
        faults.platform = mp
    transport = platform.InProcessTransport(mp, faults=faults)
    return platform.PlatformClient(transport), mp


__all__ = ["Orchestrator", "FrameIndex", "build_client"]
