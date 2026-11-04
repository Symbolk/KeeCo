"""赛道 03 冒烟测试（unittest，零第三方依赖）。

运行::

    python -m unittest discover -s tests -v

覆盖 F-01~F-12 的关键不变量：段落偏移复用、锚定 100%、去重聚类、
问题解析、选项时间拆原子、输出契约、HTML 自包含、JSON 可重放、
留一评测口径、CLI 落盘。
"""

from __future__ import annotations

import json
import sys
import tempfile
import unittest
from pathlib import Path

PROJECT = Path(__file__).resolve().parents[1]
if str(PROJECT) not in sys.path:
    sys.path.insert(0, str(PROJECT))

from veri_chain.analyze import parse_question, retrieval_terms  # noqa: E402
from veri_chain.anchor import verify_fact_content  # noqa: E402
from veri_chain.config import DEFAULT_TOPICS_ROOT, OUTPUT_FIELDS, Params  # noqa: E402
from veri_chain.corpus import (  # noqa: E402
    build_corpus,
    hamming,
    list_topics,
    load_documents,
    simhash64,
)
from veri_chain.evaluate import evaluate_all, match_gold  # noqa: E402
from veri_chain.export import export_json, render_html  # noqa: E402
from veri_chain.extract import fact_from_paragraph  # noqa: E402
from veri_chain.pipeline import analyze_topic  # noqa: E402
from veri_chain.retrieve import option_terms, tokenize  # noqa: E402

PARAMS = Params()
BODY = (
    "2026年8月26日10时52分，尼泊尔境内蓝塘里壤峰北坡冰川断裂，"
    "高位冰岩崩坠落冲刷山体形成泥石流，七分钟后冲击吉隆口岸，造成27处建筑损毁。"
)


def _synthetic_topic(root: Path, repeat: int = 3) -> Path:
    """构造一个最小专题：一篇原稿 + ``repeat`` 篇转载。"""
    content = BODY
    head = len("2026年8月26日10时52分，")
    topic = root / "合成专题"
    topic.mkdir(parents=True, exist_ok=True)
    documents = []
    for index in range(repeat + 1):
        documents.append(
            {
                "doc_id": f"doc_{index + 1:03d}",
                "title": "吉隆口岸泥石流" if index else "吉隆口岸泥石流灾害通稿",
                "publish_time": "2026-08-26 12:00:00",
                "content": content,
                "source_credibility": 0.8 if index == 0 else 0.4,
                "paragraphs": [
                    {"para_id": f"doc_{index + 1:03d}#p1", "char_start": 0, "char_end": head},
                    {"para_id": f"doc_{index + 1:03d}#p2", "char_start": head, "char_end": len(content)},
                ],
            }
        )
    (topic / "raw_documents.json").write_text(
        json.dumps({"documents": documents}, ensure_ascii=False), encoding="utf-8"
    )
    (topic / "conclusions.json").write_text(
        json.dumps(
            [
                {
                    "question_id": "q_001",
                    "question": "灾害起始时刻应以10时52分为准，还是以通稿的10时30分许为准？",
                    "conclusion": "应以10时52分冰岩崩启动为准。",
                }
            ],
            ensure_ascii=False,
        ),
        encoding="utf-8",
    )
    return topic


class CorpusTests(unittest.TestCase):
    """F-01 接入 / F-02 去重聚类。"""

    def test_offsets_are_reused_verbatim(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            topic = _synthetic_topic(Path(tmp))
            corpus = build_corpus(topic, PARAMS)
            self.assertEqual(len(corpus.documents), 4)
            for paragraph in corpus.paragraphs:
                source = corpus.doc_map[paragraph.doc_id].content
                self.assertEqual(
                    source[paragraph.char_start : paragraph.char_end], paragraph.text
                )

    def test_simhash_near_duplicate(self) -> None:
        left = simhash64(BODY)
        reprint = simhash64(BODY.replace("造成27处建筑损毁", "造成27处建筑受损"))
        unrelated = simhash64("完全不同的一段关于足球比赛的报道，主队三比零获胜。")
        # 转载只改一个词，指纹距离必须远小于无关文本
        self.assertLess(hamming(left, reprint), hamming(left, unrelated))
        self.assertGreater(hamming(left, unrelated), PARAMS.hamming_threshold)

    def test_clustering_counts_reprints(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            topic = _synthetic_topic(Path(tmp))
            corpus = build_corpus(topic, PARAMS)
            self.assertEqual(corpus.stats["raw_documents"], 4)
            self.assertEqual(corpus.stats["unique_clusters"], 1)
            representatives = [d.doc_id for d in corpus.documents if d.is_representative]
            self.assertEqual(len(representatives), 1)

    def test_fallback_paragraphs_when_offsets_missing(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "raw_documents.json"
            path.write_text(
                json.dumps(
                    [{"doc_id": "doc_001", "title": "t", "content": BODY}], ensure_ascii=False
                ),
                encoding="utf-8",
            )
            documents = load_documents(path)
            self.assertTrue(documents[0].paragraph_fallback)
            document = documents[0]
            rebuilt = "".join(
                document.content[start:end] for _pid, start, end in document.paragraphs
            )
            self.assertEqual(rebuilt, BODY)


class RetrieveTests(unittest.TestCase):
    """F-03 事实抽取 / F-04 检索词法。"""

    def test_hyphenated_identifiers_stay_whole(self) -> None:
        tokens = tokenize("泰国空军出动F-16战机，印度航空AI-171航班")
        self.assertIn("f-16", tokens)
        self.assertIn("ai-171", tokens)

    def test_date_and_number_are_strong_tokens(self) -> None:
        tokens = tokenize("当地时间10时52分，造成27处建筑损毁")
        self.assertIn("10时52分", tokens)
        self.assertIn("27", tokens)

    def test_option_terms_split_time_range(self) -> None:
        terms = option_terms("监控记录的10时52分至59分")
        self.assertIn("10时52分", terms)
        self.assertIn("59分", terms)

    def test_fact_quote_is_exact_span(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            topic = _synthetic_topic(Path(tmp))
            corpus = build_corpus(topic, PARAMS)
            paragraph = corpus.paragraphs[0]
            fact = fact_from_paragraph(paragraph, PARAMS)
            doc = corpus.doc_map[fact.doc_id]
            self.assertTrue(verify_fact_content(doc.content, fact))


class AnalyzeTests(unittest.TestCase):
    """F-05/F-06/F-07/F-09 问题解析与结论生成。"""

    def test_choice_question_is_parsed(self) -> None:
        spec = parse_question("这笔款应认定为买断费还是自主择业补偿金，以哪方口径为准？")
        self.assertEqual(spec.kind, "choice")
        self.assertEqual(len(spec.options), 2)
        self.assertIn("买断费", spec.options[0])

    def test_definition_question_is_open(self) -> None:
        spec = parse_question("王虹说的 discouraged 原意指什么？")
        self.assertTrue(spec.definition)
        self.assertEqual(spec.kind, "open")

    def test_retrieval_terms_add_evaluative_synonyms(self) -> None:
        spec = parse_question("王虹本人对北大的评价是正面还是负面？")
        terms = retrieval_terms(spec)
        self.assertTrue(any(term in terms for term in ("鼓励", "支持", "肯定")))


class EndToEndTests(unittest.TestCase):
    """F-08 锚定自检 / F-10 HTML / F-11 评测 / F-12 JSON。"""

    @classmethod
    def setUpClass(cls) -> None:
        topics = list_topics(DEFAULT_TOPICS_ROOT)
        if not topics:
            raise unittest.SkipTest(f"样例集不存在：{DEFAULT_TOPICS_ROOT}")
        cls.topic = topics[-1]
        cls.result = analyze_topic(cls.topic, PARAMS)

    def test_every_cited_fact_is_anchored(self) -> None:
        self.assertEqual(self.result.self_check["anchor_success_rate"], 1.0)
        self.assertEqual(self.result.self_check["failed"], 0)
        self.assertEqual(self.result.self_check["dual_side"], 0)
        for item in self.result.questions:
            self.assertEqual(item["self_check"]["failed"], 0)

    def test_output_contract_fields(self) -> None:
        for item in self.result.questions:
            for field in OUTPUT_FIELDS:
                self.assertIn(field, item)
            self.assertTrue(item["conclusion"])
            self.assertTrue(item["supporting_facts"])
            cid = item["conclusion_id"]
            self.assertEqual(item["depends_on"], [f"{cid}.sub_1", f"{cid}.sub_2"])
            self.assertFalse(item["dag_problems"])

    def test_json_export_roundtrip(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            path = export_json(self.result, Path(tmp) / "topic.json", PARAMS)
            payload = json.loads(path.read_text(encoding="utf-8"))
            self.assertEqual(len(payload["questions"]), len(self.result.questions))
            self.assertEqual(payload["topic"], self.result.topic)

    def test_html_is_self_contained(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            path = render_html(self.result, Path(tmp) / "topic.html", PARAMS)
            text = path.read_text(encoding="utf-8")
            self.assertIn("<html", text.lower())
            for marker in ("http://", "https://cdn", "<script src"):
                self.assertNotIn(marker, text)
            fact = self.result.questions[0]["supporting_facts"][0]
            self.assertIn("char_start", text)
            self.assertIn(str(fact["char_start"]), text)

    def test_gold_matching_prefers_span_then_quote(self) -> None:
        gold = [{"fact_id": "f1", "doc_id": "doc_1", "char_start": 10, "char_end": 40, "quote": BODY[:30]}]
        same = {"doc_id": "doc_1", "char_start": 12, "char_end": 38, "quote": BODY[2:28]}
        self.assertEqual(match_gold(same, gold), {"f1"})
        other_doc = {"doc_id": "doc_9", "char_start": 0, "char_end": 10, "quote": "完全无关的短句"}
        self.assertEqual(match_gold(other_doc, gold), set())

    def test_acceptance_pipeline_is_deterministic(self) -> None:
        first = analyze_topic(self.topic, PARAMS)
        second = analyze_topic(self.topic, PARAMS)
        self.assertEqual(first.to_dict(), second.to_dict())

    def test_evaluate_all_reports_metrics(self) -> None:
        report = evaluate_all(DEFAULT_TOPICS_ROOT, PARAMS)
        overall = report["overall"]
        for key in (
            "evidence_precision",
            "evidence_recall",
            "anchor_success_rate",
            "conclusion_element_coverage",
            "conflict_identification_rate",
            "resolution_coverage",
        ):
            self.assertIn(key, overall)
        self.assertEqual(overall["anchor_success_rate"], 1.0)


class CliTests(unittest.TestCase):
    """CLI 落盘：``run.py`` 与 ``eval.py`` 的产物可被后续流程消费。"""

    def test_run_writes_json_and_index(self) -> None:
        import run

        topics = list_topics(DEFAULT_TOPICS_ROOT)
        if not topics:
            self.skipTest("样例集不存在")
        with tempfile.TemporaryDirectory() as tmp:
            code = run.main(
                ["--topic", topics[-1].name[:2], "--out", tmp, "--no-html", "--quiet"]
            )
            self.assertEqual(code, 0)
            index = json.loads((Path(tmp) / "index.json").read_text(encoding="utf-8"))
            self.assertEqual(len(index["topics"]), 1)
            self.assertTrue(Path(index["topics"][0]["json"]).exists())


if __name__ == "__main__":
    unittest.main()
