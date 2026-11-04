# -*- coding: utf-8 -*-
"""STEP 实体离散：把 ADVANCED_FACE 曲面网格化，供几何特征使用。

覆盖这批官方模型里出现的面：平面、圆柱、圆锥、圆环、旋转面、B 样条和有理 B 样条曲面。
有理曲面在 STEP 里写成复合实体（外层括号里并列多段类型），先摊平成带权的结点样条再求值。
边界按边曲线采样并在相邻面之间共用顶点，使封闭实体连成一个网格。
没有面实体的简化 STEP（只有坐标点）返回空网格，调用方继续走点集通道。
"""
from __future__ import annotations

import math
from dataclasses import dataclass, field

from .mesh import Mesh, Vec3


def tessellate_step(text: str, scale: float = 1.0, chord_mm: float = 1.2) -> tuple[Mesh, list[str]]:
    """把 STEP 文本离散成毫米网格。失败的面记入警告，不中断其余面。"""
    warnings: list[str] = []
    data = _data_section(text)
    if "ADVANCED_FACE" not in data:
        return Mesh(), warnings
    ents = _parse_entities(data)
    if not ents:
        warnings.append("STEP 的 DATA 段没有解析到实体")
        return Mesh(), warnings
    model = _Model(ents, scale, _cone_in_degrees(ents))
    faces = [eid for eid, (typ, _) in ents.items() if typ == "ADVANCED_FACE"]
    mesh = Mesh()
    weld: dict[tuple[int, int, int], int] = {}
    failed = 0
    for fid in faces:
        try:
            tris = model.face_triangles(fid, chord_mm)
        except Exception as exc:  # 单面失败不影响其余面
            failed += 1
            if failed <= 3:
                warnings.append(f"面 #{fid} 未网格化：{exc}")
            continue
        for a, b, c in tris:
            ia, ib, ic = (_add(mesh, weld, a), _add(mesh, weld, b), _add(mesh, weld, c))
            if ia != ib and ib != ic and ic != ia:
                mesh.tris.append((ia, ib, ic))
    if failed:
        warnings.append(f"{failed}/{len(faces)} 个面未网格化")
    if not mesh.tris:
        return mesh, warnings
    origin, axis = model.dominant_axis()
    if axis is not None:
        _align_to_z(mesh, origin, axis)
        warnings.append("已将回转轴对齐到 Z，并平移到轴上")
    if mesh.volume() < 0:
        mesh.tris = [(t[0], t[2], t[1]) for t in mesh.tris]
    kept = [t for t in mesh.tris if mesh.tri_area(t) >= 1e-8]
    dropped = len(mesh.tris) - len(kept)
    mesh.tris = kept
    if dropped:
        warnings.append(f"去掉 {dropped} 个退化三角形")
    warnings.append(f"离散得到 {len(mesh.verts)} 顶点、{len(mesh.tris)} 三角形、{len(faces) - failed} 个面")
    return mesh, warnings


def _add(mesh: Mesh, weld: dict, p: Vec3) -> int:
    key = (int(round(p[0] * 1000)), int(round(p[1] * 1000)), int(round(p[2] * 1000)))
    idx = weld.get(key)
    if idx is None:
        idx = len(mesh.verts)
        weld[key] = idx
        mesh.verts.append((key[0] / 1000.0, key[1] / 1000.0, key[2] / 1000.0))
    return idx


def _align_to_z(mesh: Mesh, origin: Vec3, axis: Vec3) -> None:
    z = _unit(axis)
    helper = (1.0, 0.0, 0.0) if abs(z[0]) < 0.9 else (0.0, 1.0, 0.0)
    x = _unit(_cross(helper, z))
    y = _cross(z, x)
    moved = []
    for p in mesh.verts:
        r = (p[0] - origin[0], p[1] - origin[1], p[2] - origin[2])
        moved.append((_dot(r, x), _dot(r, y), _dot(r, z)))
    mesh.verts = moved


def _data_section(text: str) -> str:
    start = text.find("DATA;")
    if start < 0:
        return text
    end = text.find("ENDSEC;", start)
    return text[start:end if end > 0 else None]


def _cone_in_degrees(ents: dict) -> bool:
    angs = [abs(float(args[3])) for typ, args in ents.values()
            if typ == "CONICAL_SURFACE" and len(args) > 3]
    return bool(angs) and max(angs) > math.pi


def _parse_entities(data: str) -> dict[int, tuple[str, list]]:
    ents: dict[int, tuple[str, list]] = {}
    n = len(data)
    i = 0
    while i < n:
        if data[i] != "#":
            i += 1
            continue
        j = i + 1
        if j >= n or not data[j].isdigit():
            i += 1
            continue
        while j < n and data[j].isdigit():
            j += 1
        eid = int(data[i + 1:j])
        k = j
        while k < n and data[k] in " \t\r\n":
            k += 1
        if k >= n or data[k] != "=":
            i = j
            continue
        a = k + 1
        while a < n and data[a] in " \t\r\n":
            a += 1
        if a < n and data[a] == "(":
            try:
                parts, end = _parse_complex(data, a)
            except Exception:
                i = a + 1
                continue
            flat = _flatten_complex(parts)
            if flat is not None:
                ents[eid] = flat
            i = end
            continue
        b = a
        while b < n and (data[b].isalnum() or data[b] == "_"):
            b += 1
        typ = data[a:b]
        p = b
        while p < n and data[p] in " \t\r\n":
            p += 1
        if p >= n or data[p] != "(" or not typ:
            i = b
            continue
        try:
            args, end = _parse_list(data, p)
        except Exception:
            i = p + 1
            continue
        ents[eid] = (typ, args)
        i = end + 1
    return ents


def _parse_complex(text: str, i: int) -> tuple[list[tuple[str, list]], int]:
    """i 指向复合实体最外层 '('。各段是 TYPE(参数)，段与段之间没有逗号。"""
    i += 1
    n = len(text)
    parts: list[tuple[str, list]] = []
    while i < n:
        while i < n and text[i] in " \t\r\n":
            i += 1
        if i < n and text[i] == ")":
            return parts, i + 1
        a = i
        while i < n and (text[i].isalnum() or text[i] == "_"):
            i += 1
        typ = text[a:i]
        while i < n and text[i] in " \t\r\n":
            i += 1
        if not typ or i >= n or text[i] != "(":
            raise ValueError("复合实体格式无法识别")
        args, i = _parse_list(text, i)
        parts.append((typ, args))
    raise ValueError("复合实体括号没有闭合")


def _flatten_complex(parts: list[tuple[str, list]]) -> tuple[str, list] | None:
    """把复合样条摊成带权的 WITH_KNOTS 参数表，其它复合实体用不到。"""
    by = {typ: args for typ, args in parts}
    if "B_SPLINE_SURFACE" in by and "B_SPLINE_SURFACE_WITH_KNOTS" in by:
        base = by["B_SPLINE_SURFACE"]
        knots = by["B_SPLINE_SURFACE_WITH_KNOTS"]
        if len(base) < 7 or len(knots) < 4:
            return None
        args = ["", base[0], base[1], base[2], base[3], base[4], base[5], base[6],
                knots[0], knots[1], knots[2], knots[3],
                knots[4] if len(knots) > 4 else ".UNSPECIFIED."]
        weights = by.get("RATIONAL_B_SPLINE_SURFACE")
        if weights:
            args.append(weights[0])
        return ("B_SPLINE_SURFACE_WITH_KNOTS", args)
    if "B_SPLINE_CURVE" in by and "B_SPLINE_CURVE_WITH_KNOTS" in by:
        base = by["B_SPLINE_CURVE"]
        knots = by["B_SPLINE_CURVE_WITH_KNOTS"]
        if len(base) < 5 or len(knots) < 2:
            return None
        args = ["", base[0], base[1], base[2], base[3], base[4],
                knots[0], knots[1], knots[2] if len(knots) > 2 else ".UNSPECIFIED."]
        weights = by.get("RATIONAL_B_SPLINE_CURVE")
        if weights:
            args.append(weights[0])
        return ("B_SPLINE_CURVE_WITH_KNOTS", args)
    return None


def _parse_list(text: str, i: int) -> tuple[list, int]:
    """i 指向 '('，返回括号内的项以及结束位置（指向 ')' 之后）。"""
    i += 1
    items: list = []
    n = len(text)
    while i < n:
        c = text[i]
        if c in " \t\r\n":
            i += 1
            continue
        if c == ")":
            return items, i + 1
        if c == ",":
            i += 1
            continue
        if c == "(":
            sub, i = _parse_list(text, i)
            items.append(sub)
            continue
        if c == "#":
            j = i + 1
            while j < n and text[j].isdigit():
                j += 1
            items.append(int(text[i + 1:j]))
            i = j
            continue
        if c == "'":
            j = i + 1
            chars: list[str] = []
            while j < n:
                if text[j] == "'":
                    if j + 1 < n and text[j + 1] == "'":
                        chars.append("'")
                        j += 2
                        continue
                    break
                chars.append(text[j])
                j += 1
            items.append("".join(chars))
            i = j + 1
            continue
        if c in "$*":
            items.append(None)
            i += 1
            continue
        if c == "." and i + 1 < n and text[i + 1].isalpha():
            j = text.find(".", i + 1)
            items.append(text[i:j + 1])
            i = j + 1
            continue
        j = i
        while j < n and text[j] not in ",()\r\n":
            j += 1
        token = text[i:j].strip()
        if token:
            items.append(float(token))
        i = j
    raise ValueError("STEP 括号没有闭合")


def _dot(a: Vec3, b: Vec3) -> float:
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]


def _cross(a: Vec3, b: Vec3) -> Vec3:
    return (a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0])


def _sub(a: Vec3, b: Vec3) -> Vec3:
    return (a[0] - b[0], a[1] - b[1], a[2] - b[2])


def _addv(a: Vec3, b: Vec3) -> Vec3:
    return (a[0] + b[0], a[1] + b[1], a[2] + b[2])


def _mul(a: Vec3, s: float) -> Vec3:
    return (a[0] * s, a[1] * s, a[2] * s)


def _norm(a: Vec3) -> float:
    return math.sqrt(_dot(a, a))


def _unit(a: Vec3) -> Vec3:
    n = _norm(a)
    if n < 1e-12:
        return (0.0, 0.0, 1.0)
    return (a[0] / n, a[1] / n, a[2] / n)


def _dist(a: Vec3, b: Vec3) -> float:
    return _norm(_sub(a, b))


def _span(u: float, knots: list[float], degree: int, nctrl: int) -> int:
    n = nctrl - 1
    if n < degree:
        return degree
    if u >= knots[min(n + 1, len(knots) - 1)]:
        return n
    if u <= knots[degree]:
        return degree
    low, high = degree, n + 1
    mid = (low + high) // 2
    while u < knots[mid] or u >= knots[mid + 1]:
        if u < knots[mid]:
            high = mid
        else:
            low = mid
        mid = (low + high) // 2
        if high - low <= 1 and not (knots[mid] <= u < knots[mid + 1]):
            return min(max(mid, degree), n)
    return mid


def _de_boor_nd(controls: list[tuple], degree: int, knots: list[float], u: float) -> tuple:
    """任意维控制点上的 de Boor，供有理样条的齐次坐标使用。"""
    if not controls:
        return (0.0, 0.0, 0.0)
    width = len(controls[0])
    if degree <= 0:
        return controls[min(_span(u, knots, 0, len(controls)), len(controls) - 1)]
    k = _span(u, knots, degree, len(controls))
    start = k - degree
    if start < 0 or k >= len(controls):
        return controls[min(max(k, 0), len(controls) - 1)]
    d = [controls[j] for j in range(start, k + 1)]
    for r in range(1, degree + 1):
        for j in range(degree, r - 1, -1):
            i = k - degree + j
            den = knots[i + degree - r + 1] - knots[i]
            alpha = 0.0 if den == 0 else (u - knots[i]) / den
            a, b = d[j - 1], d[j]
            d[j] = tuple((1.0 - alpha) * a[c] + alpha * b[c] for c in range(width))
    return d[degree]


def _rational_point(controls: list[Vec3], weights: list[float], degree: int,
                    knots: list[float], u: float) -> Vec3:
    homo = [(p[0] * w, p[1] * w, p[2] * w, w) for p, w in zip(controls, weights)]
    h = _de_boor_nd(homo, degree, knots, u)
    w = h[3] if abs(h[3]) > 1e-15 else 1.0
    return (h[0] / w, h[1] / w, h[2] / w)


def _de_boor(controls: list[Vec3], degree: int, knots: list[float], u: float) -> Vec3:
    if not controls:
        return (0.0, 0.0, 0.0)
    if degree <= 0:
        return controls[min(_span(u, knots, 0, len(controls)), len(controls) - 1)]
    k = _span(u, knots, degree, len(controls))
    start = k - degree
    if start < 0 or k >= len(controls):
        return controls[min(max(k, 0), len(controls) - 1)]
    d = [controls[j] for j in range(start, k + 1)]
    for r in range(1, degree + 1):
        for j in range(degree, r - 1, -1):
            i = k - degree + j
            den = knots[i + degree - r + 1] - knots[i]
            alpha = 0.0 if den == 0 else (u - knots[i]) / den
            d[j] = _addv(_mul(d[j - 1], 1.0 - alpha), _mul(d[j], alpha))
    return d[degree]


def _expand_knots(mults: list, knots: list) -> list[float]:
    out: list[float] = []
    for m, k in zip(mults, knots):
        out.extend([float(k)] * int(m))
    return out


@dataclass
class _Frame:
    origin: Vec3
    z: Vec3
    x: Vec3
    y: Vec3

    def to_world(self, u: float, v: float, w: float) -> Vec3:
        return _addv(self.origin, _addv(_mul(self.x, u), _addv(_mul(self.y, v), _mul(self.z, w))))


class _Model:
    def __init__(self, ents: dict[int, tuple[str, list]], scale: float, cone_degrees: bool):
        self.ents = ents
        self.scale = scale
        self.cone_degrees = cone_degrees
        self._edge_pts: dict[int, list[Vec3]] = {}
        self._axes: list[tuple[Vec3, Vec3]] = []

    def xyz(self, eid: int) -> Vec3:
        typ, args = self.ents[eid]
        if typ == "VERTEX_POINT":
            return self.xyz(args[1])
        if typ == "CARTESIAN_POINT":
            x, y, z = args[1][:3]
            s = self.scale
            return (float(x) * s, float(y) * s, float(z) * s)
        raise TypeError(typ)

    def direction(self, eid: int) -> Vec3:
        typ, args = self.ents[eid]
        if typ != "DIRECTION":
            raise TypeError(typ)
        x, y, z = args[1][:3]
        return _unit((float(x), float(y), float(z)))

    def frame(self, eid: int) -> _Frame:
        typ, args = self.ents[eid]
        if typ == "AXIS2_PLACEMENT_3D":
            origin = self.xyz(args[1])
            z = self.direction(args[2]) if args[2] else (0.0, 0.0, 1.0)
            ref = self.direction(args[3]) if args[3] else (1.0, 0.0, 0.0)
        else:
            raise TypeError(typ)
        x = _sub(ref, _mul(z, _dot(ref, z)))
        if _norm(x) < 1e-10:
            helper = (1.0, 0.0, 0.0) if abs(z[0]) < 0.9 else (0.0, 1.0, 0.0)
            x = _cross(helper, z)
        x = _unit(x)
        y = _unit(_cross(z, x))
        return _Frame(origin, z, x, y)

    def axis1(self, eid: int) -> tuple[Vec3, Vec3]:
        _typ, args = self.ents[eid]
        origin = self.xyz(args[1])
        direction = self.direction(args[2]) if args[2] else (0.0, 0.0, 1.0)
        return origin, direction

    def surface(self, eid: int):
        typ, args = self.ents[eid]
        if typ == "PLANE":
            return _Plane(self.frame(args[1]))
        if typ == "CYLINDRICAL_SURFACE":
            fr = self.frame(args[1])
            self._axes.append((fr.origin, fr.z))
            return _Cylinder(fr, float(args[2]) * self.scale)
        if typ == "CONICAL_SURFACE":
            fr = self.frame(args[1])
            self._axes.append((fr.origin, fr.z))
            ang = float(args[3])
            if self.cone_degrees:
                ang = math.radians(ang)
            return _Cone(fr, float(args[2]) * self.scale, ang)
        if typ == "TOROIDAL_SURFACE":
            fr = self.frame(args[1])
            self._axes.append((fr.origin, fr.z))
            return _Torus(fr, float(args[2]) * self.scale, float(args[3]) * self.scale)
        if typ == "SURFACE_OF_REVOLUTION":
            origin, direction = self.axis1(args[2])
            self._axes.append((origin, direction))
            return _Revolution(self.curve(args[1]), origin, direction)
        if typ == "B_SPLINE_SURFACE_WITH_KNOTS":
            return _BSplineSurface(self, args)
        raise TypeError(f"不支持的曲面 {typ}")

    def curve(self, eid: int):
        typ, args = self.ents[eid]
        if typ == "B_SPLINE_CURVE_WITH_KNOTS":
            return _BSplineCurve(self, args)
        if typ == "CIRCLE":
            return _Circle(self.frame(args[1]), float(args[2]) * self.scale)
        if typ == "LINE":
            return _Line(self.xyz(args[1]))
        raise TypeError(f"不支持的曲线 {typ}")

    def edge_points(self, eid: int, chord: float) -> list[Vec3]:
        cached = self._edge_pts.get(eid)
        if cached is not None:
            return cached
        _typ, args = self.ents[eid]
        p1 = self.xyz(args[1])
        p2 = self.xyz(args[2])
        same = args[4] == ".T."
        try:
            crv = self.curve(args[3])
            pts = crv.sample_between(p1, p2, same, chord)
        except Exception:
            pts = [p1, p2]
        if not pts:
            pts = [p1, p2]
        pts[0] = p1
        pts[-1] = p2
        self._edge_pts[eid] = pts
        return pts

    def loop_points(self, eid: int, chord: float) -> list[Vec3]:
        _typ, args = self.ents[eid]
        if _typ == "VERTEX_LOOP":
            return []
        pts: list[Vec3] = []
        for oe in args[1]:
            _ot, oa = self.ents[oe]
            forward = oa[4] == ".T."
            ep = list(self.edge_points(oa[3], chord))
            if not forward:
                ep.reverse()
            if pts and ep and _dist(pts[-1], ep[0]) < 1e-3:
                pts.extend(ep[1:])
            else:
                pts.extend(ep)
        if len(pts) >= 2 and _dist(pts[0], pts[-1]) < 1e-3:
            pts.pop()
        return pts

    def face_triangles(self, fid: int, chord: float) -> list[tuple[Vec3, Vec3, Vec3]]:
        _typ, args = self.ents[fid]
        bounds = args[1]
        surf = self.surface(args[2])
        same = args[3] == ".T."
        loops = []
        for bid in bounds:
            _bt, ba = self.ents[bid]
            pts = self.loop_points(ba[1], chord)
            if len(pts) >= 3:
                loops.append(pts)
        if not loops:
            return []
        loops.sort(key=len, reverse=True)
        ring = _bridge(loops[0], loops[1:])
        uvs = []
        prev = None
        for p in ring:
            uv = surf.invert(p, prev)
            uvs.append(uv)
            prev = uv
        tris = _fill(uvs, ring, surf, same)
        return tris

    def dominant_axis(self) -> tuple[Vec3, Vec3 | None]:
        if not self._axes:
            return (0.0, 0.0, 0.0), None
        acc = (0.0, 0.0, 0.0)
        origin = (0.0, 0.0, 0.0)
        ref = _unit(self._axes[0][1])
        for o, d in self._axes:
            if _dot(d, ref) < 0:
                d = _mul(d, -1.0)
            acc = _addv(acc, d)
            origin = _addv(origin, o)
        n = float(len(self._axes))
        return _mul(origin, 1.0 / n), _unit(acc)


@dataclass
class _Plane:
    frame: _Frame
    periodic_u: bool = False

    def eval(self, uv: tuple[float, float]) -> Vec3:
        return self.frame.to_world(uv[0], uv[1], 0.0)

    def invert(self, p: Vec3, prev: tuple[float, float] | None) -> tuple[float, float]:
        r = _sub(p, self.frame.origin)
        return (_dot(r, self.frame.x), _dot(r, self.frame.y))


@dataclass
class _Cylinder:
    frame: _Frame
    radius: float
    periodic_u: bool = True

    def eval(self, uv: tuple[float, float]) -> Vec3:
        u, v = uv
        return self.frame.to_world(self.radius * math.cos(u), self.radius * math.sin(u), v)

    def invert(self, p: Vec3, prev: tuple[float, float] | None) -> tuple[float, float]:
        r = _sub(p, self.frame.origin)
        v = _dot(r, self.frame.z)
        u = math.atan2(_dot(r, self.frame.y), _dot(r, self.frame.x))
        return _unwrap(u, v, prev, True)


@dataclass
class _Cone:
    frame: _Frame
    radius: float
    semi: float
    periodic_u: bool = True

    def eval(self, uv: tuple[float, float]) -> Vec3:
        u, v = uv
        rad = self.radius + v * math.tan(self.semi)
        return self.frame.to_world(rad * math.cos(u), rad * math.sin(u), v)

    def invert(self, p: Vec3, prev: tuple[float, float] | None) -> tuple[float, float]:
        r = _sub(p, self.frame.origin)
        v = _dot(r, self.frame.z)
        u = math.atan2(_dot(r, self.frame.y), _dot(r, self.frame.x))
        return _unwrap(u, v, prev, True)


@dataclass
class _Torus:
    frame: _Frame
    major: float
    minor: float
    periodic_u: bool = True

    def eval(self, uv: tuple[float, float]) -> Vec3:
        u, v = uv
        rad = self.major + self.minor * math.cos(v)
        return self.frame.to_world(rad * math.cos(u), rad * math.sin(u), self.minor * math.sin(v))

    def invert(self, p: Vec3, prev: tuple[float, float] | None) -> tuple[float, float]:
        r = _sub(p, self.frame.origin)
        h = _dot(r, self.frame.z)
        radial = _sub(r, _mul(self.frame.z, h))
        rn = _norm(radial)
        u = math.atan2(_dot(radial, self.frame.y), _dot(radial, self.frame.x)) if rn > 1e-9 else 0.0
        v = math.atan2(h, rn - self.major)
        return _unwrap(u, v, prev, True)


class _Revolution:
    periodic_u = False

    def __init__(self, curve, origin: Vec3, direction: Vec3):
        self.curve = curve
        self.origin = origin
        self.axis = _unit(direction)

    def eval(self, uv: tuple[float, float]) -> Vec3:
        return _rotate(self.curve.eval(uv[0]), self.origin, self.axis, uv[1])

    def invert(self, p: Vec3, prev: tuple[float, float] | None) -> tuple[float, float]:
        rel = _sub(p, self.origin)
        axial = _dot(rel, self.axis)
        radial = _sub(rel, _mul(self.axis, axial))
        radius = _norm(radial)
        u0, u1 = self.curve.domain()
        best_u, best = u0, 1e99
        steps = 48
        for i in range(steps + 1):
            u = u0 + (u1 - u0) * i / steps
            q = self.curve.eval(u)
            qr = _sub(q, self.origin)
            qa = _dot(qr, self.axis)
            qrad = _norm(_sub(qr, _mul(self.axis, qa)))
            err = (qa - axial) ** 2 + (qrad - radius) ** 2
            if err < best:
                best, best_u = err, u
        base = self.curve.eval(best_u)
        br = _sub(_sub(base, self.origin), _mul(self.axis, _dot(_sub(base, self.origin), self.axis)))
        if _norm(br) < 1e-9 or radius < 1e-9:
            v = 0.0
        else:
            v = math.atan2(_dot(_cross(br, radial), self.axis), _dot(br, radial))
        if prev is not None and abs(v - prev[1]) > math.pi:
            v += math.tau if v < prev[1] else -math.tau
        return (best_u, v)


class _Line:
    def __init__(self, origin: Vec3):
        self.origin = origin

    def domain(self) -> tuple[float, float]:
        return (0.0, 1.0)

    def eval(self, t: float) -> Vec3:
        return self.origin

    def sample_between(self, p1: Vec3, p2: Vec3, same: bool, chord: float) -> list[Vec3]:
        n = max(1, min(16, int(math.ceil(_dist(p1, p2) / chord))))
        return [_addv(p1, _mul(_sub(p2, p1), i / n)) for i in range(n + 1)]


class _Circle:
    def __init__(self, frame: _Frame, radius: float):
        self.frame = frame
        self.radius = radius

    def domain(self) -> tuple[float, float]:
        return (0.0, math.tau)

    def eval(self, t: float) -> Vec3:
        return self.frame.to_world(self.radius * math.cos(t), self.radius * math.sin(t), 0.0)

    def _param(self, p: Vec3) -> float:
        r = _sub(p, self.frame.origin)
        return math.atan2(_dot(r, self.frame.y), _dot(r, self.frame.x))

    def sample_between(self, p1: Vec3, p2: Vec3, same: bool, chord: float) -> list[Vec3]:
        if _dist(p1, p2) < 1e-4:
            n = max(8, min(24, int(math.ceil(math.tau * self.radius / chord))))
            pts = [self.eval(math.tau * i / n) for i in range(n + 1)]
            return pts if same else list(reversed(pts))
        a = self._param(p1)
        b = self._param(p2)
        if same:
            while b <= a:
                b += math.tau
        else:
            while a <= b:
                a += math.tau
        sweep = abs(b - a)
        n = max(1, min(16, int(math.ceil(sweep * self.radius / chord))))
        return [self.eval(a + (b - a) * i / n) for i in range(n + 1)]


class _BSplineCurve:
    def __init__(self, model: _Model, args: list):
        self.degree = int(args[1])
        self.controls = [model.xyz(pid) for pid in args[2]]
        self.knots = _expand_knots(args[6], args[7])
        self.weights = [float(w) for w in args[9]] if len(args) > 9 and args[9] else None

    def domain(self) -> tuple[float, float]:
        p = self.degree
        return (self.knots[p], self.knots[-p - 1])

    def eval(self, u: float) -> Vec3:
        if self.weights:
            return _rational_point(self.controls, self.weights, self.degree, self.knots, u)
        return _de_boor(self.controls, self.degree, self.knots, u)

    def sample_between(self, p1: Vec3, p2: Vec3, same: bool, chord: float) -> list[Vec3]:
        u1 = self._param(p1)
        u2 = self._param(p2)
        if not same:
            u1, u2 = u2, u1
            p1, p2 = p2, p1
        if abs(u2 - u1) < 1e-9:
            return [p1, p2]
        pts = self._chord(u1, u2, chord)
        pts[0], pts[-1] = p1, p2
        return pts

    def _param(self, p: Vec3) -> float:
        u0, u1 = self.domain()
        best_u, best = u0, 1e99
        for i in range(65):
            u = u0 + (u1 - u0) * i / 64
            d = _dist(self.eval(u), p)
            if d < best:
                best, best_u = d, u
        return best_u

    def _chord(self, u1: float, u2: float, chord: float) -> list[Vec3]:
        stack = [(u1, u2)]
        mids: list[tuple[float, Vec3]] = [(u1, self.eval(u1))]
        guard = 0
        while stack and guard < 64:
            guard += 1
            a, b = stack.pop()
            pa, pb = self.eval(a), self.eval(b)
            if _dist(pa, pb) <= chord or abs(b - a) < 1e-6:
                mids.append((b, pb))
                continue
            m = 0.5 * (a + b)
            stack.append((m, b))
            stack.append((a, m))
        mids.sort(key=lambda it: it[0])
        out = [mids[0][1]]
        for _, p in mids[1:]:
            if _dist(out[-1], p) > 1e-6:
                out.append(p)
        return out


class _BSplineSurface:
    periodic_u = False

    def __init__(self, model: _Model, args: list):
        self.du = int(args[1])
        self.dv = int(args[2])
        self.controls = [[model.xyz(pid) for pid in row] for row in args[3]]
        self.uknots = _expand_knots(args[8], args[10])
        self.vknots = _expand_knots(args[9], args[11])
        raw_w = args[13] if len(args) > 13 else None
        if raw_w and isinstance(raw_w[0], list):
            self.weights = [[float(w) for w in row] for row in raw_w]
        else:
            self.weights = None

    def eval(self, uv: tuple[float, float]) -> Vec3:
        u, v = uv
        if self.weights:
            homo_rows = []
            for row, wrow in zip(self.controls, self.weights):
                homo = [(p[0] * w, p[1] * w, p[2] * w, w) for p, w in zip(row, wrow)]
                homo_rows.append(_de_boor_nd(homo, self.dv, self.vknots, v))
            h = _de_boor_nd(homo_rows, self.du, self.uknots, u)
            w = h[3] if abs(h[3]) > 1e-15 else 1.0
            return (h[0] / w, h[1] / w, h[2] / w)
        row_pts = [_de_boor(row, self.dv, self.vknots, v) for row in self.controls]
        return _de_boor(row_pts, self.du, self.uknots, u)

    def _axis_diff(self, u: float, v: float, axis: int, u0: float, u1: float,
                   v0: float, v1: float, eps: float, s: Vec3) -> Vec3:
        """在参数域端点改用单侧差分，避免步长被夹住后导数变成零。"""
        if axis == 0:
            up = min(u1, u + eps)
            if up > u + 1e-12:
                return _mul(_sub(self.eval((up, v)), s), 1.0 / (up - u))
            down = max(u0, u - eps)
            return _mul(_sub(s, self.eval((down, v))), 1.0 / (u - down))
        up = min(v1, v + eps)
        if up > v + 1e-12:
            return _mul(_sub(self.eval((u, up)), s), 1.0 / (up - v))
        down = max(v0, v - eps)
        return _mul(_sub(s, self.eval((u, down))), 1.0 / (v - down))

    def invert(self, p: Vec3, prev: tuple[float, float] | None) -> tuple[float, float]:
        u0, u1 = self.uknots[self.du], self.uknots[-self.du - 1]
        v0, v1 = self.vknots[self.dv], self.vknots[-self.dv - 1]
        if prev is not None and _dist(self.eval(prev), p) <= 1.5:
            bu, bv = prev
        else:
            best, bu, bv = 1e99, u0, v0
            for i in range(13):
                for j in range(9):
                    u = u0 + (u1 - u0) * i / 12
                    v = v0 + (v1 - v0) * j / 8
                    d = _dist(self.eval((u, v)), p)
                    if d < best:
                        best, bu, bv = d, u, v
            if prev is not None and _dist(self.eval(prev), p) <= best:
                bu, bv = prev
        for _ in range(6):
            eps = 1e-4
            s = self.eval((bu, bv))
            du = self._axis_diff(bu, bv, 0, u0, u1, v0, v1, eps, s)
            dv = self._axis_diff(bu, bv, 1, u0, u1, v0, v1, eps, s)
            r = _sub(p, s)
            a00, a01, a11 = _dot(du, du), _dot(du, dv), _dot(dv, dv)
            det = a00 * a11 - a01 * a01
            if abs(det) < 1e-14:
                break
            step_u = (a11 * _dot(du, r) - a01 * _dot(dv, r)) / det
            step_v = (a00 * _dot(dv, r) - a01 * _dot(du, r)) / det
            bu = min(max(bu + step_u, u0), u1)
            bv = min(max(bv + step_v, v0), v1)
        return (bu, bv)


def _rotate(p: Vec3, origin: Vec3, axis: Vec3, ang: float) -> Vec3:
    rel = _sub(p, origin)
    parallel = _mul(axis, _dot(rel, axis))
    perp = _sub(rel, parallel)
    return _addv(origin, _addv(parallel, _addv(_mul(perp, math.cos(ang)), _mul(_cross(axis, perp), math.sin(ang)))))


def _unwrap(u: float, v: float, prev: tuple[float, float] | None, periodic: bool) -> tuple[float, float]:
    if prev is not None and periodic:
        while u - prev[0] > math.pi:
            u -= math.tau
        while prev[0] - u > math.pi:
            u += math.tau
    return (u, v)


def _bridge(outer: list[Vec3], holes: list[list[Vec3]]) -> list[Vec3]:
    ring = list(outer)
    for hole in holes:
        if len(ring) < 3 or len(hole) < 3:
            continue
        bi = hi = 0
        best = 1e99
        for i, p in enumerate(ring):
            for j, q in enumerate(hole):
                d = _dist(p, q)
                if d < best:
                    best, bi, hi = d, i, j
        spun = hole[hi:] + hole[:hi]
        ring = ring[:bi + 1] + spun + [spun[0], ring[bi]] + ring[bi + 1:]
    return ring


def _fill(uvs: list[tuple[float, float]], xyzs: list[Vec3], surf, same: bool,
          tol: float = 1.5) -> list[tuple[Vec3, Vec3, Vec3]]:
    fan = [(0, i, i + 1) for i in range(1, len(uvs) - 1)]
    if len(uvs) > 48:
        idx = fan
    else:
        idx = _ear_clip(uvs)
        used = {i for tri in idx for i in tri}
        if len(used) < len(uvs):
            idx = fan
    uvs = list(uvs)
    xyzs = list(xyzs)
    for _level in range(1):
        nxt = []
        grew = False
        for a, b, c in idx:
            mid_uv = ((uvs[a][0] + uvs[b][0] + uvs[c][0]) / 3.0,
                      (uvs[a][1] + uvs[b][1] + uvs[c][1]) / 3.0)
            on_surf = surf.eval(mid_uv)
            flat = ((xyzs[a][0] + xyzs[b][0] + xyzs[c][0]) / 3.0,
                    (xyzs[a][1] + xyzs[b][1] + xyzs[c][1]) / 3.0,
                    (xyzs[a][2] + xyzs[b][2] + xyzs[c][2]) / 3.0)
            if _dist(on_surf, flat) > tol and len(xyzs) < 20000:
                k = len(xyzs)
                uvs.append(mid_uv)
                xyzs.append(on_surf)
                nxt.extend(((a, b, k), (b, c, k), (c, a, k)))
                grew = True
            else:
                nxt.append((a, b, c))
        idx = nxt
        if not grew:
            break
    out = []
    for a, b, c in idx:
        tri = (xyzs[a], xyzs[b], xyzs[c])
        if not same:
            tri = (xyzs[a], xyzs[c], xyzs[b])
        if _norm(_cross(_sub(tri[1], tri[0]), _sub(tri[2], tri[0]))) > 1e-8:
            out.append(tri)
    return out


def _ear_clip(uvs: list[tuple[float, float]]) -> list[tuple[int, int, int]]:
    n = len(uvs)
    if n < 3:
        return []
    ids = list(range(n))
    area = 0.0
    for i in range(n):
        x1, y1 = uvs[i]
        x2, y2 = uvs[(i + 1) % n]
        area += x1 * y2 - x2 * y1
    if area < 0:
        ids.reverse()
    tris: list[tuple[int, int, int]] = []
    guard = 0
    while len(ids) > 3 and guard < n * n:
        guard += 1
        clipped = False
        m = len(ids)
        for i in range(m):
            ia, ib, ic = ids[(i - 1) % m], ids[i], ids[(i + 1) % m]
            if not _convex(uvs[ia], uvs[ib], uvs[ic]):
                continue
            if any(_inside(uvs[ids[j]], uvs[ia], uvs[ib], uvs[ic])
                   for j in range(m) if ids[j] not in (ia, ib, ic)):
                continue
            tris.append((ia, ib, ic))
            del ids[i]
            clipped = True
            break
        if not clipped:
            break
    if len(ids) == 3:
        tris.append((ids[0], ids[1], ids[2]))
    return tris


def _convex(a, b, c) -> bool:
    return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) > 1e-12


def _inside(p, a, b, c) -> bool:
    def s(u, v, w):
        return (u[0] - w[0]) * (v[1] - w[1]) - (u[1] - w[1]) * (v[0] - w[0])
    d1, d2, d3 = s(p, a, b), s(p, b, c), s(p, c, a)
    has_neg = d1 < -1e-12 or d2 < -1e-12 or d3 < -1e-12
    has_pos = d1 > 1e-12 or d2 > 1e-12 or d3 > 1e-12
    return not (has_neg and has_pos)
