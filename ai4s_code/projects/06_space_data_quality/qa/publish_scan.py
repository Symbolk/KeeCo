# -*- coding: utf-8 -*-
"""公开包缺陷扫描。只读数据包，不读等级标签。

同一数据集的五份拷贝里，未被改动的标注占多数，用它做参照，
标出缺失文件、类别置换、框位移动、漏标虚标、时刻抖动和尺寸矛盾。
"""
import hashlib
import json
import os
import re
import sys
from datetime import datetime

PREFIXES = (
    "AIA_AR_sample_",
    "HMI_AR_sample_",
    "CME_C2_sample_",
    "EPB_seg_sample_",
    "DMSP_SSUSI_",
    "ULF_sample_",
)
GEOM_FAMILIES = {"AIA_AR_sample", "HMI_AR_sample", "EPB_seg_sample", "DMSP_SSUSI"}
SIZE_FAMILIES = {"EPB_seg_sample", "DMSP_SSUSI"}
SHIFT_PX = 0.5
AREA_TOL = 0.15
WEIGHTS = {
    "L0-01": 4.0, "L0-03": 2.0, "L2-P": 3.0, "L2-G": 2.0, "L2-T": 2.0,
    "L2-F": 2.0, "L2-M": 2.0, "L3-06": 4.0, "L3-07": 4.0, "L3-MIS": 2.0,
}
SCORED = {
    "AIA_AR_sample": ["L0-01", "L0-03", "L2-G", "L2-P", "L3-06", "L3-07", "L3-MIS"],
    "HMI_AR_sample": ["L0-01", "L0-03", "L2-G", "L2-P", "L3-06", "L3-07", "L3-MIS"],
    "CME_C2_sample": ["L0-01", "L0-03", "L2-P", "L2-T"],
    "EPB_seg_sample": ["L0-01", "L0-03", "L2-G", "L2-F", "L2-P", "L3-06", "L3-07"],
    "DMSP_SSUSI": ["L0-01", "L0-03", "L2-G", "L2-F", "L2-P", "L3-06", "L3-07"],
    "ULF_sample": ["L0-01", "L0-03", "L2-M", "L2-P", "L2-T"],
}
PENDING = {
    "CME_C2_sample": ["L2-B"],
    "ULF_sample": ["L1-TS"],
}


def family_of(name):
    for prefix in PREFIXES:
        if name.startswith(prefix):
            return prefix[:-1]
    return None


def data_dir(folder):
    nested = os.path.join(folder, "data")
    if os.path.isdir(nested):
        return nested
    return folder


def wanted_data_name(label_name, file_name):
    if file_name:
        return file_name
    if label_name.endswith(".png.json") or label_name.endswith(".csv.json"):
        return label_name[:-5]
    if label_name.endswith(".json"):
        return label_name[:-5] + ".png"
    return None


def _round_pt(point):
    return (round(float(point[0]), 1), round(float(point[1]), 1))


def _points(raw):
    pts = []
    for point in raw or []:
        if isinstance(point, (list, tuple)) and len(point) >= 2:
            pts.append(_round_pt(point))
    return tuple(pts)


def _collect_shapes(node, out):
    if isinstance(node, dict):
        raw = node.get("points")
        if isinstance(raw, list) and raw and isinstance(raw[0], (list, tuple)):
            label = node.get("label") or node.get("shape_type") or ""
            out.append((str(label), _points(raw)))
            return
        for value in node.values():
            _collect_shapes(value, out)
    elif isinstance(node, list):
        for value in node:
            _collect_shapes(value, out)


def _hek_shapes(payload):
    hek = payload.get("hek_event_annotation") or {}
    shapes = []
    classes = [str(item) for item in (hek.get("event_types") or [])]
    times = []
    for event in hek.get("matched_events") or []:
        if not isinstance(event, dict):
            continue
        label = event.get("event_type") or event.get("concept") or ""
        poly = event.get("bbox_polygon_pixel")
        if isinstance(poly, list) and poly:
            shapes.append((str(label), _points(poly)))
        if event.get("cme_time"):
            times.append(str(event.get("cme_time")))
    return shapes, tuple(classes), tuple(times)


def _ulf_parts(payload):
    ann = payload.get("ulf_event_annotation") or {}
    sci = payload.get("science_annotation") or {}
    if not ann and sci.get("sampling_rate_hz") is None:
        return (), (), ()
    classes = []
    times = []
    basic = payload.get("basic_annotation") or {}
    for field in ("startTime", "endTime"):
        if basic.get(field):
            times.append(field + "=" + str(basic.get(field)))
    sci = payload.get("science_annotation") or {}
    if sci.get("dateObs"):
        times.append("dateObs=" + str(sci.get("dateObs")))
    for event in ann.get("matched_events") or []:
        if not isinstance(event, dict):
            continue
        if event.get("kind"):
            classes.append(str(event.get("kind")))
        for field, value in event.items():
            if value is None:
                continue
            name = str(field).lower()
            if "time" in name or name.endswith("dt") or "date" in name:
                times.append(str(field) + "=" + str(value))
    meta = []
    for field in ("sampling_rate_hz", "n_points", "duration_s"):
        if sci.get(field) is not None:
            meta.append((field, str(sci.get(field))))
    return tuple(classes), tuple(times), tuple(meta)


def _declared_size(payload):
    basic = payload.get("basic_annotation") or {}
    if basic.get("imageWidth") and basic.get("imageHeight"):
        return (int(basic["imageWidth"]), int(basic["imageHeight"]))
    mask = (payload.get("science_annotation") or {}).get("mask") or {}
    if isinstance(mask, dict) and mask.get("imageWidth") and mask.get("imageHeight"):
        return (int(mask["imageWidth"]), int(mask["imageHeight"]))
    match = re.search(r"(\d+)\s*x\s*(\d+)", str(basic.get("imgSize") or ""))
    if match:
        return (int(match.group(1)), int(match.group(2)))
    return None


def png_size(path):
    with open(path, "rb") as handle:
        head = handle.read(24)
    if len(head) < 24 or head[12:16] != b"IHDR":
        return None
    width = int.from_bytes(head[16:20], "big")
    height = int.from_bytes(head[20:24], "big")
    return (width, height)


def extract_record(payload, label_name, data_names):
    basic = payload.get("basic_annotation") or {}
    sci = payload.get("science_annotation") or {}
    header = payload.get("label_header") or {}
    file_name = str(basic.get("fileName") or "")
    data_name = wanted_data_name(label_name, file_name)
    shapes, classes, times = _hek_shapes(payload)
    ulf_classes, ulf_times, meta = _ulf_parts(payload)
    if ulf_classes or ulf_times or meta:
        classes = ulf_classes
        times = ulf_times
    else:
        extra = []
        shapes_from_mask = []
        _collect_shapes(sci, shapes_from_mask)
        if shapes_from_mask:
            shapes = shapes_from_mask
        if sci.get("evenType"):
            extra.append(str(sci.get("evenType")))
        if extra:
            classes = tuple(extra) + tuple(classes)
    obs = basic.get("startTime") or sci.get("dateObs") or basic.get("timestamp")
    wave = sci.get("wavelnth")
    if wave is None:
        wave = basic.get("wavelength")
    return {
        "file": data_name or "",
        "present": bool(data_name) and data_name in data_names,
        "keys": {
            "file": data_name or "",
            "obs": "" if obs is None else str(obs),
            "obs_wave": ("" if obs is None else str(obs), "" if wave is None else str(wave)),
            "ident": "" if header.get("identifier") is None else str(header.get("identifier")),
        },
        "shapes": tuple(shapes),
        "classes": tuple(classes),
        "times": tuple(times),
        "meta": meta,
        "declared_size": _declared_size(payload),
        "size_mismatch": False,
    }


def _signature(record):
    return (record["shapes"], record["classes"], record["times"], record["meta"])


def _box(points):
    xs = [point[0] for point in points]
    ys = [point[1] for point in points]
    return min(xs), min(ys), max(xs), max(ys), (max(xs) - min(xs)) * (max(ys) - min(ys))


def _center(points):
    xs = [point[0] for point in points]
    ys = [point[1] for point in points]
    return (sum(xs) / len(xs), sum(ys) / len(ys))


def _geometry(mine, ref):
    codes = set()
    shifts = []
    areas = []
    if not mine and not ref:
        return codes, 0.0, 0.0
    used_m = set()
    used_r = set()
    pairs = []
    for i, left in enumerate(mine):
        if len(left[1]) < 2:
            continue
        for j, right in enumerate(ref):
            if len(right[1]) < 2:
                continue
            a = _center(left[1])
            b = _center(right[1])
            dist = ((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2) ** 0.5
            pairs.append((dist, i, j))
    pairs.sort()
    matched = []
    for dist, i, j in pairs:
        if i in used_m or j in used_r:
            continue
        used_m.add(i)
        used_r.add(j)
        matched.append((dist, i, j))
    for dist, i, j in matched:
        shifts.append(dist)
        if dist > SHIFT_PX:
            codes.add("L2-G")
        if mine[i][0] != ref[j][0]:
            codes.add("L2-P")
        area_m = _box(mine[i][1])[4]
        area_r = _box(ref[j][1])[4]
        if area_r > 0:
            dev = abs(area_m / area_r - 1.0)
            areas.append(dev)
            if dev > AREA_TOL:
                codes.add("L3-MIS")
    if len(mine) > len(matched):
        codes.add("L3-07")
    if len(ref) > len(matched):
        codes.add("L3-06")
    shift = sum(shifts) / len(shifts) if shifts else 0.0
    area = sum(areas) / len(areas) if areas else 0.0
    return codes, shift, area


def _parse_time(text):
    raw = str(text).strip().replace("Z", "").replace(" ", "T")
    for fmt in ("%Y-%m-%dT%H:%M:%S", "%Y-%m-%dT%H:%M:%S.%f"):
        try:
            return datetime.strptime(raw[:26], fmt)
        except ValueError:
            continue
    return None


def _time_offset(mine, ref):
    offsets = []
    for left, right in zip(mine, ref):
        a = _parse_time(left)
        b = _parse_time(right)
        if a is None or b is None:
            continue
        offsets.append(abs((a - b).total_seconds()))
    if not offsets:
        return 0.0
    return sum(offsets) / len(offsets)


def _meta_dev(mine, ref):
    ref_map = dict(ref)
    devs = []
    for field, value in mine:
        other = ref_map.get(field)
        if other is None or other == value:
            continue
        try:
            base = abs(float(other))
            devs.append(abs(float(value) - float(other)) / max(base, 1e-6))
        except ValueError:
            devs.append(1.0)
    if not devs:
        return 0.0
    return sum(devs) / len(devs)


def classify(mine, ref, family):
    """一个样本相对多数标注的计分轨代码。"""
    allowed = set(SCORED[family])
    codes, shift, area = _geometry(mine["shapes"], ref["shapes"])
    if mine["classes"] != ref["classes"]:
        codes.add("L2-P")
    time_off = 0.0
    if mine["times"] != ref["times"]:
        codes.add("L2-T")
        time_off = _time_offset(mine["times"], ref["times"])
    meta_dev = 0.0
    if mine["meta"] != ref["meta"]:
        codes.add("L2-M")
        meta_dev = _meta_dev(mine["meta"], ref["meta"])
    if mine.get("size_mismatch"):
        codes.add("L2-F")
    codes = {code for code in codes if code in allowed}
    return codes, shift, area, time_off, meta_dev


def _choose_key(records_by_pkg):
    best_name = None
    best = (-1, 99)
    stats = {}
    for priority, name in enumerate(("ident", "obs_wave", "file", "obs")):
        groups = {}
        unique = True
        for pkg, records in records_by_pkg:
            seen = set()
            for record in records:
                value = record["keys"].get(name)
                if not value or value in seen:
                    unique = False
                    break
                seen.add(value)
                groups.setdefault(value, set()).add(pkg)
            if not unique:
                break
        overlap = 0 if not unique else sum(1 for pkgs in groups.values() if len(pkgs) >= 2)
        stats[name] = {"unique": unique, "overlap": overlap}
        if unique and (overlap, -priority) > best:
            best = (overlap, -priority)
            best_name = name
    return best_name, stats


def _blob_key(path):
    size = os.path.getsize(path)
    digest = hashlib.sha1()
    with open(path, "rb") as handle:
        digest.update(handle.read(65536))
        if size > 65536:
            handle.seek(max(0, size - 4096))
            digest.update(handle.read(4096))
    return (size, digest.hexdigest())


def _load_package(folder):
    folder_name = os.path.basename(folder)
    family = family_of(folder_name)
    source = data_dir(folder)
    data_names = set()
    data_paths = {}
    for name in os.listdir(source):
        path = os.path.join(source, name)
        if os.path.isfile(path) and not name.endswith(".json"):
            data_names.add(name)
            data_paths[name] = path
    records = []
    parse_errors = 0
    missing = 0
    for dirpath, _, names in os.walk(folder):
        for name in names:
            if not name.endswith(".json"):
                continue
            path = os.path.join(dirpath, name)
            try:
                with open(path, "r", encoding="utf-8") as handle:
                    payload = json.load(handle)
            except (OSError, ValueError):
                parse_errors += 1
                continue
            record = extract_record(payload, name, data_names)
            if not record["present"]:
                missing += 1
            if family in SIZE_FAMILIES and record["present"] and record["declared_size"]:
                actual = png_size(data_paths[record["file"]]) if record["file"] in data_paths else None
                record["size_mismatch"] = bool(actual) and actual != record["declared_size"]
            records.append(record)
    return {
        "name": folder_name,
        "family": family,
        "n_data": len(data_names),
        "n_label": len(records),
        "missing_data": missing,
        "parse_errors": parse_errors,
        "records": records,
        "data_paths": data_paths,
    }


def _attach_blobs(packages):
    for package in packages:
        for record in package["records"]:
            path = package["data_paths"].get(record["file"])
            record["keys"]["blob"] = _blob_key(path) if path and record["present"] else ""


def _unique_mode(records):
    """至少两份完全一致才算多数。五份各不相同则没有多数，不能拿污染档当参照。"""
    counts = {}
    for record in records:
        sig = _signature(record)
        counts[sig] = counts.get(sig, 0) + 1
    best_n = max(counts.values()) if counts else 0
    if best_n < 2:
        return None
    winners = [sig for sig, count in counts.items() if count == best_n]
    if len(winners) != 1:
        return None
    return winners[0]


def _reference_name(packages, key_name):
    groups = {}
    for package in packages:
        for record in package["records"]:
            value = record["keys"].get(key_name)
            if value:
                groups.setdefault(value, []).append((package["name"], record))
    agree = {package["name"]: 0 for package in packages}
    for members in groups.values():
        mode = _unique_mode([record for _name, record in members])
        if mode is None:
            continue
        for name, record in members:
            if _signature(record) == mode:
                agree[name] += 1
    # 文件最齐的那一份优先。AIA/HMI 的轻档也没删文件，再用多数一致票打破平局。
    chosen = min(packages, key=lambda package: (package["missing_data"], -agree[package["name"]]))
    return chosen["name"], agree


def _score_packages(packages, key_name):
    family = packages[0]["family"]
    ref_name, _agree = _reference_name(packages, key_name)
    reference_of = {}
    for package in packages:
        if package["name"] != ref_name:
            continue
        for record in package["records"]:
            value = record["keys"].get(key_name)
            if value:
                reference_of[value] = record
    totals = {package["name"]: {
        "counts": {},
        "compared": 0,
        "shift_sum": 0.0,
        "area_sum": 0.0,
        "time_sum": 0.0,
        "meta_sum": 0.0,
        "affected": 0,
    } for package in packages}
    for package in packages:
        for record in package["records"]:
            value = record["keys"].get(key_name)
            reference = reference_of.get(value) if value else None
            if reference is None:
                continue
            codes, shift, area, time_off, meta_dev = classify(record, reference, family)
            bucket = totals[package["name"]]
            bucket["compared"] += 1
            bucket["shift_sum"] += shift
            bucket["area_sum"] += area
            bucket["time_sum"] += time_off
            bucket["meta_sum"] += meta_dev
            if codes:
                bucket["affected"] += 1
            for code in codes:
                bucket["counts"][code] = bucket["counts"].get(code, 0) + 1
    results = []
    for package in packages:
        bucket = totals[package["name"]]
        counts = dict(bucket["counts"])
        if package["missing_data"]:
            counts["L0-01"] = package["missing_data"]
            counts["L0-03"] = package["missing_data"]
        compared = max(1, bucket["compared"])
        l0 = counts.get("L0-01", 0)
        mass = l0 * WEIGHTS["L0-01"]
        for code, count in counts.items():
            if code == "L0-01":
                continue
            mass += WEIGHTS.get(code, 1.0) * count
        quality = round(100.0 / (1.0 + mass / max(package["n_label"], 1)), 4)
        results.append({
            "name": package["name"],
            "family": package["family"],
            "reference": ref_name,
            "n_data": package["n_data"],
            "n_label": package["n_label"],
            "missing_data": package["missing_data"],
            "parse_errors": package["parse_errors"],
            "counts": counts,
            "compared": bucket["compared"],
            "affected": bucket["affected"] + package["missing_data"],
            "mean_shift_px": round(bucket["shift_sum"] / compared, 4),
            "mean_area_dev": round(bucket["area_sum"] / compared, 4),
            "mean_time_off_sec": round(bucket["time_sum"] / compared, 4),
            "mean_meta_dev": round(bucket["meta_sum"] / compared, 4),
            "quality": quality,
            "pending": list(PENDING.get(package["family"], [])),
            "checked": list(SCORED[package["family"]]),
        })
    return results


def scan_publish(root):
    """扫描 publish 根目录，返回各包计数。不读取等级对照表。"""
    names = sorted(name for name in os.listdir(root)
                   if os.path.isdir(os.path.join(root, name)) and family_of(name))
    loaded = []
    for name in names:
        print("load " + name, file=sys.stderr, flush=True)
        loaded.append(_load_package(os.path.join(root, name)))
    by_family = {}
    for package in loaded:
        by_family.setdefault(package["family"], []).append(package)
    alignment = {}
    scored = []
    for family, packages in sorted(by_family.items()):
        key_name, stats = _choose_key([(pkg["name"], pkg["records"]) for pkg in packages])
        overlap = 0 if key_name is None else stats[key_name]["overlap"]
        smallest = min(pkg["n_label"] for pkg in packages)
        if key_name is None or overlap < 0.5 * smallest:
            print("hash " + family, file=sys.stderr, flush=True)
            _attach_blobs(packages)
            key_name = "blob"
            stats["blob"] = {"unique": True, "overlap": None}
        alignment[family] = {"key": key_name, "stats": stats}
        scored.extend(_score_packages(packages, key_name))
    return {"packages": scored, "alignment": alignment}


def quality_of(row):
    return row["quality"]
