# -*- coding: utf-8 -*-
"""公开包扫描：缺失文件、类别置换、框位移动和档位排序。"""
import json
import os
import sys
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if ROOT not in sys.path:
    sys.path.insert(0, ROOT)

from qa.publish_scan import scan_publish
import eval_publish


def _write(folder, stem, polygon, label, wave="0211", drop_data=False):
    data = os.path.join(folder, "data")
    labels = os.path.join(folder, "label")
    os.makedirs(data, exist_ok=True)
    os.makedirs(labels, exist_ok=True)
    if not drop_data:
        with open(os.path.join(data, stem + ".png"), "wb") as handle:
            handle.write(b"png")
    payload = {
        "label_header": {"identifier": stem},
        "basic_annotation": {"fileName": stem + ".png", "startTime": "2011-01-01T00:00:00"},
        "science_annotation": {"wavelnth": wave, "dateObs": "2011-01-01T00:00:00"},
        "hek_event_annotation": {
            "event_types": [label],
            "matched_events": [{
                "event_type": label,
                "bbox_polygon_pixel": polygon,
            }],
        },
    }
    with open(os.path.join(labels, stem + ".png.json"), "w", encoding="utf-8") as handle:
        json.dump(payload, handle)


class PublishScanTests(unittest.TestCase):
    def test_shift_class_and_missing_file_separate_tiers(self):
        box = [[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]]
        moved = [[4, 0], [14, 0], [14, 10], [4, 10], [4, 0]]
        with tempfile.TemporaryDirectory() as root:
            clean = os.path.join(root, "AIA_AR_sample_cleanaaaa")
            light = os.path.join(root, "AIA_AR_sample_lightaaaa")
            heavy = os.path.join(root, "AIA_AR_sample_heavyaaaa")
            _write(clean, "s1", box, "AR")
            _write(clean, "s2", box, "AR", wave="0193")
            _write(light, "s1", moved, "AR")
            _write(light, "s2", box, "AR", wave="0193")
            _write(heavy, "s1", box, "FL")
            _write(heavy, "s2", box, "AR", wave="0193", drop_data=True)
            scan = scan_publish(root)
        by_name = {row["name"]: row for row in scan["packages"]}
        self.assertEqual(by_name["AIA_AR_sample_cleanaaaa"]["counts"], {})
        self.assertIn("L2-G", by_name["AIA_AR_sample_lightaaaa"]["counts"])
        self.assertNotIn("L3-06", by_name["AIA_AR_sample_lightaaaa"]["counts"])
        heavy_row = by_name["AIA_AR_sample_heavyaaaa"]
        self.assertIn("L2-P", heavy_row["counts"])
        self.assertEqual(heavy_row["counts"]["L0-01"], 1)
        self.assertGreater(by_name["AIA_AR_sample_cleanaaaa"]["quality"],
                           by_name["AIA_AR_sample_lightaaaa"]["quality"])
        self.assertGreater(by_name["AIA_AR_sample_lightaaaa"]["quality"], heavy_row["quality"])

    def test_metric_accepts_strict_tier_order(self):
        def row(name, quality, counts):
            return {
                "name": name, "quality": quality, "counts": counts,
                "n_label": 10, "affected": sum(counts.values()),
                "checked": ["L2-P"], "pending": [],
                "mean_shift_px": 0.0, "mean_area_dev": 0.0,
                "mean_time_off_sec": 0.0, "mean_meta_dev": 0.0,
            }
        names = list(eval_publish.CATALOG)
        scan = {"packages": [], "alignment": {}}
        for index, name in enumerate(names):
            tier, codes = eval_publish.CATALOG[name]
            rank = eval_publish.TIER_RANK[tier]
            counts = {code: rank for code in codes}
            scan["packages"].append(row(name, 100.0 - rank, counts))
        metrics = eval_publish.score_scan(scan)
        self.assertEqual(metrics["R"], 1.0)
        self.assertGreaterEqual(metrics["critical_recall"], eval_publish.OFFICIAL_CRITICAL_RECALL)
        self.assertTrue(metrics["gates"]["critical_recall"])
        self.assertTrue(metrics["gates"]["completion"])


if __name__ == "__main__":
    unittest.main()
