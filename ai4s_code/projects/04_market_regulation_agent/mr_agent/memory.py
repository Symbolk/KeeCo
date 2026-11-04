"""F-09 记忆：相机基线、误报库、经验阈值，跨摄像头/跨时段复用。

三类记忆（对应开发文档 F-09）：
* **基线**：每台相机每个场景的“正常态特征”，用于门态帧间比较；
* **误报库**：被人工/VLM 判为误报的帧，下次相似场景先降权；
* **经验阈值**：按 (相机, 场景) 统计命中/误报，等价地微调判定阈值，
  避免同一台相机反复踩同一个坑。
"""

from __future__ import annotations

import json
from pathlib import Path

from . import config


class Memory:
    def __init__(self, path: Path | str | None = None):
        self.path = Path(path or (config.CACHE_DIR / "memory.json"))
        self.data = {"baselines": {}, "false_positives": {}, "experience": {},
                     "version": 1}
        self.load()
        self.hits = 0

    def load(self):
        if self.path.exists():
            try:
                self.data.update(json.loads(self.path.read_text(encoding="utf-8")))
            except Exception:
                pass

    def save(self):
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.path.write_text(json.dumps(self.data, ensure_ascii=False, indent=1),
                             encoding="utf-8")

    # ---------------- 基线 ----------------
    def baseline(self, camera: str, scene: str) -> dict | None:
        b = self.data["baselines"].get(f"{camera}|{scene}")
        if b:
            self.hits += 1
        return b

    def set_baseline(self, camera: str, scene: str, features: dict, frame: str, ts: float):
        self.data["baselines"][f"{camera}|{scene}"] = {
            "features": {k: v for k, v in features.items() if k in
                         ("cells", "luma_mean", "luma_std", "edge_density", "sat_mean",
                          "dark_ratio", "skin_ratio", "bottom_dark_ratio")},
            "frame": Path(frame).name, "ts": ts,
        }

    # ---------------- 误报库 ----------------
    @staticmethod
    def fp_key(camera: str, scene: str, frame: str) -> str:
        return f"{camera}|{scene}|{Path(frame).name}"

    def is_false_positive(self, camera: str, scene: str, frame: str) -> bool:
        return self.fp_key(camera, scene, frame) in self.data["false_positives"]

    def mark_false_positive(self, camera: str, scene: str, frame: str, note: str = ""):
        self.data["false_positives"][self.fp_key(camera, scene, frame)] = note or "人工复核为误报"

    def false_positive_count(self) -> int:
        return len(self.data["false_positives"])

    # ---------------- 经验阈值 ----------------
    def record_run(self, camera: str, scene: str, violation: bool, false_positive: bool = False):
        key = f"{camera}|{scene}"
        e = self.data["experience"].setdefault(key, {"runs": 0, "violations": 0,
                                                     "false_positives": 0})
        e["runs"] += 1
        e["violations"] += 1 if violation else 0
        e["false_positives"] += 1 if false_positive else 0

    def params_for(self, camera: str, scene: str, base: dict) -> dict:
        """按历史误报率微调（最多 ±30%），避免同一相机反复误判。"""
        e = self.data["experience"].get(f"{camera}|{scene}")
        if not e or e["runs"] < 3:
            return dict(base)
        rate = e["false_positives"] / max(1, e["runs"])
        adj = dict(base)
        if rate > 0.30:
            adj["door_change_open"] = round(base["door_change_open"] * min(1.3, 1 + rate * 0.5), 3)
            adj["board_bottom_dark"] = round(base["board_bottom_dark"] * min(1.3, 1 + rate * 0.3), 3)
            adj["_memory_note"] = f"误报率 {rate:.2f} → 阈值上调"
        elif rate == 0 and e["violations"] > 0:
            adj["_memory_note"] = "历史零误报，沿用默认阈值"
        return adj

    def stats(self) -> dict:
        return {"baselines": len(self.data["baselines"]),
                "false_positives": len(self.data["false_positives"]),
                "experience": len(self.data["experience"]),
                "baseline_hits": self.hits}
