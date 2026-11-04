# -*- coding: utf-8 -*-
"""冒烟测试：覆盖 F-01~F-12 核心路径，≥12 项断言。"""
from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

import config  # noqa: E402
from src.anomaly import detect_anomalies  # noqa: E402
from src.batch import process_directory  # noqa: E402
from src.count import count_summary  # noqa: E402
from src.imageio import Image, load_image, save_image, write_rgb_png  # noqa: E402
from src.karyotype import group_and_pair  # noqa: E402
from src.pipeline import analyze_slide  # noqa: E402
from src.preprocess import binary_mask, otsu_threshold, quality_score, to_grayscale  # noqa: E402
from src.review import record_review  # noqa: E402
from src.segment import detect_instances  # noqa: E402
from src.train_pipeline import split_by_slide  # noqa: E402

PASS = 0
FAIL = 0


def check(name, cond):
    global PASS, FAIL
    if cond:
        PASS += 1
        print(f"  [PASS] {name}")
    else:
        FAIL += 1
        print(f"  [FAIL] {name}")


def main():
    print("== 09_karyotype 冒烟测试 ==")

    # F-01 图像编解码
    img = load_image(str(config.SAMPLE_SLIDE))
    check("F-01 PNG/BMP 解码尺寸", img.width > 0 and img.height > 0)
    tmp = config.OUT_DIR / "_smoke_roundtrip.png"
    save_image(img, tmp)
    img2 = load_image(str(tmp))
    check("F-01 编解码往返一致", img2.width == img.width and img2.height == img.height)

    # F-02 质量筛选
    q = quality_score(img)
    check("F-02 质量分在 [0,1]", 0.0 <= q["score"] <= 1.0)
    check("F-02 正常切片通过质量", q["passed"] is True)

    # F-03 阈值与二值化
    gray = to_grayscale(img)
    t = otsu_threshold(gray)
    check("F-03 阈值在 [0,255]", 0 <= t <= 255)
    mask = binary_mask(gray, t)
    check("F-03 二值化仅含 0/1", all(v in (0, 1) for v in mask))

    # F-04 实例检测
    ins = detect_instances(mask, img.width, img.height,
                           min_area=config.MIN_CHROMOSOME_AREA,
                           max_area=config.MAX_CHROMOSOME_AREA,
                           split_overlap=config.SPLIT_OVERLAP)
    check("F-04 检出实例数 > 30", len(ins) > 30)

    # F-05 裁剪
    from src.crop import crop_instance
    crop = crop_instance(img, ins[0])
    check("F-05 裁剪尺寸 128x128", crop.width == 128 and crop.height == 128)

    # F-06 分组配对
    groups = group_and_pair(ins)
    check("F-06 分组条目数等于实例数", len(groups) == len(ins))

    # F-07 异常识别
    anom = detect_anomalies(ins, img.width, img.height, expected_count=40)
    check("F-07 返回 per_instance 列表", len(anom["per_instance"]) == len(ins))

    # F-08 计数汇总
    s = count_summary(anom)
    check("F-08 汇总 count_total 正确", s["count_total"] == len(ins))

    # F-09 渲染
    from src.render import render_overlay
    ov = config.OUT_DIR / "_smoke_overlay.png"
    render_overlay(img, ins, anom, ov)
    check("F-09 渲染输出文件存在", ov.exists())

    # F-10 复核审计
    entry = record_review(str(config.OUT_DIR), "test_slide", "tester",
                          "C-0001", "relabel", "normal", "deletion")
    check("F-10 复核记录写入", entry["action"] == "relabel")

    # F-11 数据集划分
    sp = split_by_slide(["a", "b", "c", "d", "e", "f", "g", "h", "i", "j"])
    check("F-11 划分覆盖全部样本",
          len(sp["train"]) + len(sp["val"]) + len(sp["test"]) == 10)

    # F-12 批量处理
    rep = process_directory(str(config.FIXTURES),
                            lambda p: analyze_slide(p, str(config.OUT_DIR)),
                            str(config.OUT_DIR))
    check("F-12 批量处理成功数 >= 2", rep["success"] >= 2)

    # 端到端：正常切片不应检出结构异常
    res = analyze_slide(str(config.SAMPLE_SLIDE), str(config.OUT_DIR))
    check("端到端：正常切片异常数为 0", res["summary"]["abnormal_count"] == 0)

    # 端到端：异常切片应检出结构异常
    res2 = analyze_slide(str(config.SAMPLE_ABNORMAL), str(config.OUT_DIR))
    check("端到端：异常切片异常数 > 0", res2["summary"]["abnormal_count"] > 0)

    # SDPC 容器：自建一个最小切片，确认尺寸、层级和瓦片能原样读回
    import struct
    import tempfile
    from src.sdpc import Sdpc
    with tempfile.TemporaryDirectory() as tmp:
        raw = bytearray(408)
        raw[:18] = b"SQV1.1.10.2024091\x00"
        struct.pack_into("<IIII", raw, 42, 672, 672, 672, 672)
        raw[300:304] = b"IFz\x00"
        struct.pack_into("<IIII", raw, 306, 1, 1, 1, 1)
        struct.pack_into("<QQ", raw, 322, 4, 408)
        struct.pack_into("<I", raw, 400, 4)
        raw[404:408] = b"TILE"
        sample = Path(tmp) / "mini.sdpc"
        sample.write_bytes(raw)
        with Sdpc(sample) as slide:
            check("SDPC 读出全幅尺寸", (slide.width, slide.height, slide.tile) == (672, 672, 672))
            check("SDPC 读出一层一瓦片", len(slide.layers) == 1 and slide.layers[0].count == 1)
            check("SDPC 瓦片字节原样返回", slide.tile_bytes(slide.layers[0], 0) == b"TILE")
        png = Path(tmp) / "pixel.png"
        write_rgb_png(png, 2, 2, bytes([10, 20, 30]) * 4)
        back = load_image(png)
        check("SDPC 导出的 PNG 能读回", back.at(1, 1) == (10, 20, 30))

    from src.cellframe import cluster_boxes, frame_window
    groups = cluster_boxes([(0, 0, 10, 10, 50), (12, 0, 22, 10, 40), (400, 400, 420, 420, 80)], 5)
    check("细胞团会合并相邻色块", len(groups) == 2)
    window = frame_window((0, 0, 80, 80, 1000), 5000, 5000, 0.23)
    check("细胞取景比色块本身更大", window is not None and window[2] - window[0] > 80)

    print(f"\n== 结果: PASS={PASS} FAIL={FAIL} ==")
    return 0 if FAIL == 0 else 1


if __name__ == "__main__":
    sys.exit(main())
