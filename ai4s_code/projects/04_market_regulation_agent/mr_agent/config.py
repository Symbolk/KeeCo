"""赛道 04 集中配置：接口口径、状态枚举、视觉/状态机阈值、验收门槛。

本文件是唯一口径来源：其它模块只引用这里的常量，不各自写死数字。
"""

from __future__ import annotations

import os
from pathlib import Path

# --------------------------------------------------------------------------
# 路径
# --------------------------------------------------------------------------
PROJECT_ROOT = Path(__file__).resolve().parent.parent
# 样例数据：1667 张历史截图（目录形如 extracted/08-30/*.jpg）
DEFAULT_DATA_ROOT = PROJECT_ROOT.parent.parent / "市场监管业务平台自主执行智能体-2" / "AI4Science" / "extracted"
CORPUS_YEAR = 2026  # 样例目录只给 MM-DD，画面时间戳为 2026 年
CACHE_DIR = PROJECT_ROOT / "cache"
OUT_DIR = PROJECT_ROOT / "out"
REPORT_DIR = PROJECT_ROOT / "reports"
AUDIT_DIR = PROJECT_ROOT / "audit"
CONFIG_DIR = PROJECT_ROOT / "config"

# --------------------------------------------------------------------------
# 平台（Mock v1.1）口径
# --------------------------------------------------------------------------
DEFAULT_BASE_URL = os.environ.get("MR_BASE_URL", "http://127.0.0.1:8002")
MOCK_AK = "MOCKAK2026"
MOCK_SECRET = "mock-secret-key-2026"
MOCK_LOGIN_CHANNEL = 4

# 预警事件状态机（平台侧，不可绕过）
WARN_PENDING = 1     # 待反馈
WARN_APPEALED = 2    # 已申诉
WARN_PROCESSED = 3   # 已处理
WARN_REJECTED = 4    # 已驳回
WARN_STATUS_NAME = {1: "待反馈", 2: "已申诉", 3: "已处理", 4: "已驳回"}

# 动作白名单：不在表内的写操作一律拒绝执行（防误删 300 单位/800 摄像头）
ACTION_WHITELIST = {
    "camera.page": "只读",
    "shop.list": "只读",
    "warn.list": "只读",
    "warn.statusCount": "只读",
    "warn.apply": "写",
    "warn.approve": "写",
    "shop.update": "写",
    "camera.update": "写",
}
# 明确禁止：单位/摄像头删除、直播视频接口（501）
ACTION_DENYLIST = {
    "shop.delShopById",
    "camera.stream.delete",
    "facility.monitor-center.start",
    "facility.monitor-center.stop",
    "facility.liveGbs",
}

# --------------------------------------------------------------------------
# 场景与任务口径
# --------------------------------------------------------------------------
SCENE_DOOR = "door_open_duration"   # 核心场景：清洁区门开闭及时长
SCENE_BOARD = "rodent_board_missing"  # 核心场景：防鼠板缺失
SCENE_MIXED = "food_nonfood_mixed"   # 加分场景：食品/非食品混放
SCENE_SPECIAL = "special_food_mixed"  # 加分场景：特殊食品混放
CORE_SCENES = (SCENE_DOOR, SCENE_BOARD)
BONUS_SCENES = (SCENE_MIXED, SCENE_SPECIAL)

# 平台字典中的子类型（用于把视觉判定映射回平台预警类型）
WARN_SUBTYPE = {
    SCENE_DOOR: 204,    # 隔墙离地（门禁/隔离类）
    SCENE_BOARD: 202,   # 操作间垃圾桶未盖（鼠患防护同域）
    SCENE_MIXED: 203,   # 未戴口罩（AI 监管域兜底）
    SCENE_SPECIAL: 201,  # 设备遮挡/模糊（兜底）
}
WARN_TYPE_OF_SCENE = {SCENE_DOOR: 2, SCENE_BOARD: 2, SCENE_MIXED: 2, SCENE_SPECIAL: 2}

# 时序状态机
DOOR_OPEN_LIMIT_SEC = 180       # 制度阈值：门连续开启 ≥3 min 判违规
FSM_OPEN_CONFIRM_FRAMES = 2     # 连续 N 帧“开”才进入 OPEN（抖动抑制）
FSM_CLOSE_CONFIRM_FRAMES = 2    # 连续 M 帧“关”才回到 CLOSED
FSM_BOARD_CONFIRM_FRAMES = 3    # 防鼠板缺失连续帧投票
FSM_MAX_GAP_SEC = 900           # 帧间超过该间隔视为断流，重置状态机
FRAME_DEFAULT_INTERVAL_SEC = 60  # 截图序列的默认采样间隔（元数据缺失时）

# 视觉判定
VISION_MIN_CONFIDENCE = 0.55     # 低于该置信度的单帧判定记为 UNKNOWN，交 VLM/人工复核
VISION_VLM_REVIEW_BELOW = 0.75   # 低于该置信度触发 VLM 复核（时延预算内）
VISION_LATENCY_BUDGET_MS = 5000  # 单段（检测 1s + VLM 2s + 后处理 1s + 余量）
ROI_MIN_COVERAGE = 0.60          # ROI 至少覆盖画面该比例，否则视为无效配置
ROI_MAX_COUNT_PER_CAMERA = 6

# 规划/执行
MAX_ROUNDS = 20                  # 自主执行循环上限，超限转人工
MAX_CAMERAS_PER_TASK = 24        # 单次巡检摄像头上限（演示规模，可参数覆盖）
CAMERA_PAGE_SIZE = 100           # 平台分页上限
RETRY_MAX = 3                    # 超时指数退避上限
AUDIT_SCREENSHOT_MAX = 12        # 每个任务写入审计的截图上限

# --------------------------------------------------------------------------
# 评测
# --------------------------------------------------------------------------
LABEL_FILE = PROJECT_ROOT / "data" / "labeled_frames.json"
LABEL_PROTOCOL = PROJECT_ROOT / "data" / "LABELING.md"

# 验收门槛（开发文档第 10 节）。quality 类是回归护栏，structural 类由实现保证。
ACCEPTANCE = {
    "vision_precision": (">=", 0.85),
    "vision_recall": (">=", 0.80),
    "false_positive_rate": ("<=", 0.15),
    "roi_accuracy": (">=", 0.90),
    "autonomy_rate": (">=", 0.80),
    "tool_success_rate": (">=", 0.90),
    "recovery_rate": (">=", 0.80),
    "rounds": ("<=", MAX_ROUNDS),
    "determinism": (">=", 0.95),
    "segment_latency_ms": ("<=", VISION_LATENCY_BUDGET_MS),
}

# 结构型硬约束（实现保证，不是拟合指标）
STRUCTURAL_ACCEPTANCE = {
    "audit_completeness": 1.0,    # 每步都有审计记录
    "illegal_action_blocked": True,  # 白名单外的写操作被拒绝
    "token_relogin_replay": True,    # token 失效自动重登并重放
    "live_video_degrade": True,      # 501 自动降级到截图
}
