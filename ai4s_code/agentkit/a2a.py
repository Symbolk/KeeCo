# -*- coding: utf-8 -*-
"""A2A 传输层共享助手（JSON-RPC 2.0 over HTTP，纯标准库，Python 3.8 兼容）。

冻结 wire 契约（各项目 serve.py 统一对接）：

- ``GET  {base}/a2a/agent-card.json`` → 200 agent card（JSON）
- ``POST {base}/a2a/v1`` → JSON-RPC 2.0 报文
  - ``message/send``（别名 ``SendMessage``）params ``{"messageId": str, "text": str}``
    ``text`` 为业务任务 JSON 字符串；返回 task 结构：
    ``{"taskId": str, "status": "submitted"|"working"|"completed"|"failed"|"canceled",
       "message": {"role": "agent", "parts": [{"kind": "text", "text": <JSON 文本>}]},
       "artifacts": {...可选}}``
    同步短任务执行完直接 ``completed``；长任务后台执行返回 ``working``。
    相同 ``messageId`` 返回同一 taskId 与同一结果（幂等）。
  - ``tasks/get``（别名 ``GetTask``）params ``{"taskId": str}`` → task 结构；
    未知 taskId → error ``{"code": -32602, "message": "unknown task"}``
  - ``tasks/list``（别名 ``ListTasks``）params ``{}`` → ``{"tasks": [...]}``
  - ``tasks/cancel``（别名 ``CancelTask``）params ``{"taskId": str}`` → 未终态置
    ``canceled``；已终态返回当前状态；未知 taskId → -32602

业务实现（``on_send`` 回调）只负责：解析 ``text`` → 真实调用本项目能力 →
返回结果 JSON 文本（或抛异常，异常被记为 ``failed`` 的错误文本）。
本模块不接触任何业务数据、标签文件或模型凭据。
"""

from __future__ import annotations

import hmac
import json
import os
import threading
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

#: 协议版本与绑定（agent card 字段）
PROTOCOL_VERSION = "1.0"
PROTOCOL_BINDING = "JSONRPC"

#: 任务状态机
SUBMITTED = "submitted"
WORKING = "working"
COMPLETED = "completed"
FAILED = "failed"
CANCELED = "canceled"
TERMINAL_STATES = frozenset((COMPLETED, FAILED, CANCELED))

#: JSON-RPC 错误码
ERR_PARSE = -32700
ERR_INVALID_REQUEST = -32600
ERR_METHOD_NOT_FOUND = -32601
ERR_INVALID_PARAMS = -32602
ERR_INTERNAL = -32603
ERR_CANCEL_UNSUPPORTED = -32004


class _KnownError(Exception):
    """业务侧主动抛出的 JSON-RPC 错误（带错误码）。"""

    def __init__(self, code: int, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.message = message


def rpc_error(code: int, message: str) -> dict:
    return {"code": code, "message": message}


def agent_card(name: str, description: str, skills: list, base_url: str,
               version: str = "1.0.0") -> dict:
    """构造 agent card；``base_url`` 如 ``http://host:port``。"""
    return {
        "protocolVersion": PROTOCOL_VERSION,
        "protocolBinding": PROTOCOL_BINDING,
        "name": name,
        "description": description,
        "version": version,
        "skills": skills,
        "url": base_url.rstrip("/") + "/a2a/v1",
        "defaultInputModes": ["text"],
        "defaultOutputModes": ["text"],
    }


def bind_server(host: str, port: int, handler_class) -> ThreadingHTTPServer:
    """绑定端口；占用或权限失败时给出明确报错并退出。"""
    try:
        return ThreadingHTTPServer((host, port), handler_class)
    except OSError as exc:
        raise SystemExit(f"[a2a] 无法绑定 {host}:{port}：{exc}")


# ---------------------------------------------------------------- 输入路径守卫
#: 推理输入禁止读取的真值文件名（任意 fixtures/ 目录下，含跨项目遍历）
_DENY_FILE_NAMES = frozenset(("ground_truth.json",))
#: 推理输入禁止读取的评测目录名（项目根内任意层级）
_DENY_DIR_NAMES = frozenset(("eval",))
#: 明显逃逸到操作系统系统目录的前缀（POSIX）
_SYSTEM_DIR_POSIX = ("/etc", "/usr", "/bin", "/sbin", "/system", "/library")
#: 明显逃逸到操作系统系统目录的前缀（Windows，盘符后的部分）
_SYSTEM_DIR_WIN = ("\\windows", "\\program files", "\\program files (x86)")


def guard_input_path(raw, project_root, kind: str = "输入路径") -> str:
    """校验服务端接受的文件/目录输入路径，返回归一化后的绝对路径。

    白名单式最小拒绝（Python 3.8 兼容、纯标准库）：

    1. 拒绝任何 ``fixtures/ground_truth.json``——basename 为 ``ground_truth.json``
       且路径任一层级目录名为 ``fixtures``（含 ``../08_.../fixtures/ground_truth.json``
       这类跨项目遍历）；评测真值不得经推理服务输入读取；
    2. 拒绝项目根下 ``eval/`` 目录（任意层级）内的路径——评测目录内容同理；
    3. 拒绝明显逃逸到操作系统系统目录的路径（Windows ``\\Windows``、
       ``\\Program Files`` 等；POSIX ``/etc``、``/usr``、``/bin``、``/sbin`` 等）。

    不在上述名单内、但位于项目外的合法服务器本地路径（如测试临时目录）一律放行，
    不影响既有使用方式。非法输入抛 ``ValueError``（中文说明被拒原因），调用方应把
    异常转为 failed 任务状态或 4xx 响应。
    """
    if not isinstance(raw, str) or not raw.strip():
        raise ValueError("%s 不能为空" % kind)
    norm = os.path.normcase(os.path.realpath(os.path.abspath(raw)))
    proj = os.path.normcase(os.path.realpath(os.path.abspath(project_root)))
    segments = [seg for seg in norm.split(os.sep) if seg not in ("", ".", "..")]
    name = segments[-1] if segments else ""
    # 1) fixtures/ground_truth.json（任意层级、跨项目遍历同样拒绝）
    if name in _DENY_FILE_NAMES and "fixtures" in segments[:-1]:
        raise ValueError(
            "拒绝读取评测真值文件 ground_truth.json（推理服务不得访问）：%s" % raw)
    # 2) 项目根内 eval/ 目录（跨盘符时 relpath 不可用，直接视为项目外跳过此检查）
    try:
        rel = os.path.relpath(norm, proj)
    except ValueError:  # 不同盘符（Windows mount 不同）
        rel = ".." + os.sep
    rel_segments = [seg for seg in rel.split(os.sep) if seg not in ("", ".")]
    if not rel.startswith("..") and _DENY_DIR_NAMES.intersection(rel_segments[:-1]):
        raise ValueError("拒绝读取评测目录 eval/ 下的内容：%s" % raw)
    # 3) 操作系统系统目录
    drive, tail = os.path.splitdrive(norm)
    if drive:
        tail_low = tail.lower()
        for prefix in _SYSTEM_DIR_WIN:
            if tail_low.startswith(prefix + os.sep):
                raise ValueError("拒绝访问操作系统系统目录下的路径：%s" % raw)
    else:
        norm_low = norm.lower()
        for prefix in _SYSTEM_DIR_POSIX:
            if norm_low.startswith(prefix + "/"):
                raise ValueError("拒绝访问操作系统系统目录下的路径：%s" % raw)
    return norm


class TaskRegistry:
    """内存任务注册表（dict + 锁），线程安全；进程重启不持久化。"""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._tasks = {}
        self._by_message = {}

    @staticmethod
    def _new_task_id() -> str:
        return "task-" + uuid.uuid4().hex[:16]

    def start(self, message_id, runner, background: bool) -> dict:
        """登记任务并执行。

        ``runner`` 无参可调用，返回结果 JSON 文本（str）或
        ``(text, artifacts)`` 元组；抛异常则任务记为 ``failed``。
        ``message_id`` 非空时幂等：相同 messageId 返回同一任务。
        """
        with self._lock:
            if message_id:
                existing = self._by_message.get(message_id)
                if existing is not None:
                    return dict(existing)
            task_id = self._new_task_id()
            task = {
                "taskId": task_id,
                "status": WORKING if background else SUBMITTED,
                "message": None,
            }
            self._tasks[task_id] = task
            if message_id:
                self._by_message[message_id] = task
        if background:
            thread = threading.Thread(target=self._run, args=(task, runner), daemon=True)
            thread.start()
        else:
            self._run(task, runner)
        return self.get(task_id)

    def _run(self, task: dict, runner) -> None:
        try:
            result = runner()
        except Exception as exc:  # 业务异常统一记为 failed，不掐断连接
            text = f"{type(exc).__name__}: {exc}"
            self._finish(task, FAILED, text=text)
            return
        artifacts = None
        if isinstance(result, tuple):
            result, artifacts = result
        self._finish(task, COMPLETED, text=result, artifacts=artifacts)

    def _finish(self, task: dict, status: str, text=None, artifacts=None) -> None:
        with self._lock:
            # 后台任务执行期间若已被取消，保留 canceled，不覆盖终态
            if task["status"] == CANCELED:
                return
            task["status"] = status
            task["message"] = (
                {"role": "agent", "parts": [{"kind": "text", "text": text}]}
                if text is not None
                else None
            )
            if artifacts is not None:
                task["artifacts"] = artifacts

    def get(self, task_id):
        with self._lock:
            task = self._tasks.get(task_id)
            return dict(task) if task is not None else None

    def list(self) -> list:
        with self._lock:
            return [dict(task) for task in self._tasks.values()]

    def cancel(self, task_id):
        with self._lock:
            task = self._tasks.get(task_id)
            if task is None:
                return None
            if task["status"] not in TERMINAL_STATES:
                task["status"] = CANCELED
            return dict(task)


class A2AServer:
    """JSON-RPC 分发器：把业务 ``on_send`` 接到 message/send 等方法。"""

    def __init__(self, card: dict, registry: TaskRegistry, on_send,
                 base_host: str = "127.0.0.1", token=None) -> None:
        self.card = card
        self.registry = registry
        self.on_send = on_send  # (message_id, text) -> task dict
        self.base_host = base_host
        #: 可选访问令牌；None/空 = 鉴权关闭（带不带 token 均放行，与现状一致）。
        #: 配置后 POST /a2a/v1 与业务端点须带 Authorization: Bearer <token>。
        self.token = token or None
        self._handlers = {
            "message/send": self._send_message,
            "tasks/get": self._get_task,
            "tasks/list": self._list_tasks,
            "tasks/cancel": self._cancel_task,
            # CamelCase 别名（与契约文档写法一致）
            "SendMessage": self._send_message,
            "GetTask": self._get_task,
            "ListTasks": self._list_tasks,
            "CancelTask": self._cancel_task,
        }

    def card_for(self, host_header) -> dict:
        """按请求 Host 头回填 url，保证 card 指向实际入口。"""
        card = dict(self.card)
        host = host_header or f"{self.base_host}:0"
        card["url"] = f"http://{host}/a2a/v1"
        return card

    def dispatch(self, request) -> dict:
        req_id = request.get("id") if isinstance(request, dict) else None
        if not isinstance(request, dict):
            return {"jsonrpc": "2.0", "id": req_id,
                    "error": rpc_error(ERR_INVALID_REQUEST, "request must be a JSON object")}
        method = request.get("method")
        params = request.get("params") or {}
        if not isinstance(params, dict):
            return {"jsonrpc": "2.0", "id": req_id,
                    "error": rpc_error(ERR_INVALID_PARAMS, "params must be an object")}
        handler = self._handlers.get(method)
        if handler is None:
            return {"jsonrpc": "2.0", "id": req_id,
                    "error": rpc_error(ERR_METHOD_NOT_FOUND, f"unknown method: {method}")}
        try:
            result = handler(params)
        except _KnownError as exc:
            return {"jsonrpc": "2.0", "id": req_id,
                    "error": rpc_error(exc.code, exc.message)}
        except Exception as exc:  # 兜底，避免返回 HTML 错误页
            return {"jsonrpc": "2.0", "id": req_id,
                    "error": rpc_error(ERR_INTERNAL, f"{type(exc).__name__}: {exc}")}
        return {"jsonrpc": "2.0", "id": req_id, "result": result}

    # ------------------------------------------------------------------ 方法
    def _send_message(self, params: dict) -> dict:
        text = params.get("text")
        if not isinstance(text, str) or not text:
            raise _KnownError(ERR_INVALID_PARAMS, "params.text must be a non-empty string")
        message_id = params.get("messageId")
        if message_id is not None and not isinstance(message_id, str):
            raise _KnownError(ERR_INVALID_PARAMS, "params.messageId must be a string")
        return self.on_send(message_id, text)

    def _get_task(self, params: dict) -> dict:
        task_id = params.get("taskId")
        if not isinstance(task_id, str):
            raise _KnownError(ERR_INVALID_PARAMS, "params.taskId must be a string")
        task = self.registry.get(task_id)
        if task is None:
            raise _KnownError(ERR_INVALID_PARAMS, "unknown task")
        return task

    def _list_tasks(self, params: dict) -> dict:
        return {"tasks": self.registry.list()}

    def _cancel_task(self, params: dict) -> dict:
        task_id = params.get("taskId")
        if not isinstance(task_id, str):
            raise _KnownError(ERR_INVALID_PARAMS, "params.taskId must be a string")
        task = self.registry.cancel(task_id)
        if task is None:
            raise _KnownError(ERR_INVALID_PARAMS, "unknown task")
        return task


class A2AMixin:
    """给 ``BaseHTTPRequestHandler`` 子类混入 A2A 路由。

    使用约定（项目 serve.py 实现）：
    - 类属性 ``a2a_server``：本模块 ``A2AServer`` 实例；
    - 方法 ``a2a_send_json(status, obj)``：统一 JSON 响应（各项目用既有发送逻辑实现）；
    - ``do_GET`` 开头调用 ``self.a2a_do_get(parsed_path)``，True 表示已处理；
    - ``do_POST`` 在读取请求体之前先判断路径，``/a2a/v1`` 交给
      ``self.a2a_do_post(path, headers)``（本 mixin 自行读 body）。
    """

    a2a_server = None  # 由项目工厂注入

    def a2a_auth_ok(self) -> bool:
        """鉴权钩子：服务未配置 token 时一律放行；配置后校验 Bearer 令牌。

        agent-card 探测（GET /a2a/agent-card.json）与 /health 不经过本钩子，
        保持公开，便于 KeeCo discovery 扫描。
        """
        server = self.a2a_server
        if server is None or not getattr(server, "token", None):
            return True
        header = self.headers.get("Authorization") or ""
        scheme, _, presented = header.partition(" ")
        if not hmac.compare_digest(scheme.strip().lower(), "bearer"):
            return False
        return hmac.compare_digest(presented.strip(), server.token)

    def a2a_unauthorized(self) -> None:
        """统一 401 JSON 错误体（鉴权开启且缺失/错误时使用）。"""
        self.a2a_send_json(401, {
            "error": "unauthorized",
            "message": "缺少或无效的 Authorization: Bearer <token>",
        })

    def a2a_do_get(self, path: str) -> bool:
        if path != "/a2a/agent-card.json":
            return False
        host = self.headers.get("Host")
        self.a2a_send_json(200, self.a2a_server.card_for(host))
        return True

    def a2a_do_post(self, path: str) -> bool:
        if path != "/a2a/v1":
            return False
        if not self.a2a_auth_ok():
            self.a2a_unauthorized()
            return True
        length = int(self.headers.get("Content-Length") or 0)
        raw = self.rfile.read(length).decode("utf-8") if length > 0 else ""
        try:
            request = json.loads(raw) if raw else None
        except json.JSONDecodeError:
            request = None
            response = {
                "jsonrpc": "2.0",
                "id": None,
                "error": rpc_error(ERR_PARSE, "parse error: request body is not valid JSON"),
            }
            self.a2a_send_json(200, response)
            return True
        response = self.a2a_server.dispatch(request)
        self.a2a_send_json(200, response)
        return True


__all__ = [
    "PROTOCOL_VERSION",
    "PROTOCOL_BINDING",
    "SUBMITTED",
    "WORKING",
    "COMPLETED",
    "FAILED",
    "CANCELED",
    "TERMINAL_STATES",
    "ERR_PARSE",
    "ERR_INVALID_REQUEST",
    "ERR_METHOD_NOT_FOUND",
    "ERR_INVALID_PARAMS",
    "ERR_INTERNAL",
    "ERR_CANCEL_UNSUPPORTED",
    "agent_card",
    "bind_server",
    "guard_input_path",
    "TaskRegistry",
    "A2AServer",
    "A2AMixin",
]
