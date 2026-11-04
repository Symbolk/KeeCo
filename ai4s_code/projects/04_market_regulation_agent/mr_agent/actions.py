"""F-07 业务动作执行：白名单 + 前置状态校验 + 状态冲突重规划。

平台状态机是硬的：只有「待反馈(1)」能申诉/处理，只有「已申诉(2)」能审核。
因此每个写动作都先**重新拉取当前状态**（不信任缓存），不符就返回状态冲突，
由编排器重规划（换动作 / 换事件 / 转人工）。

白名单之外（尤其是删除单位/摄像头、直播开流）一律拒绝执行，并写审计。
"""

from __future__ import annotations

from . import config
from .audit import Auditor

# 动作名 → 平台路径（白名单以动作名为准）
ACTION_PATHS = {
    "warn.apply": "/api/earlyWarn/earlyWarning/event/apply",
    "warn.approve": "/api/earlyWarn/earlyWarning/event/approve",
    "shop.update": "/api/basicData/shop/devops/update",
    "camera.update": "/api/facility/yushi/camera/platform/stream/update",
}
DENY_ACTIONS = {"shop.delShopById", "camera.stream.delete", "facility.liveGbs.delete"}


class ActionBlocked(Exception):
    pass


class StateConflict(Exception):
    def __init__(self, msg: str, current: int | None = None):
        super().__init__(msg)
        self.current = current


class ActionExecutor:
    def __init__(self, client, auditor: Auditor | None = None, max_scan_pages: int = 50):
        self.client = client
        self.audit = auditor
        self.max_scan_pages = max_scan_pages
        self.applied = 0
        self.approved = 0
        self.conflicts = 0
        self.blocked = 0

    # ---------------- 白名单 ----------------
    def check_allowed(self, action: str):
        if action in DENY_ACTIONS or action not in config.ACTION_WHITELIST:
            self.blocked += 1
            raise ActionBlocked(f"动作 {action} 不在白名单内，已拒绝执行")

    # ---------------- 事件查找 ----------------
    def find_warning(self, warn_id: str) -> dict | None:
        for page in range(1, self.max_scan_pages + 1):
            data = self.client.warn_page(page, 100)
            for w in data.get("list") or []:
                if str(w["id"]) == str(warn_id):
                    return w
            if len(data.get("list") or []) < 100:
                break
        return None

    def find_candidate(self, shop_name: str, sub_type: int, statuses=(config.WARN_PENDING,)) -> dict | None:
        """按单位名 + 子类型找可动作事件（优先最新）。"""
        for page in range(1, self.max_scan_pages + 1):
            data = self.client.warn_page(page, 100)
            items = data.get("list") or []
            for w in items:
                if int(w.get("subType") or 0) != int(sub_type):
                    continue
                if shop_name and shop_name not in str(w.get("organizationName") or ""):
                    continue
                if int(w.get("status") or 0) in statuses:
                    return w
            if len(items) < 100:
                break
        return None

    # ---------------- 申诉 / 处理 ----------------
    def apply(self, warn_id: str, apply_type: int, detail: str = "", screenshot: str = "",
              reason: str = "", round_: int = 0) -> dict:
        self.check_allowed("warn.apply")
        current = self.find_warning(warn_id)
        if current is None:
            raise StateConflict(f"事件 {warn_id} 不存在或已不可见")
        if int(current["status"]) != config.WARN_PENDING:
            self.conflicts += 1
            raise StateConflict(f"状态为「{current['statusName']}」，仅「待反馈」可申诉/处理",
                                int(current["status"]))
        data = self.client.warn_apply(warn_id, apply_type, detail=detail, image=screenshot)
        self.applied += 1
        if self.audit:
            self.audit.record("earlyWarn.event.apply",
                              {"warnId": warn_id, "type": apply_type, "detail": detail},
                              data, self.client.last_latency_ms,
                              reason=reason, screenshot=screenshot, round_=round_)
        return {"ok": True, "action": "apply", "warn_id": warn_id,
                "status": data.get("status"), "status_name": data.get("statusName"),
                "precondition": f"status={config.WARN_PENDING}（已复核）"}

    def approve(self, approve_id: str, accept: bool, suggestion: str = "", reason: str = "",
                round_: int = 0) -> dict:
        self.check_allowed("warn.approve")
        current = self.find_warning(approve_id)
        if current is None:
            raise StateConflict(f"事件 {approve_id} 不存在")
        if int(current["status"]) != config.WARN_APPEALED:
            self.conflicts += 1
            raise StateConflict(f"状态为「{current['statusName']}」，仅「已申诉」可审核",
                                int(current["status"]))
        data = self.client.warn_approve(approve_id, accept, suggestion)
        self.approved += 1
        if self.audit:
            self.audit.record("earlyWarn.event.approve",
                              {"approveRecodeId": approve_id, "accept": accept,
                               "suggestion": suggestion},
                              data, self.client.last_latency_ms, reason=reason, round_=round_)
        return {"ok": True, "action": "approve", "warn_id": approve_id,
                "status": data.get("status"), "status_name": data.get("statusName"),
                "precondition": f"status={config.WARN_APPEALED}（已复核）"}

    # ---------------- 违规事件 → 业务动作 ----------------
    def process_event(self, event: dict, detail: str, round_: int = 0) -> dict:
        """把一条视觉违规事件落到平台上的对应预警事件。

        找不到匹配的待反馈事件时**不伪造**，返回 ``no_target`` 交给报告标注，
        这是平台接口没有“新建预警”能力的真实约束。
        """
        scene = event.get("scene")
        sub = config.WARN_SUBTYPE.get(scene, 204)
        cand = self.find_candidate(event.get("shop_name", ""), sub)
        if cand is None:
            return {"ok": False, "action": "apply", "reason": "平台无匹配的待反馈预警事件",
                    "scene": scene, "camera": event.get("camera"), "no_target": True}
        return self.apply(cand["id"], 2, detail=detail,
                          screenshot=(event.get("frames") or [""])[-1],
                          reason=f"视觉判定 {scene} 违规，证据 {len(event.get('frames') or [])} 帧",
                          round_=round_)

    def stats(self) -> dict:
        return {"applied": self.applied, "approved": self.approved,
                "conflicts": self.conflicts, "blocked": self.blocked}
