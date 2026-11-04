# -*- coding: utf-8 -*-
"""合成染色体切片图 fixture（纯标准库 + 自研 imageio）。

生成：
- slide_normal.bmp  : 小鼠正常核型 2n=40（20 对）
- slide_abnormal.bmp: 42 条（+2 三体）+ 1 断裂 + 1 缺失 + 1 环状
- ground_truth.json : 真实计数与异常标注（仅 eval.py/tests 可读）
"""
from __future__ import annotations

import json
import math
import random
from pathlib import Path

import sys
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import config
from src.imageio import Image, save_image

IMG_W, IMG_H = 480, 480
BG = (240, 235, 220)          # 背景（偏蓝紫染色底）
CHROMO = (60, 45, 90)         # 染色体深色
CEN = (30, 20, 60)            # 着丝粒更深

# 染色体长度分组：按组递减（模拟 1-22 + X/Y 长度梯度）
_LENGTHS = [int(x * 0.72) for x in
            [70, 68, 64, 62, 60, 58, 56, 54, 52, 50,
             48, 46, 44, 42, 40, 38, 36, 34, 32, 30]]


def _rot_point(cx, cy, x, y, ang):
    ca, sa = math.cos(ang), math.sin(ang)
    return cx + x * ca - y * sa, cy + x * sa + y * ca


def _fill_rect(img, cx, cy, w, h, ang, color):
    """画旋转矩形（染色体臂）。"""
    hw, hh = w / 2, h / 2
    for dx in range(-int(hw) - 2, int(hw) + 3):
        for dy in range(-int(hh) - 2, int(hh) + 3):
            if abs(dx) > hw + 1 or abs(dy) > hh + 1:
                continue
            px, py = _rot_point(cx, cy, dx, dy, ang)
            ix, iy = int(px + 0.5), int(py + 0.5)
            if 0 <= ix < img.width and 0 <= iy < img.height:
                img.set(ix, iy, color)


def draw_chromosome(img, cx, cy, length, width, angle, cen_ratio=0.4,
                    chromatid_gap=2, ring=False, fragment=False):
    """画一条实心染色体（整体连通，着丝粒略缩窄）。"""
    if ring:
        r = length / 2
        for t in range(0, 360, 5):
            a = math.radians(t)
            px = cx + r * math.cos(a)
            py = cy + r * math.sin(a)
            _fill_rect(img, px, py, width, width * 0.7, a, CHROMO)
        return

    # 主体：一条实心长条
    _fill_rect(img, cx, cy, length, width, angle, CHROMO)
    # 着丝粒缩窄（用背景色在两侧各切一个小三角近似）
    cen_w = width * 0.55
    _fill_rect(img, cx, cy, width * 0.25, cen_w, angle, CEN)

    if fragment:
        # 长臂末端断裂：覆盖一段
        long_off = length * (0.5 - cen_ratio)
        ccx, ccy = _rot_point(cx, cy, long_off * 0.55, 0, angle)
        _fill_rect(img, ccx, ccy, length * 0.10, width + 4, angle, BG)


def make_slide(n_chromosomes, anomalies, seed, fname):
    rng = random.Random(seed)
    img = Image(IMG_W, IMG_H, [BG] * (IMG_W * IMG_H))
    # 轻微染色不均背景（低通噪声）
    noise = bytearray()
    true_anno = []
    placed = []

    idx = 0
    for i in range(n_chromosomes):
        # 选择位置，避免过度重叠
        for _ in range(80):
            cx = rng.uniform(60, IMG_W - 60)
            cy = rng.uniform(60, IMG_H - 60)
            if all(math.hypot(cx - p[0], cy - p[1]) > 55 for p in placed):
                break
        placed.append((cx, cy))
        length = _LENGTHS[i % len(_LENGTHS)] + rng.uniform(-3, 3)
        width = rng.uniform(8, 12)
        angle = rng.uniform(0, math.pi)
        cen = rng.uniform(0.35, 0.5)

        kind = anomalies.get(i, "normal")
        is_ring = kind == "ring"
        is_frag = kind == "fragment"
        is_del = kind == "deletion"
        if is_del:
            length *= 0.55  # 缺失显著变短

        draw_chromosome(img, cx, cy, length, width, angle, cen_ratio=cen,
                        ring=is_ring, fragment=is_frag)
        true_anno.append({"instance_id": f"C-{i+1:04d}", "cx": round(cx, 1),
                          "cy": round(cy, 1), "length": round(length, 1),
                          "type": kind})

    save_image(img, Path(__file__).parent / fname)
    return true_anno


def main():
    fdir = Path(__file__).parent

    # 正常：40 条
    normal_anno = make_slide(40, {}, config.SEED, "slide_normal.bmp")

    # 异常：42 条 + 3 个结构异常
    abnormal = {5: "fragment", 12: "deletion", 23: "ring"}
    abn_anno = make_slide(42, abnormal, config.SEED + 1, "slide_abnormal.bmp")

    gt = {
        "note": "验收真值：仅 eval.py / tests 可读，推理链路禁止引用",
        "normal": {
            "slide": "slide_normal.bmp",
            "chromosome_count": 40,
            "expected": 40,
            "anomaly_count": 0,
            "instances": normal_anno,
        },
        "abnormal": {
            "slide": "slide_abnormal.bmp",
            "chromosome_count": 42,
            "expected": 40,
            "anomaly_count": 3,
            "anomaly_types": ["fragment", "deletion", "ring"],
            "instances": abn_anno,
        },
        "quality": {
            "normal_passed": True,
            "abnormal_passed": True,
        },
        "count_tolerance": 0.05,   # 计数相对误差 ≤5%
        "iou_threshold": 0.5,
    }
    (fdir / "ground_truth.json").write_text(json.dumps(gt, ensure_ascii=False, indent=2),
                                            encoding="utf-8")
    print(f"[build] 正常切片 40 条；异常切片 42 条（含 fragment/deletion/ring）")
    print(f"[build] ground_truth.json 已生成")


if __name__ == "__main__":
    main()
