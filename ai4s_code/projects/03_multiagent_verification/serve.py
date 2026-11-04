"""推理服务（标准库 http.server，无第三方依赖）。

启动::

    python serve.py --port 8000

接口
----
* ``GET  /``                             首页：专题、问题、证据编号清单
* ``GET  /tree/{conclusion_id}?topic=``   某条结论的完整推理树（JSON）
* ``GET  /evidence/{fact_id}?topic=``     某条证据的原文定位与原文片段（JSON）
* ``POST /analyze``                       ``{"topic": "...", "question": "..."}`` 现场研判
* ``POST /eval``                          ``{"mode": "single"|"loto"}`` 跑评测并返回指标
* ``GET  /html/{topic}``                  离线推理树页面（单文件 HTML）

所有接口对同一输入返回确定结果；服务不写入任何标注数据。
"""

from __future__ import annotations

import argparse
import json
import threading
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlparse

from veri_chain.config import DEFAULT_TOPICS_ROOT, PIPELINE_VERSION, Params
from veri_chain.corpus import build_corpus, list_topics
from veri_chain.export import render_html
from veri_chain.pipeline import analyze_question, analyze_topic
from veri_chain.retrieve import HybridIndex


class Service:
    """按需构建并缓存专题语料/索引/分析结果。"""

    def __init__(self, root: Path, params: Params) -> None:
        self.root = Path(root)
        self.params = params
        self._lock = threading.Lock()
        self._paths = {path.name: path for path in list_topics(self.root)}
        self._index: dict[str, tuple[object, HybridIndex]] = {}
        self._results: dict[str, object] = {}

    # ---- 专题解析 -------------------------------------------------
    def topic_names(self) -> list[str]:
        return sorted(self._paths)

    def resolve(self, topic: str) -> str:
        """支持精确名与名称子串；找不到时抛 ``KeyError``。"""
        topic = unquote(topic or "").strip()
        if topic in self._paths:
            return topic
        hits = [name for name in self._paths if topic and topic in name]
        if len(hits) == 1:
            return hits[0]
        if not hits:
            raise KeyError(f"未找到专题：{topic!r}")
        raise KeyError(f"专题名不唯一：{topic!r} 命中 {hits}")

    def index_for(self, topic: str) -> tuple[object, HybridIndex]:
        with self._lock:
            cached = self._index.get(topic)
            if cached is None:
                corpus = build_corpus(self._paths[topic], self.params)
                cached = (corpus, HybridIndex(corpus, self.params))
                self._index[topic] = cached
            return cached

    def result_for(self, topic: str):
        with self._lock:
            cached = self._results.get(topic)
            if cached is None:
                cached = analyze_topic(self._paths[topic], self.params)
                self._results[topic] = cached
            return cached

    # ---- 查询 -----------------------------------------------------
    def analyze(self, topic: str, question: str) -> dict:
        name = self.resolve(topic)
        corpus, index = self.index_for(name)
        output, _facts = analyze_question(
            corpus, index, {"question_id": "q_live", "question": question}, self.params
        )
        output["topic"] = name
        return output

    def find_question(self, conclusion_id: str, topic: str = "") -> dict:
        names = [self.resolve(topic)] if topic else self.topic_names()
        for name in names:
            for item in self.result_for(name).questions:
                if item.get("conclusion_id") == conclusion_id:
                    return {"topic": name, **item}
        raise KeyError(f"未找到结论：{conclusion_id!r}")

    def find_evidence(self, fact_id: str, topic: str = "") -> dict:
        names = [self.resolve(topic)] if topic else self.topic_names()
        for name in names:
            result = self.result_for(name)
            for item in result.questions:
                for fact in item.get("supporting_facts", []) + item.get("conflicting_facts", []):
                    if fact.get("fact_id") != fact_id:
                        continue
                    doc = result.corpus.doc_map.get(str(fact.get("doc_id", "")))
                    return {
                        "topic": name,
                        "question_id": item.get("question_id"),
                        "conclusion_id": item.get("conclusion_id"),
                        "fact": fact,
                        "source": None
                        if doc is None
                        else {
                            "doc_id": doc.doc_id,
                            "title": doc.title,
                            "publish_time": doc.publish_time,
                            "credibility": round(doc.credibility, 4),
                            "content": doc.content,
                        },
                    }
        raise KeyError(f"未找到证据：{fact_id!r}")

    def overview(self) -> dict:
        return {
            "pipeline_version": PIPELINE_VERSION,
            "topics": self.topic_names(),
            "endpoints": [
                "GET /tree/{conclusion_id}?topic=",
                "GET /evidence/{fact_id}?topic=",
                "POST /analyze {topic, question}",
                "POST /eval {mode}",
                "GET /html/{topic}",
            ],
        }

    def html(self, topic: str) -> str:
        name = self.resolve(topic)
        target = Path("out") / f"{name}.html"
        return render_html(self.result_for(name), target, self.params).read_text(encoding="utf-8")


class Handler(BaseHTTPRequestHandler):
    service: Service  # 由工厂注入

    server_version = f"veri-chain/{PIPELINE_VERSION}"

    # ---- 工具 -----------------------------------------------------
    def _send(self, payload: object, status: int = HTTPStatus.OK) -> None:
        body = json.dumps(payload, ensure_ascii=False, indent=2).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _send_html(self, text: str) -> None:
        body = text.encode("utf-8")
        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _body(self) -> dict:
        length = int(self.headers.get("Content-Length") or 0)
        if not length:
            return {}
        raw = self.rfile.read(length).decode("utf-8")
        try:
            payload = json.loads(raw)
        except json.JSONDecodeError as error:
            raise ValueError(f"请求体不是合法 JSON：{error}") from error
        if not isinstance(payload, dict):
            raise ValueError("请求体必须是 JSON 对象")
        return payload

    def log_message(self, format: str, *args: object) -> None:  # noqa: A002
        if getattr(self.server, "verbose", False):
            super().log_message(format, *args)

    # ---- 路由 -----------------------------------------------------
    def do_GET(self) -> None:  # noqa: N802
        parsed = urlparse(self.path)
        parts = [segment for segment in parsed.path.split("/") if segment]
        query = parse_qs(parsed.query)
        topic = (query.get("topic") or [""])[0]
        try:
            if not parts:
                self._send(self.service.overview())
            elif parts[0] == "tree" and len(parts) == 2:
                self._send(self.service.find_question(unquote(parts[1]), topic))
            elif parts[0] == "evidence" and len(parts) == 2:
                self._send(self.service.find_evidence(unquote(parts[1]), topic))
            elif parts[0] == "html" and len(parts) == 2:
                self._send_html(self.service.html(parts[1]))
            else:
                self._send({"error": "未知路由", "path": parsed.path}, HTTPStatus.NOT_FOUND)
        except KeyError as error:
            self._send({"error": str(error)}, HTTPStatus.NOT_FOUND)

    def do_POST(self) -> None:  # noqa: N802
        path = urlparse(self.path).path
        try:
            payload = self._body()
            if path == "/analyze":
                question = str(payload.get("question", "")).strip()
                topic = str(payload.get("topic", "")).strip()
                if not question:
                    self._send({"error": "缺少 question"}, HTTPStatus.BAD_REQUEST)
                    return
                self._send(self.service.analyze(topic, question))
            elif path == "/eval":
                from veri_chain.config import DEFAULT_TOPICS_ROOT
                from veri_chain.evaluate import evaluate_all

                mode = str(payload.get("mode", "single"))
                if mode != "single":
                    # LOTO 需要多轮全量重算，改为异步服务成本过高，明确拒绝
                    self._send(
                        {"error": "服务端只支持 mode=single，LOTO 请用 python eval.py"},
                        HTTPStatus.BAD_REQUEST,
                    )
                    return
                report = evaluate_all(DEFAULT_TOPICS_ROOT, self.service.params)
                self._send({"overall": report["overall"], "acceptance": report["acceptance"]})
            else:
                self._send({"error": "未知路由", "path": path}, HTTPStatus.NOT_FOUND)
        except ValueError as error:
            self._send({"error": str(error)}, HTTPStatus.BAD_REQUEST)
        except KeyError as error:
            self._send({"error": str(error)}, HTTPStatus.NOT_FOUND)
        except Exception as error:  # noqa: BLE001 - 服务边界统一兜底，避免连接被掐断
            self._send(
                {"error": f"{type(error).__name__}: {error}"},
                HTTPStatus.INTERNAL_SERVER_ERROR,
            )


def make_server(host: str, port: int, root: Path, params: Params, verbose: bool = False):
    service = Service(root, params)
    handler = type("BoundHandler", (Handler,), {"service": service})
    httpd = ThreadingHTTPServer((host, port), handler)
    httpd.verbose = verbose
    return httpd


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="赛道03：推理服务")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8000)
    parser.add_argument("--topics-root", type=Path, default=DEFAULT_TOPICS_ROOT)
    parser.add_argument("--param", action="append", default=[])
    parser.add_argument("--verbose", action="store_true")
    args = parser.parse_args(argv)

    from run import parse_params

    httpd = make_server(
        args.host, args.port, args.topics_root, parse_params(args.param), args.verbose
    )
    print(f"veri-chain {PIPELINE_VERSION} 监听 http://{args.host}:{args.port}")
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        httpd.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
