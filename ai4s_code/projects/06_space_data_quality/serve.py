# -*- coding: utf-8 -*-
"""06 空间科学数据质量服务（stdlib http.server，零依赖）。

既有能力通过 A2A 暴露；本文件不实现任何评分口径，只做传输：
- 扫描：qa.publish_scan.scan_publish（只读数据包，不读等级标签）
- 评分：eval_publish.score_scan（与 eval_publish.py main 同一函数）

A2A 任务 JSON（SendMessage.text）：
    {"root": "<publish 根路径>", "scan_json": "<可选，复用已有扫描 JSON 路径>"}
结果 = {"scan": ..., "metrics": ...}，与 eval_publish --out 结构一致。
官方 30 包扫描约 33s，一律按长任务处理：SendMessage 返回 working，
由 GetTask 轮询至终态。

启动：python serve.py [--host 127.0.0.1] [--port 18006]
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

_HERE = os.path.dirname(os.path.abspath(__file__))
if _HERE not in sys.path:
    sys.path.insert(0, _HERE)
_KIT_ROOT = os.path.dirname(os.path.dirname(_HERE))
if _KIT_ROOT not in sys.path:
    sys.path.insert(0, _KIT_ROOT)

from agentkit import a2a  # noqa: E402
from qa.publish_scan import scan_publish  # noqa: E402
import eval_publish  # noqa: E402

DEFAULT_PORT = 18006


def _scan_metrics(scan):
    """扫描侧聚合（不依赖官方等级目录）：各包质量与缺陷码直方图。"""
    rows = scan.get("packages") or []
    codes = {}
    for row in rows:
        for code, count in (row.get("counts") or {}).items():
            codes[code] = codes.get(code, 0) + count
    qualities = [row.get("quality") for row in rows if row.get("quality") is not None]
    return {
        "package_count": len(rows),
        "quality_min": min(qualities) if qualities else None,
        "quality_max": max(qualities) if qualities else None,
        "defect_codes": dict(sorted(codes.items())),
    }


def _run_scan(task):
    root = task.get("root")
    scan_json = task.get("scan_json")
    # 推理输入路径守卫：合法合成/服务器本地包根放行，
    # ground_truth.json / eval/ / 系统目录输入明确拒绝（任务 failed）
    if scan_json:
        scan_json = a2a.guard_input_path(scan_json, _HERE, kind="scan_json")
        with open(scan_json, "r", encoding="utf-8") as handle:
            scan = json.load(handle)
    elif root:
        root = a2a.guard_input_path(root, _HERE, kind="root")
        if not os.path.isdir(root):
            raise RuntimeError("publish 根目录不存在: %s" % root)
        scan = scan_publish(root)
    else:
        raise ValueError("任务需要 root 或 scan_json")
    base_metrics = _scan_metrics(scan)
    try:
        metrics = eval_publish.score_scan(scan)
        metrics.update(base_metrics)
    except ValueError:
        # 扫描包与官方 30 包等级目录无交集时，D/S_Q/R 依赖官方标签对照无法计算；
        # 不修改 eval_publish.py，仅如实降级为扫描侧聚合。
        metrics = {
            "D": None, "S_Q": None, "R": None, "total": None,
            "note": ("扫描包与官方等级目录无交集；D/S_Q/R 需官方标签对照，"
                     "此处仅给出扫描侧聚合"),
        }
        metrics.update(base_metrics)
    return json.dumps({"scan": scan, "metrics": metrics}, ensure_ascii=False)


_REGISTRY = a2a.TaskRegistry()


def _on_send(message_id, text):
    task = json.loads(text) if text else {}
    if not isinstance(task, dict):
        raise ValueError("text 必须是 JSON 对象")
    # 官方 30 包约 33s：一律后台执行，SendMessage 直接返回 working。
    return _REGISTRY.start(message_id, lambda: _run_scan(task), background=True)


_CARD = a2a.agent_card(
    name="space-data-quality-agent",
    description="空间科学就绪数据集发布包质量扫描与评分",
    skills=[{
        "id": "publish-scan",
        "name": "发布包质量扫描评分",
        "description": ("扫描 publish 根下各数据包（缺失文件/类别置换/框位移动/"
                        "漏标虚标/时刻抖动/尺寸矛盾）并输出 D/S_Q/R 指标；"
                        "任务 JSON {\"root\": publish根路径, \"scan_json\": 可选}"),
    }],
    base_url="http://127.0.0.1:%d" % DEFAULT_PORT,
)
_A2A_SVR = a2a.A2AServer(_CARD, _REGISTRY, _on_send)


class Handler(BaseHTTPRequestHandler, a2a.A2AMixin):
    a2a_server = _A2A_SVR
    server_version = "SpaceQ/1.0"

    def a2a_send_json(self, code, obj):
        payload = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def do_GET(self):
        from urllib.parse import urlparse
        path = urlparse(self.path).path
        if self.a2a_do_get(path):
            return
        if path == "/health":
            self.a2a_send_json(200, {"ok": True})
            return
        self.a2a_send_json(404, {"error": "未知路径 %s" % path})

    def do_POST(self):
        from urllib.parse import urlparse
        path = urlparse(self.path).path
        if self.a2a_do_post(path):
            return
        self.a2a_send_json(404, {"error": "未知路径 %s" % path})

    def log_message(self, fmt, *args):
        pass


def main(argv=None):
    ap = argparse.ArgumentParser(description="空间数据质量扫描服务")
    ap.add_argument("--host", default="127.0.0.1")
    ap.add_argument("--port", type=int, default=DEFAULT_PORT)
    args = ap.parse_args(argv)
    srv = a2a.bind_server(args.host, args.port, Handler)
    print("数据质量服务已启动：http://%s:%d" % (args.host, args.port))
    print("A2A：GET /a2a/agent-card.json；POST /a2a/v1")
    thread = threading.Thread(target=srv.serve_forever, daemon=True)
    thread.start()
    try:
        while True:
            threading.Event().wait(3600)
    except KeyboardInterrupt:
        srv.shutdown()
    return 0


if __name__ == "__main__":
    sys.exit(main())
