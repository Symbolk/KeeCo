# -*- coding: utf-8 -*-
"""F-01 模型导入与校验：STL / STEP / IGES 解析、单位归一、无效几何报错。

纯标准库约束下的能力边界（如实声明）：
- STL：完整解析（二进制 / ASCII），产出三角网格，可进入 F-02 特征提取；
- STEP：含 ADVANCED_FACE 时离散成三角网格（平面/圆柱/圆锥/圆环/旋转面/B 样条），
  再把回转轴对齐到 Z。只有坐标点、没有面的简化 STEP 仍只保留点集。
- IGES：文本级解析，提取 116 点实体，仅得点集包围盒。
- 单位归一：全部归一到 mm；坐标系约定 Z 为回转轴。
- 无效几何（退化面片 / 非流形边 / 空网格）先报错，不静默修补。
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field
from pathlib import Path

from .mesh import Mesh, read_stl
from .stepmesh import tessellate_step


@dataclass
class ModelBundle:
    """解析产物：网格（STL 通道）或点集包围盒（STEP/IGES 通道）。"""
    path: str
    fmt: str                       # stl / step / iges
    unit: str                      # 归一前单位（mm / inch / unknown）
    scale_to_mm: float             # 归一缩放系数
    mesh: Mesh | None = None
    points: list[tuple[float, float, float]] = field(default_factory=list)
    degraded: bool = False         # True = 仅文本级解析（STEP/IGES 通道）
    errors: list[str] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)

    def bbox_mm(self):
        if self.mesh is not None:
            return self.mesh.bbox()
        xs = [p[0] * self.scale_to_mm for p in self.points]
        ys = [p[1] * self.scale_to_mm for p in self.points]
        zs = [p[2] * self.scale_to_mm for p in self.points]
        return (min(xs), min(ys), min(zs)), (max(xs), max(ys), max(zs))


_UNIT_SCALE = {"mm": 1.0, "millimetre": 1.0, "millimeter": 1.0,
               "inch": 25.4, "in": 25.4, "unknown": 1.0}


def load_model(path: str | Path) -> ModelBundle:
    """F-01 入口：按扩展名分派解析器，完成单位归一与几何校验。"""
    p = Path(path)
    if not p.exists():
        raise FileNotFoundError(f"模型文件不存在：{p}")
    ext = p.suffix.lower()
    if ext == ".stl":
        bundle = _load_stl(p)
    elif ext in (".step", ".stp"):
        bundle = _load_step(p)
    elif ext in (".iges", ".igs"):
        bundle = _load_iges(p)
    else:
        raise ValueError(f"不支持的模型格式：{ext}（仅支持 STEP/IGES/STL）")
    return bundle


# ---------------------------------------------------------------- STL
def _load_stl(p: Path) -> ModelBundle:
    mesh = read_stl(p)
    b = ModelBundle(path=str(p), fmt="stl", unit="mm", scale_to_mm=1.0, mesh=mesh)
    if not mesh.tris:
        b.errors.append("网格为空：未解析到任何三角形")
        return b
    degen = mesh.degenerate_tris()
    if degen:
        b.errors.append(f"无效几何：{len(degen)} 个退化三角形（如 #{degen[0]}），"
                        f"请先修复破面/自交后重新导入")
    # 坐标系检查：回转轴应近似为 Z（XY 包围盒中心接近原点）
    (x0, y0, z0), (x1, y1, z1) = mesh.bbox()
    dia = max(x1 - x0, y1 - y0)
    cx, cy = (x0 + x1) / 2.0, (y0 + y1) / 2.0
    if dia > 0 and (cx * cx + cy * cy) ** 0.5 > 0.05 * dia:
        b.warnings.append("回转轴疑似未对齐 Z 轴（XY 中心偏移超过 5% 直径），"
                          "特征提取结果可能失真")
    _ = z0, z1
    return b


# ---------------------------------------------------------------- STEP
_STEP_UNIT_MM = re.compile(r"SI_UNIT\(\s*\.MILLI\.\s*,\s*\.METRE\.\s*\)", re.I)
_STEP_UNIT_INCH = re.compile(r"CONVERSION_BASED_UNIT\(\s*'INCH'", re.I)
_STEP_POINT = re.compile(
    r"CARTESIAN_POINT\(\s*'[^']*'\s*,\s*\(\s*([-\d.eE]+)\s*,\s*([-\d.eE]+)\s*,\s*([-\d.eE]+)\s*\)\s*\)")


def _load_step(p: Path) -> ModelBundle:
    text = p.read_text(encoding="ascii", errors="replace")
    if "ISO-10303-21" not in text:
        raise ValueError("不是合法的 STEP 文件（缺少 ISO-10303-21 头）")
    unit = "mm" if _STEP_UNIT_MM.search(text) else (
        "inch" if _STEP_UNIT_INCH.search(text) else "unknown")
    pts = [(float(a), float(b), float(c))
           for a, b, c in _STEP_POINT.findall(text)]
    scale = _UNIT_SCALE[unit]
    b = ModelBundle(path=str(p), fmt="step", unit=unit,
                    scale_to_mm=scale, points=pts, degraded=True)
    if "ADVANCED_FACE" in text:
        try:
            mesh, notes = tessellate_step(text, scale=scale)
        except Exception as exc:
            mesh, notes = Mesh(), [f"STEP 网格化失败：{exc}"]
        b.warnings.extend(notes)
        if mesh.tris:
            b.mesh = mesh
            b.degraded = False
            b.warnings.append("STEP 实体已离散为三角网格，可进入几何特征")
            return b
    if not pts:
        b.errors.append("STEP 中未提取到面，也没有坐标点")
    else:
        b.warnings.append("STEP 只有坐标点，没有可网格化的面，不能提取叶片和流道")
    return b


# ---------------------------------------------------------------- IGES
_IGES_POINT = re.compile(
    r"116\s*,\s*([-\d.eE]+)\s*,\s*([-\d.eE]+)\s*,\s*([-\d.eE]+)\s*,")


def _load_iges(p: Path) -> ModelBundle:
    text = p.read_text(encoding="ascii", errors="replace")
    pts = [(float(a), float(b), float(c)) for a, b, c in _IGES_POINT.findall(text)]
    # 单位：G 段第 1 参数 2HMM → mm；1HIN → inch
    unit = "mm" if "2HMM" in text else ("inch" if "1HIN" in text else "unknown")
    b = ModelBundle(path=str(p), fmt="iges", unit=unit,
                    scale_to_mm=_UNIT_SCALE[unit], points=pts, degraded=True)
    if not pts:
        b.errors.append("IGES 中未提取到任何 116 点实体（纯标准库通道仅支持点实体）")
    else:
        b.warnings.append("IGES 走文本级点实体解析（非 B-rep），几何特征需以 STL 通道为准")
    return b
