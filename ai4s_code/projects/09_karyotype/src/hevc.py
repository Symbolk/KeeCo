# -*- coding: utf-8 -*-
"""用系统里的 libde265 解码一张 HEVC 瓦片。没有这个库时导出仍可取出原始瓦片。"""
from __future__ import annotations

import ctypes
from ctypes import util


def libde265_path() -> str | None:
    for name in ("libde265.so.0", "libde265.so", "libde265.dylib", "de265.dll"):
        try:
            ctypes.CDLL(name)
            return name
        except OSError:
            continue
    found = util.find_library("de265")
    return found or None


def _library():
    path = libde265_path()
    if path is None:
        raise RuntimeError("未找到 libde265，无法把切片瓦片解码成图片")
    lib = ctypes.CDLL(path)
    lib.de265_new_decoder.restype = ctypes.c_void_p
    lib.de265_push_data.argtypes = [
        ctypes.c_void_p, ctypes.c_void_p, ctypes.c_int, ctypes.c_int64, ctypes.c_void_p,
    ]
    lib.de265_push_data.restype = ctypes.c_int
    lib.de265_flush_data.argtypes = [ctypes.c_void_p]
    lib.de265_flush_data.restype = ctypes.c_int
    lib.de265_decode.argtypes = [ctypes.c_void_p, ctypes.POINTER(ctypes.c_int)]
    lib.de265_decode.restype = ctypes.c_int
    lib.de265_get_next_picture.argtypes = [ctypes.c_void_p]
    lib.de265_get_next_picture.restype = ctypes.c_void_p
    lib.de265_release_next_picture.argtypes = [ctypes.c_void_p]
    lib.de265_get_image_width.argtypes = [ctypes.c_void_p, ctypes.c_int]
    lib.de265_get_image_width.restype = ctypes.c_int
    lib.de265_get_image_height.argtypes = [ctypes.c_void_p, ctypes.c_int]
    lib.de265_get_image_height.restype = ctypes.c_int
    lib.de265_get_chroma_format.argtypes = [ctypes.c_void_p]
    lib.de265_get_chroma_format.restype = ctypes.c_int
    lib.de265_get_image_plane.argtypes = [ctypes.c_void_p, ctypes.c_int, ctypes.POINTER(ctypes.c_int)]
    lib.de265_get_image_plane.restype = ctypes.c_void_p
    lib.de265_free_decoder.argtypes = [ctypes.c_void_p]
    return lib


def _clip(value: int) -> int:
    if value < 0:
        return 0
    if value > 255:
        return 255
    return value


def _yuv420_to_rgb(y_plane: bytes, y_stride: int, u_plane: bytes, u_stride: int,
                   v_plane: bytes, v_stride: int, width: int, height: int) -> bytes:
    try:
        import numpy as np
    except ImportError:
        return _yuv420_to_rgb_slow(y_plane, y_stride, u_plane, u_stride, v_plane, v_stride, width, height)
    y = np.frombuffer(y_plane, dtype=np.uint8).reshape(-1, y_stride)[:height, :width].astype(np.int32)
    u = np.frombuffer(u_plane, dtype=np.uint8).reshape(-1, u_stride)[:(height + 1) // 2, :(width + 1) // 2]
    v = np.frombuffer(v_plane, dtype=np.uint8).reshape(-1, v_stride)[:(height + 1) // 2, :(width + 1) // 2]
    u = np.repeat(np.repeat(u, 2, axis=0), 2, axis=1)[:height, :width].astype(np.int32) - 128
    v = np.repeat(np.repeat(v, 2, axis=0), 2, axis=1)[:height, :width].astype(np.int32) - 128
    c = np.clip(y - 16, 0, None)
    r = np.clip((298 * c + 409 * v + 128) >> 8, 0, 255)
    g = np.clip((298 * c - 100 * u - 208 * v + 128) >> 8, 0, 255)
    b = np.clip((298 * c + 516 * u + 128) >> 8, 0, 255)
    return np.stack([r, g, b], axis=-1).astype(np.uint8).tobytes()


def _yuv420_to_rgb_slow(y_plane: bytes, y_stride: int, u_plane: bytes, u_stride: int,
                        v_plane: bytes, v_stride: int, width: int, height: int) -> bytes:
    rgb = bytearray(width * height * 3)
    out = 0
    for row in range(height):
        y_off = row * y_stride
        u_off = (row // 2) * u_stride
        v_off = (row // 2) * v_stride
        for col in range(width):
            c = y_plane[y_off + col] - 16
            if c < 0:
                c = 0
            d = u_plane[u_off + col // 2] - 128
            e = v_plane[v_off + col // 2] - 128
            rgb[out] = _clip((298 * c + 409 * e + 128) >> 8)
            rgb[out + 1] = _clip((298 * c - 100 * d - 208 * e + 128) >> 8)
            rgb[out + 2] = _clip((298 * c + 516 * d + 128) >> 8)
            out += 3
    return bytes(rgb)


def decode_hevc(data: bytes) -> tuple[int, int, bytes]:
    """返回 (width, height, RGB bytes)。"""
    lib = _library()
    ctx = lib.de265_new_decoder()
    if not ctx:
        raise RuntimeError("libde265 没能创建解码器")
    buf = ctypes.create_string_buffer(data)
    try:
        pushed = lib.de265_push_data(ctx, buf, len(data), 0, None)
        if pushed != 0:
            raise RuntimeError(f"libde265 拒绝这张瓦片（{pushed}）")
        lib.de265_flush_data(ctx)
        image = None
        for _ in range(16):
            more = ctypes.c_int(0)
            err = lib.de265_decode(ctx, ctypes.byref(more))
            image = lib.de265_get_next_picture(ctx)
            if image:
                break
            if err != 0 and not more.value:
                raise RuntimeError(f"libde265 解码失败（{err}）")
        if not image:
            raise RuntimeError("瓦片里没有解出图像")
        width = lib.de265_get_image_width(image, 0)
        height = lib.de265_get_image_height(image, 0)
        if lib.de265_get_chroma_format(image) != 1:
            raise RuntimeError("目前只处理 4:2:0 的瓦片")
        planes = []
        for channel in range(3):
            stride = ctypes.c_int(0)
            ptr = lib.de265_get_image_plane(image, channel, ctypes.byref(stride))
            rows = height if channel == 0 else (height + 1) // 2
            planes.append((ctypes.string_at(ptr, stride.value * rows), stride.value))
        rgb = _yuv420_to_rgb(planes[0][0], planes[0][1], planes[1][0], planes[1][1],
                             planes[2][0], planes[2][1], width, height)
        lib.de265_release_next_picture(ctx)
        return width, height, rgb
    finally:
        lib.de265_free_decoder(ctx)
