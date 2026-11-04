"""F-05 视觉工具：ROI 裁剪 → 特征 → 检测/场景判定/帧间比较。

工具契约（与开发文档一致）
--------------------------
* ``detect_objects(roi)`` → 框 + 类别 + 置信度
* ``classify_scene(roi, scene)`` → 结构化判定 + 理由
* ``compare_state(cur, base)`` → 状态变化

实现路线是**可插拔后端**：默认 ``FeatureBackend`` 用纯标准库（可选 Pillow 加速）
解码缩略图，再算 ROI 特征，用可解释规则给出判定与理由；语义类场景（混放）在
无模型时明确返回 UNKNOWN 并标记 ``requires_vlm``，交给外部 VLM 或人工复核，
而不是硬编一个假的“通过”。这样接口、时延预算、降级路径都是真的，替换成
YOLO/VLM 时下游代码不用改。
"""

from __future__ import annotations

import json
import time
from pathlib import Path

from . import config, jpeg_lite
from .roi import ROIStore

SCENE_DOOR_OPEN = "OPEN"
SCENE_DOOR_CLOSED = "CLOSED"
BOARD_PRESENT = "PRESENT"
BOARD_ABSENT = "ABSENT"
UNKNOWN = "UNKNOWN"

# 规则阈值（可用 config/vision_params.json 覆盖，并由评测做阈值标定）
DEFAULT_PARAMS = {
    "door_change_open": 0.22,     # ROI 内相对基线的变化格占比 → 判“开”
    "door_change_close": 0.08,    # 低于该值 → 判“关”
    "board_bottom_dark": 0.55,    # 底带暗像素占比 ≥ 该值 → 有挡板
    "board_band_rows": 0.22,      # 取 ROI 底部多少比例的行作为“底部带”
    "person_skin_ratio": 0.06,    # 肤色格占比 → 判“有人”
    "min_margin": 0.08,           # 置信度折算的判定边界余量下限
}


class FeatureCache:
    """特征缓存：同一 (frame, roi) 不重复解码（记忆复用的最小闭环）。"""

    def __init__(self, path: Path | None = None, max_items: int = 4000):
        self.path = path or (config.CACHE_DIR / "features.json")
        self.max_items = max_items
        self.data: dict[str, dict] = {}
        self.hits = 0
        self.misses = 0
        self.load()

    def load(self):
        if self.path.exists():
            try:
                self.data = json.loads(self.path.read_text(encoding="utf-8"))
            except Exception:
                self.data = {}

    def save(self):
        if len(self.data) > self.max_items:  # 简单 FIFO 淘汰
            for k in list(self.data)[: len(self.data) - self.max_items]:
                self.data.pop(k, None)
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.path.write_text(json.dumps(self.data, ensure_ascii=False), encoding="utf-8")

    @staticmethod
    def key(frame_path: str, roi_key: str) -> str:
        return f"{Path(frame_path).name}|{roi_key}"

    def get(self, k):
        v = self.data.get(k)
        if v is not None:
            self.hits += 1
        else:
            self.misses += 1
        return v

    def put(self, k, v):
        self.data[k] = v

    def stats(self) -> dict:
        total = self.hits + self.misses
        return {"hits": self.hits, "misses": self.misses,
                "hit_rate": round(self.hits / total, 4) if total else 0.0,
                "entries": len(self.data)}


class VisionTools:
    def __init__(self, roi_store: ROIStore | None = None, cache: FeatureCache | None = None,
                 backend: str = "auto", params: dict | None = None):
        self.roi = roi_store or ROIStore()
        self.cache = cache or FeatureCache()
        self.backend = backend
        self.params = dict(DEFAULT_PARAMS)
        self.params.update(params or {})
        self._thumbs: dict[str, jpeg_lite.Thumb] = {}
        self.decode_ms: list[int] = []
        self._door = None

    # ---------------- 解码 ----------------
    def thumb(self, frame_path: str) -> jpeg_lite.Thumb:
        key = str(frame_path)
        t = self._thumbs.get(key)
        if t is not None:
            return t
        if self.backend == "stdlib":
            t = jpeg_lite.decode_thumb(frame_path)
        elif self.backend == "pillow":
            t = jpeg_lite.fast_decode(frame_path)
        else:
            t = jpeg_lite.fast_decode(frame_path)
        self._thumbs[key] = t
        self.decode_ms.append(t.ms)
        if len(self._thumbs) > 64:      # 控制内存：只留最近 64 帧
            self._thumbs.pop(next(iter(self._thumbs)))
        return t

    # ---------------- 特征 ----------------
    def features(self, frame_path: str, bbox: list[float], roi_key: str = "main") -> dict:
        ck = self.cache.key(frame_path, roi_key)
        hit = self.cache.get(ck)
        if hit is not None:
            return hit
        thumb = self.thumb(frame_path)
        crop = self.roi.crop(thumb.pixels, bbox)
        feats = region_features(crop)
        feats["frame"] = Path(frame_path).name
        feats["bbox"] = [round(float(x), 4) for x in bbox]
        self.cache.put(ck, feats)
        return feats

    # ---------------- 工具 1：检测 ----------------
    def detect_objects(self, frame_path: str, bbox: list[float], roi_key: str = "main") -> dict:
        t0 = time.perf_counter()
        f = self.features(frame_path, bbox, roi_key)
        objects = []
        model_hits = self.door_detector().hits_in_roi(frame_path, bbox)
        model_classes = {item["class"] for item in model_hits}
        if "person" not in model_classes and f["skin_ratio"] >= self.params["person_skin_ratio"] and f["skin_cells"] >= 2:
            objects.append({"class": "person", "confidence": _conf(
                f["skin_ratio"], self.params["person_skin_ratio"]),
                "bbox": f["skin_bbox"] or [0.0, 0.0, 1.0, 1.0], "basis": "肤色格连通"})
        if f["bottom_dark_ratio"] >= self.params["board_bottom_dark"]:
            objects.append({"class": "rodent_board", "confidence": _conf(
                f["bottom_dark_ratio"], self.params["board_bottom_dark"]),
                "bbox": [0.0, round(1.0 - self.params["board_band_rows"], 3), 1.0,
                         self.params["board_band_rows"]], "basis": "底部暗带"})
        if "door_closed" not in model_classes and "door_open" not in model_classes and f["bright_rect"] >= 0.5:
            objects.append({"class": "door_panel", "confidence": _conf(f["bright_rect"], 0.5),
                            "bbox": f["bright_bbox"] or [0, 0, 1, 1], "basis": "高亮矩形"})
        objects.extend(model_hits)
        return {"tool": "detect_objects", "objects": objects,
                "latency_ms": int((time.perf_counter() - t0) * 1000), "features": f}

    # ---------------- 工具 2：场景判定 ----------------
    def classify_scene(self, frame_path: str, bbox: list[float], scene: str,
                       roi_key: str = "main", baseline: dict | None = None) -> dict:
        t0 = time.perf_counter()
        f = self.features(frame_path, bbox, roi_key)
        verdict, conf, reasons = UNKNOWN, 0.0, []
        requires_vlm = False

        if scene == config.SCENE_DOOR:
            door_hits = [item for item in self.door_detector().hits_in_roi(frame_path, bbox)
                         if item["class"] in ("door_closed", "door_open")]
            if door_hits:
                best = door_hits[0]
                verdict = SCENE_DOOR_CLOSED if best["class"] == "door_closed" else SCENE_DOOR_OPEN
                conf = best["confidence"]
                reasons.append(f"{best['basis']}命中，置信度 {conf:.2f}")
                requires_vlm = conf < config.VISION_VLM_REVIEW_BELOW
                return {"tool": "classify_scene", "scene": scene, "verdict": verdict,
                        "confidence": round(conf, 3), "reasons": reasons,
                        "requires_vlm": requires_vlm, "features": f,
                        "latency_ms": int((time.perf_counter() - t0) * 1000)}
            change = _change_ratio(f, baseline) if baseline else None
            open_t, close_t = self.params["door_change_open"], self.params["door_change_close"]
            if change is None:
                reasons.append("缺少该机基线，门态无法判定")
                requires_vlm = True
            elif change >= open_t:
                verdict, conf = SCENE_DOOR_OPEN, _conf(change, open_t)
                reasons.append(f"ROI 变化格占比 {change:.2f} ≥ {open_t}（门洞/帘幕可见变化）")
                if f["bright_rect"] >= 0.4:
                    reasons.append("存在高亮矩形区域，符合门洞透光")
            elif change <= close_t:
                verdict, conf = SCENE_DOOR_CLOSED, _conf(close_t, change)
                reasons.append(f"ROI 变化格占比 {change:.2f} ≤ {close_t}（画面稳定）")
            else:
                reasons.append(f"变化格占比 {change:.2f} 落在灰区 [{close_t}, {open_t})")
                requires_vlm = True
            if conf < config.VISION_VLM_REVIEW_BELOW:
                requires_vlm = True

        elif scene == config.SCENE_BOARD:
            dark = f["bottom_dark_ratio"]
            edge_b = f["bottom_edge_density"]
            th = self.params["board_bottom_dark"]
            if dark >= th and edge_b <= 0.18:
                verdict, conf = BOARD_PRESENT, _conf(dark, th)
                reasons.append(f"底带暗像素占比 {dark:.2f} ≥ {th} 且边缘稀疏（挡板平面）")
            elif dark < th * 0.8:
                verdict, conf = BOARD_ABSENT, _conf(th, dark)
                reasons.append(f"底带暗像素占比 {dark:.2f} < {th * 0.8:.2f}（未见连续挡板）")
            else:
                reasons.append(f"底带暗像素 {dark:.2f} 与边缘 {edge_b:.2f} 不一致")
                requires_vlm = True
            if conf < config.VISION_VLM_REVIEW_BELOW:
                requires_vlm = True

        else:  # 混放类语义场景：无检测模型时不硬判
            requires_vlm = True
            reasons.append("语义类场景（食品/非食品、特殊食品）需要 VLM 或人工复核，规则后端不覆盖")

        return {"tool": "classify_scene", "scene": scene, "verdict": verdict,
                "confidence": round(conf, 3), "reasons": reasons,
                "requires_vlm": requires_vlm, "features": f,
                "latency_ms": int((time.perf_counter() - t0) * 1000)}

    # ---------------- 工具 3：帧间比较 ----------------
    def compare_state(self, cur_path: str, base_path: str, bbox: list[float],
                      roi_key: str = "main") -> dict:
        t0 = time.perf_counter()
        a = self.features(cur_path, bbox, roi_key)
        b = self.features(base_path, bbox, f"{roi_key}#base")
        change = _change_ratio(a, b)
        return {"tool": "compare_state", "changed_ratio": round(change, 3),
                "level": "high" if change >= 0.22 else ("medium" if change >= 0.08 else "low"),
                "latency_ms": int((time.perf_counter() - t0) * 1000)}

    # ---------------- 单段（含后处理） ----------------
    def segment(self, frame_path: str, roi: dict, scene: str, baseline: dict | None = None):
        t0 = time.perf_counter()
        det = self.detect_objects(frame_path, roi["bbox"], roi["roi_id"])
        cls = self.classify_scene(frame_path, roi["bbox"], scene, roi["roi_id"], baseline)
        total = int((time.perf_counter() - t0) * 1000)
        return {
            "camera_roi": roi["roi_id"],
            "scene": scene,
            "verdict": cls["verdict"],
            "confidence": cls["confidence"],
            "requires_vlm": cls["requires_vlm"],
            "reasons": cls["reasons"],
            "objects": det["objects"],
            "latency_ms": total,
            "latency_ok": total <= config.VISION_LATENCY_BUDGET_MS,
            "features": cls["features"],
        }

    def door_detector(self):
        if self._door is None:
            from .door_model import DoorDetector
            self._door = DoorDetector()
        return self._door

    def summary(self) -> dict:
        dec = self.decode_ms
        backend = "pillow" if (self.backend == "auto" and jpeg_lite.HAS_PIL) else self.backend
        door = self.door_detector()
        return {"decode_backend": backend,
                "door_model": door.backend or ("ready" if door.available() else "rules"),
                "decoded": len(dec), "decode_ms_avg": round(sum(dec) / len(dec), 1) if dec else 0,
                "cache": self.cache.stats()}


# --------------------------------------------------------------------------
# 图像特征（全部基于 1/8 缩略图，ROI 归一化后与分辨率无关）
# --------------------------------------------------------------------------
def region_features(crop: list) -> dict:
    h = len(crop)
    w = len(crop[0]) if h else 0
    if not h or not w:
        return _empty_features()
    grid = _resize_crop(crop, 32, 32)
    luma = [[0.299 * r + 0.587 * g + 0.114 * b for (r, g, b) in row] for row in grid]
    total = 32 * 32
    vals = [v for row in luma for v in row]
    mean = sum(vals) / total
    var = sum((v - mean) ** 2 for v in vals) / total

    edges, skin_cells, bright_cells = [], [], []
    dark = 0
    bottom_rows = int(32 * DEFAULT_PARAMS["board_band_rows"])
    bottom_dark = bottom_edge = 0
    for y in range(32):
        for x in range(32):
            r, g, b = grid[y][x]
            v = luma[y][x]
            if v < 60:
                dark += 1
            if y >= 32 - bottom_rows:
                if v < 60:
                    bottom_dark += 1
                if x and abs(v - luma[y][x - 1]) > 18:
                    bottom_edge += 1
                if y and abs(v - luma[y - 1][x]) > 18:
                    bottom_edge += 1
            if x and y:
                gx = abs(v - luma[y][x - 1])
                gy = abs(v - luma[y - 1][x])
                edges.append(gx + gy)
            if _is_skin(r, g, b):
                skin_cells.append((x, y))
            if v > 170 and (max(r, g, b) - min(r, g, b)) < 40:
                bright_cells.append((x, y))

    sat = sum((max(p) - min(p)) / max(1, max(p)) for row in grid for p in row) / total
    return {
        "luma_mean": round(mean, 2),
        "luma_std": round(var ** 0.5, 2),
        "edge_density": round(sum(edges) / max(1, len(edges)) / 255.0, 4),
        "sat_mean": round(sat, 4),
        "dark_ratio": round(dark / total, 4),
        "bright_ratio": round(len(bright_cells) / total, 4),
        "skin_ratio": round(len(skin_cells) / total, 4),
        "skin_cells": len(skin_cells),
        "skin_bbox": _cells_bbox(skin_cells),
        "bright_rect": round(len(bright_cells) / total, 4),
        "bright_bbox": _cells_bbox(bright_cells),
        "bottom_dark_ratio": round(bottom_dark / max(1, bottom_rows * 32), 4),
        "bottom_edge_density": round(bottom_edge / max(1, bottom_rows * 32 * 2), 4),
        "cells": _cell_signature(luma),
    }


def _resize_crop(crop: list, gw: int, gh: int) -> list:
    h, w = len(crop), len(crop[0])
    if h == gh and w == gw:
        return crop
    out = []
    for j in range(gh):
        y0, y1 = j * h // gh, max(j * h // gh + 1, (j + 1) * h // gh)
        line = []
        for i in range(gw):
            x0, x1 = i * w // gw, max(i * w // gw + 1, (i + 1) * w // gw)
            r = g = b = n = 0
            for yy in range(y0, y1):
                row = crop[yy]
                for xx in range(x0, x1):
                    pr, pg, pb = row[xx]
                    r += pr
                    g += pg
                    b += pb
                    n += 1
            line.append((r // n, g // n, b // n))
        out.append(line)
    return out


def _is_skin(r: int, g: int, b: int) -> bool:
    return (r > 95 and g > 40 and b > 20 and r > g and r > b
            and (r - min(g, b)) > 15 and abs(r - g) > 12)


def _cells_bbox(cells: list) -> list[float] | None:
    if not cells:
        return None
    xs = [c[0] for c in cells]
    ys = [c[1] for c in cells]
    return [round(min(xs) / 32, 3), round(min(ys) / 32, 3),
            round((max(xs) - min(xs) + 1) / 32, 3), round((max(ys) - min(ys) + 1) / 32, 3)]


def _cell_signature(luma: list) -> list[int]:
    """4×4 粗格均值（0~15 量化），用于帧间变化比较，省存储。"""
    out = []
    for j in range(4):
        for i in range(4):
            vals = [luma[y][x] for y in range(j * 8, (j + 1) * 8) for x in range(i * 8, (i + 1) * 8)]
            out.append(int(sum(vals) / len(vals)) // 16)
    return out


def _change_ratio(a: dict, b: dict) -> float:
    ca, cb = a.get("cells") or [], b.get("cells") or []
    if not ca or len(ca) != len(cb):
        return 0.0
    diff = sum(1 for x, y in zip(ca, cb) if abs(x - y) >= 2)  # ≥32 灰度级
    return diff / len(ca)


def _conf(value: float, threshold: float) -> float:
    """判定边界到测量值的余量 → 置信度（0.5~1.0），可解释、单调。"""
    if threshold <= 0:
        return 0.5
    margin = abs(value - threshold) / max(threshold, 1e-6)
    return round(min(1.0, 0.5 + margin * 0.5), 3)


def _empty_features() -> dict:
    return {"luma_mean": 0.0, "luma_std": 0.0, "edge_density": 0.0, "sat_mean": 0.0,
            "dark_ratio": 0.0, "bright_ratio": 0.0, "skin_ratio": 0.0, "skin_cells": 0,
            "skin_bbox": None, "bright_rect": 0.0, "bright_bbox": None,
            "bottom_dark_ratio": 0.0, "bottom_edge_density": 0.0, "cells": []}
