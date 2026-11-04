"""F-02 任务规划器：自然语言指令 → 子任务 DAG（≤20 轮）。

没有 LLM，用**确定性规则**做意图解析：关键词 → 场景 / 时间范围 / 业务动作，
再按固定模板展开 DAG。这样同一输入永远得到同一计划（执行一致率可测）。

支持的指令示例
--------------
* “巡检今日摄像头，找防鼠板缺失和门长时间开启”
* “统计待反馈预警数量”
* “检索 XX 食堂 的 AI 监管事件”
* “对已申诉事件做审核”
"""

from __future__ import annotations

import re

from . import config

SCENE_KEYWORDS = {
    config.SCENE_BOARD: ("防鼠板", "鼠板", "挡鼠板", "鼠患"),
    config.SCENE_DOOR: ("门", "开门", "闭门", "门禁", "隔墙离地"),
    config.SCENE_MIXED: ("混放", "食品非食品", "生熟"),
    config.SCENE_SPECIAL: ("特殊食品", "专区", "专柜"),
}

ACTION_KEYWORDS = {
    "inspect": ("巡检", "检查", "排查", "巡览", "巡视", "看看"),
    "apply": ("生成预警", "预警", "处置", "写回", "上报"),
    "appeal": ("申诉",),
    "process": ("处理", "整改"),
    "approve": ("审核", "复核"),
    "stats": ("统计", "数量", "多少", "汇总"),
    "search": ("检索", "查询", "搜索", "找"),
    "device": ("设备", "摄像头管理", "新增设备", "改标签"),
}

DATE_PATTERNS = (
    ("today", ("今日", "今天")),
    ("yesterday", ("昨日", "昨天")),
)

# 9 项通用任务 → 计划模板（覆盖宣讲里的“通用任务”类别）
GENERIC_TASKS = [
    ("platform_patrol", "平台巡检"),
    ("event_search", "事件检索"),
    ("status_stats", "状态统计"),
    ("appeal_handle", "申诉处理"),
    ("approve_handle", "审核处理"),
    ("device_manage", "设备管理"),
    ("camera_tour", "摄像头巡览"),
    ("shop_search", "单位检索"),
    ("audit_replay", "审计回放"),
]


def _match(text: str, table: dict, default=None):
    hits = []
    for key, words in table.items():
        if any(w in text for w in words):
            hits.append(key)
    return hits or ([default] if default else [])


def parse_instruction(text: str) -> dict:
    """解析指令为结构化意图（纯规则，确定性）。"""
    t = text or ""
    scenes = _match(t, SCENE_KEYWORDS)
    actions = _match(t, ACTION_KEYWORDS, default=None)
    if not actions:
        actions = ["inspect"] if scenes else ["stats"]
    # 门/防鼠板同时出现时保持文档顺序，避免集合顺序随哈希变化
    scenes = [s for s in (config.SCENE_DOOR, config.SCENE_BOARD,
                          config.SCENE_MIXED, config.SCENE_SPECIAL) if s in scenes]
    dates = [k for k, words in DATE_PATTERNS if any(w in t for w in words)]
    date_hint = None
    m = re.search(r"(\d{4}-\d{2}-\d{2}|\d{1,2}-\d{1,2})", t)
    if m:
        date_hint = m.group(1)
    keyword = ""
    m2 = re.search(r"([\u4e00-\u9fa5]{2,}(?:食堂|快餐|餐馆|饭店|学校|公司))", t)
    if m2:
        keyword = m2.group(1)
    return {
        "scenes": scenes,
        "actions": actions,
        "date_hint": date_hint,
        "relative_day": dates[0] if dates else None,
        "keyword": keyword,
        "generic": _match_generic(t),
    }


def _match_generic(t: str) -> list:
    out = []
    if "统计" in t or "数量" in t:
        out.append("status_stats")
    if "检索" in t or "查询" in t:
        out.append("event_search")
    if "申诉" in t:
        out.append("appeal_handle")
    if "审核" in t:
        out.append("approve_handle")
    if "设备" in t or "摄像头管理" in t:
        out.append("device_manage")
    if "巡" in t:
        out.append("platform_patrol")
    return out


def build_plan(instruction: str) -> dict:
    """展开为 DAG。节点数上限 MAX_ROUNDS，超出时裁剪可选的加分场景。"""
    intent = parse_instruction(instruction)
    nodes: list[dict] = []

    def add(nid, name, kind, deps, params=None, optional=False):
        nodes.append({"id": nid, "name": name, "kind": kind, "deps": list(deps),
                      "params": params or {}, "optional": optional})

    wants_vision = bool(intent["scenes"]) or "inspect" in intent["actions"]
    if want_stats_only(intent):
        add("T1", "登录平台（两步 + 签名）", "auth", [])
        add("T2", "拉取预警状态统计", "stats", ["T1"])
        add("T3", "导出统计与留痕", "report", ["T2"])
    elif "search" in intent["actions"] and not wants_vision:
        add("T1", "登录平台（两步 + 签名）", "auth", [])
        add("T2", "按关键词检索预警事件", "search_events", ["T1"],
            {"keyword": intent["keyword"]})
        add("T3", "汇总检索结果", "aggregate", ["T2"])
        add("T4", "导出报告与审计引用", "report", ["T3"])
    elif "device" in intent["actions"] and not wants_vision:
        add("T1", "登录平台（两步 + 签名）", "auth", [])
        add("T2", "分页拉取摄像头清单", "list_cameras", ["T1"])
        add("T3", "校验设备元数据与在线状态", "device_manage", ["T2"])
        add("T4", "导出报告", "report", ["T3"])
    else:
        add("T1", "登录平台（两步 + 签名）", "auth", [])
        add("T2", "分页拉取摄像头（800 路）", "list_cameras", ["T1"])
        add("T3", "按优先级筛选目标摄像头", "prioritize", ["T2"],
            {"scenes": intent["scenes"], "keyword": intent["keyword"]})
        add("T4", "加载 ROI 配置与相机基线", "load_roi", ["T3"])
        add("T5", "逐路拉帧并做视觉判定", "vision", ["T3", "T4"],
            {"scenes": intent["scenes"], "date_hint": intent["date_hint"]})
        add("T6", "时序状态机判定（门开时长/防鼠板）", "fsm", ["T5"])
        add("T7", "汇总违规与证据链", "aggregate", ["T6"])
        if "apply" in intent["actions"] or "process" in intent["actions"] \
                or "appeal" in intent["actions"]:
            add("T8", "生成/处理预警并写回平台", "apply", ["T7"],
                {"actions": intent["actions"]})
            last = "T8"
        else:
            last = "T7"
        if "approve" in intent["actions"]:
            add("T9", "审核已申诉事件", "approve", [last])
            last = "T9"
        add("T10", "导出报告与审计引用", "report", [last])

    # 上限保护：去掉可选节点，仍超限则合并尾部的报告节点
    if len(nodes) > config.MAX_ROUNDS:
        nodes = [n for n in nodes if not n["optional"]][: config.MAX_ROUNDS]
    for n in nodes:
        for d in n["deps"]:
            if d not in {x["id"] for x in nodes}:
                raise ValueError(f"计划依赖缺失：{n['id']} -> {d}")
    return {
        "instruction": instruction,
        "intent": intent,
        "nodes": nodes,
        "rounds": len(nodes),
        "edges": [[d, n["id"]] for n in nodes for d in n["deps"]],
        "within_limit": len(nodes) <= config.MAX_ROUNDS,
    }


def want_stats_only(intent: dict) -> bool:
    return ("stats" in intent["actions"] or "status_stats" in intent["generic"]) \
        and not intent["scenes"]
