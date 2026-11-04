# -*- coding: utf-8 -*-
"""零第三方依赖的 xlsx 读写。

读：值（data_only 缓存）与公式双读、共享字符串、内联字符串、合并单元格。
写：最小 OOXML，保留公式与缓存值，打开后由 Excel 重算。
"""
import os
import re
import zipfile
from xml.etree import ElementTree as ET

MAIN_NS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
REL_NS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
PKG_REL_NS = "http://schemas.openxmlformats.org/package/2006/relationships"
NS = {"m": MAIN_NS, "r": REL_NS}


def col_letter(idx):
    """1 -> A, 27 -> AA"""
    s = ""
    while idx > 0:
        idx, rem = divmod(idx - 1, 26)
        s = chr(65 + rem) + s
    return s


def col_index(ref):
    letters = re.match(r"([A-Z]+)", ref.upper()).group(1)
    n = 0
    for ch in letters:
        n = n * 26 + (ord(ch) - 64)
    return n


def parse_ref(ref):
    m = re.match(r"([A-Z]+)(\d+)", ref.upper())
    return int(m.group(2)), col_index(m.group(1))


class XCell(object):
    __slots__ = ("value", "formula", "ref")

    def __init__(self, value=None, formula=None, ref=None):
        self.value = value
        self.formula = formula
        self.ref = ref

    def __repr__(self):
        return "XCell(%r,%r)" % (self.value, self.formula)


class XSheet(object):
    def __init__(self, name):
        self.name = name
        self.cells = {}      # (row, col) -> XCell
        self.merged = []     # [(r1, c1, r2, c2)]

    def get(self, row, col):
        return self.cells.get((row, col))

    def text(self, row, col):
        c = self.cells.get((row, col))
        if c is None or c.value is None:
            return ""
        if isinstance(c.value, float):
            return fmt_num(c.value)
        return str(c.value).strip()

    def num(self, row, col):
        c = self.cells.get((row, col))
        if c is None:
            return None
        v = c.value
        if isinstance(v, (int, float)):
            return float(v)
        if isinstance(v, str):
            s = v.replace(",", "").replace("，", "").strip()
            try:
                return float(s)
            except ValueError:
                return None
        return None

    def max_row(self):
        return max([r for r, _ in self.cells] or [0])

    def max_col(self):
        return max([c for _, c in self.cells] or [0])

    def iter_rows(self):
        rows = {}
        for (r, c), cell in self.cells.items():
            rows.setdefault(r, {})[c] = cell
        for r in sorted(rows):
            yield r, rows[r]


class XWorkbook(object):
    def __init__(self, path):
        self.path = path
        self.sheets = []      # 顺序
        self.by_name = {}

    def names(self):
        return [s.name for s in self.sheets]

    def sheet(self, name):
        return self.by_name.get(name)

    def find_sheet(self, patterns):
        """按包含关系查找首个匹配工作表。"""
        for pat in patterns:
            for s in self.sheets:
                if pat == s.name or pat in s.name:
                    return s
        return None


def _shared_strings(z):
    out = []
    try:
        root = ET.fromstring(z.read("xl/sharedStrings.xml"))
    except KeyError:
        return out
    for si in root.findall("m:si", NS):
        out.append("".join(t.text or "" for t in si.iter("{%s}t" % MAIN_NS)))
    return out


def read_workbook(path, sheet_filter=None, max_rows=None):
    """读取 xlsx；sheet_filter 为名字列表（包含匹配），None 表示全部。"""
    wb = XWorkbook(path)
    if not os.path.exists(path) or os.path.getsize(path) == 0:
        raise IOError("xlsx 不存在或为空: %s" % path)
    with zipfile.ZipFile(path) as z:
        shared = _shared_strings(z)
        wb_root = ET.fromstring(z.read("xl/workbook.xml"))
        rels = ET.fromstring(z.read("xl/_rels/workbook.xml.rels"))
        rel_map = {r.get("Id"): r.get("Target") for r in rels}
        for sh in wb_root.find("m:sheets", NS):
            name = sh.get("name")
            rid = sh.get("{%s}id" % REL_NS)
            target = rel_map.get(rid, "")
            if sheet_filter and not any(f == name or f in name for f in sheet_filter):
                continue
            xs = XSheet(name)
            try:
                root = ET.fromstring(z.read(_norm_target(target)))
            except KeyError:
                wb.sheets.append(xs)
                wb.by_name[name] = xs
                continue
            for row in root.iter("{%s}row" % MAIN_NS):
                rnum = int(row.get("r"))
                if max_rows and rnum > max_rows:
                    break
                for c in row.findall("m:c", NS):
                    ref = c.get("r")
                    if not ref:
                        continue
                    r, col = parse_ref(ref)
                    t = c.get("t")
                    f = c.find("m:f", NS)
                    v = c.find("m:v", NS)
                    isel = c.find("m:is", NS)
                    val = None
                    if t == "s" and v is not None and v.text is not None:
                        try:
                            val = shared[int(v.text)]
                        except (ValueError, IndexError):
                            val = None
                    elif t == "inlineStr" and isel is not None:
                        val = "".join(x.text or "" for x in isel.iter("{%s}t" % MAIN_NS))
                    elif v is not None and v.text is not None:
                        if t in ("str", "e"):
                            val = v.text
                        else:
                            try:
                                val = float(v.text)
                            except ValueError:
                                val = v.text
                    xs.cells[(r, col)] = XCell(val, f.text if f is not None else None, ref)
            mc = root.find("m:mergeCells", NS)
            if mc is not None:
                for m in mc.findall("m:mergeCell", NS):
                    a, b = (m.get("ref") or "").split(":")
                    ra, ca = parse_ref(a)
                    rb, cb = parse_ref(b)
                    xs.merged.append((ra, ca, rb, cb))
            wb.sheets.append(xs)
            wb.by_name[name] = xs
    return wb


def _norm_target(target):
    target = (target or "").lstrip("/")
    if not target.startswith("xl/"):
        target = "xl/" + target
    return target


def fmt_num(v):
    if v is None:
        return ""
    if isinstance(v, float):
        if abs(v) >= 1000:
            return "%.2f" % v
        return ("%.6f" % v).rstrip("0").rstrip(".")
    return str(v)


def expand_merged(xs, max_row=None, max_col=None):
    """把合并单元格的值展开为逻辑网格，返回 dict[(r,c)] = 文本。"""
    max_row = max_row or xs.max_row()
    max_col = max_col or xs.max_col()
    grid = {}
    for r in range(1, max_row + 1):
        for c in range(1, max_col + 1):
            cell = xs.get(r, c)
            if cell is not None and cell.value is not None and str(cell.value).strip():
                grid[(r, c)] = cell.value
                continue
            for (r1, c1, r2, c2) in xs.merged:
                if r1 <= r <= r2 and c1 <= c <= c2:
                    top = xs.get(r1, c1)
                    if top is not None and top.value is not None:
                        grid[(r, c)] = top.value
                    break
    return grid


# ---------------------------------------------------------------- 写 xlsx

_CONTENT_TYPES = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
%s
<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
</Types>"""

_ROOT_RELS = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>"""

_WORKBOOK = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<sheets>%s</sheets>
<calcPr calcId="191029" fullCalcOnLoad="1"/>
</workbook>"""

_WB_RELS = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
%s
<Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>"""

_STYLES = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="2"><numFmt numFmtId="164" formatCode="#,##0.00"/><numFmt numFmtId="165" formatCode="0.00%"/></numFmts>
<fonts count="2"><font><sz val="11"/><name val="等线"/></font><font><b/><sz val="11"/><name val="等线"/></font></fonts>
<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFDCE6F1"/><bgColor indexed="64"/></patternFill></fill></fills>
<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="4">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
</cellXfs>
</styleSheet>"""


def _xml_escape(s):
    return (str(s).replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
            .replace('"', "&quot;"))


def _col_letter(idx):
    return col_letter(idx)


def write_workbook(path, sheets):
    """写出 xlsx。

    sheets: [{"name": str, "rows": [ [cell, ...], ...], "widths": {col_idx: width} }]
    cell: None | str | int | float | (value, formula) | {"v":..., "f":..., "style":0|1|2|3}
    """
    os.makedirs(os.path.dirname(path), exist_ok=True)
    overrides = []
    rels = []
    wb_sheets = []
    sheet_xml = []
    for i, spec in enumerate(sheets, start=1):
        name = spec["name"]
        rows = spec.get("rows") or []
        widths = spec.get("widths") or {}
        overrides.append(
            '<Override PartName="/xl/worksheets/sheet%d.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' % i
        )
        rels.append(
            '<Relationship Id="rId%d" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet%d.xml"/>' % (i, i)
        )
        wb_sheets.append(
            '<sheet name="%s" sheetId="%d" r:id="rId%d"/>' % (_xml_escape(name)[:31], i, i)
        )
        parts = ['<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
                 '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">']
        if widths:
            parts.append("<cols>")
            for ci in sorted(widths):
                parts.append('<col min="%d" max="%d" width="%s" customWidth="1"/>' % (ci, ci, widths[ci]))
            parts.append("</cols>")
        parts.append("<sheetData>")
        for ri, row in enumerate(rows, start=1):
            cells = []
            for ci, cell in enumerate(row, start=1):
                if cell is None:
                    continue
                value, formula, style = _unpack(cell)
                if value is None and not formula:
                    continue
                ref = "%s%d" % (_col_letter(ci), ri)
                attrs = 'r="%s"' % ref
                if style:
                    attrs += ' s="%d"' % style
                if formula:
                    cached = ""
                    if isinstance(value, (int, float)):
                        cached = "<v>%s</v>" % repr(float(value))
                    elif isinstance(value, str) and value:
                        cached = "<v>%s</v>" % _xml_escape(value)
                    cells.append("<c %s><f>%s</f>%s</c>" % (attrs, _xml_escape(formula), cached))
                elif isinstance(value, (int, float)):
                    cells.append("<c %s><v>%s</v></c>" % (attrs, repr(float(value))))
                else:
                    cells.append('<c %s t="inlineStr"><is><t xml:space="preserve">%s</t></is></c>'
                                 % (attrs, _xml_escape(value)))
            parts.append('<row r="%d">%s</row>' % (ri, "".join(cells)))
        parts.append("</sheetData></worksheet>")
        sheet_xml.append("".join(parts))

    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("[Content_Types].xml", _CONTENT_TYPES % "\n".join(overrides))
        z.writestr("_rels/.rels", _ROOT_RELS)
        z.writestr("xl/workbook.xml", _WORKBOOK % "".join(wb_sheets))
        z.writestr("xl/_rels/workbook.xml.rels", _WB_RELS % "\n".join(rels))
        z.writestr("xl/styles.xml", _STYLES)
        for i, xml in enumerate(sheet_xml, start=1):
            z.writestr("xl/worksheets/sheet%d.xml" % i, xml)
    return path


def _unpack(cell):
    if isinstance(cell, dict):
        return cell.get("v"), cell.get("f"), cell.get("style", 0)
    if isinstance(cell, tuple):
        v, f = (cell + (None,))[:2] if len(cell) < 2 else cell[:2]
        return v, f, 0
    return cell, None, 0
