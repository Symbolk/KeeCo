"""Execute the patched upstream entry with codec stubs, never real media acceptance."""
import ast
import json
import math
import os
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock


ROOT = Path(__file__).resolve().parents[3] / 'packages/plugins/src/modules/knowledge-subscription'


class UpstreamPatchTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        checkout = os.environ.get("VIDEO_AGENT_CHECKOUT")
        if not checkout:
            raise unittest.SkipTest("Pass an explicit pinned VIDEO_AGENT_CHECKOUT to verify the patch")
        expected = json.loads((ROOT / "upstream.lock.json").read_text())["video"]["commit"]
        commit = subprocess.check_output(["git", "-C", checkout, "rev-parse", "HEAD"], text=True).strip()
        if commit != expected:
            raise AssertionError("Video checkout does not match upstream.lock.json")
        source = subprocess.check_output([
            "git", "-C", checkout, "show", "HEAD:app/creater/toutiao.py",
        ])
        with tempfile.TemporaryDirectory() as directory:
            target = Path(directory) / "app/creater/toutiao.py"
            target.parent.mkdir(parents=True)
            target.write_bytes(source)
            subprocess.run(["git", "apply", str(ROOT / "patches/video-host-media.patch")],
                           cwd=directory, check=True, capture_output=True)
            tree = ast.parse(target.read_text())
        function = next(node for node in tree.body if isinstance(node, ast.FunctionDef)
                        and node.name == "make_toutiao_video")
        cls.entry_code = compile(ast.Module(body=[function], type_ignores=[]),
                                 "pinned-video-host-entry", "exec")

    def namespace(self, root):
        def app_path(*parts):
            return str(root.joinpath(*parts))

        def concat(work, name, stem, cover_text, *args, **kwargs):
            self.assertEqual(cover_text, None)
            output = root / "static/videos" / f"{stem}.mp4"
            output.parent.mkdir(parents=True, exist_ok=True)
            output.write_bytes(b"codec-contract-only")
            return 0

        forbidden = Mock(side_effect=AssertionError("unexpected app-owned provider"))
        namespace = {
            "os": os, "Path": Path, "shutil": shutil, "math": math,
            "app_path": app_path,
            "_copy_images": lambda *a: ["picture.png"],
            "_synthesize_voice": forbidden, "request_subtitle": forbidden,
            "_normalize_title_tags": forbidden, "_generate_cover_text": forbidden,
            "get_video_duration_ffmpeg": lambda *a: 1.0,
            "_build_picture_clips": lambda *a, **k: [],
            "make_file_list": lambda *a: None, "concat": concat,
        }
        exec(self.entry_code, namespace)
        return namespace, forbidden

    def test_host_media_bypasses_all_original_model_speech_and_cover_calls(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            voice, captions = root / "voice.mp3", root / "captions.srt"
            voice.write_bytes(b"audio-contract")
            captions.write_text("1\n00:00:00,000 --> 00:00:01,000\nfixture\n")
            namespace, forbidden = self.namespace(root)
            result = namespace["make_toutiao_video"](
                "fixture", ["image.png"], "正文",
                prepared_media={"audio_path": str(voice), "subtitle_path": str(captions),
                                "title": "宿主标题", "tags": ["科技"]},
            )
            self.assertEqual(result["title"], "宿主标题")
            self.assertEqual(result["tags"], ["科技"])
            self.assertEqual(result["cover_name"], "")
            self.assertEqual((root / "temp/fixture/test.mp3").read_bytes(), b"audio-contract")
            forbidden.assert_not_called()

    def test_missing_host_media_never_uses_original_provider_as_fallback(self):
        with tempfile.TemporaryDirectory() as directory:
            namespace, forbidden = self.namespace(Path(directory))
            with self.assertRaises(FileNotFoundError):
                namespace["make_toutiao_video"](
                    "fixture", ["image.png"], "正文",
                    prepared_media={"audio_path": str(Path(directory) / "missing.mp3"),
                                    "subtitle_path": str(Path(directory) / "missing.srt"),
                                    "title": "标题", "tags": []},
                )
            forbidden.assert_not_called()

    def test_original_entry_still_requests_its_original_providers(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            namespace, _ = self.namespace(root)

            def synthesize(work, *args):
                (Path(work) / "test.mp3").write_bytes(b"legacy-audio")

            def align(audio, work, *args, **kwargs):
                (Path(work) / "test.srt").write_text("legacy-subtitles")

            namespace.update({
                "_synthesize_voice": Mock(side_effect=synthesize),
                "request_subtitle": Mock(side_effect=align),
                "_normalize_title_tags": Mock(return_value=("原始标题", [])),
                "_generate_cover_text": Mock(return_value=None),
            })
            result = namespace["make_toutiao_video"]("fixture", ["image.png"], "正文")
            self.assertEqual(result["title"], "原始标题")
            for name in ("_synthesize_voice", "request_subtitle", "_normalize_title_tags",
                         "_generate_cover_text"):
                namespace[name].assert_called_once()
