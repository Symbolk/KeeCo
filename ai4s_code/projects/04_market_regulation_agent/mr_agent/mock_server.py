"""Mock 平台服务端复刻：同一套路径/字段/错误码，可进程内调用，也可起 HTTP。

* 进程内：`MockPlatform.handle(method, path, body_bytes, headers)` → `(http_status, payload)`
* HTTP：`serve(port)`，启动标准库 ThreadingHTTPServer（真实 Docker 镜像不可用时使用）

严格签名（`strict=True`）按接口文档 0.3 校验 ak 与 sign，用于证明签名实现正确。
"""

from __future__ import annotations

import hashlib
import hmac
import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse

from . import config, mock_data

LOGIN_PATHS = {
    "/api/cas/user/client/login/getGraphicCode",
    "/api/cas/user/client/login/account-psw",
}
LIVE_VIDEO_PREFIXES = (
    "/api/facility/monitor-center/",
    "/api/facility/liveGbs/",
)


def _ok(data):
    return {"code": 0, "msg": "成功", "data": data}


def _err(code, msg):
    return {"code": code, "msg": msg, "data": None}


class MockPlatform:
    """接口语义复刻。写操作只改内存，重建即复位。"""

    def __init__(self, seed: int = 20261021, strict: bool = False, corpus_codes=None):
        self.store = mock_data.build_store(seed=seed, camera_codes=corpus_codes)
        self.strict = strict
        self.tokens: set[str] = set()
        self.token_seq = 0
        self.captcha: dict[str, str] = {}
        self.calls: list[dict] = []
        self.revoked = 0  # 人为失效次数（演示 401 恢复）
        self._lock = threading.Lock()

    # ---------------- 认证与签名 ----------------
    def revoke_all_tokens(self) -> int:
        """模拟平台重启 / token 过期：全部失效，返回失效数量。"""
        with self._lock:
            n = len(self.tokens)
            self.tokens.clear()
            self.revoked += 1
            return n

    def _check_sign(self, path: str, method: str, body: bytes, headers: dict) -> tuple[bool, str]:
        h = {k.lower(): v for k, v in headers.items()}
        ak, ts, rs = h.get("ak"), h.get("ts"), h.get("rs")
        content_md5, sign = h.get("content-md5"), h.get("sign")
        token = h.get("authorization")
        if not self.strict:
            # 默认模式：只检查签名头存在（与真实 mock 一致）
            if not all([ak, ts, rs, content_md5, sign]) or not token:
                return False, "缺少签名头或 token"
        if ak != config.MOCK_AK:
            return False, "ak 不合法"
        expect_md5 = hashlib.md5(f"{len(body)}:{ts}".encode()).hexdigest()
        if content_md5 != expect_md5:
            return False, f"Content-MD5 不匹配（期望 {expect_md5}）"
        msg = f"{path};{ts};{method.upper()};{rs};{content_md5};{token}"
        expect_sign = hmac.new(config.MOCK_SECRET.encode(), msg.encode(), hashlib.sha256).hexdigest()
        if sign != expect_sign:
            return False, "sign 校验失败"
        return True, ""

    # ---------------- 主入口 ----------------
    def handle(self, method: str, path: str, body: bytes = b"", headers: dict | None = None):
        headers = headers or {}
        method = method.upper()
        path = urlparse(path).path
        try:
            payload = json.loads(body.decode("utf-8")) if body else {}
            if not isinstance(payload, dict):
                return 400, _err(400, "请求体必须是 JSON 对象")
        except Exception:
            return 400, _err(400, "请求体不是合法 JSON")

        result = self._route(method, path, payload, body, headers)
        self.calls.append({"method": method, "path": path, "code": result[1]["code"]})
        return result

    def _route(self, method: str, path: str, p: dict, body: bytes, headers: dict):
        if path.startswith(LIVE_VIDEO_PREFIXES):
            return 501, _err(501, "直播视频接口暂不开放")
        if path in LOGIN_PATHS:
            return self._login(path, p)

        ok, why = self._check_sign(path, method, body, headers)
        if not ok:
            return 401, _err(401, why)
        token = {k.lower(): v for k, v in headers.items()}.get("authorization")
        if token not in self.tokens:
            return 401, _err(401, "token 无效或已过期")

        handler = self._table().get(path)
        if handler is None:
            return 404, _err(404, "mock 未实现该接口")
        try:
            return 200, _ok(handler(p))
        except _Bad as exc:
            return 400, _err(400, str(exc))

    # ---------------- 登录 ----------------
    def _login(self, path: str, p: dict):
        if path.endswith("getGraphicCode"):
            key = f"cap{len(self.captcha) + 1:04d}"
            code = "".join("9FG7"[(len(self.captcha) + i) % 4] for i in range(4))
            self.captcha[key] = code
            return 200, _ok({"key": key, "image": "iVBORw0KGgoAAAANSUhEUg==", "_mockCode": code})
        account = (p.get("account") or "").strip()
        if not account:
            return 400, _err(400, "账号不能为空")
        if not p.get("key"):
            return 400, _err(400, "验证码 key 不能为空")
        self.token_seq += 1
        token = f"mock-{self.token_seq:04d}-{hashlib.md5(str(self.token_seq).encode()).hexdigest()[:12]}"
        self.tokens.add(token)
        return 200, _ok({
            "userId": "9900000000000000001",
            "username": account,
            "nickname": "虚拟监管账号",
            "accessToken": token,
            "refreshToken": f"mock-refresh-{self.token_seq}",
            "application": "WEB_AGENCIES",
            "isAdministrator": False,
        })

    # ---------------- 业务表 ----------------
    def _table(self):
        s = self.store
        return {
            "/api/cas/user/client/permission/menus": lambda p: s["menus"],
            "/api/basicData/shop/list": lambda p: mock_data.paginate(
                [x for x in s["shops"] if _kw(x, p, ("shopName",))],
                p.get("pageNum"), p.get("pageSize")),
            "/api/basicData/agencies/management/findCurrentUserAgencies": lambda p: s["agencies"][0],
            "/api/basicData/shop/devops/settleByBuilder": self._shop_add,
            "/api/basicData/shop/devops/update": self._shop_update,
            "/api/basicData/shop/delShopById": self._shop_delete,
            "/api/earlyWarn/earlyWarning/event/list": lambda p: mock_data.paginate(
                [x for x in s["warnings"]
                 if _kw(x, p, ("organizationName", "warnTypeMsg", "subTypeMsg"))],
                p.get("pageNum"), p.get("pageSize")),
            "/api/earlyWarn/earlyWarning/event/statusCount": self._status_count,
            "/api/earlyWarn/earlyWarning/event/apply": self._warn_apply,
            "/api/earlyWarn/earlyWarning/event/approve": self._warn_approve,
            "/api/earlyWarn/earlyWarning/type/regulatoryDomainList": lambda p: [
                {"id": 1, "code": "JYJG", "name": "经营监管"},
                {"id": 2, "code": "AIJG", "name": "AI监管"},
                {"id": 3, "code": "SBYJ", "name": "设备预警"}],
            "/api/earlyWarn/earlyWarning/type/subList": lambda p: s["warn_subs"],
            "/api/earlyWarn/earlyWarning/type/warnList": lambda p: s["warn_types"],
            "/api/facility/camera/management/page": lambda p: mock_data.paginate(
                [x for x in s["cameras"] if _kw(x, p, ("shopName", "equipmentName", "cameraCode"))],
                p.get("pageNum"), p.get("pageSize")),
            "/api/facility/camera/management/device/devops/add": self._camera_add,
            "/api/facility/yushi/camera/platform/stream/update": self._camera_update,
            "/api/facility/yushi/camera/platform/stream/delete": self._camera_delete,
        }

    def _status_count(self, p):
        c = {1: 0, 2: 0, 3: 0, 4: 0}
        for w in self.store["warnings"]:
            c[int(w["status"])] += 1
        return {"pendingCount": c[1], "appealedCount": c[2],
                "processedCount": c[3], "rejectCount": c[4],
                "totalCount": len(self.store["warnings"]), "isPush": 1}

    def _find_warn(self, wid):
        for w in self.store["warnings"]:
            if str(w["id"]) == str(wid):
                return w
        return None

    def _warn_apply(self, p):
        wid = p.get("warnId")
        if not wid:
            raise _Bad("缺少 warnId")
        w = self._find_warn(wid)
        if w is None:
            raise _Bad("预警事件不存在")
        t = p.get("type")
        if t not in (1, 2):
            raise _Bad("type 必须为 1（申诉）或 2（处理）")
        if int(w["status"]) != config.WARN_PENDING:
            raise _Bad(f"当前状态为「{w['statusName']}」，仅「待反馈」事件可申诉/处理")
        w["status"] = config.WARN_APPEALED if t == 1 else config.WARN_PROCESSED
        w["statusName"] = config.WARN_STATUS_NAME[int(w["status"])]
        return {"warnId": w["id"], "status": w["status"], "statusName": w["statusName"]}

    def _warn_approve(self, p):
        wid = p.get("approveRecodeId")
        if not wid:
            raise _Bad("缺少 approveRecodeId")
        w = self._find_warn(wid)
        if w is None:
            raise _Bad("预警事件不存在")
        if "accept" not in p:
            raise _Bad("缺少 accept")
        if int(w["status"]) != config.WARN_APPEALED:
            raise _Bad(f"当前状态为「{w['statusName']}」，仅「已申诉」事件可审核")
        w["status"] = config.WARN_PROCESSED if p["accept"] else config.WARN_REJECTED
        w["statusName"] = config.WARN_STATUS_NAME[int(w["status"])]
        return {"warnId": w["id"], "status": w["status"], "statusName": w["statusName"]}

    def _shop_add(self, p):
        name = (p.get("shopName") or "").strip()
        if not name:
            raise _Bad("单位名称 shopName 不能为空")
        if any(x["shopName"] == name for x in self.store["shops"]):
            raise _Bad(f"单位已存在：{name}")
        sid = _shop_uid(self.store["shops"])
        st = int(p.get("businessType") or 2)
        st_name = {1: "学校食堂", 2: "社会餐饮", 3: "养老机构食堂",
                   4: "单位食堂", 5: "中央厨房"}.get(st, "社会餐饮")
        self.store["shops"].append({
            "id": sid, "shopName": name, "shopType": st, "shopTypeName": st_name,
            "shopAddress": p.get("businessAddress") or "",
            "legalPersonName": p.get("legalPersonName") or "",
            "shopTel": p.get("shopTel") or "",
            "foodSafetyQrCode": f"MOCKQR{sid[-6:]}",
            "creditScore": int(p.get("creditScore") or 80),
            "businessTypeDesc": "餐饮服务", "businessSubTypeDesc": st_name,
            "registeredAddress": p.get("registeredAddress") or "",
        })
        return {"id": sid, "shopName": name}

    def _shop_update(self, p):
        sid = p.get("id")
        if sid is None:
            raise _Bad("缺少单位 id")
        shop = next((x for x in self.store["shops"] if str(x["id"]) == str(sid)), None)
        if shop is None:
            raise _Bad(f"单位不存在：{sid}")
        fields = [k for k in ("shopName", "shopTel", "legalPersonName", "registeredAddress",
                              "creditScore", "businessAddress", "shopAddress", "businessType")
                  if k in p]
        if not fields:
            raise _Bad("没有可更新的字段")
        for k in fields:
            if k == "businessAddress":
                shop["shopAddress"] = p[k]
            elif k == "businessType":
                shop["shopType"] = p[k]
                shop["shopTypeName"] = {1: "学校食堂", 2: "社会餐饮", 3: "养老机构食堂",
                                        4: "单位食堂", 5: "中央厨房"}.get(int(p[k]), shop["shopTypeName"])
            else:
                shop[k] = p[k]
        return {"id": shop["id"], "updated": fields}

    def _shop_delete(self, p):
        ids = p.get("ids")
        if ids:
            n = 0
            for sid in ids:
                before = len(self.store["shops"])
                self.store["shops"] = [x for x in self.store["shops"] if str(x["id"]) != str(sid)]
                n += before - len(self.store["shops"])
            if not n:
                raise _Bad("未找到要删除的单位")
            return {"deleted": n}
        sid = p.get("id")
        if sid is None:
            raise _Bad("缺少 id（单个）或 ids（批量）")
        before = len(self.store["shops"])
        self.store["shops"] = [x for x in self.store["shops"] if str(x["id"]) != str(sid)]
        if before == len(self.store["shops"]):
            raise _Bad("未找到要删除的单位")
        return {"deleted": 1}

    def _camera_add(self, p):
        num = p.get("equipmentNumber")
        if num and any(x["equipmentNumber"] == num for x in self.store["cameras"]):
            raise _Bad(f"设备编号已存在：{num}")
        cid = _camera_uid(self.store["cameras"])
        num = num or f"9999000000{cid[-10:]}"
        shop = next((x for x in self.store["shops"] if str(x["id"]) == str(p.get("shopId")
                     or p.get("businessId"))), None)
        self.store["cameras"].append({
            "id": cid, "deviceId": cid.replace("910", "920", 1),
            "shopName": shop["shopName"] if shop else "",
            "shopId": shop["id"] if shop else "",
            "equipmentNumber": num, "cameraNumber": num,
            "equipmentType": int(p.get("equipmentType") or 1),
            "status": 1, "live": 1,
            "equipmentName": p.get("equipmentLabel") or "加工烹饪",
            "orgName": mock_data.AGENCIES[0][1], "platformType": "宇视",
            "cameraCode": f"cam{9000 + len(self.store['cameras'])}",
        })
        return {"id": cid, "equipmentNumber": num, "cameraNumber": num}

    def _camera_update(self, p):
        cam = None
        if p.get("id") is not None:
            cam = next((x for x in self.store["cameras"] if str(x["id"]) == str(p["id"])), None)
        elif p.get("equipmentNumber"):
            cam = next((x for x in self.store["cameras"]
                        if x["equipmentNumber"] == p["equipmentNumber"]), None)
        if cam is None:
            raise _Bad("设备不存在（按 id 或 equipmentNumber 查找）")
        updated = []
        if "equipmentLabel" in p:
            cam["equipmentName"] = p["equipmentLabel"]
            updated.append("equipmentName")
        if "status" in p:
            cam["status"] = int(p["status"])
            cam["live"] = int(p["status"])
            updated.append("status")
        labels = p.get("cameraLabelList") or []
        if labels:
            cam["cameraNumber"] = labels[0].get("cameraNumber") or cam["cameraNumber"]
            updated.append("cameraNumber")
        if not updated:
            raise _Bad("没有可更新的字段")
        return {"id": cam["id"], "updated": updated}

    def _camera_delete(self, p):
        ids = p.get("ids")
        if ids:
            before = len(self.store["cameras"])
            self.store["cameras"] = [x for x in self.store["cameras"]
                                     if str(x["id"]) not in {str(i) for i in ids}]
            n = before - len(self.store["cameras"])
            if not n:
                raise _Bad("未找到要删除的设备")
            return {"deleted": n}
        key, val = ("id", p.get("id")) if p.get("id") is not None else ("cameraNumber", p.get("cameraNumber"))
        if val is None:
            raise _Bad("缺少 id/cameraNumber（或 ids 批量）")
        before = len(self.store["cameras"])
        self.store["cameras"] = [x for x in self.store["cameras"] if str(x.get(key)) != str(val)]
        if before == len(self.store["cameras"]):
            raise _Bad("未找到要删除的设备")
        return {"deleted": 1}


class _Bad(Exception):
    """业务校验失败（400）。"""


def _kw(item: dict, p: dict, fields: tuple) -> bool:
    kw = (p.get("keyword") or "").strip()
    if not kw:
        return True
    return any(kw in str(item.get(f) or "") for f in fields)


def _shop_uid(shops):
    n = len(shops) + 1
    while any(x["id"] == f"90000000000{n:08d}" for x in shops):
        n += 1
    return f"90000000000{n:08d}"


def _camera_uid(cams):
    n = len(cams) + 1
    while any(x["id"] == f"91000000000{n:08d}" for x in cams):
        n += 1
    return f"91000000000{n:08d}"


# --------------------------------------------------------------------------
# HTTP 适配（可选：需要跨进程演示时使用）
# --------------------------------------------------------------------------
def make_handler(platform: MockPlatform):
    class Handler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def _do(self):
            length = int(self.headers.get("Content-Length") or 0)
            body = self.rfile.read(length) if length else b""
            path = urlparse(self.path).path
            if path == "/docs":
                payload = {"code": 0, "msg": "swagger(复刻)", "data": None}
                status = 200
            else:
                headers = {k: v for k, v in self.headers.items()}
                status, payload = platform.handle(self.command, path, body, headers)
            raw = json.dumps(payload, ensure_ascii=False).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)

        do_POST = _do
        do_GET = _do

        def log_message(self, *args):
            return

    return Handler


def serve(platform: MockPlatform, host: str = "127.0.0.1", port: int = 8002):
    srv = ThreadingHTTPServer((host, port), make_handler(platform))
    return srv
