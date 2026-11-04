# -*- coding: utf-8 -*-
"""赛道01 A2A HTTP 服务（纯标准库，Python 3.8 兼容）。

现有能力以 A2A 传输层暴露，不改动 ``laser_monitor`` 任何业务文件：

- ``GET  /health``                 健康检查
- ``GET  /a2a/agent-card.json``     A2A agent card
- ``POST /a2a/v1``                 JSON-RPC 2.0（message/send 等）
- 任务契约（``SendMessage.text`` 为 JSON 字符串）::

    {"data_dir": "<数据目录>", "limit": <可选 int>}

  数据目录必须含 ``telemetry_1min.csv``（与 ``run_replay.py --data`` 同口径）。
  服务真实调用 ``laser_monitor.Model.predict`` 逐分钟回放并做因果性自检，
  返回摘要 JSON 文本（分钟数、异常/预警计数、末分钟健康分与原因码）。

启动::

    python serve.py                # 默认 18001
    python serve.py --port 18001
"""

from __future__ import annotations

import argparse
import json
import sys
from http.server import BaseHTTPRequestHandler
from pathlib import Path
from urllib.parse import urlparse

PROJECT_ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(PROJECT_ROOT))
sys.path.insert(0, str(PROJECT_ROOT.parents[1]))  # ai4s_code → agentkit

from laser_monitor import MODEL_VERSION, Model  # noqa: E402
from laser_monitor.ingest import count_minutes, iter_packets  # noqa: E402

from agentkit.a2a import (  # noqa: E402
    A2AMixin,
    A2AServer,
    TaskRegistry,
    agent_card,
    bind_server,
    guard_input_path,
)

DEFAULT_PORT = 18001


def run_replay(data_dir: Path, limit: int = 0) -> str:
    """真实回放流水线（与 run_replay.py 同一调用链），返回摘要 JSON 文本。"""
    expected = count_minutes(data_dir)
    model = Model()
    records = []
    anomalies = 0
    warnings = 0
    for packet in iter_packets(data_dir, include_raw=False):
        if limit and len(records) >= limit:
            break
        record = model.predict(packet)
        if record["observed_until"] != record["timestamp"]:
            raise ValueError("因果性自检失败：observed_until != timestamp")
        if record["timestamp"] != packet["timestamp"]:
            raise ValueError("因果性自检失败：输出时间戳与输入包不一致")
        if record["anomaly"]:
            anomalies += 1
        if record["warning"]:
            warnings += 1
        records.append(record)
    last = records[-1] if records else None
    summary = {
        "model_version": MODEL_VERSION,
        "minutes_expected": expected,
        "minutes_processed": len(records),
        "anomalies": anomalies,
        "warnings": warnings,
        "last_timestamp": last["timestamp"] if last else None,
        "last_health": last["health"] if last else None,
        "last_causes": [c["code"] for c in last["causes"]] if last else [],
    }
    return json.dumps(summary, ensure_ascii=False)


def build_handler(server: A2AServer):
    class Handler(BaseHTTPRequestHandler, A2AMixin):
        a2a_server = server
        server_version = "laser-monitor/1.0"

        def log_message(self, fmt, *args):  # 静默默认访问日志
            return

        def a2a_send_json(self, status, obj):
            data = json.dumps(obj, ensure_ascii=False).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(data)

        def do_GET(self):  # noqa: N802
            parsed = urlparse(self.path)
            if self.a2a_do_get(parsed.path):
                return
            if parsed.path == "/health":
                self.a2a_send_json(200, {"status": "ok", "model_version": MODEL_VERSION})
                return
            self.a2a_send_json(404, {"error": "not found", "path": parsed.path})

        def do_POST(self):  # noqa: N802
            parsed = urlparse(self.path)
            if self.a2a_do_post(parsed.path):
                return
            self.a2a_send_json(404, {"error": "not found", "path": parsed.path})

    return Handler


def make_server(host: str, port: int, base_host: str = None):
    registry = TaskRegistry()
    card = agent_card(
        name="laser-health-monitor",
        description="激光器健康监测与故障预测：逐分钟回放健康分、异常预警与原因 Top-3。",
        skills=[{
            "id": "laser-replay",
            "name": "激光器健康回放",
            "description": "按数据目录回放逐分钟健康分与异常预警，输出摘要 JSON。",
        }],
        base_url=f"http://{host}:{port}",
    )

    def on_send(message_id, text):
        # 校验与业务一起收进 runner：输入非法时任务置 failed（带明确错误文本），
        # 而不是 JSON-RPC 错误（契约：数据目录非法 → failed 状态）。
        def runner():
            try:
                task_input = json.loads(text)
            except (TypeError, ValueError):
                raise ValueError("text 必须是任务 JSON 对象")
            if not isinstance(task_input, dict):
                raise ValueError("text 必须是任务 JSON 对象")
            raw_dir = str(task_input.get("data_dir") or "")
            # 推理输入路径守卫：拒绝 ground_truth.json / eval/ / 系统目录输入
            data_dir = Path(guard_input_path(raw_dir, str(PROJECT_ROOT),
                                             kind="data_dir"))
            if not data_dir.is_dir() or not (data_dir / "telemetry_1min.csv").exists():
                raise ValueError(f"数据目录非法或缺少 telemetry_1min.csv：{data_dir}")
            limit = task_input.get("limit") or 0
            try:
                limit = int(limit)
            except (TypeError, ValueError):
                raise ValueError(f"limit 不是整数：{limit!r}")
            return run_replay(data_dir, limit)

        return registry.start(message_id, runner, background=False)

    server = A2AServer(card, registry, on_send, base_host=base_host or host)
    httpd = bind_server(host, port, build_handler(server))
    return httpd


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description="赛道01 A2A 服务")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=DEFAULT_PORT)
    args = parser.parse_args(argv)
    httpd = make_server(args.host, args.port)
    print(f"[serve] laser-health-monitor → http://{args.host}:{args.port} "
          f"(A2A: /a2a/agent-card.json, /a2a/v1)")
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        httpd.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
