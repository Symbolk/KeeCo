"""F-01 平台客户端：两步登录、严格签名、token 失效重登、超时退避、错误分类。

设计要点
--------
* 签名口径严格按接口文档 0.3：``Content-MD5 = MD5hex("<body字节长度>:<ts>")``，
  ``sign = HMAC_SHA256(secret, "<path>;<ts>;<METHOD>;<rs>;<Content-MD5>;<accessToken>")``；
* token 只存内存（平台侧本来就是内存态），失效后自动重登并**重放原请求 1 次**；
* 401/404/501/超时被分成可恢复与不可恢复两类，交给 F-10 决定降级或转人工；
* 传输层可替换：真实 HTTP（urllib）或进程内 Mock 复刻，两者共用同一套签名代码。
"""

from __future__ import annotations

import hashlib
import hmac
import json
import random
import socket
import string
import time
import urllib.error
import urllib.request
from dataclasses import dataclass, field
from typing import Callable

from . import config


class PlatformError(Exception):
    def __init__(self, code: int, msg: str, path: str = ""):
        super().__init__(f"[{code}] {msg} ({path})")
        self.code = code
        self.msg = msg
        self.path = path


class AuthError(PlatformError):
    """401：token 失效或签名不合规。"""


class Unavailable(PlatformError):
    """501：直播视频接口不开放，需要降级。"""


class NotFoundAPI(PlatformError):
    """404：平台未实现该接口。"""


class BusinessError(PlatformError):
    """400：参数或业务状态校验失败（如状态机不允许）。"""


class TimeoutError_(PlatformError):
    """网络超时（重试耗尽）。"""

    def __init__(self, msg="请求超时", path=""):
        super().__init__(408, msg, path)


# --------------------------------------------------------------------------
# 传输层
# --------------------------------------------------------------------------
class HttpTransport:
    """真实平台：urllib + 可配置超时。"""

    def __init__(self, base_url: str, timeout: float = 3.0):
        self.base_url = base_url.rstrip("/")
        self.timeout = timeout

    def send(self, method: str, path: str, body: bytes, headers: dict) -> tuple[int, dict]:
        url = self.base_url + path
        req = urllib.request.Request(url, data=body if method.upper() != "GET" else None,
                                     headers=headers, method=method.upper())
        try:
            with urllib.request.urlopen(req, timeout=self.timeout) as resp:
                return resp.status, json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as exc:
            raw = exc.read().decode("utf-8", "replace")
            try:
                return exc.code, json.loads(raw)
            except Exception:
                return exc.code, {"code": exc.code, "msg": raw[:200], "data": None}
        except (socket.timeout, TimeoutError, urllib.error.URLError) as exc:
            raise TimeoutError_(str(exc), path) from exc


class InProcessTransport:
    """进程内 Mock 复刻：同一份签名/路由代码，方便无 Docker 回归。"""

    def __init__(self, platform, faults: "FaultInjector | None" = None):
        self.platform = platform
        self.faults = faults

    def send(self, method: str, path: str, body: bytes, headers: dict) -> tuple[int, dict]:
        if self.faults:
            self.faults.maybe_fail(path)
        return self.platform.handle(method, path, body, headers)


class FaultInjector:
    """故障注入（演示 F-10）：对指定路径制造超时 / token 失效。

    * ``timeouts``：{path: 剩余次数}，命中即抛超时；
    * ``revoke_on``：{path: 剩余次数}，命中前先把平台 token 全部作废（返回 401）。
    """

    def __init__(self, platform=None):
        self.platform = platform
        self.timeouts: dict[str, int] = {}
        self.revoke_on: dict[str, int] = {}
        self.hits: list[str] = []

    def arm_timeout(self, path: str, times: int = 1):
        self.timeouts[path] = times

    def arm_revoke(self, path: str, times: int = 1):
        self.revoke_on[path] = times

    def maybe_fail(self, path: str):
        if self.timeouts.get(path, 0) > 0:
            self.timeouts[path] -= 1
            self.hits.append(f"timeout:{path}")
            raise TimeoutError_("注入超时", path)
        if self.revoke_on.get(path, 0) > 0:
            self.revoke_on[path] -= 1
            self.hits.append(f"revoke:{path}")
            if self.platform:
                self.platform.revoke_all_tokens()


# --------------------------------------------------------------------------
# 签名与客户端
# --------------------------------------------------------------------------
def _rs() -> str:
    rnd = random.Random()
    return "".join(rnd.choice(string.ascii_lowercase + string.digits) for _ in range(32))


def content_md5(body: bytes, ts: str) -> str:
    """接口文档口径：MD5hex("<body字节长度>:<ts>")，无 body 时为 MD5hex(":<ts>")。"""
    return hashlib.md5(f"{len(body)}:{ts}".encode()).hexdigest()


def sign_headers(path: str, method: str, body: bytes, token: str, ts: str | None = None,
                 rs: str | None = None) -> dict:
    ts = ts or str(int(time.time() * 1000))
    rs = rs or _rs()
    md5 = content_md5(body, ts)
    msg = f"{path};{ts};{method.upper()};{rs};{md5};{token}"
    sign = hmac.new(config.MOCK_SECRET.encode(), msg.encode(), hashlib.sha256).hexdigest()
    return {
        "ak": config.MOCK_AK, "ts": ts, "rs": rs,
        "Content-MD5": md5, "sign": sign, "Authorization": token,
        "Content-Type": "application/json",
    }


@dataclass
class Stats:
    calls: int = 0
    ok: int = 0
    failed: int = 0
    reauth: int = 0
    retried: int = 0
    codes: dict = field(default_factory=dict)
    by_path: dict = field(default_factory=dict)

    @property
    def success_rate(self) -> float:
        return self.ok / self.calls if self.calls else 1.0

    def as_dict(self) -> dict:
        return {"calls": self.calls, "ok": self.ok, "failed": self.failed,
                "reauth": self.reauth, "retried": self.retried,
                "success_rate": round(self.success_rate, 4),
                "codes": dict(sorted(self.codes.items()))}


class PlatformClient:
    def __init__(self, transport, account: str = "inspector01", password: str = "mock-pass",
                 max_retry: int = config.RETRY_MAX, sleep: Callable = time.sleep):
        self.t = transport
        self.account = account
        self.password = password
        self.token: str | None = None
        self.max_retry = max_retry
        self.sleep = sleep
        self.stats = Stats()
        self.login_count = 0
        self.last_latency_ms = 0

    # ---------------- 登录 ----------------
    def login(self) -> str:
        _, r1 = self._send("POST", "/api/cas/user/client/login/getGraphicCode", {}, auth=False)
        data = r1.get("data") or {}
        code = data.get("_mockCode") or "0000"
        key = data.get("key") or ""
        _, r2 = self._send("POST", "/api/cas/user/client/login/account-psw", {
            "account": self.account, "password": self.password,
            "loginChannel": config.MOCK_LOGIN_CHANNEL, "key": key, "verifyCode": code[:4],
        }, auth=False)
        token = (r2.get("data") or {}).get("accessToken")
        if not token:
            raise AuthError(401, "登录未返回 accessToken")
        self.token = token
        self.login_count += 1
        return token

    # ---------------- 统一请求 ----------------
    def call(self, path: str, payload: dict | None = None, method: str = "POST",
             auth: bool = True) -> dict:
        return self._send(method, path, payload or {}, auth=auth)[1]

    def _send(self, method: str, path: str, payload: dict, auth: bool = True):
        if auth and not self.token:
            self.login()
        body = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode() \
            if payload else b""
        attempt, replayed = 0, False
        while True:
            self.stats.calls += 1
            self.stats.by_path[path] = self.stats.by_path.get(path, 0) + 1
            headers = sign_headers(path, method, body, self.token or "")
            started = time.perf_counter()
            try:
                status, resp = self.t.send(method, path, body, headers)
            except TimeoutError_ as exc:
                self.stats.retried += 1
                attempt += 1
                if attempt > self.max_retry:
                    self.stats.failed += 1
                    self.stats.codes[408] = self.stats.codes.get(408, 0) + 1
                    raise
                self.sleep(min(2.0, 0.15 * (2 ** (attempt - 1))))
                continue
            finally:
                self.last_latency_ms = int((time.perf_counter() - started) * 1000)

            code = int(resp.get("code", status))
            self.stats.codes[code] = self.stats.codes.get(code, 0) + 1
            if code == 0:
                self.stats.ok += 1
                return status, resp
            if code == 401 and auth:
                if replayed:
                    self.stats.failed += 1
                    raise AuthError(401, resp.get("msg", "token 失效"), path)
                # F-10：token 失效 → 重登 → 重放原请求 1 次
                self.stats.reauth += 1
                self.login()
                replayed = True
                continue
            self.stats.failed += 1
            if code == 401:
                raise AuthError(code, resp.get("msg", ""), path)
            if code == 501:
                raise Unavailable(code, resp.get("msg", "暂不开放"), path)
            if code == 404:
                raise NotFoundAPI(code, resp.get("msg", ""), path)
            if code == 408:
                raise TimeoutError_(resp.get("msg", "超时"), path)
            raise BusinessError(code, resp.get("msg", "业务校验失败"), path)

    # ---------------- 业务封装 ----------------
    def menus(self) -> list:
        return self.call("/api/cas/user/client/permission/menus").get("data") or []

    def agency(self) -> dict:
        return self.call("/api/basicData/agencies/management/findCurrentUserAgencies").get("data") or {}

    def camera_page(self, page_num: int = 1, page_size: int = config.CAMERA_PAGE_SIZE,
                    keyword: str = "") -> dict:
        p = {"pageNum": page_num, "pageSize": page_size}
        if keyword:
            p["keyword"] = keyword
        return self.call("/api/facility/camera/management/page", p).get("data") or {}

    def all_cameras(self, page_size: int = config.CAMERA_PAGE_SIZE, max_pages: int = 20) -> list:
        out, page = [], 1
        while page <= max_pages:
            data = self.camera_page(page, page_size)
            items = data.get("list") or []
            out.extend(items)
            if len(out) >= int(data.get("total") or 0) or not items:
                break
            page += 1
        return out

    def shop_page(self, page_num: int = 1, page_size: int = 100, keyword: str = "") -> dict:
        p = {"pageNum": page_num, "pageSize": page_size}
        if keyword:
            p["keyword"] = keyword
        return self.call("/api/basicData/shop/list", p).get("data") or {}

    def warn_page(self, page_num: int = 1, page_size: int = 100, keyword: str = "") -> dict:
        p = {"pageNum": page_num, "pageSize": page_size}
        if keyword:
            p["keyword"] = keyword
        return self.call("/api/earlyWarn/earlyWarning/event/list", p).get("data") or {}

    def status_count(self) -> dict:
        return self.call("/api/earlyWarn/earlyWarning/event/statusCount").get("data") or {}

    def warn_apply(self, warn_id: str, apply_type: int, detail: str = "", image: str = "") -> dict:
        p = {"warnId": warn_id, "type": apply_type, "detail": detail}
        if image:
            p["image"] = image
        return self.call("/api/earlyWarn/earlyWarning/event/apply", p).get("data") or {}

    def warn_approve(self, approve_id: str, accept: bool, suggestion: str = "") -> dict:
        return self.call("/api/earlyWarn/earlyWarning/event/approve", {
            "approveRecodeId": approve_id, "accept": bool(accept), "suggestion": suggestion,
        }).get("data") or {}

    def warn_types(self) -> dict:
        d = self.call("/api/earlyWarn/earlyWarning/type/warnList").get("data") or []
        return {int(x["id"]): x["name"] for x in d}

    def warn_subs(self) -> list:
        return self.call("/api/earlyWarn/earlyWarning/type/subList").get("data") or []

    def shop_update(self, shop_id: str, **fields) -> dict:
        p = {"id": shop_id}
        p.update(fields)
        return self.call("/api/basicData/shop/devops/update", p).get("data") or {}

    def live_start(self, camera_id: str) -> dict:
        """直播接口（预期 501），调用方据此降级到截图。"""
        return self.call("/api/facility/monitor-center/start", {"cameraId": camera_id})
