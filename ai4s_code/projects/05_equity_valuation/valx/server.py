# -*- coding: utf-8 -*-
"""F-11/F-12 服务化：零依赖 http.server 暴露解析、估值、差异、批量接口。

接口
----
GET  /health
GET  /targets                       标的清单
POST /parse        {"target": "标的1-JYHNT"}         仅解析，不出底稿
POST /valuation    {"target": "标的1-JYHNT"}         解析 + 估值 + 落盘
GET  /valuation/<target_id>         读取已生成 valuation.json
GET  /diff/<target_id>              读取差异分析段
POST /batch        {"workers": 4}                   批量估值
"""
import json
import os
import threading
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import config
from valx import batch, ingest, mapping, pipeline, profile as profile_mod
from valx import docxio


def _target_by_id(target_id, data_root=None):
    for tf in ingest.discover(data_root):
        if tf.target_id == target_id:
            return tf
    return None


def _parse_only(target_id, data_root=None):
    tf = _target_by_id(target_id, data_root)
    if tf is None:
        raise KeyError("未找到标的：%s" % target_id)
    prof = {}
    docs = [p for p in tf.basic if p.lower().endswith(".docx")]
    if docs:
        prof = profile_mod.parse_profile(docxio.read_docx(docs[0]))
        prof.pop("locations", None)
    fd = mapping.load_financials(tf, registered_capital=prof.get("registered_capital"))
    mapping.derived_accounts(fd)
    return {
        "target_id": target_id,
        "files": {"basic": len(tf.basic), "financial": len(tf.financial),
                  "historical": len(tf.historical), "skipped": len(tf.skipped)},
        "profile": prof,
        "periods": fd.periods,
        "layout": fd.layout,
        "statement_sheets": fd.statement_sheets,
        "accounts": sorted(fd.accounts),
        "issues": list(tf.issues) + list(fd.issues),
    }


def dispatch(method, path, body):
    parsed = urllib.parse.urlparse(path)
    parts = [p for p in parsed.path.split("/") if p]
    body = body or {}
    if parsed.path == "/health":
        return 200, {"ok": True, "data_root": config.DATA_ROOT}
    if parsed.path == "/targets":
        targets = ingest.discover(body.get("data_root"))
        return 200, {"targets": [t.target_id for t in targets], "count": len(targets)}
    if parsed.path == "/parse" and method == "POST":
        return 200, _parse_only(body.get("target"), body.get("data_root"))
    if parsed.path == "/valuation" and method == "POST":
        tf = _target_by_id(body.get("target"), body.get("data_root"))
        if tf is None:
            return 404, {"error": "未找到标的：%s" % body.get("target")}
        res = pipeline.analyze(tf, out_dir=body.get("out_dir"), write_files=True)
        return 200, {
            "target_id": res["target_id"],
            "valuation": res["valuation"].get("valuation"),
            "conclusion": res["valuation"].get("conclusion"),
            "comparables": res["comparables"].get("included"),
            "artifacts": res.get("artifacts"),
            "issues": res.get("issues"),
        }
    if len(parts) == 2 and parts[0] in ("valuation", "diff"):
        target_id = urllib.parse.unquote(parts[1])
        path_json = os.path.join(config.OUT_DIR, target_id, "valuation.json")
        if not os.path.exists(path_json):
            return 404, {"error": "尚未生成，请先调用 POST /valuation"}
        with open(path_json, encoding="utf-8") as f:
            data = json.load(f)
        return 200, data if parts[0] == "valuation" else data.get("diff", {})
    if parsed.path == "/batch" and method == "POST":
        summary = batch.run_batch(body.get("data_root"), body.get("out_dir"),
                                  workers=body.get("workers"))
        summary.pop("rows", None)
        return 200, summary
    return 404, {"error": "未知接口 %s %s" % (method, parsed.path)}


class Handler(BaseHTTPRequestHandler):
    server_version = "valx/1.0"

    def _send(self, code, obj):
        payload = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def _body(self):
        n = int(self.headers.get("Content-Length") or 0)
        if not n:
            return {}
        try:
            return json.loads(self.rfile.read(n).decode("utf-8"))
        except ValueError:
            return {}

    def do_GET(self):  # noqa: N802
        try:
            code, obj = dispatch("GET", self.path, {})
        except Exception as exc:  # noqa: BLE001
            code, obj = 500, {"error": "%s: %s" % (type(exc).__name__, exc)}
        self._send(code, obj)

    def do_POST(self):  # noqa: N802
        try:
            code, obj = dispatch("POST", self.path, self._body())
        except Exception as exc:  # noqa: BLE001
            code, obj = 500, {"error": "%s: %s" % (type(exc).__name__, exc)}
        self._send(code, obj)

    def log_message(self, fmt, *args):
        pass


def serve(host="127.0.0.1", port=8055):
    srv = ThreadingHTTPServer((host, port), Handler)
    thread = threading.Thread(target=srv.serve_forever, daemon=True)
    thread.start()
    return srv
