# -*- coding: utf-8 -*-
"""公开 30 包的官方口径复算。

等级对照只在这里使用，扫描过程看不到它。
公开材料没有逐条缺陷位置，D 按「包 × 缺陷类型」计，位置由扫描给出的文件证据承担。
关键缺陷是类别错误、漏标、虚标，召回门槛按公开准则 0.80。
"""
import argparse
import json
import os
import sys

from qa.publish_scan import scan_publish

DEFAULT_ROOT = "/data/opc_train/space_v34/publish"
OFFICIAL_CRITICAL_RECALL = 0.80
COMPLETION_GATE = 0.90
CRITICAL = {"L2-P", "L3-06", "L3-07"}
TIER_RANK = {"clean": 0, "P1": 1, "P2": 2, "P3": 3, "P4": 4}
# 附件一逐包标签。检测器不读这份表。
CATALOG = {
    "AIA_AR_sample_zar6xq3d6q": ("clean", []),
    "AIA_AR_sample_mugm2urshy": ("P1", ["L0-01", "L0-03", "L2-G", "L2-P"]),
    "AIA_AR_sample_2wf6w5morj": ("P2", ["L0-01", "L0-03", "L2-G", "L2-P", "L3-MIS", "L3-06", "L3-07"]),
    "AIA_AR_sample_vc4ox5kxjo": ("P3", ["L0-01", "L0-03", "L2-G", "L2-P", "L3-MIS", "L3-06", "L3-07"]),
    "AIA_AR_sample_k0msxmcgew": ("P4", ["L0-01", "L0-03", "L2-G", "L2-P", "L3-MIS", "L3-06", "L3-07"]),
    "HMI_AR_sample_6yaatkycjv": ("clean", []),
    "HMI_AR_sample_d5xpad9rws": ("P1", ["L0-01", "L0-03", "L2-G", "L2-P"]),
    "HMI_AR_sample_ykt33mm8o2": ("P2", ["L0-01", "L0-03", "L2-G", "L2-P", "L3-MIS", "L3-06", "L3-07"]),
    "HMI_AR_sample_mn7gjm61c0": ("P3", ["L0-01", "L0-03", "L2-G", "L2-P", "L3-MIS", "L3-06", "L3-07"]),
    "HMI_AR_sample_6toksh7wns": ("P4", ["L0-01", "L0-03", "L2-G", "L2-P", "L3-MIS", "L3-06", "L3-07"]),
    "CME_C2_sample_g8x0hw7reo": ("clean", []),
    "CME_C2_sample_1qiaedt0hl": ("P1", ["L0-01", "L0-03", "L2-P", "L2-T"]),
    "CME_C2_sample_f87nej586w": ("P2", ["L0-01", "L0-03", "L2-P", "L2-T"]),
    "CME_C2_sample_rh0bi59spo": ("P3", ["L0-01", "L0-03", "L2-P", "L2-T"]),
    "CME_C2_sample_di7yj9fvs2": ("P4", ["L0-01", "L0-03", "L2-P", "L2-T"]),
    "EPB_seg_sample_84baza8n1b": ("clean", []),
    "EPB_seg_sample_ipn1zhogbf": ("P1", ["L0-01", "L0-03", "L2-G", "L2-F", "L2-P", "L3-06", "L3-07"]),
    "EPB_seg_sample_fkouu8688g": ("P2", ["L0-01", "L0-03", "L2-G", "L2-F", "L2-P", "L3-06", "L3-07"]),
    "EPB_seg_sample_tpz0i4ke8d": ("P3", ["L0-01", "L0-03", "L2-G", "L2-F", "L2-P", "L3-06", "L3-07"]),
    "EPB_seg_sample_pb72bbq4bp": ("P4", ["L0-01", "L0-03", "L2-G", "L2-F", "L2-P", "L3-06", "L3-07"]),
    "DMSP_SSUSI_aaue04ws6s": ("clean", []),
    "DMSP_SSUSI_597ibtdjkk": ("P1", ["L0-01", "L0-03", "L2-G", "L2-F", "L2-P", "L3-06", "L3-07"]),
    "DMSP_SSUSI_n18qlzffue": ("P2", ["L0-01", "L0-03", "L2-G", "L2-F", "L2-P", "L3-06", "L3-07"]),
    "DMSP_SSUSI_gki16zmufc": ("P3", ["L0-01", "L0-03", "L2-G", "L2-F", "L2-P", "L3-06", "L3-07"]),
    "DMSP_SSUSI_96mfosyutr": ("P4", ["L0-01", "L0-03", "L2-G", "L2-F", "L2-P", "L3-06", "L3-07"]),
    "ULF_sample_lj7rg82ela": ("clean", []),
    "ULF_sample_n4wb7i9z75": ("P1", ["L0-01", "L0-03", "L2-M", "L2-P", "L2-T"]),
    "ULF_sample_mf2qi10pd4": ("P2", ["L0-01", "L0-03", "L2-M", "L2-P", "L2-T"]),
    "ULF_sample_pmsjn7a72e": ("P3", ["L0-01", "L0-03", "L2-M", "L2-P", "L2-T"]),
    "ULF_sample_tsp8ilm7h4": ("P4", ["L0-01", "L0-03", "L2-M", "L2-P", "L2-T"]),
}
COVERAGE = {"clean": 0.0, "P1": 0.05, "P2": 0.20, "P3": 0.40, "P4": 0.60}


def _sign(value):
    if value > 1e-9:
        return 1
    if value < -1e-9:
        return -1
    return 0


def _family(name):
    for prefix in ("AIA_AR_sample_", "HMI_AR_sample_", "CME_C2_sample_",
                   "EPB_seg_sample_", "DMSP_SSUSI_", "ULF_sample_"):
        if name.startswith(prefix):
            return prefix[:-1]
    return name


def score_scan(scan):
    rows = {row["name"]: row for row in scan["packages"]}
    per_class = {}
    critical_hit = 0
    critical_total = 0
    false_positives = []
    misses = []
    for name, (tier, codes) in CATALOG.items():
        row = rows.get(name)
        predicted = set() if row is None else set(row.get("counts") or {})
        for code in codes:
            cell = per_class.setdefault(code, {"tp": 0, "fp": 0, "fn": 0})
            if code in predicted:
                cell["tp"] += 1
            else:
                cell["fn"] += 1
                misses.append({"dataset": name, "tier": tier, "code": code})
            if code in CRITICAL:
                critical_total += 1
                if code in predicted:
                    critical_hit += 1
        for code in sorted(predicted):
            if code not in codes:
                per_class.setdefault(code, {"tp": 0, "fp": 0, "fn": 0})["fp"] += 1
                false_positives.append({"dataset": name, "tier": tier, "code": code,
                                        "count": row["counts"][code]})
    class_rows = []
    for code in sorted(per_class):
        cell = per_class[code]
        precision = cell["tp"] / (cell["tp"] + cell["fp"]) if (cell["tp"] + cell["fp"]) else None
        recall = cell["tp"] / (cell["tp"] + cell["fn"]) if (cell["tp"] + cell["fn"]) else None
        parts = [value for value in (precision, recall) if value is not None]
        class_rows.append({
            "code": code,
            "tp": cell["tp"], "fp": cell["fp"], "fn": cell["fn"],
            "precision": None if precision is None else round(precision, 4),
            "recall": None if recall is None else round(recall, 4),
            "class_score": None if not parts else round(sum(parts) / len(parts), 4),
        })
    usable = [item for item in class_rows if item["class_score"] is not None]
    detection = round(sum(item["class_score"] for item in usable) / len(usable), 4) if usable else None

    groups = {}
    for name in CATALOG:
        groups.setdefault(_family(name), []).append(name)
    pair_total = 0
    pair_correct = 0
    pair_detail = []
    for family, names in sorted(groups.items()):
        correct = 0
        total = 0
        for i in range(len(names)):
            for j in range(i + 1, len(names)):
                a, b = names[i], names[j]
                if a not in rows or b not in rows:
                    continue
                rank_a = TIER_RANK[CATALOG[a][0]]
                rank_b = TIER_RANK[CATALOG[b][0]]
                pred = _sign(rows[a]["quality"] - rows[b]["quality"])
                ref = _sign(rank_b - rank_a)
                total += 1
                if pred == ref:
                    correct += 1
        pair_total += total
        pair_correct += correct
        pair_detail.append({
            "family": family, "pairs": total, "correct": correct,
            "accuracy": None if not total else round(correct / total, 4),
        })
    ranking = round(pair_correct / pair_total, 4) if pair_total else None

    axis_scores = []
    for family, names in groups.items():
        present = [name for name in names if name in rows]
        for field in ("mean_shift_px", "mean_area_dev", "mean_time_off_sec", "mean_meta_dev"):
            values = [rows[name][field] for name in present]
            if max(values) - min(values) <= 1e-9:
                continue
            correct = 0
            total = 0
            for i in range(len(present)):
                for j in range(i + 1, len(present)):
                    a, b = present[i], present[j]
                    ref = _sign(TIER_RANK[CATALOG[a][0]] - TIER_RANK[CATALOG[b][0]])
                    pred = _sign(rows[a][field] - rows[b][field])
                    total += 1
                    if pred == ref:
                        correct += 1
            if total:
                axis_scores.append(correct / total)
    severity = (sum(axis_scores) / len(axis_scores)) if axis_scores else ranking
    s_q = None if detection is None or severity is None else round(detection * severity, 4)
    critical_recall = (critical_hit / critical_total) if critical_total else None

    applicable = 0
    checked = 0
    for name, row in rows.items():
        applicable += len(row.get("checked") or [])
        checked += len(row.get("checked") or [])
        applicable += len(row.get("pending") or [])
        checked += len(row.get("pending") or [])
    completion = (checked / applicable) if applicable else None
    covered = []
    for name, row in rows.items():
        if name not in CATALOG:
            continue
        rate = row["affected"] / row["n_label"] if row["n_label"] else 0.0
        target = COVERAGE[CATALOG[name][0]]
        span = max(target, 0.05)
        covered.append(max(0.0, 1.0 - abs(rate - target) / span))
    coverage_score = round(sum(covered) / len(covered), 4) if covered else None
    computable = all(value is not None for value in (detection, s_q, ranking))
    total = round((detection + s_q + ranking) / 3.0, 4) if computable else None
    return {
        "D": detection,
        "S_Q": s_q,
        "R": ranking,
        "total": total,
        "severity_rank": None if severity is None else round(severity, 4),
        "coverage_score": coverage_score,
        "critical_recall": None if critical_recall is None else round(critical_recall, 4),
        "critical_hit": critical_hit,
        "critical_total": critical_total,
        "completion": None if completion is None else round(completion, 4),
        "per_class": class_rows,
        "pairs": pair_detail,
        "false_positives": false_positives,
        "misses": misses,
        "missing_packages": [name for name in CATALOG if name not in rows],
        "extra_packages": [name for name in rows if name not in CATALOG],
        "gates": {
            "completion": completion is not None and completion >= COMPLETION_GATE,
            "critical_recall": critical_recall is not None and critical_recall >= OFFICIAL_CRITICAL_RECALL,
            "computable": computable,
        },
    }


def _render(scan, metrics):
    lines = [
        "公开包复算  D=%s  S_Q=%s  R=%s  技术均分=%s" % (
            metrics["D"], metrics["S_Q"], metrics["R"], metrics["total"]),
        "关键缺陷召回 %s / %s = %s  门槛 %.2f %s" % (
            metrics["critical_hit"], metrics["critical_total"], metrics["critical_recall"],
            OFFICIAL_CRITICAL_RECALL, "达标" if metrics["gates"]["critical_recall"] else "未达"),
        "检查完成度 %s  门槛 %.2f %s" % (
            metrics["completion"], COMPLETION_GATE,
            "达标" if metrics["gates"]["completion"] else "未达"),
        "严重度排序 %s  覆盖率贴近 %s" % (metrics["severity_rank"], metrics["coverage_score"]),
    ]
    lines.append("分类")
    for row in metrics["per_class"]:
        lines.append("  %s tp=%s fp=%s fn=%s P=%s R=%s" % (
            row["code"], row["tp"], row["fp"], row["fn"], row["precision"], row["recall"]))
    lines.append("组内排序")
    for row in metrics["pairs"]:
        lines.append("  %s %s/%s" % (row["family"], row["correct"], row["pairs"]))
    if metrics["misses"]:
        lines.append("漏检类型 %s" % len(metrics["misses"]))
        for item in metrics["misses"][:40]:
            lines.append("  %s %s %s" % (item["dataset"], item["tier"], item["code"]))
    if metrics["false_positives"]:
        lines.append("多报类型 %s" % len(metrics["false_positives"]))
        for item in metrics["false_positives"][:40]:
            lines.append("  %s %s %s x%s" % (item["dataset"], item["tier"], item["code"], item["count"]))
    lines.append("各包")
    order = {name: index for index, name in enumerate(CATALOG)}
    packages = sorted(scan["packages"], key=lambda row: order.get(row["name"], 99))
    for row in packages:
        tier = CATALOG.get(row["name"], ("?",))[0]
        codes = ",".join("%s:%s" % (code, count) for code, count in sorted(row["counts"].items()))
        lines.append("  %s %s q=%s miss=%s %s" % (
            tier, row["name"], row["quality"], row["missing_data"], codes or "-"))
    lines.append("对齐键")
    for family, info in sorted(scan.get("alignment", {}).items()):
        lines.append("  %s %s" % (family, info.get("key")))
    return "\n".join(lines)


def main(argv=None):
    parser = argparse.ArgumentParser(description="按公开 30 包复算 D / S_Q / R")
    parser.add_argument("--root", help="publish 目录")
    parser.add_argument("--scan", help="已有扫描 JSON，跳过重扫")
    parser.add_argument("--out", help="写出扫描和指标 JSON")
    args = parser.parse_args(argv)
    if args.scan:
        with open(args.scan, "r", encoding="utf-8") as handle:
            scan = json.load(handle)
    elif args.root:
        scan = scan_publish(args.root)
    elif os.path.isdir(DEFAULT_ROOT):
        scan = scan_publish(DEFAULT_ROOT)
    else:
        parser.error("需要 --root 或 --scan")
    metrics = score_scan(scan)
    text = _render(scan, metrics)
    print(text)
    if args.out:
        parent = os.path.dirname(args.out)
        if parent:
            os.makedirs(parent, exist_ok=True)
        with open(args.out, "w", encoding="utf-8") as handle:
            json.dump({"scan": scan, "metrics": metrics}, handle, ensure_ascii=False, indent=2)
    if not (metrics["gates"]["critical_recall"] and metrics["gates"]["completion"]):
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main())
