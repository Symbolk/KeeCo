"""历史帧索引：把 `extracted/<日期>/<hhmmssmmm>_<cam>_<algo>_<roi>.jpg` 建成可查询序列。

平台直播接口一律 501，视觉判定只能基于截图/历史帧（见分析文档 3.3）。本模块
负责把 1667 张截图解析成“摄像头 → 按时间排序的帧序列”，供巡览、状态机、审计使用。

文件名口径（实测）：`212444057_cam1523_algo6_r4779.jpg`
* `212444057`：当日 21:24:44.057（与画面上叠加的时间戳一致，误差 <1s）
* `cam####`：平台摄像头编码；`algo##`：平台算法编号；`r####`：ROI 编号
"""

from __future__ import annotations

import json
import re
from bisect import bisect_left
from dataclasses import dataclass, asdict
from datetime import datetime
from pathlib import Path

from . import config

NAME_RE = re.compile(r"^(\d{9})_(cam\d+)_(algo\d+)_(r\d+)\.jpg$", re.I)


@dataclass(frozen=True)
class Frame:
    path: str
    date: str          # YYYY-MM-DD
    time: str          # HH:MM:SS
    ts: float          # epoch 秒（含毫秒）
    camera: str
    algo: str
    roi: str
    width: int = 0
    height: int = 0

    def as_dict(self) -> dict:
        return asdict(self)


def _parse_name(name: str, date: str):
    m = NAME_RE.match(name)
    if not m:
        return None
    hms, cam, algo, roi = m.groups()
    hh, mm, ss, ms = int(hms[0:2]), int(hms[2:4]), int(hms[4:6]), int(hms[6:9])
    if hh > 23 or mm > 59 or ss > 59:
        return None
    dt = datetime.strptime(date, "%Y-%m-%d").replace(hour=hh, minute=mm, second=ss,
                                                     microsecond=ms * 1000)
    return dt, cam, algo.lower(), roi.lower()


def jpeg_size(path: str | Path) -> tuple[int, int]:
    """读 JPEG SOF 段取宽高（不解码像素，stdlib）。"""
    try:
        with open(path, "rb") as f:
            head = f.read(4096)
    except OSError:
        return 0, 0
    i, n = 2, len(head)
    while i + 9 < n:
        if head[i] != 0xFF:
            i += 1
            continue
        m = head[i + 1]
        i += 2
        if m in (0xD8, 0xD9, 0x01) or 0xD0 <= m <= 0xD7:
            continue
        if m in (0xC0, 0xC1, 0xC2, 0xC3):
            h = (head[i + 3] << 8) | head[i + 4]
            w = (head[i + 5] << 8) | head[i + 6]
            return w, h
        seg = (head[i] << 8) | head[i + 1]
        i += seg
    return 0, 0


class FrameIndex:
    """全量帧索引；首次构建后写入 cache/frames.json，二次加载 <0.1s。"""

    def __init__(self, root: Path | str | None = None, use_cache: bool = True):
        self.root = Path(root or config.DEFAULT_DATA_ROOT)
        self.use_cache = use_cache
        self.frames: list[Frame] = []
        self.by_camera: dict[str, list[Frame]] = {}
        self.by_camera_roi: dict[tuple[str, str], list[Frame]] = {}

    # ---------------- 构建 ----------------
    def build(self) -> "FrameIndex":
        cache = config.CACHE_DIR / "frames.json"
        if self.use_cache and cache.exists():
            try:
                payload = json.loads(cache.read_text(encoding="utf-8"))
                if payload.get("root") == str(self.root):
                    self.frames = [Frame(**x) for x in payload["frames"]]
                    self._reindex()
                    return self
            except Exception:
                pass

        frames: list[Frame] = []
        if self.root.exists():
            for day_dir in sorted(p for p in self.root.iterdir() if p.is_dir()):
                date = _norm_date(day_dir.name)
                if not date:
                    continue
                for p in sorted(day_dir.iterdir()):
                    parsed = _parse_name(p.name, date)
                    if not parsed:
                        continue
                    dt, cam, algo, roi = parsed
                    frames.append(Frame(path=str(p), date=date,
                                        time=dt.strftime("%H:%M:%S"),
                                        ts=dt.timestamp(), camera=cam, algo=algo, roi=roi))
        frames.sort(key=lambda f: (f.ts, f.camera))
        self.frames = frames
        self._reindex()
        if self.use_cache:
            config.CACHE_DIR.mkdir(parents=True, exist_ok=True)
            cache.write_text(json.dumps({"root": str(self.root),
                                         "frames": [f.as_dict() for f in frames]},
                                        ensure_ascii=False), encoding="utf-8")
        return self

    def _reindex(self):
        self.by_camera = {}
        self.by_camera_roi = {}
        for f in self.frames:
            self.by_camera.setdefault(f.camera, []).append(f)
            self.by_camera_roi.setdefault((f.camera, f.roi), []).append(f)

    # ---------------- 查询 ----------------
    def cameras(self) -> list[str]:
        return sorted(self.by_camera)

    def count(self, camera: str | None = None) -> int:
        return len(self.by_camera.get(camera, [])) if camera else len(self.frames)

    def series(self, camera: str, roi: str | None = None) -> list[Frame]:
        if roi:
            return list(self.by_camera_roi.get((camera, roi.lower()), []))
        return list(self.by_camera.get(camera, []))

    def select(self, camera: str, day: str | None = None, roi: str | None = None,
               limit: int | None = None, since: str | None = None) -> list[Frame]:
        """按日期/ROI 过滤；limit 按时间均匀抽样，保证首尾帧都在。"""
        items = self.series(camera, roi)
        if day:
            items = [f for f in items if f.date == day]
        if since:
            items = [f for f in items if f.date >= since]
        if limit and len(items) > limit:
            step = len(items) / float(limit)
            items = [items[min(len(items) - 1, int(i * step))] for i in range(limit)]
        return items

    def nearest(self, camera: str, ts: float) -> Frame | None:
        items = self.by_camera.get(camera, [])
        if not items:
            return None
        keys = [f.ts for f in items]
        i = bisect_left(keys, ts)
        cand = items[min(i, len(items) - 1)] if i < len(items) else items[-1]
        if i > 0 and abs(items[i - 1].ts - ts) <= abs(cand.ts - ts):
            cand = items[i - 1]
        return cand

    def summary(self) -> dict:
        return {
            "root": str(self.root),
            "frames": len(self.frames),
            "cameras": len(self.by_camera),
            "rois": len({f.roi for f in self.frames}),
            "dates": sorted({f.date for f in self.frames}),
            "algorithms": sorted({f.algo for f in self.frames}),
        }


def _norm_date(name: str) -> str | None:
    """目录名支持 `YYYY-MM-DD` 与 `MM-DD`（样例是后者，年份由语料年份补齐）。"""
    for sep in "-", ".", "_":
        parts = name.split(sep)
        if len(parts) == 3 and all(p.isdigit() for p in parts):
            y, m, d = (int(x) for x in parts)
            if y < 100:
                y += 2000
            try:
                return datetime(y, m, d).strftime("%Y-%m-%d")
            except ValueError:
                return None
        if len(parts) == 2 and all(p.isdigit() for p in parts):
            m, d = int(parts[0]), int(parts[1])
            try:
                return datetime(config.CORPUS_YEAR, m, d).strftime("%Y-%m-%d")
            except ValueError:
                return None
    return None
