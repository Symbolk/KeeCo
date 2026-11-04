# -*- coding: utf-8 -*-
"""HTTP 服务入口（stdlib http.server，零第三方依赖）。

接口：
  POST /analyze         上传或指定切片路径，返回分析结果
  POST /batch           批量分析目录
  GET  /result/{id}     查询结果
  POST /review/{id}     人工复核回写
  GET  /models          模型/规则版本信息
"""
from __future__ import annotations

import json
import sys
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse

import config
from src.batch import process_directory
from src.pipeline import analyze_slide
from src.review import record_review

_RESULTS: dict[str, dict] = {}


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *a, **k):
        pass

    def _send(self, code, obj):
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _read_json(self):
        n = int(self.headers.get("Content-Length", 0))
        raw = self.rfile.read(n) if n else b"{}"
        return json.loads(raw.decode("utf-8") or "{}")

    def do_GET(self):
        path = urlparse(self.path).path
        if path == "/models":
            self._send(200, {"model_version": config.MODEL_VERSION,
                             "rule_version": config.RULE_VERSION,
                             "dataset_version": config.DATASET_VERSION,
                             "expected_chromosomes": config.EXPECTED_CHROMOSOMES})
            return
        if path.startswith("/result/"):
            rid = path[len("/result/"):]
            if rid in _RESULTS:
                self._send(200, _RESULTS[rid])
            else:
                self._send(404, {"error": "not found"})
            return
        self._send(404, {"error": "not found"})

    def do_POST(self):
        path = urlparse(self.path).path
        data = self._read_json()
        try:
            if path == "/analyze":
                slide = data.get("slide") or data.get("path")
                if not slide:
                    self._send(400, {"error": "missing slide path"})
                    return
                res = analyze_slide(slide, config.OUT_DIR,
                                    expected_count=data.get("expected", config.EXPECTED_CHROMOSOMES))
                rid = res["slide_id"] + "-" + str(int(time.time()))
                _RESULTS[rid] = res
                self._send(200, {"result_id": rid, "summary": res["summary"],
                                 "quality": res["quality"],
                                 "rendered": res["rendered"]})
                return
            if path == "/batch":
                d = data.get("dir")
                if not d:
                    self._send(400, {"error": "missing dir"})
                    return
                def _afn(p):
                    return analyze_slide(p, config.OUT_DIR,
                                         expected_count=data.get("expected", config.EXPECTED_CHROMOSOMES))
                rep = process_directory(d, _afn, config.OUT_DIR)
                self._send(200, rep)
                return
            if path.startswith("/review/"):
                rid = path[len("/review/"):]
                if rid not in _RESULTS:
                    self._send(404, {"error": "result not found"})
                    return
                entry = record_review(
                    config.OUT_DIR, _RESULTS[rid]["slide_id"],
                    data.get("operator", "unknown"),
                    data.get("instance_id", ""),
                    data.get("action", "relabel"),
                    data.get("old"), data.get("new"))
                self._send(200, {"recorded": entry})
                return
            self._send(404, {"error": "not found"})
        except Exception as e:
            self._send(500, {"error": f"{type(e).__name__}: {e}"})


def main():
    host, port = config.SERVE_HOST, config.SERVE_PORT
    srv = ThreadingHTTPServer((host, port), Handler)
    print(f"[serve] karyotype API on http://{host}:{port}")
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        srv.shutdown()


if __name__ == "__main__":
    main()
