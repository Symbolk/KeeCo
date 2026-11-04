"""F-04 ROI 区域配置：归一化 bbox、场景默认布局、合法性校验与裁剪。

为什么需要它
------------
* 平台给的 `r####` 只是区域编号，没有坐标；要裁剪就得自己维护 bbox；
* 区域划分准确率 ≥90% 是硬指标，因此在配置之外必须有**校验**（面积、覆盖、
  重叠、越界）和**校准**（用工位图校正），不能只画框不验证。

坐标一律用归一化 `[x, y, w, h]`（0~1），换分辨率不用改配置。
"""

from __future__ import annotations

import json
from pathlib import Path

from . import config

# 场景默认布局（没有逐机配置时的兜底）：主体区域占画面中部
DEFAULT_LAYOUT = {
    "加工烹饪": [0.16, 0.10, 0.68, 0.76],
    "操作间": [0.12, 0.12, 0.76, 0.74],
    "粗加工": [0.14, 0.12, 0.72, 0.72],
    "备餐间": [0.14, 0.12, 0.72, 0.74],
    "仓储间": [0.10, 0.15, 0.80, 0.70],
    "就餐区": [0.05, 0.10, 0.90, 0.80],
    "销售区": [0.05, 0.10, 0.90, 0.80],
    "专间": [0.14, 0.10, 0.72, 0.80],
}
FALLBACK_LAYOUT = [0.10, 0.10, 0.80, 0.78]


def iou(a: list[float], b: list[float]) -> float:
    ax, ay, aw, ah = a
    bx, by, bw, bh = b
    x1, y1 = max(ax, bx), max(ay, by)
    x2, y2 = min(ax + aw, bx + bw), min(ay + ah, by + bh)
    if x2 <= x1 or y2 <= y1:
        return 0.0
    inter = (x2 - x1) * (y2 - y1)
    return inter / (aw * ah + bw * bh - inter)


def _clip(box: list[float]) -> list[float]:
    x, y, w, h = [float(v) for v in box]
    x = min(max(0.0, x), 1.0)
    y = min(max(0.0, y), 1.0)
    w = min(max(0.001, w), 1.0 - x)
    h = min(max(0.001, h), 1.0 - y)
    return [round(x, 4), round(y, 4), round(w, 4), round(h, 4)]


class ROIStore:
    def __init__(self, path: Path | str | None = None):
        self.path = Path(path or (config.CONFIG_DIR / "roi.json"))
        self.data = {"cameras": {}, "calibrated": {}, "version": 1}
        self.load()

    def load(self) -> dict:
        if self.path.exists():
            try:
                self.data.update(json.loads(self.path.read_text(encoding="utf-8")))
            except Exception:
                pass
        return self.data

    def save(self) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.path.write_text(json.dumps(self.data, ensure_ascii=False, indent=2),
                             encoding="utf-8")

    # ---------------- 查询 ----------------
    def for_camera(self, camera: str, scene: str, roi_ids: list[str] | None = None) -> list[dict]:
        """返回该摄像头的 ROI 列表；无逐机配置时按场景默认布局生成。"""
        rois = self.data["cameras"].get(camera)
        if rois:
            return [r for r in rois if not roi_ids or r["roi_id"].lower() in
                    {x.lower() for x in roi_ids}]
        ids = roi_ids or ["main"]
        layout = DEFAULT_LAYOUT.get(scene, FALLBACK_LAYOUT)
        out = []
        for i, rid in enumerate(ids):
            box = layout if i == 0 else _split(layout, i, len(ids))
            out.append({"roi_id": rid, "name": f"{scene}主区域" if i == 0 else f"{scene}次区域{i}",
                        "bbox": box, "scene_type": scene, "source": "default"})
        return out

    def get(self, camera: str, roi_id: str) -> dict | None:
        for r in self.data["cameras"].get(camera, []):
            if r["roi_id"].lower() == roi_id.lower():
                return r
        return None

    # ---------------- 配置 ----------------
    def set_roi(self, camera: str, roi_id: str, bbox: list[float], name: str = "",
                scene: str = "") -> dict:
        rois = self.data["cameras"].setdefault(camera, [])
        if len(rois) >= config.ROI_MAX_COUNT_PER_CAMERA and \
                not any(r["roi_id"] == roi_id for r in rois):
            raise ValueError(f"单摄像头 ROI 上限 {config.ROI_MAX_COUNT_PER_CAMERA}")
        rec = {"roi_id": roi_id, "name": name or roi_id, "bbox": _clip(bbox),
               "scene_type": scene, "source": "configured"}
        for i, r in enumerate(rois):
            if r["roi_id"] == roi_id:
                rois[i] = rec
                break
        else:
            rois.append(rec)
        return rec

    def calibrate(self, camera: str, roi_id: str, bbox: list[float], scene: str = "") -> dict:
        rec = self.set_roi(camera, roi_id, bbox, name=f"标定-{roi_id}", scene=scene)
        self.data["calibrated"].setdefault(camera, {})[roi_id] = rec["bbox"]
        return rec

    # ---------------- 校验 ----------------
    def validate(self, camera: str, rois: list[dict]) -> dict:
        """配置合法性：越界、面积、重叠、整体覆盖。返回可直接写进审计的报告。"""
        problems = []
        total_area = 0.0
        for r in rois:
            x, y, w, h = r["bbox"]
            area = w * h
            total_area += area
            if x < 0 or y < 0 or x + w > 1.0001 or y + h > 1.0001:
                problems.append(f"{r['roi_id']} 越界")
            if area < 0.02:
                problems.append(f"{r['roi_id']} 面积过小 {area:.3f}")
            if area > 0.90:
                problems.append(f"{r['roi_id']} 面积过大 {area:.3f}")
        for i in range(len(rois)):
            for j in range(i + 1, len(rois)):
                ov = iou(rois[i]["bbox"], rois[j]["bbox"])
                if ov > 0.30:
                    problems.append(f"{rois[i]['roi_id']} 与 {rois[j]['roi_id']} 重叠 {ov:.2f}")
        coverage = min(1.0, total_area)
        if coverage < config.ROI_MIN_COVERAGE:
            problems.append(f"覆盖不足 {coverage:.2f} < {config.ROI_MIN_COVERAGE}")
        return {"camera": camera, "count": len(rois), "coverage": round(coverage, 4),
                "problems": problems, "valid": not problems}

    def crop(self, thumb, bbox: list[float]):
        """从缩略图（rows × cols × 3 的嵌套列表）裁剪 ROI。"""
        h, w = len(thumb), len(thumb[0])
        x, y, bw, bh = bbox
        x0, y0 = int(x * w), int(y * h)
        x1 = max(x0 + 1, int((x + bw) * w))
        y1 = max(y0 + 1, int((y + bh) * h))
        return [row[x0:x1] for row in thumb[y0:y1]]


def _split(box: list[float], i: int, n: int) -> list[float]:
    """把一个区域等分成 n 份，返回第 i 份（用于同机多 ROI 的兜底布局）。"""
    x, y, w, h = box
    if n <= 1:
        return box[:]
    return _clip([x + w * i / n, y, w / n, h])
