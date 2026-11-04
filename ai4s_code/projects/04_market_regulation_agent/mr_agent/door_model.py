"""门和人员检测。权重或点化服务不在时返回空，视觉流程继续用规则。

重标里有框的类别是 ``door_closed``、``door_open``、``person``。
防鼠板没有框，不从这里出结果。
"""

from __future__ import annotations

import json
import os
import urllib.error
import urllib.request
from pathlib import Path

LABELS = ("door_closed", "door_open", "person")
_BASIS = {
    "door_closed": "关门检测模型",
    "door_open": "开门检测模型",
    "person": "人员检测模型",
}
_PACKAGE = Path(__file__).resolve().parent
_MODELS = _PACKAGE / "models"
_CONFIG = _MODELS / "door_closed.json"
_WEIGHTS = _MODELS / "door_closed.pt"


class DoorDetector:
    def __init__(self, config_path: Path | None = None, weights: Path | None = None):
        self.config_path = config_path or _CONFIG
        self.config = _load(self.config_path)
        env_weights = os.environ.get("MARKET_DOOR_WEIGHTS", "").strip()
        self.weights = Path(weights or env_weights or self.config.get("weights") or _WEIGHTS)
        if not self.weights.is_absolute():
            self.weights = _MODELS / self.weights
        self.model_id = os.environ.get("MARKET_DOOR_MODEL", "").strip() or str(self.config.get("model_id") or "")
        self.endpoint = os.environ.get("DIANHUA_URL", "").strip() or str(self.config.get("endpoint") or "")
        raw_conf = os.environ.get("MARKET_DOOR_CONF", "").strip() or self.config.get("conf") or 0.03
        self.conf = float(raw_conf)
        self._model = None
        self._failed = False
        self._cache: dict[str, list[dict]] = {}
        self.backend = ""

    def available(self) -> bool:
        if self.weights.is_file():
            return True
        return bool(self.model_id and self.endpoint)

    def detect(self, frame_path: str) -> list[dict]:
        """整帧检测，框是归一化 xyxy。模型不可用时返回空列表。"""
        key = str(frame_path)
        cached = self._cache.get(key)
        if cached is not None:
            return cached
        boxes: list[dict] = []
        if self.weights.is_file() and not self._failed:
            boxes = self._local(key)
        elif self.model_id and self.endpoint:
            boxes = self._remote(key)
        self._cache[key] = boxes
        if len(self._cache) > 256:
            self._cache.pop(next(iter(self._cache)))
        return boxes

    def hits_in_roi(self, frame_path: str, roi: list[float], min_conf: float | None = None) -> list[dict]:
        """只留下和 ROI（归一化 xywh）重叠的关门框，坐标改成相对 ROI。"""
        if min_conf is None:
            min_conf = self.conf
        rx, ry, rw, rh = (float(v) for v in roi)
        if rw <= 0 or rh <= 0:
            return []
        hits = []
        for box in self.detect(frame_path):
            label = box["label"]
            if label not in LABELS or box["confidence"] < min_conf:
                continue
            x1, y1, x2, y2 = box["bbox"]
            ix1, iy1 = max(x1, rx), max(y1, ry)
            ix2, iy2 = min(x2, rx + rw), min(y2, ry + rh)
            if ix2 <= ix1 or iy2 <= iy1:
                continue
            inter = (ix2 - ix1) * (iy2 - iy1)
            area = max((x2 - x1) * (y2 - y1), 1e-9)
            roi_area = rw * rh
            iou = inter / (area + roi_area - inter)
            cx, cy = (x1 + x2) / 2, (y1 + y2) / 2
            inside = rx <= cx <= rx + rw and ry <= cy <= ry + rh
            if iou < 0.05 and not inside:
                continue
            hits.append({
                "class": label,
                "confidence": round(box["confidence"], 3),
                "bbox": [
                    round((ix1 - rx) / rw, 4),
                    round((iy1 - ry) / rh, 4),
                    round((ix2 - ix1) / rw, 4),
                    round((iy2 - iy1) / rh, 4),
                ],
                "basis": _BASIS.get(label, "检测模型"),
            })
        hits.sort(key=lambda item: item["confidence"], reverse=True)
        return hits

    def _local(self, frame_path: str) -> list[dict]:
        try:
            from ultralytics import YOLO
        except Exception:
            self._failed = True
            return self._remote(frame_path) if self.model_id and self.endpoint else []
        try:
            if self._model is None:
                self._model = YOLO(str(self.weights))
            result = self._model.predict(frame_path, verbose=False, conf=self.conf)[0]
            self.backend = "weights"
            height, width = result.orig_shape
            return _from_boxes(result.boxes, result.names, width, height)
        except Exception:
            self._failed = True
            return []

    def _remote(self, frame_path: str) -> list[dict]:
        if not self.model_id or not self.endpoint:
            return []
        url = self.endpoint.rstrip("/") + f"/api/models/{self.model_id}/predict"
        body = json.dumps({"records": [{"image": frame_path, "conf": self.conf}]}, ensure_ascii=False).encode("utf-8")
        request = urllib.request.Request(url, data=body, method="POST",
                                          headers={"Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(request, timeout=8) as response:
                payload = json.loads(response.read().decode("utf-8"))
        except (urllib.error.URLError, TimeoutError, json.JSONDecodeError, OSError):
            return []
        predictions = payload.get("predictions") or []
        if not predictions:
            return []
        width, height = _jpeg_size(frame_path)
        if not width or not height:
            return []
        self.backend = "dianhua"
        boxes = []
        for item in predictions[0].get("boxes") or []:
            xyxy = item.get("xyxy") or []
            if len(xyxy) != 4:
                continue
            boxes.append(_norm(item.get("label") or "", float(item.get("confidence") or 0), xyxy, width, height))
        return [box for box in boxes if box]


def _from_boxes(boxes, names, width: int, height: int) -> list[dict]:
    out = []
    for box in boxes or []:
        class_id = int(box.cls)
        label = names.get(class_id, str(class_id)) if isinstance(names, dict) else str(class_id)
        xyxy = [float(value) for value in box.xyxy[0].tolist()]
        item = _norm(label, float(box.conf), xyxy, width, height)
        if item:
            out.append(item)
    return out


def _norm(label: str, confidence: float, xyxy: list[float], width: int, height: int) -> dict | None:
    if width <= 0 or height <= 0:
        return None
    x1, y1, x2, y2 = xyxy
    box = [x1 / width, y1 / height, x2 / width, y2 / height]
    box = [min(1.0, max(0.0, value)) for value in box]
    if box[2] <= box[0] or box[3] <= box[1]:
        return None
    return {"label": str(label), "confidence": confidence, "bbox": box}


def _jpeg_size(path: str) -> tuple[int, int]:
    try:
        data = Path(path).read_bytes()
    except OSError:
        return 0, 0
    index = 2
    while index + 8 < len(data):
        if data[index] != 0xFF:
            break
        marker = data[index + 1]
        if marker in (0xC0, 0xC1, 0xC2):
            height = int.from_bytes(data[index + 5:index + 7], "big")
            width = int.from_bytes(data[index + 7:index + 9], "big")
            return width, height
        if marker == 0xD9 or marker == 0xDA:
            break
        length = int.from_bytes(data[index + 2:index + 4], "big")
        if length < 2:
            break
        index += 2 + length
    return 0, 0


def _load(path: Path) -> dict:
    if not path.is_file():
        return {}
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return {}
    return data if isinstance(data, dict) else {}
