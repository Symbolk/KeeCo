"""F-10/F-12 离线 HTTP 服务：仅用标准库 ``http.server``，无任何第三方依赖。

接口（开发文档第 7 节）
-----------------------
- ``POST /diagnose``        单条记录诊断
- ``POST /diagnose/batch``  批量诊断（JSON 数组，非 multipart 上传）
- ``GET  /models``          模型版本、设备清单与特征清单
- ``GET  /health``          健康检查

请求体格式::

    {"device_type": "主轧机电机", "raw": {"转速(rpm)": 1480, ...},
     "record_id": "REC-001", "device_id": "MA-01", "timestamp": "2026-04-01 08:00:00"}

``raw`` 也允许直接平铺在请求体顶层（与 ``device_type`` 同级）。
批量接口把 ``raw`` 换成 ``records: [{...}, ...]``，每条可各自带 record_id。
"""

from __future__ import annotations

import json
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT))

from steel_diag.config import MODEL_VERSION, RAW_FEATURES  # noqa: E402
from steel_diag.dataset import Record  # noqa: E402
from steel_diag.diagnose import diagnose  # noqa: E402
from steel_diag.features import feature_names  # noqa: E402
from steel_diag.knowledge import KnowledgeBase  # noqa: E402
from steel_diag.model import load_all  # noqa: E402

_MAX_BATCH = 5000

_MODELS = load_all(ROOT / "models")
_KB = KnowledgeBase.load(ROOT / "knowledge")


def _record(payload: dict, device: str, index: int) -> Record:
    raw = payload.get("raw")
    if not isinstance(raw, dict):
        raw = {name: payload[name] for name in RAW_FEATURES if name in payload}
    clean: dict[str, float | None] = {}
    for name in RAW_FEATURES:
        value = raw.get(name)
        try:
            clean[name] = float(value) if value not in (None, "") else None
        except (TypeError, ValueError):
            raise ValueError(f"特征 {name} 不是数值：{value!r}") from None
    return Record(
        record_id=str(payload.get("record_id") or f"HTTP-{index:06d}"),
        device=device,
        device_id=str(payload.get("device_id") or ""),
        timestamp=str(payload.get("timestamp") or ""),
        raw=clean,
        labels={},
    )


class Handler(BaseHTTPRequestHandler):
    server_version = f"steel-diag/{MODEL_VERSION}"

    def _send(self, status: int, body: dict) -> None:
        data = json.dumps(body, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def _body(self) -> dict:
        length = int(self.headers.get("Content-Length") or 0)
        if length <= 0:
            raise ValueError("请求体为空")
        return json.loads(self.rfile.read(length).decode("utf-8"))

    def do_GET(self) -> None:  # noqa: N802
        if self.path == "/health":
            self._send(200, {"status": "ok", "model_version": MODEL_VERSION})
        elif self.path == "/models":
            self._send(
                200,
                {
                    "model_version": MODEL_VERSION,
                    "devices": sorted(_MODELS),
                    "features": list(feature_names()),
                    "knowledge_sources": _KB.sources,
                },
            )
        else:
            self._send(404, {"error": "未定义的路由"})

    def do_POST(self) -> None:  # noqa: N802
        try:
            body = self._body()
        except (ValueError, json.JSONDecodeError) as error:
            self._send(400, {"error": f"请求体解析失败：{error}"})
            return

        device = body.get("device_type") or body.get("device")
        model = _MODELS.get(device)
        if model is None:
            self._send(400, {"error": f"未知设备类型：{device!r}", "devices": sorted(_MODELS)})
            return

        if self.path == "/diagnose":
            try:
                self._send(200, diagnose(_record(body, device, 0), model, _KB))
            except ValueError as error:
                self._send(400, {"error": str(error)})
            return

        if self.path == "/diagnose/batch":
            rows = body.get("records")
            if not isinstance(rows, list) or not rows:
                self._send(400, {"error": "records 必须是非空数组"})
                return
            if len(rows) > _MAX_BATCH:
                self._send(413, {"error": f"单批最多 {_MAX_BATCH} 条"})
                return
            try:
                results = [diagnose(_record(row, device, i), model, _KB) for i, row in enumerate(rows)]
            except ValueError as error:
                self._send(400, {"error": str(error)})
                return
            self._send(200, {"device_type": device, "count": len(results), "results": results})
            return

        self._send(404, {"error": "未定义的路由"})

    def log_message(self, fmt: str, *args) -> None:  # 保持 stdout 干净
        return


def main() -> int:
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8080
    server = ThreadingHTTPServer(("0.0.0.0", port), Handler)
    print(f"[serve] steel-diag {MODEL_VERSION} → http://127.0.0.1:{port}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
