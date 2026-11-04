# -*- coding: utf-8 -*-
"""三角网格基础：数据结构、STL 读写、壳拆分、体积、最近邻（纯标准库）。

供 F-01 模型解析与 fixtures 生成器共用。所有长度单位为 mm。
"""
from __future__ import annotations

import math
import struct
from dataclasses import dataclass, field

Vec3 = tuple[float, float, float]


def _sub(a: Vec3, b: Vec3) -> Vec3:
    return (a[0] - b[0], a[1] - b[1], a[2] - b[2])


def _cross(a: Vec3, b: Vec3) -> Vec3:
    return (a[1] * b[2] - a[2] * b[1],
            a[2] * b[0] - a[0] * b[2],
            a[0] * b[1] - a[1] * b[0])


def _dot(a: Vec3, b: Vec3) -> float:
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]


def _norm(a: Vec3) -> float:
    return math.sqrt(_dot(a, a))


@dataclass
class Mesh:
    """三角网格：顶点表 + 三角形索引。可承载多个拓扑壳。"""

    verts: list[Vec3] = field(default_factory=list)
    tris: list[tuple[int, int, int]] = field(default_factory=list)

    # ------------------------------------------------------------ 基本量
    def tri_normal(self, t: tuple[int, int, int]) -> Vec3:
        a, b, c = (self.verts[i] for i in t)
        n = _cross(_sub(b, a), _sub(c, a))
        l = _norm(n)
        return (0.0, 0.0, 0.0) if l == 0 else (n[0] / l, n[1] / l, n[2] / l)

    def tri_area(self, t: tuple[int, int, int]) -> float:
        a, b, c = (self.verts[i] for i in t)
        return 0.5 * _norm(_cross(_sub(b, a), _sub(c, a)))

    def volume(self) -> float:
        """发散定理有符号体积（水密壳为正，mm³）。"""
        v = 0.0
        for t in self.tris:
            a, b, c = (self.verts[i] for i in t)
            v += _dot(a, _cross(b, c)) / 6.0
        return v

    def bbox(self) -> tuple[Vec3, Vec3]:
        xs = [p[0] for p in self.verts]
        ys = [p[1] for p in self.verts]
        zs = [p[2] for p in self.verts]
        return (min(xs), min(ys), min(zs)), (max(xs), max(ys), max(zs))

    def area(self) -> float:
        return sum(self.tri_area(t) for t in self.tris)

    # ------------------------------------------------------------ 校验
    def degenerate_tris(self, eps: float = 1e-9) -> list[int]:
        """退化（近零面积）三角形索引。"""
        return [i for i, t in enumerate(self.tris) if self.tri_area(t) < eps]

    def non_manifold_edges(self) -> int:
        """非流形边计数（被 !=2 个三角形引用的边）。用于无效几何报错。"""
        cnt: dict[tuple[int, int], int] = {}
        for a, b, c in self.tris:
            for e in ((a, b), (b, c), (c, a)):
                key = (min(e), max(e))
                cnt[key] = cnt.get(key, 0) + 1
        return sum(1 for v in cnt.values() if v != 2)

    # ------------------------------------------------------------ 壳拆分
    def split_shells(self) -> list["Mesh"]:
        """按三角形共享顶点的连通性拆分独立壳。"""
        parent = list(range(len(self.tris)))

        def find(x: int) -> int:
            while parent[x] != x:
                parent[x] = parent[parent[x]]
                x = parent[x]
            return x

        def union(a: int, b: int) -> None:
            ra, rb = find(a), find(b)
            if ra != rb:
                parent[ra] = rb

        v2t: dict[int, list[int]] = {}
        for i, t in enumerate(self.tris):
            for v in t:
                v2t.setdefault(v, []).append(i)
        for ids in v2t.values():
            first = ids[0]
            for j in ids[1:]:
                union(first, j)

        groups: dict[int, list[int]] = {}
        for i in range(len(self.tris)):
            groups.setdefault(find(i), []).append(i)

        shells: list[Mesh] = []
        for tri_ids in groups.values():
            remap: dict[int, int] = {}
            verts: list[Vec3] = []
            tris: list[tuple[int, int, int]] = []
            for ti in tri_ids:
                tri: list[int] = []
                for v in self.tris[ti]:
                    if v not in remap:
                        remap[v] = len(verts)
                        verts.append(self.verts[v])
                    tri.append(remap[v])
                tris.append((tri[0], tri[1], tri[2]))
            shells.append(Mesh(verts, tris))
        return shells

    # ------------------------------------------------------------ 最近邻
    def nearest_dist(self, points: list[Vec3], cell: float) -> float:
        """points 中每个点到本网格顶点云的最小距离中的最小值（空间哈希加速）。

        cell 取预计最小距离的 2~4 倍可获得较好性能。
        """
        grid: dict[tuple[int, int, int], list[Vec3]] = {}
        inv = 1.0 / cell
        for p in self.verts:
            key = (int(p[0] * inv), int(p[1] * inv), int(p[2] * inv))
            grid.setdefault(key, []).append(p)
        best = math.inf
        for q in points:
            kx, ky, kz = int(q[0] * inv), int(q[1] * inv), int(q[2] * inv)
            # 逐环扩大搜索邻域，找到候选后再精算
            found: list[Vec3] = []
            radius = 1
            while not found and radius <= 4:
                for dx in range(-radius, radius + 1):
                    for dy in range(-radius, radius + 1):
                        for dz in range(-radius, radius + 1):
                            found.extend(grid.get((kx + dx, ky + dy, kz + dz), []))
                radius += 1
            for p in found:
                d = _norm(_sub(p, q))
                if d < best:
                    best = d
        return best


# ---------------------------------------------------------------- STL IO
def write_stl_binary(mesh: Mesh, path, name: str = "mesh") -> None:
    """写二进制 STL。"""
    header = (name.encode("ascii", "replace")[:80]).ljust(80, b" ")
    with open(path, "wb") as f:
        f.write(header)
        f.write(struct.pack("<I", len(mesh.tris)))
        for t in mesh.tris:
            n = mesh.tri_normal(t)
            a, b, c = (mesh.verts[i] for i in t)
            f.write(struct.pack("<12fH",
                                n[0], n[1], n[2],
                                a[0], a[1], a[2],
                                b[0], b[1], b[2],
                                c[0], c[1], c[2], 0))


def read_stl(path) -> Mesh:
    """读取 STL（自动判别二进制 / ASCII），返回合并顶点后的 Mesh。"""
    with open(path, "rb") as f:
        data = f.read()
    is_ascii = False
    head = data[:512].lstrip()
    if head[:5].lower() == b"solid":
        # 二进制 STL 也可能以 solid 开头，需看是否含 facet 关键字
        is_ascii = b"facet" in data[:1024].lower()
    if is_ascii:
        return _read_stl_ascii(data.decode("ascii", "replace"))
    return _read_stl_binary(data)


def _read_stl_binary(data: bytes) -> Mesh:
    if len(data) < 84:
        raise ValueError("二进制 STL 长度不足，无法解析")
    (n,) = struct.unpack_from("<I", data, 80)
    expect = 84 + 50 * n
    if len(data) < expect:
        raise ValueError(f"二进制 STL 截断：声明 {n} 面片，实际字节不足")
    mesh = Mesh()
    vmap: dict[Vec3, int] = {}

    def vid(p: Vec3) -> int:
        idx = vmap.get(p)
        if idx is None:
            idx = len(mesh.verts)
            vmap[p] = idx
            mesh.verts.append(p)
        return idx

    off = 84
    for _ in range(n):
        vals = struct.unpack_from("<12fH", data, off)
        off += 50
        a = (vals[3], vals[4], vals[5])
        b = (vals[6], vals[7], vals[8])
        c = (vals[9], vals[10], vals[11])
        mesh.tris.append((vid(a), vid(b), vid(c)))
    return mesh


def _read_stl_ascii(text: str) -> Mesh:
    mesh = Mesh()
    vmap: dict[Vec3, int] = {}

    def vid(p: Vec3) -> int:
        idx = vmap.get(p)
        if idx is None:
            idx = len(mesh.verts)
            vmap[p] = idx
            mesh.verts.append(p)
        return idx

    cur: list[int] = []
    for line in text.splitlines():
        parts = line.split()
        if len(parts) == 4 and parts[0].lower() == "vertex":
            cur.append(vid((float(parts[1]), float(parts[2]), float(parts[3]))))
            if len(cur) == 3:
                mesh.tris.append((cur[0], cur[1], cur[2]))
                cur = []
    if not mesh.tris:
        raise ValueError("ASCII STL 中未找到任何面片")
    return mesh
