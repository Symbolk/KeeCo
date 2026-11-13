"""Pinned upstream rendering only; narration and timed subtitles come from the host."""
import contextlib
import json
import socket
import sys
from pathlib import Path


def main():
    request = json.loads(sys.stdin.readline(100000))
    # Keep the class contract: ssl imports SSLSocket(socket.socket).
    class OfflineSocket(socket.socket):
        def __init__(self, *args, **kwargs):
            raise OSError("video_worker_direct_network_denied")
    socket.socket = OfflineSocket
    from PIL import Image
    for name in request["image_paths"]:
        with Image.open(name) as image:
            if image.format not in {"JPEG", "PNG", "WEBP"} or image.width * image.height > 50_000_000:
                raise ValueError("invalid_video_source_image")
            image.verify()
    # Upstream prints progress; keep stdout as a single bounded result frame.
    with contextlib.redirect_stdout(sys.stderr):
        from creater.toutiao import make_toutiao_video
        result = make_toutiao_video(**request)
    if Path(result["filename"]).name != result["filename"]:
        raise ValueError("invalid_video_output")
    print(json.dumps(result, ensure_ascii=False), flush=True)


if __name__ == "__main__":
    main()
