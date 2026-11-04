# -*- coding: utf-8 -*-
"""F-09 结果渲染：叠加轮廓/编号/异常标记，导出 PNG。

纯标准库实现：轮廓描边、3×5 数字字体、异常红色框。
"""
from __future__ import annotations

from .imageio import Image, save_image

# 3×5 数字字体（1=前景像素）
_DIGITS = {
    '0': ["111", "101", "101", "101", "111"],
    '1': ["010", "110", "010", "010", "111"],
    '2': ["111", "001", "111", "100", "111"],
    '3': ["111", "001", "111", "001", "111"],
    '4': ["101", "101", "111", "001", "001"],
    '5': ["111", "100", "111", "001", "111"],
    '6': ["111", "100", "111", "101", "111"],
    '7': ["111", "001", "010", "010", "010"],
    '8': ["111", "101", "111", "101", "111"],
    '9': ["111", "101", "111", "001", "111"],
}
_ANOMALY_COLORS = {"fragment": (255, 140, 0), "deletion": (255, 0, 255),
                   "ring": (0, 255, 255), "dicentric": (255, 255, 0),
                   "suspicious": (255, 165, 0)}


def _draw_digit(img, x, y, ch, color, scale=2):
    pat = _DIGITS.get(ch, _DIGITS['0'])
    for dy, row in enumerate(pat):
        for dx, c in enumerate(row):
            if c == '1':
                for sy in range(scale):
                    for sx in range(scale):
                        ix, iy = x + dx * scale + sx, y + dy * scale + sy
                        if 0 <= ix < img.width and 0 <= iy < img.height:
                            img.set(ix, iy, color)


def _draw_number(img, x, y, num, color, scale=2):
    s = str(num)
    cx = x
    for ch in s:
        _draw_digit(img, cx, y, ch, color, scale)
        cx += 4 * scale


def _contour_pixels(inst, w):
    """返回边界像素坐标集合。"""
    pset = set(inst.pixels)
    out = set()
    for idx in inst.pixels:
        x, y = idx % w, idx // w
        for nx, ny in ((x + 1, y), (x - 1, y), (x, y + 1), (x, y - 1)):
            if (ny * w + nx) not in pset:
                out.add(idx)
                break
    return out


def render_overlay(img: Image, instances, anomaly_map: dict, out_path) -> str:
    """在原图上叠加轮廓（绿=正常，红=异常）+ 编号 + 异常框。"""
    canvas = Image(img.width, img.height, list(img.pixels))
    w = img.width
    anom_by_id = {r["instance_id"]: r for r in anomaly_map.get("per_instance", [])}

    for inst in instances:
        ar = anom_by_id.get(inst.instance_id, {})
        is_abn = ar.get("flag", False)
        color = (255, 0, 0) if is_abn else (0, 200, 0)
        # 轮廓
        for idx in _contour_pixels(inst, w):
            x, y = idx % w, idx // w
            canvas.set(x, y, color)
        # 编号（取 instance_id 末位数字简化）
        num = int(inst.instance_id.split('-')[1]) % 100
        cx, cy = int(inst.centroid[0]), int(inst.centroid[1])
        _draw_number(canvas, cx - 3, cy - 6, num, color, scale=1)
        # 异常框
        if is_abn:
            x0, y0, x1, y1 = inst.bbox
            for x in range(x0, x1 + 1):
                if y0 >= 0:
                    canvas.set(x, y0, (255, 0, 0))
                if y1 < img.height:
                    canvas.set(x, y1, (255, 0, 0))
            for y in range(y0, y1 + 1):
                if x0 >= 0:
                    canvas.set(x0, y, (255, 0, 0))
                if x1 < img.width:
                    canvas.set(x1, y, (255, 0, 0))

    save_image(canvas, out_path)
    return str(out_path)


def anomaly_legend() -> list[dict]:
    return [{"type": t, "color": c} for t, c in _ANOMALY_COLORS.items()]
