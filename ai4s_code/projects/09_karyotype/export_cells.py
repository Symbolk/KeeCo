# -*- coding: utf-8 -*-
"""从 SDPC 里裁出和官方对照图同画幅的细胞图。

用法：
    python export_cells.py 切片.sdpc --out out/cells
    python export_cells.py 切片.sdpc --out out/cells --limit 20
"""
from __future__ import annotations

import argparse
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT))

from src.cellframe import cluster_boxes, draw_scale_bar, frame_window, read_mpp, to_example_scale  # noqa: E402
from src.hevc import decode_hevc  # noqa: E402
from src.imageio import write_rgb_png  # noqa: E402
from src.sdpc import Sdpc  # noqa: E402


def _components(rgb: bytes, width: int, height: int) -> list[tuple[int, int, int, int, int]]:
    import numpy as np
    image = np.frombuffer(rgb, dtype=np.uint8).reshape(height, width, 3)
    mask = (image.mean(axis=2) < 188).astype(np.uint8)
    try:
        import cv2
        kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (9, 9))
        mask = cv2.dilate(mask, kernel)
        count, _labels, stats, _centroids = cv2.connectedComponentsWithStats(mask, connectivity=8)
    except ImportError:
        return []
    boxes = []
    for index in range(1, count):
        x, y, box_w, box_h, area = (int(value) for value in stats[index])
        if area < 24:
            continue
        boxes.append((x, y, x + box_w, y + box_h, area))
    return boxes


def _prefixes(lengths: tuple[int, ...]) -> list[int]:
    prefix = [0]
    total = 0
    for size in lengths:
        total += size
        prefix.append(total)
    return prefix


def _read_tile(slide, layer, index, lengths, prefix, cache, order):
    if index in cache:
        return cache[index]
    slide._fh.seek(layer.payload_offset + prefix[index])
    image = decode_hevc(slide._fh.read(lengths[index]))
    cache[index] = image
    order.append(index)
    if len(order) > 64:
        cache.pop(order.pop(0), None)
    return image


def _crop(slide, layer, lengths, prefix, window, cache, order):
    import numpy as np
    left, top, right, bottom = window
    tile = slide.tile
    canvas = np.full((bottom - top, right - left, 3), 245, dtype=np.uint8)
    for row in range(top // tile, (bottom - 1) // tile + 1):
        for col in range(left // tile, (right - 1) // tile + 1):
            if col < 0 or row < 0 or col >= layer.cols or row >= layer.rows:
                continue
            width, height, rgb = _read_tile(slide, layer, row * layer.cols + col, lengths, prefix, cache, order)
            patch = np.frombuffer(rgb, dtype=np.uint8).reshape(height, width, 3)
            src_x0 = max(left, col * tile) - col * tile
            src_y0 = max(top, row * tile) - row * tile
            src_x1 = min(right, (col + 1) * tile) - col * tile
            src_y1 = min(bottom, (row + 1) * tile) - row * tile
            dst_x = col * tile + src_x0 - left
            dst_y = row * tile + src_y0 - top
            canvas[dst_y:dst_y + src_y1 - src_y0, dst_x:dst_x + src_x1 - src_x0] = patch[src_y0:src_y1, src_x0:src_x1]
    return canvas.tobytes(), right - left, bottom - top


def export_cells(path, out_dir, scan_level=3, limit=0, row_start=0, row_end=None):
    out = Path(out_dir)
    out.mkdir(parents=True, exist_ok=True)
    saved = []
    with Sdpc(path) as slide:
        slide._fh.seek(0)
        mpp = read_mpp(slide._fh.read(8000))
        scan = next(item for item in slide.layers if item.level == scan_level)
        full = next(item for item in slide.layers if item.level == 1)
        scale = 2 ** (scan.level - 1)
        lengths = slide.lengths(scan)
        offset = scan.payload_offset
        rects = []
        last_row = scan.rows if row_end is None else min(scan.rows, row_end)
        for index, size in enumerate(lengths):
            row, col = divmod(index, scan.cols)
            slide._fh.seek(offset)
            blob = slide._fh.read(size)
            offset += size
            if row < row_start or row >= last_row:
                continue
            width, height, rgb = decode_hevc(blob)
            for x0, y0, x1, y1, area in _components(rgb, width, height):
                rects.append((
                    (col * slide.tile + x0) * scale,
                    (row * slide.tile + y0) * scale,
                    (col * slide.tile + x1) * scale,
                    (row * slide.tile + y1) * scale,
                    area * scale * scale,
                ))
            if index % 400 == 0:
                print(f"[scan] {index + 1}/{scan.count} pieces={len(rects)}", flush=True)
        chosen = {}
        tile_span = slide.tile * scale
        for box in cluster_boxes(rects, int(12 / mpp)):
            window = frame_window(box, slide.width, slide.height, mpp)
            if window is None:
                continue
            key = ((box[0] + box[2]) // 2 // tile_span, (box[1] + box[3]) // 2 // tile_span)
            area = box[4]
            previous = chosen.get(key)
            if previous is None or area > previous[0]:
                chosen[key] = (area, window)
        windows = [item[1] for item in chosen.values()]
        windows.sort()
        print(f"[groups] pieces={len(rects)} frames={len(windows)} mpp={mpp:.4f}", flush=True)
        if limit > 0 and len(windows) > limit:
            step = len(windows) / limit
            windows = [windows[int(index * step)] for index in range(limit)]
        full_lengths = slide.lengths(full)
        prefix = _prefixes(full_lengths)
        cache = {}
        order = []
        for number, window in enumerate(windows, start=1):
            rgb, width, height = _crop(slide, full, full_lengths, prefix, window, cache, order)
            scaled, out_w, out_h = to_example_scale(rgb, width, height, mpp)
            framed = bytearray(scaled)
            draw_scale_bar(framed, out_w, out_h)
            target = out / f"cell_{number:05d}.png"
            write_rgb_png(target, out_w, out_h, bytes(framed))
            saved.append(str(target))
            print(f"[cell] {number}/{len(windows)} {target.name} {out_w}x{out_h}", flush=True)
    print(f"[export] cells={len(saved)} dir={out}", flush=True)
    return {"count": len(saved), "dir": str(out)}


def main() -> int:
    parser = argparse.ArgumentParser(description="按对照图的画幅裁出细胞图")
    parser.add_argument("sdpc")
    parser.add_argument("--out", default="out/cells")
    parser.add_argument("--level", type=int, default=3)
    parser.add_argument("--limit", type=int, default=0)
    parser.add_argument("--row-start", type=int, default=0)
    parser.add_argument("--row-end", type=int, default=0)
    args = parser.parse_args()
    export_cells(args.sdpc, args.out, scan_level=args.level, limit=args.limit,
                 row_start=args.row_start, row_end=args.row_end or None)
    return 0


if __name__ == "__main__":
    sys.exit(main())
