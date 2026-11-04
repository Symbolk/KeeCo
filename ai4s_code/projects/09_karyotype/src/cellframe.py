# -*- coding: utf-8 -*-
"""把染色团裁成和官方对照图一样的画幅。

对照图把一团细胞放在画面中间，左下角有一根 20 µm 标尺，标尺在图上长 192 像素。
"""
from __future__ import annotations

import struct

BAR_UM = 20.0
BAR_PX = 192
DISPLAY_MPP = BAR_UM / BAR_PX
_FONT = {
    "2": ("###", "  #", "###", "#  ", "###"),
    "0": ("###", "# #", "# #", "# #", "###"),
    "u": ("# #", "# #", "# #", "# #", "###"),
    "m": ("# #", "###", "###", "# #", "# #"),
    "µ": ("# #", "# #", "# #", "## ", "#  "),
}


def read_mpp(header: bytes, default: float = 0.23) -> float:
    """头部里接近 40 倍物镜的像素尺寸，单位是微米/像素。"""
    found = []
    for offset in range(0, max(0, len(header) - 4)):
        value = struct.unpack_from("<f", header, offset)[0]
        if 0.18 <= value <= 0.30:
            found.append(value)
    if not found:
        return default
    return min(found, key=lambda item: abs(item - default))


def cluster_boxes(rects: list[tuple[int, int, int, int, int]], gap: int) -> list[tuple[int, int, int, int, int]]:
    """把相距不超过 gap 像素的框并成一团。返回 (x0, y0, x1, y1, area)。"""
    count = len(rects)
    if count == 0:
        return []
    parent = list(range(count))

    def find(index: int) -> int:
        while parent[index] != index:
            parent[index] = parent[parent[index]]
            index = parent[index]
        return index

    cell = max(int(gap), 1)
    buckets: dict[tuple[int, int], list[int]] = {}
    for index, (x0, y0, x1, y1, _area) in enumerate(rects):
        for gy in range(y0 // cell, y1 // cell + 1):
            for gx in range(x0 // cell, x1 // cell + 1):
                buckets.setdefault((gx, gy), []).append(index)

    def close(left: int, right: int) -> bool:
        ax0, ay0, ax1, ay1, _area = rects[left]
        bx0, by0, bx1, by1, _other = rects[right]
        apart_x = max(0, bx0 - ax1, ax0 - bx1)
        apart_y = max(0, by0 - ay1, ay0 - by1)
        return apart_x <= gap and apart_y <= gap

    for ids in buckets.values():
        for i in range(len(ids)):
            for j in range(i + 1, len(ids)):
                if close(ids[i], ids[j]):
                    ra, rb = find(ids[i]), find(ids[j])
                    if ra != rb:
                        parent[rb] = ra
    groups: dict[int, list[int]] = {}
    for index in range(count):
        root = find(index)
        x0, y0, x1, y1, area = rects[index]
        box = groups.get(root)
        if box is None:
            groups[root] = [x0, y0, x1, y1, area]
        else:
            box[0] = min(box[0], x0)
            box[1] = min(box[1], y0)
            box[2] = max(box[2], x1)
            box[3] = max(box[3], y1)
            box[4] += area
    return [tuple(item) for item in groups.values()]


def frame_window(box: tuple[int, int, int, int, int], slide_w: int, slide_h: int, mpp: float,
                 margin_um: float = 6.0, min_um: tuple[float, float] = (54.0, 40.0)) -> tuple[int, int, int, int] | None:
    """这一团在全分辨率上的取景窗口。成片组织或碎屑返回 None。"""
    x0, y0, x1, y1, _area = box
    width_um = (x1 - x0) * mpp
    height_um = (y1 - y0) * mpp
    if not (16 <= max(width_um, height_um) <= 75):
        return None
    if min(width_um, height_um) < 12:
        return None
    cx = (x0 + x1) / 2 * mpp
    cy = (y0 + y1) / 2 * mpp
    frame_w = max(width_um + margin_um * 2, min_um[0])
    frame_h = max(height_um + margin_um * 2, min_um[1])
    left = max(0, int((cx - frame_w / 2) / mpp))
    top = max(0, int((cy - frame_h / 2) / mpp))
    right = min(slide_w, int((cx + frame_w / 2) / mpp))
    bottom = min(slide_h, int((cy + frame_h / 2) / mpp))
    if right - left < 16 or bottom - top < 16:
        return None
    return left, top, right, bottom


def to_example_scale(rgb: bytes, width: int, height: int, mpp: float) -> tuple[bytes, int, int]:
    """缩放到和对照图相同的微米比例。"""
    import numpy as np
    scale = mpp / DISPLAY_MPP
    out_w = max(1, int(round(width * scale)))
    out_h = max(1, int(round(height * scale)))
    src = np.frombuffer(rgb, dtype=np.uint8).reshape(height, width, 3).astype(np.float32)
    ys = (np.arange(out_h) + 0.5) * height / out_h - 0.5
    xs = (np.arange(out_w) + 0.5) * width / out_w - 0.5
    y0 = np.clip(np.floor(ys).astype(np.int32), 0, height - 1)
    x0 = np.clip(np.floor(xs).astype(np.int32), 0, width - 1)
    y1 = np.clip(y0 + 1, 0, height - 1)
    x1 = np.clip(x0 + 1, 0, width - 1)
    wy = (ys - y0).astype(np.float32)[:, None, None]
    wx = (xs - x0).astype(np.float32)[None, :, None]
    top = src[y0][:, x0] * (1 - wx) + src[y0][:, x1] * wx
    bottom = src[y1][:, x0] * (1 - wx) + src[y1][:, x1] * wx
    mixed = top * (1 - wy) + bottom * wy
    return np.clip(mixed, 0, 255).astype(np.uint8).tobytes(), out_w, out_h


def draw_scale_bar(rgb: bytearray, width: int, height: int, origin_x: int = 20) -> None:
    """左下角画 20 µm 标尺，长度与对照图一致。"""
    bar_y = height - 21
    if bar_y < 16 or origin_x + BAR_PX >= width:
        return
    for y in range(bar_y, min(height, bar_y + 3)):
        for x in range(origin_x, origin_x + BAR_PX):
            _set(rgb, width, x, y, (0, 0, 0))
    for x in (origin_x, origin_x + BAR_PX - 1):
        for y in range(bar_y - 4, bar_y + 7):
            if 0 <= y < height:
                _set(rgb, width, x, y, (0, 0, 0))
    label = "20µm"
    text_w = len(label) * 6 - 1
    text_x = origin_x + (BAR_PX - text_w) // 2
    text_y = bar_y - 12
    for char in label:
        for row, line in enumerate(_FONT[char]):
            for col, bit in enumerate(line):
                if bit == "#":
                    _set(rgb, width, text_x + col, text_y + row * 2, (0, 0, 0))
                    _set(rgb, width, text_x + col, text_y + row * 2 + 1, (0, 0, 0))
        text_x += 6


def _set(rgb: bytearray, width: int, x: int, y: int, color: tuple[int, int, int]) -> None:
    if x < 0 or y < 0:
        return
    pos = (y * width + x) * 3
    if pos + 2 >= len(rgb):
        return
    rgb[pos:pos + 3] = bytes(color)
