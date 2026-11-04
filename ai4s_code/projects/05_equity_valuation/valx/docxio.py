# -*- coding: utf-8 -*-
"""零依赖 docx 解析：段落 + 表格 + 位置索引。"""
import zipfile
from xml.etree import ElementTree as ET

W_NS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
NS = {"w": W_NS}


class DocxDoc(object):
    def __init__(self, path):
        self.path = path
        self.paragraphs = []   # [(idx, text)]
        self.tables = []       # [(idx, [[cell, ...], ...])]

    def text(self):
        return "\n".join(t for _, t in self.paragraphs)


def _cell_text(tc):
    return "".join(t.text or "" for t in tc.iter("{%s}t" % W_NS)).strip()


def read_docx(path):
    doc = DocxDoc(path)
    if not path.lower().endswith(".docx"):
        raise ValueError("非 docx 文件: %s" % path)
    with zipfile.ZipFile(path) as z:
        root = ET.fromstring(z.read("word/document.xml"))
    body = root.find("w:body", NS)
    idx = 0
    for el in body:
        tag = el.tag.split("}")[-1]
        if tag == "p":
            txt = "".join(t.text or "" for t in el.iter("{%s}t" % W_NS)).strip()
            if txt:
                doc.paragraphs.append((idx, txt))
                idx += 1
        elif tag == "tbl":
            rows = []
            for tr in el.findall("w:tr", NS):
                rows.append([_cell_text(tc) for tc in tr.findall("w:tc", NS)])
            doc.tables.append((idx, rows))
            idx += 1
    return doc


def table_after(doc, keyword, window=6):
    """返回紧跟在包含 keyword 的段落之后的第一张表。"""
    for idx, text in doc.paragraphs:
        if keyword in text:
            for tidx, rows in doc.tables:
                if 0 <= tidx - idx <= window:
                    return rows
    return []
