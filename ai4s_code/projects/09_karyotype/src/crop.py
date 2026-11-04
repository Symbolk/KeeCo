# -*- coding: utf-8 -*-
"""F-05 单条染色体裁剪与方向归一。

- 按 bbox 外扩 10% 裁剪
- 以长轴方向归一（旋转至垂直）
- 统一尺寸 128×128
"""
from __future__ import annotations

import math

from .imageio import Image
from .segment import Instance, _idx_to_xy


def crop_instance(img: Image, inst: Instance, pad_ratio: float = 0.10,
                  size: int = 128) -> Image:
    """裁剪单条染色体并方向归一到 size×size。"""
    x0, y0, x1, y1 = inst.bbox
    w, h = x1 - x0 + 1, y1 - y0 + 1
    pad = int(max(w, h) * pad_ratio)
    cx0 = max(0, x0 - pad)
    cy0 = max(0, y0 - pad)
    cx1 = min(img.width, x1 + 1 + pad)
    cy1 = min(img.height, y1 + 1 + pad)
    cw, ch = cx1 - cx0, cy1 - cy0

    # 方向归一：将长轴旋转到垂直
    angle = inst.angle
    target = math.pi / 2  # 垂直
    rot = target - angle
    ca, sa = math.cos(rot), math.sin(rot)

    out = Image(size, size, [(240, 235, 220)] * (size * size))
    ccx, ccy = cw / 2, ch / 2
    ocx, ocy = size / 2, size / 2
    for y in range(ch):
        for x in range(cw):
            src_x = int(cx0 + x)
            src_y = int(cy0 + y)
            if 0 <= src_x < img.width and 0 <= src_y < img.height:
                # 旋转
                dx, dy = x - ccx, y - ccy
                rx = dx * ca - dy * sa + ocx
                ry = dx * sa + dy * ca + ocy
                ix, iy = int(rx + 0.5), int(ry + 0.5)
                if 0 <= ix < size and 0 <= iy < size:
                    out.set(ix, iy, img.at(src_x, src_y))
    return out


def crop_all(img: Image, instances: list[Instance], out_dir,
             pad_ratio: float = 0.10, size: int = 128) -> list[str]:
    """批量裁剪，返回保存的路径列表。"""
    from pathlib import Path
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    paths = []
    for inst in instances:
        crop = crop_instance(img, inst, pad_ratio, size)
        p = out_dir / f"{inst.instance_id}.png"
        from .imageio import save_image
        save_image(crop, p)
        paths.append(str(p))
    return paths
