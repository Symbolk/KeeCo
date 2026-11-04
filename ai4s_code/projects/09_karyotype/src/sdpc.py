# -*- coding: utf-8 -*-
"""读取 Sqray SQV 切片（.sdpc），导出可标注的图片。

容器里全分辨率图像按 672×672 的 HEVC 瓦片存放，并带一份逐级缩小的金字塔。
本模块只读：取出玻片预览，拼一张总览，再把细节最多的瓦片写成 PNG。
"""
from __future__ import annotations

import json
import struct
from dataclasses import dataclass
from pathlib import Path

from src.hevc import decode_hevc, libde265_path
from src.imageio import write_rgb_png


@dataclass
class Layer:
    level: int
    count: int
    cols: int
    rows: int
    payload_size: int
    end: int
    position: int

    @property
    def payload_offset(self) -> int:
        return self.end - self.payload_size

    @property
    def table_offset(self) -> int:
        return self.payload_offset - self.count * 4


class Sdpc:
    def __init__(self, path: str | Path):
        self.path = Path(path)
        self._fh = self.path.open("rb")
        self.size = self.path.stat().st_size
        self.width, self.height, self.tile = _geometry(self._fh)
        self._fh.seek(0)
        window = self._fh.read(min(self.size, 8 * 1024 * 1024))
        self.layers = _layers(self._fh, window, self.size)
        if not self.layers:
            raise ValueError("没有找到可用的瓦片层级")
        self.previews = _previews(window[:self.layers[0].position])

    def close(self) -> None:
        self._fh.close()

    def __enter__(self) -> "Sdpc":
        return self

    def __exit__(self, *_args) -> None:
        self.close()

    def lengths(self, layer: Layer) -> tuple[int, ...]:
        self._fh.seek(layer.table_offset)
        raw = self._fh.read(layer.count * 4)
        return struct.unpack(f"<{layer.count}I", raw)

    def tile_bytes(self, layer: Layer, index: int, lengths: tuple[int, ...] | None = None) -> bytes:
        sizes = lengths if lengths is not None else self.lengths(layer)
        offset = layer.payload_offset + sum(sizes[:index])
        self._fh.seek(offset)
        return self._fh.read(sizes[index])


def _geometry(fh) -> tuple[int, int, int]:
    head = fh.read(256)
    if not head.startswith(b"SQV"):
        raise ValueError("不是 SQV 切片文件")
    best = None
    for off in range(18, 220, 2):
        width, height, tile_w, tile_h = struct.unpack_from("<IIII", head, off)
        if tile_w != tile_h or tile_w not in (128, 256, 512, 672, 1024):
            continue
        if width < tile_w or height < tile_h or width % tile_w or height % tile_h:
            continue
        if best is None or width > best[0]:
            best = (width, height, tile_w)
    if best is None:
        raise ValueError("切片头里没有图像尺寸")
    return best


def _parse_layer(raw: bytes, position: int, file_size: int) -> Layer | None:
    if len(raw) < 38 or raw[:4] != b"IFz\x00":
        return None
    level, count, cols, rows = struct.unpack_from("<IIII", raw, 6)
    payload_size, end = struct.unpack_from("<QQ", raw, 22)
    if not (0 < level < 64 and cols > 0 and rows > 0 and count == cols * rows):
        return None
    if not (0 < payload_size < file_size and position < end <= file_size):
        return None
    table = end - payload_size - count * 4
    if table <= position + 40:
        return None
    return Layer(level, count, cols, rows, payload_size, end, position)


def _layers(fh, window: bytes, file_size: int) -> list[Layer]:
    first = None
    cursor = 0
    while True:
        found = window.find(b"IFz\x00", cursor)
        if found < 0:
            break
        layer = _parse_layer(window[found:found + 48], found, file_size)
        if layer is not None:
            fh.seek(layer.table_offset)
            first_len = struct.unpack("<I", fh.read(4))[0]
            if 1 <= first_len <= 2_000_000:
                first = layer
                break
        cursor = found + 4
    if first is None:
        return []
    layers = [first]
    while True:
        fh.seek(layers[-1].end)
        raw = fh.read(48)
        layer = _parse_layer(raw, layers[-1].end, file_size)
        if layer is None or layer.level <= layers[-1].level:
            break
        layers.append(layer)
    return layers


def _jpeg_end(data: bytes, start: int) -> int | None:
    if data[start:start + 2] != b"\xff\xd8":
        return None
    pos = start + 2
    limit = len(data)
    while pos + 4 < limit:
        if data[pos] != 0xFF:
            return None
        while pos < limit and data[pos] == 0xFF:
            pos += 1
        if pos >= limit:
            return None
        marker = data[pos]
        pos += 1
        if marker == 0xD9:
            return pos
        if marker == 0x01 or 0xD0 <= marker <= 0xD8:
            continue
        if pos + 2 > limit:
            return None
        seglen = struct.unpack_from(">H", data, pos)[0]
        if marker == 0xDA:
            pos += seglen
            while pos + 1 < limit:
                if data[pos] != 0xFF:
                    pos += 1
                    continue
                nxt = data[pos + 1]
                if nxt == 0x00 or 0xD0 <= nxt <= 0xD7:
                    pos += 2
                    continue
                if nxt == 0xD9:
                    return pos + 2
                break
            return None
        pos += seglen
    return None


def _previews(blob: bytes) -> list[tuple[str, bytes]]:
    found: list[tuple[str, bytes]] = []
    cursor = 0
    index = 1
    while True:
        start = blob.find(b"\xff\xd8\xff", cursor)
        if start < 0:
            break
        end = _jpeg_end(blob, start)
        if end is None:
            cursor = start + 3
            continue
        found.append((f"macro_{index:02d}.jpg", blob[start:end]))
        index += 1
        cursor = end
    cursor = 0
    index = 1
    while True:
        start = blob.find(b"BM", cursor)
        if start < 0 or start + 30 > len(blob):
            break
        size = struct.unpack_from("<I", blob, start + 2)[0]
        width, height = struct.unpack_from("<ii", blob, start + 18)
        bits = struct.unpack_from("<H", blob, start + 28)[0]
        if 54 < size <= len(blob) - start and bits in (24, 32) and 8 <= abs(width) <= 8000 and 8 <= abs(height) <= 8000:
            found.append((f"thumb_{index:02d}.bmp", blob[start:start + size]))
            index += 1
            cursor = start + size
            continue
        cursor = start + 2
    return found


def _overview_layer(layers: list[Layer], tile: int, edge: int) -> Layer:
    for layer in layers:
        if layer.cols * tile <= edge and layer.rows * tile <= edge:
            return layer
    return layers[-1]


def _paste(canvas: bytearray, canvas_w: int, image: bytes, width: int, height: int, x0: int, y0: int) -> None:
    for row in range(height):
        src = row * width * 3
        dst = ((y0 + row) * canvas_w + x0) * 3
        canvas[dst:dst + width * 3] = image[src:src + width * 3]


def export_sdpc(path: str | Path, out_dir: str | Path, tile_level: int = 1, tiles: int = 48,
                min_bytes: int = 8000, overview_edge: int = 4096) -> dict:
    """导出预览图、一张总览，以及细节最多的若干瓦片。"""
    out = Path(out_dir)
    out.mkdir(parents=True, exist_ok=True)
    tile_dir = out / "tiles"
    tile_dir.mkdir(exist_ok=True)
    with Sdpc(path) as slide:
        saved = []
        for name, blob in slide.previews:
            target = out / name
            target.write_bytes(blob)
            saved.append(str(target))
        overview = _overview_layer(slide.layers, slide.tile, overview_edge)
        overview_path = out / f"overview_L{overview.level}.png"
        if libde265_path() is None:
            decoded = False
            overview_file = None
        else:
            decoded = True
            if not (overview_path.is_file() and overview_path.stat().st_size > 1000):
                _write_overview(slide, overview, overview_path)
            overview_file = str(overview_path)
            saved.append(overview_file)
        layer = next((item for item in slide.layers if item.level == tile_level), None)
        if layer is None:
            raise ValueError(f"没有第 {tile_level} 层")
        chosen = _largest(slide, layer, tiles, min_bytes) if decoded else []
        print(f"[tiles] selected={len(chosen)} min_bytes={min_bytes}")
        for done, index in enumerate(chosen, start=1):
            col, row = index % layer.cols, index // layer.cols
            target = tile_dir / f"L{layer.level}_c{col:04d}_r{row:04d}.png"
            if not (target.is_file() and target.stat().st_size > 1000):
                blob = slide.tile_bytes(layer, index)
                width, height, rgb = decode_hevc(blob)
                write_rgb_png(target, width, height, rgb)
                print(f"[tile] {done}/{len(chosen)} {target.name} {width}x{height}")
            saved.append(str(target))
        manifest = {
            "source": str(slide.path),
            "width": slide.width,
            "height": slide.height,
            "tile": slide.tile,
            "decoder": "libde265" if decoded else None,
            "layers": [
                {"level": item.level, "cols": item.cols, "rows": item.rows, "tiles": item.count}
                for item in slide.layers
            ],
            "overview": overview_file,
            "images": saved,
        }
    (out / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"[export] images={len(saved)} manifest={out / 'manifest.json'}")
    return manifest


def _write_overview(slide: Sdpc, layer: Layer, path: Path) -> None:
    widths = slide.tile
    canvas_w = layer.cols * widths
    canvas_h = layer.rows * widths
    canvas = bytearray([255]) * (canvas_w * canvas_h * 3)
    lengths = slide.lengths(layer)
    offset = layer.payload_offset
    for index, size in enumerate(lengths):
        slide._fh.seek(offset)
        blob = slide._fh.read(size)
        offset += size
        width, height, rgb = decode_hevc(blob)
        col, row = index % layer.cols, index // layer.cols
        _paste(canvas, canvas_w, rgb, width, height, col * widths, row * widths)
        print(f"[overview] {index + 1}/{layer.count}")
    write_rgb_png(path, canvas_w, canvas_h, bytes(canvas))
    print(f"[overview] {path.name} {canvas_w}x{canvas_h}")


def _largest(slide: Sdpc, layer: Layer, limit: int, min_bytes: int) -> list[int]:
    lengths = slide.lengths(layer)
    ranked = sorted(range(layer.count), key=lambda index: lengths[index], reverse=True)
    chosen = [index for index in ranked if lengths[index] >= min_bytes]
    return chosen if limit <= 0 else chosen[:limit]
