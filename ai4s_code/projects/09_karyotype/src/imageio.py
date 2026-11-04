# -*- coding: utf-8 -*-
"""图像 I/O：PNG / BMP 纯标准库编解码（struct + zlib，零第三方依赖）。

像素表示：Image 类，width/height + pixels（长度 w*h 的 (r,g,b) 元组列表）。
支持 PNG（color type 0/2/6，8bit）与 BMP（24bit）。JPEG/TIFF 暂不支持（需转换）。
"""
from __future__ import annotations

import struct
import zlib
from dataclasses import dataclass, field
from pathlib import Path


@dataclass
class Image:
    width: int
    height: int
    pixels: list = field(default_factory=list)   # [(r,g,b), ...] length = w*h

    def at(self, x: int, y: int) -> tuple[int, int, int]:
        return self.pixels[y * self.width + x]

    def set(self, x: int, y: int, rgb: tuple[int, int, int]) -> None:
        self.pixels[y * self.width + x] = rgb


# ---------------------------------------------------------------- PNG
_PNG_SIG = b"\x89PNG\r\n\x1a\n"


def _paeth(a: int, b: int, c: int) -> int:
    p = a + b - c
    pa, pb, pc = abs(p - a), abs(p - b), abs(p - c)
    if pa <= pb and pa <= pc:
        return a
    if pb <= pc:
        return b
    return c


def _read_png(data: bytes) -> Image:
    if data[:8] != _PNG_SIG:
        raise ValueError("不是有效的 PNG 文件")
    pos = 8
    width = height = bit_depth = color_type = None
    idat = bytearray()
    while pos < len(data):
        length = struct.unpack(">I", data[pos:pos + 4])[0]
        ctype = data[pos + 4:pos + 8]
        chunk = data[pos + 8:pos + 8 + length]
        pos += 12 + length
        if ctype == b"IHDR":
            width, height, bit_depth, color_type = struct.unpack(">IIBB", chunk[:10])
        elif ctype == b"IDAT":
            idat.extend(chunk)
        elif ctype == b"IEND":
            break
    if None in (width, height, bit_depth, color_type):
        raise ValueError("PNG 缺失 IHDR")
    if bit_depth != 8:
        raise ValueError(f"暂不支持 bit depth={bit_depth} 的 PNG")
    channels = {0: 1, 2: 3, 6: 4}.get(color_type)
    if channels is None:
        raise ValueError(f"暂不支持 color type={color_type} 的 PNG")

    raw = zlib.decompress(bytes(idat))
    stride = width * channels
    out = bytearray()
    prev = bytearray(stride)
    rpos = 0
    for _ in range(height):
        ftype = raw[rpos]
        rpos += 1
        line = bytearray(raw[rpos:rpos + stride])
        rpos += stride
        for i in range(stride):
            a = line[i - channels] if i >= channels else 0
            b = prev[i]
            c = prev[i - channels] if i >= channels else 0
            if ftype == 0:
                pass
            elif ftype == 1:
                line[i] = (line[i] + a) & 0xFF
            elif ftype == 2:
                line[i] = (line[i] + b) & 0xFF
            elif ftype == 3:
                line[i] = (line[i] + ((a + b) >> 1)) & 0xFF
            elif ftype == 4:
                line[i] = (line[i] + _paeth(a, b, c)) & 0xFF
            else:
                raise ValueError(f"未知 PNG 过滤类型 {ftype}")
        out.extend(line)
        prev = line

    pixels = []
    if color_type == 0:  # grayscale
        for i in range(0, len(out), channels):
            g = out[i]
            pixels.append((g, g, g))
    else:  # 2 or 6
        for i in range(0, len(out), channels):
            pixels.append((out[i], out[i + 1], out[i + 2]))
    return Image(width=width, height=height, pixels=pixels)


def _write_png(img: Image) -> bytes:
    width, height = img.width, img.height
    raw = bytearray()
    for y in range(height):
        raw.append(0)  # filter type none
        for x in range(width):
            r, g, b = img.at(x, y)
            raw.extend((r, g, b))
    compressed = zlib.compress(bytes(raw), 9)

    def chunk(ctype: bytes, body: bytes) -> bytes:
        crc = zlib.crc32(ctype + body)
        return struct.pack(">I", len(body)) + ctype + body + struct.pack(">I", crc)

    ihdr = struct.pack(">IIBB", width, height, 8, 2) + b"\x00\x00\x00"
    return _PNG_SIG + chunk(b"IHDR", ihdr) + chunk(b"IDAT", compressed) + chunk(b"IEND", b"")


def write_rgb_png(path: str | Path, width: int, height: int, rgb: bytes, compresslevel: int = 1) -> None:
    """把连续 RGB 字节写成 PNG。rgb 长度必须是 width*height*3。"""
    if len(rgb) != width * height * 3:
        raise ValueError(f"RGB 长度应为 {width * height * 3}，实际 {len(rgb)}")
    raw = bytearray()
    stride = width * 3
    for y in range(height):
        raw.append(0)
        raw.extend(rgb[y * stride:(y + 1) * stride])
    compressed = zlib.compress(bytes(raw), compresslevel)

    def chunk(ctype: bytes, body: bytes) -> bytes:
        crc = zlib.crc32(ctype + body)
        return struct.pack(">I", len(body)) + ctype + body + struct.pack(">I", crc)

    ihdr = struct.pack(">IIBB", width, height, 8, 2) + b"\x00\x00\x00"
    data = _PNG_SIG + chunk(b"IHDR", ihdr) + chunk(b"IDAT", compressed) + chunk(b"IEND", b"")
    Path(path).write_bytes(data)


# ---------------------------------------------------------------- BMP
def _read_bmp(data: bytes) -> Image:
    if data[:2] != b"BM":
        raise ValueError("不是有效的 BMP 文件")
    data_offset = struct.unpack_from("<I", data, 10)[0]
    dib_size = struct.unpack_from("<I", data, 14)[0]
    width, height = struct.unpack_from("<ii", data, 18)
    bits = struct.unpack_from("<H", data, 28)[0]
    if bits != 24:
        raise ValueError(f"暂不支持 {bits}bit BMP，仅支持 24bit")
    bottom_up = height > 0
    height = abs(height)
    row_size = ((width * 3 + 3) // 4) * 4
    pixels: list = [None] * (width * height)
    for row in range(height):
        y = height - 1 - row if bottom_up else row
        src = data_offset + row * row_size
        for x in range(width):
            b = data[src + x * 3]
            g = data[src + x * 3 + 1]
            r = data[src + x * 3 + 2]
            pixels[y * width + x] = (r, g, b)
    return Image(width=width, height=height, pixels=pixels)


def _write_bmp(img: Image) -> bytes:
    width, height = img.width, img.height
    row_size = ((width * 3 + 3) // 4) * 4
    pixel_array_size = row_size * height
    file_size = 54 + pixel_array_size
    header = bytearray(54)
    header[0:2] = b"BM"
    struct.pack_into("<I", header, 2, file_size)
    struct.pack_into("<I", header, 10, 54)
    struct.pack_into("<I", header, 14, 40)
    struct.pack_into("<i", header, 18, width)
    struct.pack_into("<i", header, 22, height)
    struct.pack_into("<H", header, 26, 1)
    struct.pack_into("<H", header, 28, 24)
    struct.pack_into("<I", header, 34, pixel_array_size)
    body = bytearray(pixel_array_size)
    for y in range(height):
        row = height - 1 - y
        for x in range(width):
            r, g, b = img.at(x, y)
            base = row * row_size + x * 3
            body[base] = b
            body[base + 1] = g
            body[base + 2] = r
    return bytes(header) + bytes(body)


# ---------------------------------------------------------------- 公共接口
def load_image(path: str | Path) -> Image:
    p = Path(path)
    data = p.read_bytes()
    suf = p.suffix.lower()
    if suf in (".png",):
        return _read_png(data)
    if suf in (".bmp",):
        return _read_bmp(data)
    if suf in (".jpg", ".jpeg", ".tif", ".tiff"):
        raise NotImplementedError(f"{suf} 格式暂不支持，请转为 PNG/BMP（零依赖约束）")
    raise ValueError(f"未知格式: {suf}")


def save_image(img: Image, path: str | Path) -> None:
    p = Path(path)
    suf = p.suffix.lower()
    if suf == ".png":
        p.write_bytes(_write_png(img))
    elif suf == ".bmp":
        p.write_bytes(_write_bmp(img))
    else:
        raise ValueError(f"仅支持保存 PNG/BMP: {suf}")
