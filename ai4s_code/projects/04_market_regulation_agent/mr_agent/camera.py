"""F-03 摄像头巡览：分页拉全量、按优先级排序、与历史帧绑定。

优先级口径（可复现、可解释）：
``score = 近期预警(40) + 重点单位(20) + 低信用分(10) + 有历史帧(15) + 在线(5)``
同分按 cameraCode 升序，保证同一输入排序一致。
"""

from __future__ import annotations

import json
from datetime import datetime, timedelta

from . import config
from .frames import FrameIndex

# 指令里的场景词 → 摄像头 equipmentName 关键字
SCENE_TO_EQUIP = {
    config.SCENE_DOOR: ("操作间", "备餐间", "专间", "粗加工", "加工烹饪"),
    config.SCENE_BOARD: ("仓储间", "粗加工", "操作间", "加工烹饪", "专间"),
    config.SCENE_MIXED: ("仓储间", "销售区", "操作间"),
    config.SCENE_SPECIAL: ("专间", "仓储间", "销售区"),
}
FOCUS_SHOP_TYPES = {1, 3, 5}  # 学校/养老/中央厨房视为重点单位


class CameraTour:
    def __init__(self, client, index: FrameIndex, cache_path=None, warn_pages: int = 3):
        self.client = client
        self.index = index
        self.cache_path = cache_path or (config.CACHE_DIR / "cameras.json")
        self.warn_pages = warn_pages
        self.cameras: list[dict] = []
        self.recent_warn_shops: dict[str, dict] = {}
        self.meta = {}

    # ---------------- 拉取 ----------------
    def load(self, refresh: bool = False, keyword: str = "") -> list[dict]:
        if not refresh and not keyword and self.cache_path.exists():
            try:
                payload = json.loads(self.cache_path.read_text(encoding="utf-8"))
                self.cameras = payload.get("cameras") or []
                self.meta = payload.get("meta") or {}
                if self.cameras:
                    self._load_recent_warnings()
                    return self.cameras
            except Exception:
                pass

        page, size, out = 1, config.CAMERA_PAGE_SIZE, []
        while page <= 20:
            data = self.client.camera_page(page, size, keyword)
            items = data.get("list") or []
            out.extend(items)
            total = int(data.get("total") or 0)
            if not items or len(out) >= total:
                break
            page += 1
        self.cameras = out
        self.meta = {"total": len(out), "pages": page, "page_size": size,
                     "fetched_at": datetime.now().strftime("%Y-%m-%d %H:%M:%S")}
        if not keyword:
            config.CACHE_DIR.mkdir(parents=True, exist_ok=True)
            self.cache_path.write_text(json.dumps({"cameras": out, "meta": self.meta},
                                                  ensure_ascii=False), encoding="utf-8")
        self._load_recent_warnings()
        return self.cameras

    def _load_recent_warnings(self):
        """只取最近几页预警做优先级（全量 5000 条翻页没有收益）。"""
        shops: dict[str, dict] = {}
        for page in range(1, self.warn_pages + 1):
            data = self.client.warn_page(page, 100)
            for w in data.get("list") or []:
                shops.setdefault(w["organizationId"], {
                    "shopName": w["organizationName"],
                    "count": 0,
                    "latest": w["updateTime"],
                })
                shops[w["organizationId"]]["count"] += 1
        self.recent_warn_shops = shops

    # ---------------- 排序 ----------------
    def rank(self, cameras: list[dict] | None = None, scenes: tuple = (), keyword: str = "",
             only_with_frames: bool = False) -> list[dict]:
        cams = cameras if cameras is not None else self.cameras
        equip_ok = None
        if scenes:
            names = set()
            for s in scenes:
                names.update(SCENE_TO_EQUIP.get(s, ()))
            equip_ok = names
        shop_types = self._shop_types()

        scored = []
        frame_cams = set(self.index.cameras())
        for c in cams:
            score, why = 0, []
            if equip_ok and c.get("equipmentName") not in equip_ok:
                continue
            if keyword and keyword not in str(c.get("shopName") or ""):
                continue
            info = self.recent_warn_shops.get(c.get("shopId"))
            if info:
                score += 40
                why.append(f"近{self.warn_pages * 100}条预警命中 {info['count']} 条")
            if shop_types.get(c.get("shopId")) in FOCUS_SHOP_TYPES:
                score += 20
                why.append("重点单位")
            if int(c.get("creditScore") or 100) < 80:
                score += 10
                why.append("低信用分")
            if c.get("cameraCode") in frame_cams:
                score += 15
                why.append("有历史帧")
            if int(c.get("status") or 0) == 1:
                score += 5
                why.append("在线")
            if only_with_frames and c.get("cameraCode") not in frame_cams:
                continue
            scored.append({
                "camera_id": c.get("id"),
                "camera_code": c.get("cameraCode"),
                "shop_id": c.get("shopId"),
                "shop_name": c.get("shopName"),
                "equipment_name": c.get("equipmentName"),
                "platform_type": c.get("platformType"),
                "status": c.get("status"),
                "score": score,
                "reasons": why,
                "frame_count": self.index.count(c.get("cameraCode")),
            })
        scored.sort(key=lambda x: (-x["score"], x["camera_code"] or ""))
        return scored

    def _shop_types(self) -> dict[str, int]:
        if getattr(self, "_types", None) is not None:
            return self._types
        types = {}
        page = 1
        while page <= 3:  # 300 单位，3 页足够
            data = self.client.shop_page(page, 100)
            for s in data.get("list") or []:
                types[s["id"]] = int(s.get("shopType") or 0)
            if len(data.get("list") or []) < 100:
                break
            page += 1
        self._types = types
        return types

    # ---------------- 帧序列 ----------------
    def frames_for(self, entry: dict, day: str | None = None, limit: int | None = None):
        day = day or _relative_day(day)
        return self.index.select(entry["camera_code"], day=day, limit=limit)

    def summary(self) -> dict:
        return {"total": len(self.cameras), "with_frames": len(self.index.cameras()),
                "recent_warn_shops": len(self.recent_warn_shops), **self.meta}


def _relative_day(day: str | None) -> str | None:
    """支持 'YYYY-MM-DD'；'today'/'yesterday' 由调用方换算，这里只做透传保护。"""
    if not day:
        return None
    if day == "today":
        return datetime.now().strftime("%Y-%m-%d")
    if day == "yesterday":
        return (datetime.now() - timedelta(days=1)).strftime("%Y-%m-%d")
    return day
