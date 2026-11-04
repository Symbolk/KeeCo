# -*- coding: utf-8 -*-
"""从官方 .sdpc 切片导出可在点化里标注的图片。

用法：
    python export_sdpc.py 切片.sdpc --out out/sdpc
    python export_sdpc.py 切片.sdpc --out out/sdpc --tiles 48 --level 1

第 1 层是全分辨率。默认导出玻片预览、一张能看清布局的总览，
以及全分辨率里细节最多的 48 张 672×672 瓦片。
"""
from __future__ import annotations

import argparse
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT))

from src.sdpc import export_sdpc  # noqa: E402


def main() -> int:
    ap = argparse.ArgumentParser(description="解析 SDPC 并导出 PNG/JPEG")
    ap.add_argument("sdpc", help="官方 .sdpc 切片")
    ap.add_argument("--out", default="out/sdpc", help="输出目录")
    ap.add_argument("--level", type=int, default=1, help="导出瓦片的层级，1 为全分辨率")
    ap.add_argument("--tiles", type=int, default=48, help="导出的细节瓦片数量，0 表示该大小以上的全部")
    ap.add_argument("--min-bytes", type=int, default=8000, help="忽略小于该字节数的瓦片")
    ap.add_argument("--overview-edge", type=int, default=4096, help="总览长边上限（像素）")
    args = ap.parse_args()
    export_sdpc(args.sdpc, args.out, tile_level=args.level, tiles=args.tiles,
                min_bytes=args.min_bytes, overview_edge=args.overview_edge)
    return 0


if __name__ == "__main__":
    sys.exit(main())
