"""F-06 时序状态机：门开闭时长 + 防鼠板连续帧投票。

单帧判定不可靠：截图里门的开/关会被运动模糊、遮挡、曝光抖动打断。因此判定
必须跨帧：
* 门：``CLOSED → OPENING →(连续 N 帧开) OPEN →(超时 T) VIOLATION``；
  关闭同理需要连续 M 帧“关”，否则状态保持，从而抑制抖动；
* 防鼠板：``PRESENT/ABSENT/UNKNOWN`` 连续 K 帧投票，票数不足记 UNKNOWN；
* 帧间隔超过 ``FSM_MAX_GAP_SEC`` 视为断流，状态机重置，不把断流当成“关了一整天”。

采样间隔不规则，时长用 ``末帧 - 首帧 + 估计采样间隔`` 给出，并显式标注为估计值。
"""

from __future__ import annotations

from dataclasses import dataclass, field

from . import config
from .vision import BOARD_ABSENT, BOARD_PRESENT, SCENE_DOOR_CLOSED, SCENE_DOOR_OPEN, UNKNOWN


@dataclass
class Obs:
    ts: float
    verdict: str
    confidence: float = 0.0
    frame: str = ""
    verdict_label: str = ""


@dataclass
class Event:
    scene: str
    camera: str
    verdict: str
    start_ts: float
    end_ts: float
    duration_s: int
    frames: list[str] = field(default_factory=list)
    confidence: float = 0.0
    note: str = ""

    def as_dict(self) -> dict:
        return {"scene": self.scene, "camera": self.camera, "verdict": self.verdict,
                "start_ts": self.start_ts, "end_ts": self.end_ts,
                "start_time": _fmt(self.start_ts), "end_time": _fmt(self.end_ts),
                "duration_s": self.duration_s, "frames": self.frames,
                "confidence": round(self.confidence, 3), "note": self.note}


def _fmt(ts: float) -> str:
    from datetime import datetime
    return datetime.fromtimestamp(ts).strftime("%Y-%m-%d %H:%M:%S")


def _median_interval(ts_list: list[float]) -> float:
    gaps = sorted(b - a for a, b in zip(ts_list, ts_list[1:]) if b > a)
    if not gaps:
        return config.FRAME_DEFAULT_INTERVAL_SEC
    mid = gaps[len(gaps) // 2]
    return max(1.0, min(mid, config.FSM_MAX_GAP_SEC))


def run_door(camera: str, obs: list[Obs]) -> list[Event]:
    """门开时长状态机（含抖动抑制与断流重置）。"""
    obs = [o for o in obs if o.verdict in (SCENE_DOOR_OPEN, SCENE_DOOR_CLOSED)]
    if not obs:
        return []
    obs.sort(key=lambda o: o.ts)
    interval = _median_interval([o.ts for o in obs])
    events: list[Event] = []

    state = "CLOSED"
    open_since = 0.0
    close_since = 0.0
    buf_open = 0
    buf_close = 0
    opening_frames: list[str] = []
    open_conf: list[float] = []

    for i, o in enumerate(obs):
        prev = obs[i - 1] if i else None
        if prev and o.ts - prev.ts > config.FSM_MAX_GAP_SEC:
            # 断流：先按“最后已知开”结算，再重置
            if state == "OPEN" and open_since:
                events.append(_close_event(camera, open_since, prev.ts, interval,
                                           opening_frames, open_conf, "帧间隔超限，按断流前最后一帧结算"))
            state, open_since, buf_open, buf_close = "CLOSED", 0.0, 0, 0
            close_since = 0.0
            opening_frames, open_conf = [], []

        if o.verdict == SCENE_DOOR_OPEN:
            buf_open += 1
            buf_close = 0
            if state == "CLOSED":
                state = "OPENING"
                opening_frames = [o.frame]
                open_conf = [o.confidence]
                open_since = o.ts          # 以首次检出“开”为计时起点
                close_since = 0.0
            elif state in ("OPENING", "OPEN"):
                opening_frames.append(o.frame)
                open_conf.append(o.confidence)
                if state == "OPENING" and buf_open >= config.FSM_OPEN_CONFIRM_FRAMES:
                    state = "OPEN"
        else:  # CLOSED
            buf_close += 1
            buf_open = 0
            if state in ("OPENING", "OPEN"):
                if buf_close == 1:
                    close_since = o.ts      # 关闭确认从首帧“关”开始，避免高估时长
                if buf_close >= config.FSM_CLOSE_CONFIRM_FRAMES:
                    end_ts = close_since or o.ts
                    if state == "OPEN" and open_since:
                        events.append(_close_event(camera, open_since, end_ts, interval,
                                                   opening_frames, open_conf,
                                                   "门关闭（连续帧确认）"))
                    state, open_since = "CLOSED", 0.0
                    close_since = 0.0
                    opening_frames, open_conf = [], []

    if state == "OPEN" and open_since:
        events.append(_close_event(camera, open_since, obs[-1].ts, interval,
                                   opening_frames, open_conf, "序列结束仍为开启，按末帧结算"))
    return [e for e in events if e.verdict == "VIOLATION"]


def _close_event(camera, start, end, interval, frames, confs, note) -> Event:
    duration = int(max(0.0, end - start) + interval)
    verdict = "VIOLATION" if duration >= config.DOOR_OPEN_LIMIT_SEC else "NORMAL"
    return Event(
        scene=config.SCENE_DOOR, camera=camera, verdict=verdict,
        start_ts=start, end_ts=end, duration_s=duration,
        frames=list(frames[-6:]) or [],
        confidence=sum(confs) / len(confs) if confs else 0.0,
        note=note + f"；采样间隔估计 {int(interval)}s",
    )


def run_board(camera: str, obs: list[Obs]) -> list[Event]:
    """防鼠板：连续 K 帧投票，ABSENT 达到阈值即生成违规事件。"""
    obs = [o for o in obs if o.verdict in (BOARD_PRESENT, BOARD_ABSENT)]
    if not obs:
        return []
    obs.sort(key=lambda o: o.ts)
    events: list[Event] = []
    run: list[Obs] = []
    for o in obs + [None]:
        if o is not None and o.verdict == BOARD_ABSENT:
            run.append(o)
            continue
        if len(run) >= config.FSM_BOARD_CONFIRM_FRAMES:
            events.append(Event(
                scene=config.SCENE_BOARD, camera=camera, verdict="VIOLATION",
                start_ts=run[0].ts, end_ts=run[-1].ts,
                duration_s=int(run[-1].ts - run[0].ts),
                frames=[x.frame for x in run[-6:]],
                confidence=sum(x.confidence for x in run) / len(run),
                note=f"连续 {len(run)} 帧判定缺失（阈值 {config.FSM_BOARD_CONFIRM_FRAMES} 帧）",
            ))
        run = []
    return events


def summarize(events: list[Event]) -> dict:
    return {"events": len(events), "cameras": len({e.camera for e in events}),
            "by_scene": {s: sum(1 for e in events if e.scene == s)
                         for s in (config.SCENE_DOOR, config.SCENE_BOARD)}}


__all__ = ["Obs", "Event", "run_door", "run_board", "summarize",
           "SCENE_DOOR_OPEN", "SCENE_DOOR_CLOSED", "BOARD_PRESENT", "BOARD_ABSENT", "UNKNOWN"]
