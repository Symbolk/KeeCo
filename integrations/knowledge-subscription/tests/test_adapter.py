"""Protocol/adapter tests only. No real models, speech or encoder are simulated as acceptance."""
import json
import tempfile
import unittest
from datetime import datetime
from pathlib import Path
from unittest.mock import patch

from knowledge_subscription.adapter import (
    Artifact, Brief, CapabilityUnavailable, FetchResult, HostWeb,
    generate_brief, generate_video, upstream_renderer,
)
from tech_news.web import Source, ZONE

NOW = datetime(2026, 11, 11, 8, tzinfo=ZONE)
URL = "https://example.org/articles/1"
SOURCE = Source("示例", "https://example.org/", r"/articles/\d+")
PAGE = ('<meta property="article:published_time" content="2026-11-11T07:00:00+08:00">'
        '<h1>智能体工具</h1><article><p>' + '有来源的正文。' * 40 + '</p></article>').encode()
WORK_ID = "019a7000-0000-7000-8000-000000000001"


def call(name, arguments):
    return {"tool_calls": [{"id": name, "type": "function", "function": {
        "name": name, "arguments": json.dumps(arguments),
    }}]}


class ContractHost:
    """Deterministic test authority with in-memory artifacts, not a host implementation."""
    def __init__(self):
        self.denied = set()
        self.calls = []
        self.model_options = []
        self.artifacts = {}
        self.answers = [
            call("web_search", {"query": "智能体"}),
            call("web_fetch", {"url": URL}),
            {"content": json.dumps({"title": "简报", "items": [
                {"title": "工具更新", "text": "有出处的简报。", "sources": ["S1"]},
            ]})},
        ]

    def require(self, *capabilities):
        if self.denied.intersection(capabilities):
            raise CapabilityUnavailable("宿主能力不可用或已撤销")

    def fetch_public(self, url, **policy):
        self.calls.append(("fetch", policy))
        self.assert_policy(policy)
        body = PAGE if url == URL else b'<a href="/articles/1">Agent</a>'
        return FetchResult(url, "text/html", "utf-8", body)

    def assert_policy(self, policy):
        assert policy["robots"] is True
        assert policy["hosts"] == {"example.org"}

    def chat(self, messages, max_tokens, **options):
        self.calls.append(("model", max_tokens))
        self.model_options.append(options)
        return self.answers.pop(0)

    def put_artifact(self, name, mime, data):
        reference = Artifact(f"019a7000-0000-7000-8000-{len(self.artifacts) + 1:012d}", mime)
        self.artifacts[reference.id] = data
        return reference

    def read_artifact(self, artifact, *, limit):
        return self.artifacts[artifact.id]

    def synthesize(self, text):
        self.calls.append(("speech", text))
        return self.put_artifact("audio.mp3", "audio/mpeg", b"protocol-audio")

    def align_subtitles(self, audio, text):
        self.calls.append(("align", audio.id))
        return self.put_artifact("subtitles.srt", "application/x-subrip",
                                 b"1\n00:00:00,000 --> 00:00:01,000\nfixture\n")


class AdapterTests(unittest.TestCase):
    def test_search_results_are_interleaved_across_sources(self):
        host = ContractHost()
        grouped = [
            {"url": "https://a.example/1", "title": "A1", "source": "A"},
            {"url": "https://a.example/2", "title": "A2", "source": "A"},
            {"url": "https://b.example/1", "title": "B1", "source": "B"},
            {"url": "https://b.example/2", "title": "B2", "source": "B"},
        ]
        with patch("tech_news.web.Web.search", return_value=grouped):
            results = HostWeb(host, [], 3, 3, NOW).search("智能体")
        self.assertEqual([item["title"] for item in results], ["A1", "B1", "A2", "B2"])

    def test_text_checkpoint_survives_later_image_failure(self):
        host = ContractHost()
        stages = []
        host.progress = lambda stage, message: stages.append(stage)
        with patch('knowledge_subscription.adapter.save_images', side_effect=OSError('image service unavailable')):
            with self.assertRaises(OSError):
                generate_brief(host, [SOURCE], '简报', now=NOW)
        self.assertEqual(len(host.artifacts), 1)
        checkpoint = next(iter(host.artifacts.values())).decode()
        self.assertIn('部分结果', checkpoint)
        self.assertIn(URL, checkpoint)
        self.assertIn('images', stages)

    def test_original_search_fetch_and_citations_use_only_host_ports(self):
        host = ContractHost()
        with patch("tech_news.agent.json_request", side_effect=AssertionError("direct model")), \
             patch("tech_news.web.json_request", side_effect=AssertionError("direct search")), \
             patch("tech_news.web.PublicConnection", side_effect=AssertionError("direct fetch")), \
             patch.dict("os.environ", {"BRAVE_SEARCH_API_KEY": "fixture-must-not-be-used"}):
            result = generate_brief(host, [SOURCE], "生成简报", now=NOW)
        evidence = json.loads(host.artifacts[result.evidence.id])
        self.assertEqual(evidence["report"]["items"][0]["sources"], ["S1"])
        self.assertEqual(evidence["articles"][0]["url"], URL)
        self.assertIn(URL, host.artifacts[result.markdown.id].decode())
        self.assertEqual([kind for kind, _ in host.calls],
                         ["model", "fetch", "model", "fetch", "model"])

    def test_final_report_round_does_not_expose_tools_to_provider(self):
        host = ContractHost()
        host.answers.insert(2, call("web_fetch", {"url": URL}))
        generate_brief(host, [SOURCE], "生成简报", now=NOW)
        self.assertEqual(len(host.model_options), 4)
        self.assertIn("tools", host.model_options[0])
        self.assertIn("tools", host.model_options[1])
        self.assertIn("tools", host.model_options[2])
        self.assertNotIn("tools", host.model_options[3])
        self.assertNotIn("tool_choice", host.model_options[3])

    def test_missing_host_capability_fails_before_any_effect(self):
        host = ContractHost()
        host.denied.add("model.chat")
        with self.assertRaises(CapabilityUnavailable):
            generate_brief(host, [SOURCE], "简报", now=NOW)
        self.assertEqual(host.calls, [])
        self.assertEqual(host.artifacts, {})

    def test_model_revocation_is_checked_between_rounds(self):
        host = ContractHost()
        original = host.chat

        def revoke(*args, **kwargs):
            result = original(*args, **kwargs)
            host.denied.add("model.chat")
            return result

        host.chat = revoke
        with self.assertRaises(CapabilityUnavailable):
            generate_brief(host, [SOURCE], "简报", now=NOW)
        self.assertEqual(sum(kind == "model" for kind, _ in host.calls), 1)
        self.assertEqual(host.artifacts, {})

    def test_invalid_citations_do_not_produce_a_deliverable(self):
        host = ContractHost()
        host.answers[-1]["content"] = host.answers[-1]["content"].replace("S1", "S99")
        with self.assertRaisesRegex(ValueError, "有效来源"):
            generate_brief(host, [SOURCE], "简报", now=NOW)
        self.assertEqual(host.artifacts, {})

    def test_out_of_scope_host_response_is_rejected(self):
        host = ContractHost()
        host.fetch_public = lambda *a, **k: FetchResult(
            "https://other.example.org/", "text/html", "utf-8", PAGE)
        with self.assertRaisesRegex(ValueError, "超出订阅域名"):
            HostWeb(host, [SOURCE], 1, 3, NOW).fetch(URL)

    def test_video_uses_host_media_and_preserves_evidence(self):
        host = ContractHost()
        brief = generate_brief(host, [SOURCE], "简报", now=NOW)
        image = host.put_artifact("image.png", "image/png", b"protocol-image")
        invocations = []

        def renderer(**arguments):
            invocations.append(arguments)
            self.assertEqual(Path(arguments["prepared_media"]["audio_path"]).read_bytes(),
                             b"protocol-audio")
            self.assertEqual(arguments["prepared_media"]["title"], "简报")
            self.assertNotIn("username", arguments)
            return {"video_bytes": b"protocol-video"}

        with tempfile.TemporaryDirectory() as directory:
            video = generate_video(host, brief, [image], work_id=WORK_ID,
                                   workspace=Path(directory), renderer=renderer)
        self.assertEqual(video.evidence, brief.evidence)
        self.assertEqual(host.artifacts[video.media.id], b"protocol-video")
        self.assertEqual(len(invocations), 1)

    def test_unavailable_speech_does_not_fallback_to_video_provider(self):
        host = ContractHost()
        brief = generate_brief(host, [SOURCE], "简报", now=NOW)
        image = host.put_artifact("image.png", "image/png", b"fixture")
        host.denied.add("speech.synthesize")
        with tempfile.TemporaryDirectory() as directory, self.assertRaises(CapabilityUnavailable):
            generate_video(host, brief, [image], work_id=WORK_ID,
                           workspace=Path(directory), renderer=lambda **k: self.fail("fallback"))
        self.assertFalse(any(kind == "speech" for kind, _ in host.calls))

    def test_renderer_failure_is_not_retried(self):
        host = ContractHost()
        brief = generate_brief(host, [SOURCE], "简报", now=NOW)
        image = host.put_artifact("image.png", "image/png", b"fixture")
        calls = []

        def renderer(**arguments):
            calls.append(arguments)
            raise RuntimeError("worker disconnected; effect unknown")

        with tempfile.TemporaryDirectory() as directory, self.assertRaisesRegex(RuntimeError, "unknown"):
            generate_video(host, brief, [image], work_id=WORK_ID,
                           workspace=Path(directory), renderer=renderer)
        self.assertEqual(len(calls), 1)

    def test_kernel_cannot_return_an_external_output_path(self):
        with tempfile.TemporaryDirectory() as directory:
            render_video = upstream_renderer(lambda **k: {"filename": "../outside.mp4"},
                                             Path(directory))
            with self.assertRaisesRegex(ValueError, "无效的成片文件名"):
                render_video()


if __name__ == "__main__":
    unittest.main()
