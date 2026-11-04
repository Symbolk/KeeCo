# -*- coding: utf-8 -*-
"""染色体项目入口。

普通图片走识别链路。官方 .sdpc 走赛题要求的数据处理：
解码全幅切片，按对照图画幅裁出细胞图。

用法：
    python run.py fixtures/slide_abnormal.bmp --out out
    python run.py 切片.sdpc --out out/cells
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import config
from src.pipeline import analyze_slide


def main():
    ap = argparse.ArgumentParser(description="染色体核型分析辅助 - 单张推理")
    ap.add_argument("slide", nargs="?", default=str(config.SAMPLE_ABNORMAL),
                    help="切片图像（PNG/BMP）或官方 .sdpc")
    ap.add_argument("--out", default=str(config.OUT_DIR), help="输出目录")
    ap.add_argument("--expected", type=int, default=config.EXPECTED_CHROMOSOMES,
                    help="预期染色体数")
    ap.add_argument("--limit", type=int, default=0, help="sdpc 最多裁出多少张细胞图，0 表示全部")
    args = ap.parse_args()

    if Path(args.slide).suffix.lower() == ".sdpc":
        from export_cells import export_cells
        report = export_cells(args.slide, args.out, limit=args.limit)
        print(f"[data] cells={report['count']} dir={report['dir']}")
        return

    result = analyze_slide(args.slide, args.out, expected_count=args.expected)
    out_path = Path(args.out) / f"{result['slide_id']}_result.json"
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")

    s = result["summary"]
    print(f"[slide] {result['slide_id']}")
    print(f"[quality] score={result['quality']['score']:.3f} passed={result['quality']['passed']}")
    print(f"[count] detected={s['count_total']} expected={s['expected']} "
          f"count_anomaly={s['count_anomaly']}")
    print(f"[anomaly] abnormal={s['abnormal_count']} suspicious={s['suspicious_count']} "
          f"by_type={s['by_type']}")
    print(f"[render] overlay={result['rendered']['overlay_png']}")
    print(f"[result] {out_path}")


if __name__ == "__main__":
    main()
