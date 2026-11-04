"""纯标准库 xlsx / csv 读取。

环境无 pandas / openpyxl，因此直接解析 OOXML：xlsx 本质是 ZIP + XML。
支持共享字符串表（``sharedStrings.xml``）、内联字符串（``<is>``）与数值单元格；
公式取缓存值。CSV 走独立分支，便于现场用导出的表格直接跑。

返回结构统一为 ``{sheet_name: (header, rows)}``，``rows`` 为按列序排列的 list。
"""

from __future__ import annotations

import csv
import zipfile
from pathlib import Path
from xml.etree import ElementTree as ET

_NS = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
_REL_NS = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}"


def _column_index(ref: str) -> int:
    """把 ``AB12`` 这类单元格引用转成 0 基列号。"""
    index = 0
    for char in ref:
        if char.isalpha():
            index = index * 26 + (ord(char.upper()) - 64)
        else:
            break
    return index - 1


def _shared_strings(archive: zipfile.ZipFile) -> list[str]:
    try:
        raw = archive.read("xl/sharedStrings.xml")
    except KeyError:
        return []
    root = ET.fromstring(raw)
    return ["".join(node.text or "" for node in si.iter(_NS + "t")) for si in root.iter(_NS + "si")]


def _sheet_order(archive: zipfile.ZipFile) -> list[tuple[str, str]]:
    """按 workbook 中声明顺序返回 ``(sheet 名, 内部路径)``。

    不能假设 sheetN.xml 与顺序一一对应，必须读 ``workbook.xml`` 的 rId 映射。
    """
    workbook = ET.fromstring(archive.read("xl/workbook.xml"))
    rels = ET.fromstring(archive.read("xl/_rels/workbook.xml.rels"))
    target_by_id = {rel.get("Id"): rel.get("Target") for rel in rels}
    order: list[tuple[str, str]] = []
    for sheet in workbook.iter(_NS + "sheet"):
        rid = sheet.get(_REL_NS + "id")
        target = target_by_id.get(rid, "")
        target = target.lstrip("/")
        if not target.startswith("xl/"):
            target = "xl/" + target
        order.append((sheet.get("name", ""), target))
    return order


def _read_sheet(archive: zipfile.ZipFile, path: str, shared: list[str]) -> tuple[list[str], list[list[str]]]:
    root = ET.fromstring(archive.read(path))
    raw_rows: list[list[str]] = []
    for row in root.iter(_NS + "row"):
        cells: dict[int, str] = {}
        for cell in row.iter(_NS + "c"):
            index = _column_index(cell.get("r", "A1"))
            inline = cell.find(_NS + "is")
            if inline is not None:
                cells[index] = "".join(node.text or "" for node in inline.iter(_NS + "t"))
                continue
            value = cell.find(_NS + "v")
            text = value.text if value is not None else ""
            if cell.get("t") == "s" and text:
                cells[index] = shared[int(text)]
            else:
                cells[index] = text or ""
        width = max(cells) + 1 if cells else 0
        raw_rows.append([cells.get(i, "") for i in range(width)])

    if not raw_rows:
        return [], []
    width = max(len(r) for r in raw_rows)
    header = [raw_rows[0][i].strip() if i < len(raw_rows[0]) else "" for i in range(width)]
    # 去掉完全空白的尾列（部分表格带格式残留）
    keep = [i for i, name in enumerate(header) if name]
    rows = []
    for raw in raw_rows[1:]:
        row = [raw[i] if i < len(raw) else "" for i in keep]
        if any(cell != "" for cell in row):
            rows.append(row)
    return [header[i] for i in keep], rows


def read_workbook(path: str | Path) -> dict[str, tuple[list[str], list[list[str]]]]:
    """读取 xlsx 的所有 sheet；保持 workbook 中的声明顺序。"""
    path = Path(path)
    if path.suffix.lower() in (".csv", ".tsv"):
        delimiter = "\t" if path.suffix.lower() == ".tsv" else ","
        with path.open(encoding="utf-8-sig", newline="") as handle:
            reader = list(csv.reader(handle, delimiter=delimiter))
        if not reader:
            return {path.stem: ([], [])}
        header = [name.strip() for name in reader[0]]
        return {path.stem: (header, [row for row in reader[1:] if any(row)])}

    with zipfile.ZipFile(path) as archive:
        shared = _shared_strings(archive)
        result: dict[str, tuple[list[str], list[list[str]]]] = {}
        for name, target in _sheet_order(archive):
            result[name] = _read_sheet(archive, target, shared)
        return result


__all__ = ["read_workbook"]
