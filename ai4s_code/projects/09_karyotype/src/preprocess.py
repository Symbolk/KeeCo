# -*- coding: utf-8 -*-
"""F-01/F-02 图像预处理与质量筛选（纯标准库）。

- 灰度化、Otsu 自动阈值
- 质量指标：Laplacian 方差（清晰度）、直方图饱和（曝光）、
  高频能量比（噪声）、非染色体色域占比（杂质）、背景亮度梯度（染色）
- 综合 quality_score ∈ [0,1] + 原因码，低于阈值入剔除清单，不静默丢弃。
"""
from __future__ import annotations

import math

from .imageio import Image


def to_grayscale(img: Image) -> list[int]:
    """返回长度 w*h 的灰度列表（0-255）。"""
    out = []
    for r, g, b in img.pixels:
        out.append((r * 299 + g * 587 + b * 114) // 1000)
    return out


def otsu_threshold(gray: list[int]) -> int:
    """自动阈值：双峰中点（主策略，适合亮背景暗染色体）+ Otsu 兜底。"""
    hist = [0] * 256
    for v in gray:
        hist[v] += 1
    total = len(gray)
    if total == 0:
        return 128

    # 找前两大峰
    peaks = sorted(range(256), key=lambda i: hist[i], reverse=True)[:5]
    peaks = sorted(peaks)
    dark_peak = peaks[0]
    light_peak = peaks[-1]
    # 双峰间距足够大时取中点
    if light_peak - dark_peak > 50:
        return (dark_peak + light_peak) // 2

    # 兜底：标准 Otsu（取平台中点）
    sum_total = sum(i * hist[i] for i in range(256))
    sum_b, w_b = 0, 0
    best_vars = []
    for t in range(256):
        w_b += hist[t]
        if w_b == 0:
            continue
        w_f = total - w_b
        if w_f == 0:
            break
        sum_b += t * hist[t]
        m_b = sum_b / w_b
        m_f = (sum_total - sum_b) / w_f
        best_vars.append(w_b * w_f * (m_b - m_f) ** 2)
    max_var = max(best_vars) if best_vars else 0
    plateau = [t for t, v in enumerate(best_vars) if v >= max_var * 0.999]
    return plateau[len(plateau) // 2] if plateau else 128


def binary_mask(gray: list[int], threshold: int, invert: bool = True) -> list[int]:
    """二值化。染色体为深色在亮背景 → invert=True 后染色体为 1。"""
    if invert:
        return [1 if v < threshold else 0 for v in gray]
    return [1 if v >= threshold else 0 for v in gray]


# ---------------------------------------------------------------- F-02 质量指标
def laplacian_variance(gray: list[int], w: int, h: int) -> float:
    """Laplacian 方差：清晰度指标，值越小越模糊。"""
    if w < 3 or h < 3:
        return 0.0
    vals = []
    for y in range(1, h - 1):
        row = y * w
        for x in range(1, w - 1):
            c = gray[row + x]
            lap = (gray[row - w + x] + gray[row + w + x]
                   + gray[row + x - 1] + gray[row + x + 1] - 4 * c)
            vals.append(lap)
    if not vals:
        return 0.0
    mean = sum(vals) / len(vals)
    var = sum((v - mean) ** 2 for v in vals) / len(vals)
    return var


def saturation_ratio(gray: list[int]) -> float:
    """直方图饱和比例：>250 或 <5 的像素占比（过曝/过暗）。"""
    if not gray:
        return 0.0
    sat = sum(1 for v in gray if v >= 250 or v <= 5)
    return sat / len(gray)


def high_freq_energy_ratio(gray: list[int], w: int, h: int) -> float:
    """高频能量比：噪声指标。"""
    if w < 3 or h < 3:
        return 0.0
    hf, total = 0.0, 0.0
    for y in range(1, h - 1):
        row = y * w
        for x in range(1, w - 1):
            c = gray[row + x]
            dx = gray[row + x + 1] - c
            dy = gray[row + w + x] - c
            hf += dx * dx + dy * dy
            total += c * c
    return hf / (total + 1e-9)


def impurity_ratio(img: Image, mask: list[int]) -> float:
    """杂质比例：非背景且非染色体色域的像素占比。"""
    total = len(img.pixels)
    if total == 0:
        return 0.0
    imp = 0
    for (r, g, b), m in zip(img.pixels, mask):
        if m == 1:
            continue
        # 染色体色域偏蓝紫（b 相对高），背景偏暖
        # 若背景像素 b > r+20 视为杂质（异常色域）
        if b > r + 25:
            imp += 1
    return imp / total


def stain_gradient(gray: list[int], w: int, h: int) -> float:
    """染色均匀度：四角与中心区域亮度差的最大值。"""
    if w < 4 or h < 4:
        return 0.0
    def block_mean(x0, y0, bw, bh):
        s = 0
        cnt = 0
        for y in range(y0, min(y0 + bh, h)):
            row = y * w
            for x in range(x0, min(x0 + bw, w)):
                s += gray[row + x]
                cnt += 1
        return s / cnt if cnt else 0
    bw, bh = w // 4, h // 4
    regions = [
        block_mean(0, 0, bw, bh),
        block_mean(w - bw, 0, bw, bh),
        block_mean(0, h - bh, bw, bh),
        block_mean(w - bw, h - bh, bw, bh),
    ]
    return max(regions) - min(regions)


def quality_score(img: Image) -> dict:
    """F-02 质量综合评分。返回 {score, passed, reasons}。"""
    gray = to_grayscale(img)
    w, h = img.width, img.height
    reasons = []

    lap = laplacian_variance(gray, w, h)
    sat = saturation_ratio(gray)
    noise = high_freq_energy_ratio(gray, w, h)
    thresh = otsu_threshold(gray)
    mask = binary_mask(gray, thresh)
    imp = impurity_ratio(img, mask)
    grad = stain_gradient(gray, w, h)

    # 各分项 0-1
    s_lap = min(1.0, lap / 1000.0)
    s_sat = 1.0 - min(1.0, sat / 0.15)
    s_noise = 1.0 - min(1.0, noise / 0.5)
    s_imp = 1.0 - min(1.0, imp / 0.15)
    s_grad = 1.0 - min(1.0, grad / 60.0)

    if lap < 50:
        reasons.append(f"模糊：Laplacian 方差 {lap:.1f} < 50")
    if sat > 0.05:
        reasons.append(f"曝光异常：饱和比例 {sat:.3f} > 0.05")
    if imp > 0.08:
        reasons.append(f"杂质：非染色体色域占比 {imp:.3f} > 0.08")
    if grad > 30:
        reasons.append(f"染色不均：背景梯度 {grad:.1f} > 30")

    score = 0.25 * s_lap + 0.20 * s_sat + 0.20 * s_noise + 0.20 * s_imp + 0.15 * s_grad
    score = max(0.0, min(1.0, score))
    return {"score": round(score, 4), "passed": score >= 0.6,
            "reasons": reasons,
            "metrics": {"laplacian_var": round(lap, 2), "saturation": round(sat, 4),
                        "noise": round(noise, 4), "impurity": round(imp, 4),
                        "stain_grad": round(grad, 2)}}
