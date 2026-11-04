"""F-11 Web 控制台 / 服务：任务执行、进度、证据、审计回放、ROI 配置、评测。

纯标准库 ``ThreadingHTTPServer``，无前端构建、无 CDN。

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET  | `/` | 任务清单 + 接口说明 |
| GET  | `/task/<id>` | 任务结果 JSON |
| GET  | `/audit/<id>` | 逐步审计回放 JSON |
| GET  | `/html/<id>` | 单文件 HTML 报告（缺失时现场生成） |
| GET  | `/frame?name=<文件名>` | 证据帧 JPEG（限定在数据根目录内） |
| POST | `/task` | `{"instruction": "...", "max_cameras": 3, "frames_per_camera": 6}` |
| POST | `/roi` | `{"camera": "cam1523", "roi_id": "r4779", "bbox": [x,y,w,h], "scene": "..."}`
| POST | `/eval` | `{"max_cameras": 3, "frames_per_camera": 6, "repeat": false}` |
"""

from __future__ import annotations

import argparse
import json
from datetime import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

from mr_agent import audit, config, console, evaluate, planner, platform
from mr_agent.frames import FrameIndex
from mr_agent.memory import Memory
from mr_agent.orchestrator import Orchestrator, build_client
from mr_agent.roi import ROIStore
from mr_agent.vision import FeatureCache, VisionTools

DEFAULT_INSTRUCTION = "巡检今日摄像头，找出防鼠板缺失和门长时间开启，证据充分就生成预警并写回平台"


class Service:
    """把每次任务执行的共享依赖集中起来，HTTP 层只做路由。"""

    def __init__(self, data_root: str | None = None):
        self.data_root = data_root
        self.index = FrameIndex(data_root or None).build()
        self.roi = ROIStore()
        self.memory = Memory()

    def task(self, instruction: str, max_cameras: int, frames_per_camera: int,
             inject_faults: bool = False, task_id: str | None = None) -> dict:
        task_id = task_id or f"task-{datetime.now().strftime('%Y%m%d-%H%M%S')}"
        plan = planner.build_plan(instruction)
        faults = platform.FaultInjector() if inject_faults else None
        client, _ = build_client(None, strict=True, faults=faults)
        if faults:
            faults.arm_timeout("/api/facility/camera/management/page", 1)
            faults.arm_revoke("/api/earlyWarn/earlyWarning/event/list", 1)
        vision = VisionTools(roi_store=self.roi, cache=FeatureCache(), backend="auto")
        orch = Orchestrator(instruction, client, plan, index=self.index, vision=vision,
                            memory=self.memory, max_cameras=max_cameras,
                            frames_per_camera=frames_per_camera)
        return orch.run(task_id)

    def tasks(self) -> list[dict]:
        rows = []
        for p in sorted(config.OUT_DIR.glob("*.json"), key=lambda x: x.stat().st_mtime,
                        reverse=True):
            try:
                r = json.loads(p.read_text(encoding="utf-8"))
            except Exception:
                continue
            rows.append({"task_id": r.get("task_id"), "created_at": r.get("created_at"),
                         "instruction": r.get("instruction"), "rounds": r.get("rounds"),
                         "events": len(r.get("events") or []),
                         "actions": len(r.get("actions") or []),
                         "handoff": r.get("handoff")})
        return rows


def _handler(svc: Service):
    class Handler(BaseHTTPRequestHandler):
        server_version = "mr-agent/1.0"

        def log_message(self, fmt, *args):  # 静默默认访问日志
            pass

        # ---------------- 基础响应 ----------------
        def _send(self, code: int, body: bytes, ctype: str):
            self.send_response(code)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)

        def _json(self, code: int, obj):
            self._send(code, json.dumps(obj, ensure_ascii=False, indent=1).encode("utf-8"),
                       "application/json; charset=utf-8")

        def _html(self, code: int, text: str):
            self._send(code, text.encode("utf-8"), "text/html; charset=utf-8")

        def _body(self) -> dict:
            n = int(self.headers.get("Content-Length") or 0)
            if not n:
                return {}
            try:
                return json.loads(self.rfile.read(n).decode("utf-8") or "{}")
            except Exception:
                return {}

        # ---------------- GET ----------------
        def do_GET(self):
            u = urlparse(self.path)
            path = u.path.rstrip("/") or "/"
            if path == "/":
                rows = svc.tasks()
                items = "".join(
                    f"<tr><td><a href='/html/{r['task_id']}'>{r['task_id']}</a></td>"
                    f"<td>{r['created_at']}</td><td>{r['events']}</td>"
                    f"<td>{r['actions']}</td><td>{'是' if r['handoff'] else '否'}</td></tr>"
                    for r in rows) or "<tr><td colspan=5>暂无可回放任务</td></tr>"
                self._html(200, f"""<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<title>市场监管自主执行 · 控制台</title>
<style>body{{font:14px/1.7 "Segoe UI","Microsoft YaHei",sans-serif;margin:32px;
color:#1c2530}}table{{border-collapse:collapse}}td,th{{border:1px solid #ccd6e0;
padding:6px 12px;text-align:left}}code{{background:#eef2f6;padding:1px 5px}}</style>
<h2>市场监管业务平台自主执行智能体</h2>
<p>任务清单（点击进入四视图报告）：</p>
<table><tr><th>任务</th><th>创建时间</th><th>违规事件</th><th>写回动作</th><th>转人工</th></tr>
{items}</table>
<h3>接口</h3>
<ul>
<li><code>GET /task/&lt;id&gt;</code> 结果 JSON；<code>GET /audit/&lt;id&gt;</code> 审计回放</li>
<li><code>GET /html/&lt;id&gt;</code> 单文件报告；<code>GET /frame?name=&lt;文件名&gt;</code> 证据帧</li>
<li><code>POST /task</code> 执行任务；<code>POST /roi</code> 配置 ROI；<code>POST /eval</code> 评测</li>
</ul>""")
                return
            if path.startswith("/task/"):
                self._task_json(path.split("/", 2)[2])
                return
            if path.startswith("/audit/"):
                self._json(200, audit.replay(path.split("/", 2)[2]))
                return
            if path.startswith("/html/"):
                self._html_file(path.split("/", 2)[2])
                return
            if path == "/frame":
                self._frame(parse_qs(u.query).get("name", [""])[0])
                return
            self._json(404, {"error": "not found", "path": path})

        def _task_json(self, task_id: str):
            p = config.OUT_DIR / f"{task_id}.json"
            if not p.exists():
                self._json(404, {"error": f"任务不存在：{task_id}"})
                return
            self._json(200, json.loads(p.read_text(encoding="utf-8")))

        def _html_file(self, task_id: str):
            p = config.OUT_DIR / f"{task_id}.html"
            if not p.exists():
                src = config.OUT_DIR / f"{task_id}.json"
                if not src.exists():
                    self._json(404, {"error": f"任务不存在：{task_id}"})
                    return
                console.write(json.loads(src.read_text(encoding="utf-8")))
            self._send(200, p.read_bytes(), "text/html; charset=utf-8")

        def _frame(self, name: str):
            if not name:
                self._json(400, {"error": "缺少 name 参数"})
                return
            root = Path(svc.data_root or config.DEFAULT_DATA_ROOT).resolve()
            hits = list(root.rglob(Path(name).name)) if root.exists() else []
            if not hits:
                self._json(404, {"error": f"帧不存在：{name}"})
                return
            target = hits[0].resolve()
            if root not in target.parents:
                self._json(403, {"error": "路径越界"})
                return
            self._send(200, target.read_bytes(), "image/jpeg")

        # ---------------- POST ----------------
        def do_POST(self):
            path = urlparse(self.path).path.rstrip("/") or "/"
            body = self._body()
            if path == "/task":
                instruction = body.get("instruction") or DEFAULT_INSTRUCTION
                result = svc.task(instruction, int(body.get("max_cameras") or 3),
                                  int(body.get("frames_per_camera") or 6),
                                  bool(body.get("inject_faults")),
                                  body.get("task_id") or None)
                console.write(result)
                self._json(200, result)
                return
            if path == "/roi":
                camera = str(body.get("camera") or "")
                roi_id = str(body.get("roi_id") or "main")
                bbox = body.get("bbox")
                if not camera or not isinstance(bbox, list) or len(bbox) != 4:
                    self._json(400, {"error": "需要 camera 与 bbox=[x,y,w,h]"})
                    return
                try:
                    scene = body.get("scene") or "加工烹饪"
                    rec = svc.roi.set_roi(camera, roi_id, bbox,
                                          name=body.get("name") or "", scene=scene)
                    if body.get("calibrate"):
                        svc.roi.calibrate(camera, roi_id, bbox, scene)
                    svc.roi.save()
                    report = svc.roi.validate(camera, svc.roi.for_camera(camera, scene))
                except ValueError as exc:
                    self._json(400, {"error": str(exc)})
                    return
                self._json(200, {"roi": rec, "validation": report})
                return
            if path == "/eval":
                report = evaluate.evaluate(
                    labels_path=body.get("labels") or None,
                    data_root=svc.data_root,
                    max_cameras=int(body.get("max_cameras") or 3),
                    frames_per_camera=int(body.get("frames_per_camera") or 6),
                    instruction=body.get("instruction") or None,
                    repeat=bool(body.get("repeat", False)))
                evaluate.write_report(report)
                self._json(200, {k: report[k] for k in
                                 ("metrics", "acceptance", "verdict", "label_count",
                                  "elapsed_s")})
                return
            self._json(404, {"error": "not found", "path": path})

    return Handler


def serve(port: int = 8000, host: str = "127.0.0.1", data_root: str | None = None):
    svc = Service(data_root)
    httpd = ThreadingHTTPServer((host, port), _handler(svc))
    print(f"[serve] http://{host}:{port}  帧 {svc.index.count()} / 相机 {len(svc.index.cameras())}")
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        httpd.server_close()


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="赛道 04 控制台服务（纯标准库）")
    ap.add_argument("--port", type=int, default=8000)
    ap.add_argument("--host", default="127.0.0.1")
    ap.add_argument("--data-root", default="")
    args = ap.parse_args(argv)
    serve(args.port, args.host, args.data_root or None)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
