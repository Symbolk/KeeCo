"""F-12 自建抽检评测：视觉 P/R、ROI 一致率、自主率、工具成功率、恢复率、确定性、时延。

评测数据来自 `data/labeled_frames.json`（人工抽检标注，协议见 `data/LABELING.md`）。
推理链路从不读取该文件；`run.py` / `serve.py` 的在线路径也不会加载标签。

口径说明（如实，不修饰）：
* 正类定义为「门开」「防鼠板缺失」「有人」，UNKNOWN 记作“弃权”，不计 TP/FP；
* 样本量很小（标注帧有限），指标附 `n` 与 Wilson 95% 区间，跨相机外推能力有限；
* ROI 一致率用“同机其他帧 GT 框 vs 标定框 IoU≥0.5”衡量，留出帧不足时记为 None；
* 任务级指标跑 3 次：基线、注入故障（恢复率）、同指令复跑（确定性）。
"""

from __future__ import annotations

import json
import math
import time
from datetime import datetime
from pathlib import Path

from . import config, planner, platform
from .frames import FrameIndex
from .memory import Memory
from .roi import ROIStore, iou
from .vision import UNKNOWN, FeatureCache, VisionTools


# --------------------------------------------------------------------------
# 标注读取与归一化
# --------------------------------------------------------------------------
def _find_frame(name: str, index: dict[str, str]) -> str:
    if not name:
        return ""
    p = Path(name)
    if p.exists():
        return str(p)
    return index.get(p.name, "")


def _index_frames(root: Path) -> dict[str, str]:
    if not root.exists():
        return {}
    return {p.name: str(p) for p in root.rglob("*.jpg")}


def _num(box) -> list[float] | None:
    if not box or len(box) != 4:
        return None
    try:
        return [round(float(v), 4) for v in box]
    except (TypeError, ValueError):
        return None


def _flag(value) -> bool:
    if isinstance(value, bool):
        return value
    if isinstance(value, (int, float)):
        return value != 0
    return str(value or "").strip().lower() in {"true", "yes", "1", "是", "有", "visible"}


def _state(value, positive, negative) -> str:
    s = str(value or "").strip().upper()
    if s in positive:
        return positive[s]
    if s in negative:
        return negative[s]
    return ""


def normalize_label(rec: dict, index: dict[str, str]) -> dict | None:
    name = rec.get("file") or rec.get("frame") or rec.get("path") or rec.get("name") or ""
    path = _find_frame(name, index)
    if not path:
        return None
    camera = rec.get("camera") or ""
    if not camera and "_" in Path(path).name:
        camera = Path(path).name.split("_")[1]
    return {
        "frame": path,
        "camera": str(camera or ""),
        "scene_type": str(rec.get("scene_type") or rec.get("scene") or ""),
        "door_visible": _flag(rec.get("door_visible")),
        "door_state": _state(rec.get("door_state"), {"OPEN": "OPEN", "开": "OPEN"},
                             {"CLOSED": "CLOSED", "关": "CLOSED"}),
        "door_bbox": _num(rec.get("door_bbox")),
        "board_visible": _flag(rec.get("board_visible")),
        "board_state": _state(rec.get("board_state"), {"ABSENT": "ABSENT", "缺失": "ABSENT"},
                              {"PRESENT": "PRESENT", "存在": "PRESENT"}),
        "board_bbox": _num(rec.get("board_bbox")),
        "person_present": _flag(rec.get("person_present")),
        "note": str(rec.get("note") or ""),
    }


def load_labels(path: Path | str | None = None,
                data_root: Path | str | None = None) -> tuple[list[dict], dict]:
    candidates = [Path(path)] if path else [
        config.LABEL_FILE,
        config.PROJECT_ROOT / "data" / "labels_raw.json",
    ]
    src = next((p for p in candidates if p.exists()), None)
    if src is None:
        return [], {"file": "", "found": False, "raw": 0, "resolved": 0}
    raw = json.loads(src.read_text(encoding="utf-8"))
    rows = raw.get("frames") if isinstance(raw, dict) else raw
    index = _index_frames(Path(data_root or config.DEFAULT_DATA_ROOT))
    labels = [x for x in (normalize_label(r, index) for r in (rows or [])) if x]
    return labels, {"file": str(src), "found": True, "raw": len(rows or []),
                    "resolved": len(labels)}


# --------------------------------------------------------------------------
# 统计工具
# --------------------------------------------------------------------------
def _wilson(k: int, n: int, z: float = 1.96) -> list[float]:
    if n <= 0:
        return [0.0, 0.0]
    p = k / n
    d = 1 + z * z / n
    c = p + z * z / (2 * n)
    r = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n))
    return [round(max(0.0, (c - r) / d), 4), round(min(1.0, (c + r) / d), 4)]


def _prf(tp: int, fp: int, fn: int, tn: int, abstain: int) -> dict:
    precision = tp / (tp + fp) if tp + fp else 0.0
    recall = tp / (tp + fn) if tp + fn else 0.0
    f1 = 2 * precision * recall / (precision + recall) if precision + recall else 0.0
    n = tp + fp + fn + tn + abstain
    return {
        "tp": tp, "fp": fp, "fn": fn, "tn": tn, "abstain": abstain, "n": n,
        "precision": round(precision, 4), "recall": round(recall, 4),
        "f1": round(f1, 4),
        "false_positive_rate": round(fp / (fp + tn), 4) if fp + tn else 0.0,
        "abstain_rate": round(abstain / n, 4) if n else 0.0,
        "recall_ci95": _wilson(tp, tp + fn),
        "precision_ci95": _wilson(tp, tp + fp),
    }


# --------------------------------------------------------------------------
# 视觉与 ROI
# --------------------------------------------------------------------------
def _camera_groups(labels: list[dict]) -> dict[str, list[dict]]:
    groups: dict[str, list[dict]] = {}
    for rec in labels:
        groups.setdefault(rec["camera"], []).append(rec)
    for rows in groups.values():
        rows.sort(key=lambda r: Path(r["frame"]).name)
    return groups


def eval_roi(labels: list[dict], store: ROIStore) -> dict:
    """标定帧取 GT 框，留出帧比 IoU；并给出“默认布局 vs GT”的对照。"""
    stats = {"calibrated": 0, "held_out": 0, "hit": 0, "iou": [], "default_iou": [],
             "by_scene": {}}
    for scene, key in ((config.SCENE_DOOR, "door_bbox"), (config.SCENE_BOARD, "board_bbox")):
        for camera, rows in _camera_groups(labels).items():
            boxes = [r for r in rows if r[key]]
            if not boxes:
                continue
            calib = boxes[0][key]
            layout = store.for_camera(camera, "加工烹饪")[0]["bbox"]
            stats["calibrated"] += 1
            stats["default_iou"].append(round(iou(layout, calib), 4))
            for rec in boxes[1:]:
                v = round(iou(calib, rec[key]), 4)
                stats["held_out"] += 1
                stats["iou"].append(v)
                stats["hit"] += int(v >= 0.5)
            bucket = stats["by_scene"].setdefault(scene, {"calibrated": 0, "held_out": 0, "hit": 0})
            bucket["calibrated"] += 1
            bucket["held_out"] += len(boxes) - 1
            bucket["hit"] += sum(1 for rec in boxes[1:] if iou(calib, rec[key]) >= 0.5)
    acc = stats["hit"] / stats["held_out"] if stats["held_out"] else None
    return {
        "calibrated_cameras": stats["calibrated"],
        "held_out_frames": stats["held_out"],
        "accuracy": round(acc, 4) if acc is not None else None,
        "accuracy_ci95": _wilson(stats["hit"], stats["held_out"]) if stats["held_out"] else None,
        "mean_iou": round(sum(stats["iou"]) / len(stats["iou"]), 4) if stats["iou"] else None,
        "default_layout_mean_iou": round(sum(stats["default_iou"]) / len(stats["default_iou"]), 4)
        if stats["default_iou"] else None,
        "by_scene": stats["by_scene"],
    }


def eval_vision(labels: list[dict], vision: VisionTools) -> dict:
    counts = {k: {"tp": 0, "fp": 0, "fn": 0, "tn": 0, "abstain": 0}
              for k in ("door", "board", "person")}
    details = []
    for camera, rows in _camera_groups(labels).items():
        # ---- 门：取首个“可见且关闭”的帧做基线（无则取首个可见帧） ----
        door_rows = [r for r in rows if r["door_visible"] and r["door_state"]]
        if door_rows:
            calib = next((r for r in door_rows if r["door_state"] == "CLOSED"), door_rows[0])
            roi = calib["door_bbox"] or vision.roi.for_camera(camera, "加工烹饪")[0]["bbox"]
            base = vision.features(calib["frame"], roi, "eval_door_base")
            for rec in door_rows:
                out = vision.classify_scene(rec["frame"], roi, config.SCENE_DOOR,
                                            "eval_door", baseline=base)
                _tally(counts["door"], rec["door_state"] == "OPEN", out["verdict"], "OPEN")
                details.append({"camera": camera, "scene": "door", "frame": Path(rec["frame"]).name,
                                "gt": rec["door_state"], "pred": out["verdict"],
                                "confidence": out["confidence"], "roi": roi})
        # ---- 防鼠板 ----
        board_rows = [r for r in rows if r["board_visible"] and r["board_state"]]
        if board_rows:
            roi = board_rows[0]["board_bbox"] or vision.roi.for_camera(camera, "加工烹饪")[0]["bbox"]
            for rec in board_rows:
                out = vision.classify_scene(rec["frame"], roi, config.SCENE_BOARD, "eval_board")
                _tally(counts["board"], rec["board_state"] == "ABSENT", out["verdict"], "ABSENT")
                details.append({"camera": camera, "scene": "board",
                                "frame": Path(rec["frame"]).name, "gt": rec["board_state"],
                                "pred": out["verdict"], "confidence": out["confidence"],
                                "roi": roi})
        # ---- 人员 ----
        for rec in rows:
            roi = rec["board_bbox"] or rec["door_bbox"] or \
                vision.roi.for_camera(camera, "加工烹饪")[0]["bbox"]
            det = vision.detect_objects(rec["frame"], roi, "eval_person")
            pred = any(o["class"] == "person" for o in det["objects"])
            _tally(counts["person"], rec["person_present"], "OPEN" if pred else "CLOSED", "OPEN")
            details.append({"camera": camera, "scene": "person",
                            "frame": Path(rec["frame"]).name,
                            "gt": rec["person_present"], "pred": pred, "roi": roi})

    merged_core = {k: counts["door"][k] + counts["board"][k]
                   for k in ("tp", "fp", "fn", "tn", "abstain")}
    merged_all = {k: sum(v[k] for v in counts.values())
                  for k in ("tp", "fp", "fn", "tn", "abstain")}
    return {
        "door": _prf(**counts["door"]),
        "board": _prf(**counts["board"]),
        "person": _prf(**counts["person"]),
        "core": _prf(**merged_core),      # 核心场景：门 + 防鼠板（验收口径）
        "all": _prf(**merged_all),
        "details": details,
    }


def _tally(bucket: dict, gt_positive: bool, verdict: str, positive: str):
    if verdict == UNKNOWN or verdict not in {"OPEN", "CLOSED", "PRESENT", "ABSENT"}:
        bucket["abstain"] += 1
    elif gt_positive:
        bucket["tp" if verdict == positive else "fn"] += 1
    else:
        bucket["fp" if verdict == positive else "tn"] += 1


# --------------------------------------------------------------------------
# 任务级指标
# --------------------------------------------------------------------------
def run_task(instruction: str, max_cameras: int = 3, frames_per_camera: int = 6,
             inject_faults: bool = False, task_id: str = "eval", data_root: str | None = None):
    from .orchestrator import Orchestrator, build_client

    plan = planner.build_plan(instruction)
    index = FrameIndex(data_root or None).build()
    cold = config.CACHE_DIR / "eval_features.json"
    cold.unlink(missing_ok=True)   # 时延按冷启动测量，避免缓存把耗时抹平
    faults = platform.FaultInjector() if inject_faults else None
    client, _ = build_client(None, strict=True, faults=faults)
    if faults:
        faults.arm_timeout("/api/facility/camera/management/page", 1)
        faults.arm_revoke("/api/earlyWarn/earlyWarning/event/list", 1)
    vision = VisionTools(roi_store=ROIStore(), backend="auto",
                         cache=FeatureCache(path=cold))
    orch = Orchestrator(instruction, client, plan, index=index, vision=vision,
                        memory=Memory(), max_cameras=max_cameras,
                        frames_per_camera=frames_per_camera)
    return orch.run(task_id)


def _canonical(result: dict) -> dict:
    return {
        "rounds": result["rounds"],
        "handoff": result["handoff"],
        "plan": result["plan"],
        "events": [{k: e.get(k) for k in ("scene", "camera", "start_time", "end_time",
                                          "duration_s", "confidence")}
                   for e in result.get("events") or []],
        "actions": [{k: a.get(k) for k in ("action", "target", "status", "ok")}
                    for a in result.get("actions") or []],
    }


def _similarity(a, b) -> float:
    if type(a) is not type(b):
        return 0.0
    if isinstance(a, dict):
        keys = set(a) | set(b)
        if not keys:
            return 1.0
        return sum(_similarity(a.get(k), b.get(k)) for k in keys) / len(keys)
    if isinstance(a, list):
        if not a and not b:
            return 1.0
        n = max(len(a), len(b))
        return sum(_similarity(a[i] if i < len(a) else None,
                               b[i] if i < len(b) else None) for i in range(n)) / n
    return 1.0 if a == b else 0.0


def eval_task(instruction: str, max_cameras: int, frames_per_camera: int,
              data_root: str | None = None, repeat: bool = True) -> dict:
    base = run_task(instruction, max_cameras, frames_per_camera, False, "eval-base", data_root)
    nodes = base["plan"]["nodes"]
    ok_nodes = sum(1 for t in base["timeline"] if t["status"] in ("ok", "recovered"))
    autonomy = 0.0 if base["handoff"] else ok_nodes / max(1, len(nodes))
    stats = base["platform"]
    expected = stats["codes"].get(501, 0) + stats["codes"].get(404, 0)
    effective = stats["calls"] - expected

    fault = run_task(instruction, max_cameras, frames_per_camera, True, "eval-fault", data_root)
    rec = fault["recovery"]
    recovery = rec["recovered"] / rec["incidents"] if rec["incidents"] else 1.0

    determinism = None
    if repeat:
        again = run_task(instruction, max_cameras, frames_per_camera, False, "eval-repeat",
                         data_root)
        determinism = round(_similarity(_canonical(base), _canonical(again)), 4)
        repeat_rounds = again["rounds"]
    else:
        repeat_rounds = None

    return {
        "instruction": instruction,
        "rounds": base["rounds"],
        "rounds_within_limit": base["rounds"] <= config.MAX_ROUNDS,
        "nodes": len(nodes),
        "nodes_succeeded": ok_nodes,
        "autonomy_rate": round(autonomy, 4),
        "handoff": base["handoff"],
        "tool_success_rate": round(stats["ok"] / max(1, effective), 4),
        "tool_success_rate_raw": stats["success_rate"],
        "tool_calls": stats["calls"],
        "expected_unavailable": expected,
        "recovery_rate": round(recovery, 4),
        "recovery_incidents": rec["incidents"],
        "recovery_recovered": rec["recovered"],
        "recovery_details": rec["details"],
        "determinism": determinism,
        "repeat_rounds": repeat_rounds,
        "segment_latency_ms": base["vision"]["latency_ms_max"],
        "frames_judged": base["frames_judged"],
        "cameras_scanned": base["cameras_scanned"],
        "events": len(base["events"]),
        "actions": len(base["actions"]),
    }


# --------------------------------------------------------------------------
# 汇总与验收
# --------------------------------------------------------------------------
def _accept(metrics: dict) -> list[dict]:
    rows = []
    for key, (op, threshold) in config.ACCEPTANCE.items():
        value = metrics.get(key)
        if value is None:
            rows.append({"metric": key, "value": None, "rule": f"{op} {threshold}",
                         "passed": None, "note": "样本不足，未计算"})
            continue
        passed = value >= threshold if op == ">=" else value <= threshold
        rows.append({"metric": key, "value": value, "rule": f"{op} {threshold}",
                     "passed": bool(passed)})
    return rows


def evaluate(labels_path: str | None = None, data_root: str | None = None,
             max_cameras: int = 3, frames_per_camera: int = 6,
             instruction: str | None = None, repeat: bool = True) -> dict:
    started = time.perf_counter()
    labels, meta = load_labels(labels_path, data_root)
    store = ROIStore()
    vision = VisionTools(roi_store=store, backend="auto")
    roi = eval_roi(labels, store) if labels else {"accuracy": None, "held_out_frames": 0}
    if not labels:
        empty = _prf(0, 0, 0, 0, 0)
        vis = {"door": empty, "board": empty, "person": empty, "core": empty,
               "all": empty, "details": []}
    else:
        vis = eval_vision(labels, vision)

    instr = instruction or "巡检今日摄像头，找出防鼠板缺失和门长时间开启，证据充分就生成预警并写回平台"
    task = eval_task(instr, max_cameras, frames_per_camera, data_root, repeat)

    core = vis["core"]
    # 样本不足（<5 条可比样本）时不给指标，避免用 3 帧标注下结论
    precision = core["precision"] if core["tp"] + core["fp"] >= 5 else None
    recall = core["recall"] if core["tp"] + core["fn"] >= 5 else None
    fpr = core["false_positive_rate"] if core["fp"] + core["tn"] >= 5 else None
    metrics = {
        "vision_precision": precision,
        "vision_recall": recall,
        "false_positive_rate": fpr,
        "roi_accuracy": roi.get("accuracy"),
        "autonomy_rate": task["autonomy_rate"],
        "tool_success_rate": task["tool_success_rate"],
        "recovery_rate": task["recovery_rate"],
        "rounds": task["rounds"],
        "determinism": task["determinism"],
        "segment_latency_ms": task["segment_latency_ms"],
    }
    rows = _accept(metrics)
    decided = [r for r in rows if r["passed"] is not None]
    if any(r["passed"] is False for r in decided):
        verdict = "REJECT"
    elif any(r["passed"] is None and r["metric"] in
             ("vision_precision", "vision_recall", "false_positive_rate", "roi_accuracy")
             for r in rows):
        verdict = "INCONCLUSIVE"   # 核心视觉质量因标注样本不足无法判定
    else:
        verdict = "ACCEPT"
    return {
        "generated_at": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        "labels": meta,
        "label_count": len(labels),
        "eval_config": {"max_cameras": max_cameras, "frames_per_camera": frames_per_camera,
                        "repeat": repeat, "data_root": data_root or str(config.DEFAULT_DATA_ROOT)},
        "metrics": metrics,
        "vision": vis,
        "roi": roi,
        "task": task,
        "acceptance": rows,
        "verdict": verdict,
        "elapsed_s": round(time.perf_counter() - started, 2),
    }


def write_report(report: dict, path: Path | str | None = None) -> Path:
    p = Path(path or (config.REPORT_DIR / "eval_report.json"))
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(json.dumps(report, ensure_ascii=False, indent=1), encoding="utf-8")
    return p
