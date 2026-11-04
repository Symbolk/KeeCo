"""纯标准库 JPEG 缩略解码：只解 DC 系数，得到 1/8 分辨率的 RGB 缩略图。

为什么自己写
------------
赛题要求“零额外第三方依赖”，而视觉判定必须先拿到像素。JPEG 基线编码里每个
8×8 块的 DC 系数就是该块的平均色，只解 DC 即得到 1/8 缩略图——对“区域亮暗、
金属反光占比、画面变化、人员肤色块”这类判定足够，且跳过 IDCT 省掉大部分计算。

对外只有两个函数：
* ``decode_thumb(path)`` → :class:`Thumb`（纯标准库路径）
* ``fast_decode(path)`` → 有 Pillow 时走 draft 加速，没有就回退到纯标准库

两条路径输出结构一致，下游不区分来源。
"""

from __future__ import annotations

import array
import struct
import time
from dataclasses import dataclass, field
from pathlib import Path

try:  # 可选加速：没有 Pillow 也能跑（纯标准库路径）
    from PIL import Image as _PILImage  # type: ignore
    HAS_PIL = True
except Exception:  # pragma: no cover
    _PILImage = None
    HAS_PIL = False


@dataclass
class Thumb:
    width: int                 # 原图宽
    height: int                # 原图高
    src: str = ""              # 来源文件
    backend: str = "stdlib"    # stdlib / pillow / cache
    ms: int = 0
    pixels: list = field(default_factory=list)  # rows × cols × (r,g,b)

    @property
    def cols(self) -> int:
        return len(self.pixels[0]) if self.pixels else 0

    @property
    def rows(self) -> int:
        return len(self.pixels)

    def luma(self) -> list[list[float]]:
        """BT.601 luma，0~255。"""
        return [[0.299 * r + 0.587 * g + 0.114 * b for (r, g, b) in row]
                for row in self.pixels]

    def to_gray(self) -> list[list[int]]:
        return [[int(0.299 * r + 0.587 * g + 0.114 * b) for (r, g, b) in row]
                for row in self.pixels]


# --------------------------------------------------------------------------
# 基础解析
# --------------------------------------------------------------------------
class _Bits:
    """位流读取：常驻 ≥16 bit 缓冲，Huffman 解码只走一次方法调用。"""

    __slots__ = ("d", "i", "acc", "n")

    def __init__(self, data: bytes):
        self.d = data
        self.i = 0
        self.acc = 0
        self.n = 0

    def _fill(self):
        d, i, acc, n = self.d, self.i, self.acc, self.n
        ln = len(d)
        while n <= 24 and i < ln:
            acc = (acc << 8) | d[i]
            i += 1
            n += 8
        self.acc, self.i, self.n = acc, i, n

    def get(self, k: int) -> int:
        if k == 0:
            return 0
        if self.n < k:
            self._fill()
            if self.n < k:           # 码流末尾补零，与主流解码器一致
                pad = k - self.n
                self.acc <<= pad
                self.n += pad
        self.n -= k
        return (self.acc >> self.n) & ((1 << k) - 1)

    def decode(self, tab: "_Huff", slow: dict) -> int:
        """先取 8 位查表；未命中再按 9~16 位慢路径。"""
        if self.n < 16:
            self._fill()
        n = self.n
        if n < 8:
            self.acc <<= (8 - n)
            self.n = n = 8
        acc = self.acc
        e = tab[(acc >> (n - 8)) & 255]
        if e is not None:
            self.n = n - e[1]
            return e[0]
        code = (acc >> (n - 8)) & 255
        self.n = n - 8
        for length in range(9, 17):
            code = (code << 1) | self.get(1)
            sym = slow.get((length, code))
            if sym is not None:
                return sym
        raise ValueError("Huffman 码表越界")


class _Huff:
    """Huffman 表：8 位前瞻数组 + >8 位的慢表。"""

    __slots__ = ("fast", "slow")

    def __init__(self, counts: list[int], symbols: list[int]):
        self.fast = [None] * 256
        slow = {}
        self.slow = slow
        code = 0
        k = 0
        for length in range(1, 17):
            for _ in range(counts[length - 1]):
                sym = symbols[k]
                k += 1
                if length <= 8:
                    shift = 8 - length
                    base = code << shift
                    for j in range(1 << shift):
                        self.fast[base + j] = (sym, length)
                else:
                    slow[(length, code)] = sym
                code += 1
            code <<= 1


def _split_restarts(data: bytes):
    """去掉 0xFF00 填充、按 RSTn 切分熵编码段。"""
    segs, cur = [], bytearray()
    i, n = 0, len(data)
    while i < n:
        b = data[i]
        if b == 0xFF and i + 1 < n:
            nxt = data[i + 1]
            if nxt == 0x00:
                cur.append(0xFF)
                i += 2
                continue
            if 0xD0 <= nxt <= 0xD7:
                segs.append(bytes(cur))
                cur = bytearray()
                i += 2
                continue
            if nxt == 0xD9:
                break
            i += 1
            continue
        cur.append(b)
        i += 1
    segs.append(bytes(cur))
    return segs


def _parse(path: Path):
    data = path.read_bytes()
    i = 2
    qt, huff, comps = {}, {}, []
    w = h = 0
    scan = b""
    restart = 0
    while i < len(data) - 1:
        if data[i] != 0xFF:
            i += 1
            continue
        m = data[i + 1]
        i += 2
        if m in (0xD8, 0xD9, 0x01) or 0xD0 <= m <= 0xD7:
            continue
        seg = (data[i] << 8) | data[i + 1]
        body = data[i + 2:i + seg]
        if m == 0xDB:
            p = 0
            while p < len(body):
                pq, tq = body[p] >> 4, body[p] & 15
                p += 1
                if pq == 0:
                    qt[tq] = list(body[p:p + 64])
                    p += 64
                else:
                    qt[tq] = [struct.unpack(">H", body[p + 2 * k:p + 2 * k + 2])[0]
                              for k in range(64)]
                    p += 128
        elif m == 0xC4:
            p = 0
            while p < len(body):
                tc, th = body[p] >> 4, body[p] & 15
                counts = list(body[p + 1:p + 17])
                total = sum(counts)
                symbols = list(body[p + 17:p + 17 + total])
                huff[(tc, th)] = _Huff(counts, symbols)
                p += 17 + total
        elif m in (0xC0, 0xC1):
            h, w = struct.unpack(">HH", body[1:5])
            nc = body[5]
            comps = []
            for c in range(nc):
                cid, hv, tq = body[6 + c * 3], body[7 + c * 3], body[8 + c * 3]
                comps.append({"id": cid, "h": hv >> 4, "v": hv & 15, "tq": tq})
        elif m == 0xC2:
            raise ValueError("渐进式 JPEG 不支持（样例应为基线编码）")
        elif m == 0xDD:
            restart = (body[0] << 8) | body[1]
        elif m == 0xDA:
            ns = body[0]
            for c in range(ns):
                cid, tt = body[1 + c * 2], body[2 + c * 2]
                for comp in comps:
                    if comp["id"] == cid:
                        comp["td"], comp["ta"] = tt >> 4, tt & 15
            scan = data[i + seg:]
            break
        i += seg
    return {"w": w, "h": h, "comps": comps, "qt": qt, "huff": huff,
            "scan": scan, "restart": restart}


def _decode_dc(info) -> dict:
    w, h, comps = info["w"], info["h"], info["comps"]
    hmax = max(c["h"] for c in comps)
    vmax = max(c["v"] for c in comps)
    mcux = (w + 8 * hmax - 1) // (8 * hmax)
    mcuy = (h + 8 * vmax - 1) // (8 * vmax)
    planes = {}
    for c in comps:
        cw = mcux * c["h"]
        ch = mcuy * c["v"]
        planes[c["id"]] = {"w": cw, "h": ch, "data": array.array("f", [0.0]) * (cw * ch)}
    segs = _split_restarts(info["scan"])
    per_seg = max(1, int(info["restart"]))  # DRI 以 MCU 为单位
    seg_i = 0
    br = _Bits(segs[0] if segs else b"")
    pred = {c["id"]: 0 for c in comps}
    block_no = 0

    def next_seg():
        nonlocal seg_i, br
        seg_i += 1
        if seg_i < len(segs):
            br = _Bits(segs[seg_i])

    for my in range(mcuy):
        for mx in range(mcux):
            if info["restart"] and block_no and block_no % per_seg == 0:
                next_seg()
                pred = {c["id"]: 0 for c in comps}
            for c in comps:
                tid = c["id"]
                dctab = info["huff"].get((0, c["td"]))
                actab = info["huff"].get((1, c["ta"]))
                q = info["qt"][c["tq"]][0]
                plane = planes[tid]
                d_fast = dctab.fast if dctab else None
                d_slow = dctab.slow if dctab else None
                a_fast = actab.fast if actab else None
                a_slow = actab.slow if actab else None
                pdata = plane["data"]
                pw = plane["w"]
                ph = plane["h"]
                for vy in range(c["v"]):
                    for hx in range(c["h"]):
                        diff = br.decode(d_fast, d_slow) if d_fast else 0
                        if diff:
                            diff = _extend(br.get(diff), diff)
                        pred[tid] += diff
                        bx, by = mx * c["h"] + hx, my * c["v"] + vy
                        if by < ph and bx < pw:
                            pdata[by * pw + bx] = pred[tid] * q
                        # 跳过 AC 系数（必须解出来才能推进码流）
                        if a_fast:
                            k = 1
                            while k < 64:
                                rs = br.decode(a_fast, a_slow)
                                r = rs >> 4
                                s = rs & 15
                                if s == 0:
                                    if r == 15:
                                        k += 16
                                        continue
                                    break
                                br.get(s)
                                k += r + 1
            block_no += 1
    return planes, mcux, mcuy, comps


def _extend(v: int, s: int) -> int:
    return v if v >= (1 << (s - 1)) else v - (1 << s) + 1


def _to_rgb(planes, mcux, mcuy, comps) -> list:
    y_p = planes[comps[0]["id"]]
    cb = planes[comps[1]["id"]] if len(comps) > 2 else None
    cr = planes[comps[2]["id"]] if len(comps) > 2 else None
    cw, ch = y_p["w"], y_p["h"]
    cbw, cbh = (cb["w"], cb["h"]) if cb else (cw, ch)
    rows = []
    for by in range(ch):
        row = []
        for bx in range(cw):
            y = y_p["data"][by * cw + bx] / 8.0 + 128.0
            if cb is not None:
                sx = min(cbw - 1, bx * cbw // cw)
                sy = min(cbh - 1, by * cbh // ch)
                u = cb["data"][sy * cbw + sx] / 8.0      # Cb-128
                v = cr["data"][sy * cbw + sx] / 8.0      # Cr-128
            else:
                u = v = 0.0
            r = y + 1.402 * v
            g = y - 0.344136 * u - 0.714136 * v
            b = y + 1.772 * u
            row.append((_clip8(r), _clip8(g), _clip8(b)))
        rows.append(row)
    return rows


def _clip8(v: float) -> int:
    v = int(v)
    return 0 if v < 0 else (255 if v > 255 else v)


# --------------------------------------------------------------------------
# 对外接口
# --------------------------------------------------------------------------
def decode_thumb(path: str | Path, max_side: int = 384) -> Thumb:
    """纯标准库：DC 缩略解码 + 可选降采样到 max_side（只缩不放）。"""
    p = Path(path)
    t0 = time.perf_counter()
    info = _parse(p)
    if not info["comps"]:
        raise ValueError(f"无法解析 JPEG：{p}")
    planes, mcux, mcuy, comps = _decode_dc(info)
    rows = _to_rgb(planes, mcux, mcuy, comps)
    if max_side and max(len(rows[0]), len(rows)) > max_side:
        rows = _downscale(rows, max_side)
    return Thumb(width=info["w"], height=info["h"], src=str(p), backend="stdlib",
                 ms=int((time.perf_counter() - t0) * 1000), pixels=rows)


def fast_decode(path: str | Path, max_side: int = 384) -> Thumb:
    """有 Pillow 走 draft（1/8 硬件缩放），否则回退纯标准库。"""
    if not HAS_PIL:
        return decode_thumb(path, max_side)
    p = Path(path)
    t0 = time.perf_counter()
    with _PILImage.open(p) as im:
        w, h = im.size
        im.draft("RGB", (max(1, w // 8), max(1, h // 8)))
        im = im.convert("RGB")
        if max(im.size) > max_side:
            ratio = max_side / float(max(im.size))
            im = im.resize((max(1, int(im.width * ratio)), max(1, int(im.height * ratio))),
                           _PILImage.BILINEAR)
        rows = [[tuple(px) for px in row] for row in _iter_rows(im)]
    return Thumb(width=w, height=h, src=str(p), backend="pillow",
                 ms=int((time.perf_counter() - t0) * 1000), pixels=rows)


def _iter_rows(im):
    px = im.load()
    for y in range(im.height):
        yield [px[x, y] for x in range(im.width)]


def _downscale(rows: list, max_side: int) -> list:
    """块平均降采样（纯标准库路径使用）。"""
    h, w = len(rows), len(rows[0])
    ratio = max_side / float(max(h, w))
    nh, nw = max(1, int(h * ratio)), max(1, int(w * ratio))
    out = []
    for j in range(nh):
        y0, y1 = j * h // nh, max(j * h // nh + 1, (j + 1) * h // nh)
        line = []
        for i in range(nw):
            x0, x1 = i * w // nw, max(i * w // nw + 1, (i + 1) * w // nw)
            r = g = b = 0
            for yy in range(y0, y1):
                row = rows[yy]
                for xx in range(x0, x1):
                    pr, pg, pb = row[xx]
                    r += pr
                    g += pg
                    b += pb
            n = (y1 - y0) * (x1 - x0)
            line.append((r // n, g // n, b // n))
        out.append(line)
    return out


def thumb_from_pixels(pixels, width=0, height=0, src="") -> Thumb:
    """从已有像素构造（缓存复用、单测桩）。"""
    return Thumb(width=width or len(pixels) * 8, height=height or len(pixels) * 8,
                 src=src, backend="cache", pixels=pixels)
