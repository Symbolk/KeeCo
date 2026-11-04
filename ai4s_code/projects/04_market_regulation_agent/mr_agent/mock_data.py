"""Mock 平台内存数据的确定性复刻（F-01 的离线运行底座）。

真实 Mock 是 Docker 镜像（8002 端口），本机无 Docker 时无法拉起。为了能
端到端跑通并做回归，这里按《接口文档 v1.1》的字段与语义**复刻同一套接口契约**：

* 300 单位 / 800 摄像头 / 5000 预警事件，固定种子，进程内存储；
* 增删改只改内存，重建即复位（与真实 mock 的“重启重置”一致）；
* 数据全部虚构，与官方镜像的随机种子不同——**这不是官方数据**，仅用于联调与回归。

真实镜像可用时，`run.py --base-url http://<host>:8002` 会直接走 HTTP，不经过本模块。
"""

from __future__ import annotations

import random
from datetime import datetime, timedelta

# 截图语料里真实出现过的摄像头编码（46 路），用于把平台设备与历史帧绑定
CORPUS_CAMERA_CODES = [
    "cam1073", "cam1285", "cam133", "cam135", "cam136", "cam137", "cam141", "cam142",
    "cam144", "cam145", "cam1523", "cam1596", "cam1615", "cam1671", "cam168", "cam169",
    "cam1712", "cam1832", "cam219", "cam2205", "cam222", "cam2226", "cam223", "cam224",
    "cam225", "cam2423", "cam2463", "cam2483", "cam2506", "cam2753", "cam3021", "cam3028",
    "cam3029", "cam3030", "cam3036", "cam3060", "cam3231", "cam3342", "cam3917", "cam3960",
    "cam3995", "cam4042", "cam4043", "cam4087", "cam895", "cam908",
]

SHOP_TYPES = [
    (1, "学校食堂", "餐饮服务"),
    (2, "社会餐饮", "餐饮服务"),
    (3, "养老机构食堂", "餐饮服务"),
    (4, "单位食堂", "餐饮服务"),
    (5, "中央厨房", "食品生产"),
    (6, "食品销售", "食品销售"),
]
SCENE_NAMES = ["加工烹饪", "操作间", "粗加工", "备餐间", "仓储间", "就餐区", "销售区", "专间"]
PLATFORM_TYPES = ["宇视", "海康", "大华"]
AGENCIES = [
    ("AG001", "虚拟区市场监督管理局"),
    ("AG002", "虚拟区市场监督管理局城东所"),
    ("AG003", "虚拟区市场监督管理局城西所"),
    ("AG004", "虚拟区市场监督管理局怀北所"),
]
SURNAMES = "己戊庚辛壬癸甲乙丙丁"
GIVEN = "某甲乙丙丁戊"

WARN_SUBTYPES = {
    1: [(101, "菜品留样未按时上报")],
    2: [(201, "设备遮挡/模糊"), (202, "操作间垃圾桶未盖"),
        (203, "未戴口罩"), (204, "隔墙离地")],
    3: [(301, "离线时长预警")],
}
WARN_TYPE_NAME = {1: "经营监管", 2: "AI监管", 3: "设备预警"}

MENU_TREE = [
    {"id": 1, "name": "基础管理", "path": "/basic", "type": 1, "code": "BASIC", "children": [
        {"id": 11, "name": "单位管理", "path": "/basic/shop", "type": 2, "code": "SHOP", "children": []},
        {"id": 12, "name": "监管机构", "path": "/basic/agencies", "type": 2, "code": "AG", "children": []},
    ]},
    {"id": 2, "name": "设备管理", "path": "/facility", "type": 1, "code": "FACILITY", "children": [
        {"id": 21, "name": "摄像头管理", "path": "/facility/camera", "type": 2, "code": "CAM", "children": []},
    ]},
    {"id": 3, "name": "预警中心", "path": "/warn", "type": 1, "code": "WARN", "children": [
        {"id": 31, "name": "预警列表", "path": "/warn/list", "type": 2, "code": "WARN_LIST", "children": []},
        {"id": 32, "name": "预警审核", "path": "/warn/audit", "type": 2, "code": "WARN_AUDIT", "children": []},
    ]},
    {"id": 4, "name": "任务管理", "path": "/task", "type": 1, "code": "TASK", "children": []},
    {"id": 5, "name": "数据中心", "path": "/data", "type": 1, "code": "DATA", "children": []},
]

STATUS_PLAN = [(1, 4788), (2, 71), (3, 91), (4, 50)]


def _sid(prefix: int, n: int) -> str:
    return f"{prefix:019d}"[:19] + str(n % 10)


def _shop_id(n: int) -> str:
    return f"90000000000{n:08d}"


def _camera_id(n: int) -> str:
    return f"91000000000{n:08d}"


def _device_id(n: int) -> str:
    return f"92000000000{n:08d}"


def _warn_id(n: int) -> str:
    return f"93000000000{n:08d}"


def build_store(seed: int = 20261021, camera_codes: list[str] | None = None) -> dict:
    """构建一整套内存数据（确定性）。"""
    rnd = random.Random(seed)
    codes = list(camera_codes or CORPUS_CAMERA_CODES)

    shops = []
    for i in range(1, 301):
        st, st_name, biz = SHOP_TYPES[(i - 1) % len(SHOP_TYPES)]
        shops.append({
            "id": _shop_id(i),
            "shopName": f"虚拟市第{i}号{st_name}" if st in (1, 3, 4) else f"虚拟区样例{st_name}{i}号店",
            "shopType": st,
            "shopTypeName": st_name,
            "shopAddress": f"虚拟市虚拟区样例巷{(i * 7) % 300 + 1}号",
            "legalPersonName": rnd.choice(SURNAMES) + rnd.choice(GIVEN),
            "shopTel": f"199{rnd.randint(10000000, 99999999)}",
            "foodSafetyQrCode": f"MOCKQR{i:06d}",
            "creditScore": 70 + (i * 13) % 31,
            "businessTypeDesc": biz,
            "businessSubTypeDesc": st_name,
            "registeredAddress": f"虚拟市虚拟区样例巷{(i * 11) % 300 + 1}号",
        })

    cameras = []
    for i in range(1, 801):
        shop = shops[(i - 1) % len(shops)]
        scene = SCENE_NAMES[(i - 1) % len(SCENE_NAMES)]
        code = codes[i - 1] if i <= len(codes) else f"cam{2000 + i}"
        cameras.append({
            "id": _camera_id(i),
            "deviceId": _device_id(i),
            "shopName": shop["shopName"],
            "shopId": shop["id"],
            "equipmentNumber": f"99990000{i:012d}",
            "cameraNumber": f"99990000{i:012d}",
            "equipmentType": 1,
            "status": 1 if i % 17 else 0,          # 少量离线
            "live": 1 if i % 17 else 0,
            "equipmentName": scene,
            "orgName": AGENCIES[i % len(AGENCIES)][1],
            "platformType": PLATFORM_TYPES[i % len(PLATFORM_TYPES)],
            # 复刻扩展字段：真实平台用 cameraNumber，截图语料用 cam#### 编码，
            # 这里显式给出绑定关系，避免靠猜。
            "cameraCode": code,
        })

    warnings = []
    base = datetime(2026, 10, 1, 6, 0, 0)
    status_pool = []
    for status, count in STATUS_PLAN:
        status_pool.extend([status] * count)
    rnd.shuffle(status_pool)
    for seq, status in enumerate(status_pool, start=1):
        wt = [1, 2, 2, 2, 3][seq % 5]
        sub, sub_name = rnd.choice(WARN_SUBTYPES[wt])
        shop = shops[rnd.randrange(len(shops))]
        ag = AGENCIES[seq % len(AGENCIES)]
        ts = base + timedelta(minutes=seq * 4 + rnd.randrange(30))
        warnings.append({
            "id": _warn_id(seq),
            "organizationId": shop["id"],
            "organizationName": shop["shopName"],
            "warnType": wt,
            "warnTypeMsg": WARN_TYPE_NAME[wt],
            "subType": sub,
            "subTypeMsg": sub_name,
            "agenciesId": ag[0],
            "agenciesName": ag[1],
            "updateTime": ts.strftime("%Y-%m-%d %H:%M:%S"),
            "status": status,
            "statusName": {1: "待反馈", 2: "已申诉", 3: "已处理", 4: "已驳回"}[status],
        })
    warnings.sort(key=lambda w: w["updateTime"], reverse=True)

    return {
        "shops": shops,
        "cameras": cameras,
        "warnings": warnings,
        "menus": MENU_TREE,
        "warn_types": [{"id": k, "name": v} for k, v in WARN_TYPE_NAME.items()],
        "warn_subs": [
            {"subType": s, "subTypeMsg": n, "warnType": t}
            for t, items in WARN_SUBTYPES.items() for s, n in items
        ],
        "agencies": [{"id": a, "name": b} for a, b in AGENCIES],
    }


def paginate(items: list, page_num: int, page_size: int) -> dict:
    page_num = max(1, int(page_num or 1))
    page_size = max(1, min(100, int(page_size or 10)))
    start = (page_num - 1) * page_size
    return {"total": len(items), "list": items[start:start + page_size]}
