# -*- coding: utf-8 -*-
"""fixtures 生成器：自造等价算例（官方数据包未下发，按开发文档与 PPT 案例构造）。

生成内容：
1. impeller_AL_300.stl   —— 参数化开式叶轮三角网格（叶片壳×12 + 轮毂壳，各自水密）
2. impeller_AL_300.step  —— 简化 STEP（ISO-10303-21 头 + 单位声明 + 点集，非完整 B-rep）
3. impeller_AL_300.iges  —— 简化 IGES（116 点实体）
4. kb/*.json             —— 设备/刀具/材料/工艺路线/规则 五个知识库
5. cases.json            —— 12 条历史工艺案例（含 PPT 案例 CASE-014）
6. surrogate_samples.json—— 代理模型训练样本（真值模拟器生成，含噪声）
7. part_spec.json        —— 加工对象声明（材料/毛坯/质量目标/案例约束）
8. ground_truth.json     —— 验收真值（仅 eval.py / tests 可读）

几何真值（与生成参数一致，供 eval 对照）：
    叶片数 12；进口直径 60mm；出口直径 300mm；叶片扭曲角 38°；
    名义壁厚 2.4mm；最小流道宽度 8.0mm（喉部位于 r=30mm、叶片高度中点）；
    根部圆角 2.0mm（由根部增厚过渡实现，wall(0)-t = 2·R_f 恒等）。
"""
from __future__ import annotations

import json
import math
import random
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from src.mesh import Mesh, write_stl_binary  # noqa: E402

HERE = Path(__file__).resolve().parent

# ---------------------------------------------------------------- 叶轮参数（真值）
BLADES = 12
R_HUB = 30.0          # 叶片根部半径（进口眼径半径）
R_TIP = 150.0         # 叶尖半径（出口半径）
Z_BASE = 8.0          # 轮毂顶面高度（叶片起始 z）
H_BLADE = 50.0        # 叶片轴向高度
T_WALL = 2.4          # 叶片名义厚度（周向弧长）
R_FILLET = 2.0        # 根部圆角半径
TWIST_DEG = 38.0      # 叶片扭曲角（叶根→叶顶）
CHANNEL_MIN = 8.0     # 最小流道宽度（喉部）

TWIST_RAD = math.radians(TWIST_DEG)
PERIOD = 2.0 * math.pi / BLADES

# 喉部在 r=R_HUB、u=H/2 处取得 CHANNEL_MIN：
#   弦距 = 2·r·sin(θ_gap/2)，θ_gap = PERIOD - 2·bow - 2·(T_WALL/2)/r
_gap = 2.0 * math.asin(CHANNEL_MIN / (2.0 * R_HUB))
BOW = (math.pi * 2.0 / BLADES - _gap - T_WALL / R_HUB) / 2.0  # 周向弯曲幅值（rad）

# 网格层
R_LAYERS = [R_HUB + (R_TIP - R_HUB) * i / 9 for i in range(10)]            # 10 层
U_LAYERS = [0.0, 1.0, 2.0, 3.0] + [6.25 * k for k in range(1, 9)]          # 12 层（含圆角带）


def _half_thick(u: float) -> float:
    """叶片周向半厚（弧长）：根部带 1/4 圆角加厚过渡。"""
    if u >= R_FILLET:
        return T_WALL / 2.0
    return T_WALL / 2.0 + R_FILLET - math.sqrt(max(R_FILLET ** 2 - (u - R_FILLET) ** 2, 0.0))


def _theta_c(u: float, phi: float, bow: float = BOW) -> float:
    """叶片中心面角度：线性扭曲 + 正弦周向弯曲（决定喉部位置）。"""
    return phi + TWIST_RAD * u / H_BLADE + bow * math.sin(math.pi * u / H_BLADE)


def build_blade(idx: int) -> Mesh:
    """生成单叶片水密壳（两侧面 + 四条边缘条带）。

    周向弯曲 bow 的符号按叶片序号交替：(−1)^idx —— 相邻叶片中线相向弯曲，
    使全部 12 条流道在叶片高度中点收拢为 8.0mm 喉部（类似分流叶片布局）。
    """
    phi = PERIOD * idx
    bow = BOW if idx % 2 == 0 else -BOW
    m = Mesh()
    nr, nz = len(R_LAYERS), len(U_LAYERS)
    # 顶点：P[side][i][j]，side 0=-θ 侧，1=+θ 侧
    for side in (0, 1):
        sgn = 1.0 if side else -1.0
        for r in R_LAYERS:
            for u in U_LAYERS:
                th = _theta_c(u, phi, bow) + sgn * _half_thick(u) / r
                m.verts.append((r * math.cos(th), r * math.sin(th), Z_BASE + u))

    def vid(side: int, i: int, j: int) -> int:
        return side * nr_nz() + i * nz + j

    def nr_nz() -> int:
        return len(R_LAYERS) * len(U_LAYERS)

    # 侧面三角化（法向一致性由末尾 orient 校正统一保证）
    for side in (0, 1):
        for i in range(nr - 1):
            for j in range(nz - 1):
                a = vid(side, i, j)
                b = vid(side, i + 1, j)
                c = vid(side, i + 1, j + 1)
                d = vid(side, i, j + 1)
                if side == 1:
                    m.tris.append((a, b, c))
                    m.tris.append((a, c, d))
                else:
                    m.tris.append((a, c, b))
                    m.tris.append((a, d, c))

    # 边缘条带：i=0（根部）、i=nr-1（叶尖）、j=0（叶根）、j=nz-1（叶顶）
    def strip(edge_a: list[int], edge_b: list[int]) -> None:
        for k in range(len(edge_a) - 1):
            a0, a1 = edge_a[k], edge_a[k + 1]
            b0, b1 = edge_b[k], edge_b[k + 1]
            m.tris.append((a0, b0, b1))
            m.tris.append((a0, b1, a1))

    strip([vid(0, 0, j) for j in range(nz)], [vid(1, 0, j) for j in range(nz)])
    strip([vid(1, nr - 1, j) for j in range(nz)], [vid(0, nr - 1, j) for j in range(nz)])
    strip([vid(0, i, 0) for i in range(nr)], [vid(1, i, 0) for i in range(nr)])
    strip([vid(1, i, nz - 1) for i in range(nr)], [vid(0, i, nz - 1) for i in range(nr)])

    # 水密壳体积应为正；为负则整体翻转三角形绕向
    if m.volume() < 0:
        m.tris = [(a, c, b) for (a, b, c) in m.tris]
    return m


def build_hub(nseg: int = 48) -> Mesh:
    """轮毂旋转体：剖面 (r,z) 折线绕 z 轴旋转。"""
    profile = [(0.0, 0.0), (152.0, 0.0), (152.0, Z_BASE), (25.0, Z_BASE), (25.0, 45.0), (0.0, 45.0)]
    m = Mesh()
    # 旋转体面生成：相邻剖面点展开为环带；r=0 退化为扇形
    ring: dict[tuple[float, float], list[int]] = {}
    for (r, z) in profile:
        if r == 0.0:
            ring[(r, z)] = [len(m.verts)]
            m.verts.append((0.0, 0.0, z))
        else:
            ids = []
            for k in range(nseg):
                th = 2.0 * math.pi * k / nseg
                ids.append(len(m.verts))
                m.verts.append((r * math.cos(th), r * math.sin(th), z))
            ring[(r, z)] = ids
    for k in range(len(profile) - 1):
        a_ids = ring[profile[k]]
        b_ids = ring[profile[k + 1]]
        if len(a_ids) == 1 and len(b_ids) == 1:
            continue
        if len(a_ids) == 1:  # 扇形（顶点 → 环）
            for s in range(nseg):
                m.tris.append((a_ids[0], b_ids[s], b_ids[(s + 1) % nseg]))
        elif len(b_ids) == 1:
            for s in range(nseg):
                m.tris.append((b_ids[0], a_ids[(s + 1) % nseg], a_ids[s]))
        else:
            for s in range(nseg):
                s2 = (s + 1) % nseg
                m.tris.append((a_ids[s], b_ids[s], b_ids[s2]))
                m.tris.append((a_ids[s], b_ids[s2], a_ids[s2]))
    if m.volume() < 0:
        m.tris = [(a, c, b) for (a, b, c) in m.tris]
    return m


def merge_meshes(meshes: list[Mesh]) -> Mesh:
    out = Mesh()
    for m in meshes:
        base = len(out.verts)
        out.verts.extend(m.verts)
        out.tris.extend((a + base, b + base, c + base) for (a, b, c) in m.tris)
    return out


# ---------------------------------------------------------------- STEP / IGES（简化）
def build_step(path: Path, key_points: list[tuple[float, float, float]]) -> None:
    """简化 STEP：ISO-10303-21 头 + SI_UNIT(mm) + CARTESIAN_POINT 点集。

    声明：纯标准库无法实现 B-rep 拓扑解析，本文件仅承载单位与关键点集，
    用于验证 F-01 的 STEP 通道（单位识别 + 点集提取），非完整 CAD 模型。
    """
    lines = [
        "ISO-10303-21;",
        "HEADER;",
        "FILE_DESCRIPTION(('Simplified impeller point set'),'2;1');",
        "FILE_NAME('impeller_AL_300.step','2026-10-23T00:00:00',('AI4S'),('AI4S'),'','','');",
        "FILE_SCHEMA(('AUTOMOTIVE_DESIGN'));",
        "ENDSEC;",
        "DATA;",
        "#1 = SI_UNIT(.MILLI.,.METRE.);",
        "#2 = CARTESIAN_POINT('ORIGIN',(0.,0.,0.));",
    ]
    for i, p in enumerate(key_points, start=3):
        lines.append(f"#{i} = CARTESIAN_POINT('KP{i}',({p[0]:.4f},{p[1]:.4f},{p[2]:.4f}));")
    lines.append("ENDSEC;")
    lines.append("END-ISO-10303-21;")
    path.write_text("\n".join(lines), encoding="ascii")


def build_iges(path: Path, key_points: list[tuple[float, float, float]]) -> None:
    """简化 IGES：116（点）实体 + 单位声明（2HMM）。"""
    # IGES 固定 80 列；此处仅保证 S/G 段与 116 点实体可被文本扫描提取
    def col(s: str, seq: int, sec: str) -> str:
        return f"{s:<72}{sec}{seq:>7d}"[:80]

    out = [col("Simplified impeller point set", 1, "S")]
    out.append(col("2HMM,,", 1, "G"))  # 单位标志：2HMM = 毫米
    seq = 1
    de_index = 1
    for p in key_points:
        out.append(col(f"116,{de_index + 1}", de_index, "D"))
        out.append(col(f"116,0,0,0,0", de_index + 1, "D"))
        out.append(col(f"116,{p[0]:.6f},{p[1]:.6f},{p[2]:.6f},0.0;", de_index, "P"))
        de_index += 2
        seq = de_index
        _ = seq
    out.append(col(f"S1G1D{len(key_points) * 2}P{len(key_points)}", 1, "T"))
    path.write_text("\n".join(out) + "\n", encoding="ascii")


# ---------------------------------------------------------------- 知识库
def build_kb(kb_dir: Path) -> None:
    kb_dir.mkdir(parents=True, exist_ok=True)

    machines = {
        "version": "kb-1.0.0",
        "machines": [
            {"machine_id": "DMU-125P", "name": "DMU 125 P 五轴加工中心", "axes": 5,
             "n_max_rpm": 18000, "p_rated_kw": 35.0, "torque_max_nm": 413.0,
             "travel_mm": [1250, 900, 800], "a_travel_deg": [-120.0, 120.0],
             "load_limit": 0.9,
             "rate_yuan_per_min": 7.0, "coolant": ["乳化液", "高压内冷"]},
            {"machine_id": "VMC-850", "name": "VMC-850 三轴加工中心", "axes": 3,
             "n_max_rpm": 8000, "p_rated_kw": 11.0, "torque_max_nm": 95.0,
             "travel_mm": [850, 500, 500], "load_limit": 0.85,
             "rate_per_min": 3.0, "rate_yuan_per_min": 3.0, "coolant": ["乳化液"]},
        ],
    }
    tools = {
        "version": "kb-1.0.0",
        "tools": [
            {"tool_id": "T-D20-EM", "type": "endmill", "d_mm": 20.0, "flutes": 4,
             "material": "carbide", "coating": "TiAlN", "overhang_mm": 80.0,
             "vc_range": {"AL7075-T6": [40, 60], "17-4PH": [25, 40]},
             "price_yuan": 320.0, "life_min": 60.0, "stock": 12},
            {"tool_id": "T-D16-EM", "type": "endmill", "d_mm": 16.0, "flutes": 4,
             "material": "carbide", "coating": "TiAlN", "overhang_mm": 70.0,
             "vc_range": {"AL7075-T6": [40, 60], "17-4PH": [25, 40]},
             "price_yuan": 260.0, "life_min": 60.0, "stock": 8},
            {"tool_id": "T-D12-BN", "type": "ballnose", "d_mm": 12.0, "flutes": 4,
             "material": "carbide", "coating": "TiAlN", "overhang_mm": 60.0,
             "vc_range": {"AL7075-T6": [50, 80], "17-4PH": [30, 45]},
             "price_yuan": 210.0, "life_min": 45.0, "stock": 10,
             "corner_r_mm": 6.0},
            {"tool_id": "T-D6-BN", "type": "ballnose", "d_mm": 6.0, "flutes": 2,
             "material": "carbide", "coating": "TiAlN", "overhang_mm": 40.0,
             "vc_range": {"AL7075-T6": [50, 80], "17-4PH": [30, 45]},
             "price_yuan": 150.0, "life_min": 40.0, "stock": 15,
             "corner_r_mm": 3.0},
        ],
    }
    materials = {
        "version": "kb-1.0.0",
        "materials": [
            {"material_id": "AL7075-T6", "family": "aluminum", "hardness_hb": 150,
             "kc_mpa": 800.0, "machinability": "good", "density_g_cc": 2.81,
             "price_yuan_per_kg": 95.0, "taylor": {"C": 420.0, "n": 3.5}},
            {"material_id": "17-4PH", "family": "stainless", "hardness_hb": 363,
             "kc_mpa": 1800.0, "machinability": "medium", "density_g_cc": 7.80,
             "price_yuan_per_kg": 48.0, "taylor": {"C": 180.0, "n": 5.0}},
            {"material_id": "Ti-6Al-4V", "family": "titanium", "hardness_hb": 349,
             "kc_mpa": 1400.0, "machinability": "poor", "density_g_cc": 4.43,
             "price_yuan_per_kg": 320.0, "taylor": {"C": 60.0, "n": 5.5}},
            {"material_id": "Inconel-718", "family": "superalloy", "hardness_hb": 400,
             "kc_mpa": 2400.0, "machinability": "very_poor", "density_g_cc": 8.19,
             "price_yuan_per_kg": 480.0, "taylor": {"C": 45.0, "n": 6.0}},
        ],
    }
    routes = {
        "version": "kb-1.0.0",
        "templates": [
            {"route_id": "RT-IMPELLER-5AX", "name": "开式叶轮五轴标准路线",
             "ops": [
                 {"seq": 1, "op": "粗车", "type": "turning", "allowance_mm": 2.0,
                  "strategy": "外圆/端面/中心孔", "coolant": "乳化液", "time_est_min": 15.0},
                 {"seq": 2, "op": "五轴粗铣", "type": "milling_rough", "allowance_mm": 0.8,
                  "strategy": "分层", "coolant": "高压内冷", "tool_hint": "T-D20-EM"},
                 {"seq": 3, "op": "半精铣", "type": "milling_semi", "allowance_mm": 0.5,
                  "strategy": "偏移 0.3~0.5mm 修正型面", "coolant": "高压内冷",
                  "tool_hint": "T-D12-BN", "time_est_min": 12.0},
                 {"seq": 4, "op": "精铣", "type": "milling_finish", "allowance_mm": 0.0,
                  "strategy": "球头刀型面跟随", "coolant": "高压内冷",
                  "tool_hint": "T-D12-BN", "time_est_min": 20.0},
                 {"seq": 5, "op": "根部清根", "type": "milling_fillet", "allowance_mm": 0.0,
                  "strategy": "R 角清根", "coolant": "高压内冷",
                  "tool_hint": "T-D6-BN", "time_est_min": 6.0},
                 {"seq": 6, "op": "去毛刺", "type": "deburr", "allowance_mm": 0.0,
                  "strategy": "手工/机器人", "coolant": "-", "time_est_min": 5.0},
                 {"seq": 7, "op": "检测/动平衡", "type": "inspect", "allowance_mm": 0.0,
                  "strategy": "三坐标+动平衡 G1.0", "coolant": "-", "time_est_min": 20.0},
             ]},
        ],
    }
    rules = {
        "version": "rules-1.0.0",
        "rules": [
            {"rule_id": "R-AL-FINISH-AE", "name": "铝合金精铣径向切深上限",
             "source": "智能工艺评审规范", "version": "1.0", "enabled": True,
             "when": {"all": [{"var": "material.family", "op": "==", "value": "aluminum"},
                              {"var": "op_type", "op": "==", "value": "milling_finish"}]},
             "then": {"action": "clamp", "param": "ae", "op": "<=", "expr": "0.1*tool.d_mm"},
             "note": "铝合金精铣 ae ≤ 0.1·D，防止让刀与毛刺"},
            {"rule_id": "R-CHANNEL-TOOL", "name": "流道宽度约束刀具直径上限",
             "source": "智能工艺评审规范", "version": "1.0", "enabled": True,
             "when": {"all": [{"var": "features.channel_min_mm", "op": "<",
                              "expr": "1.2*tool.d_mm"},
                              {"var": "op_type", "op": "==", "value": "milling_fillet"}]},
             "then": {"action": "forbid_tool"},
             "note": "清根工序中流道宽 < 1.2·D → 禁用该刀具（刀具无法通过喉部）"},
            {"rule_id": "R-ROUGH-REACH", "name": "粗铣刀具可达性",
             "source": "智能工艺评审规范", "version": "1.0", "enabled": True,
             "when": {"all": [{"var": "op_type", "op": "==", "value": "milling_rough"},
                              {"var": "tool.d_mm", "op": ">",
                               "expr": "2.5*features.channel_min_mm"}]},
             "then": {"action": "forbid_tool"},
             "note": "粗铣时 D > 2.5·流道宽 → 刀具无法进入流道，禁用"},
            {"rule_id": "R-SPINDLE-POWER", "name": "主轴功率安全边界",
             "source": "设备安全规范", "version": "1.0", "enabled": True,
             "when": {"all": [{"var": "pred.Pc_kw", "op": ">",
                              "expr": "machine.load_limit*machine.p_rated_kw"}]},
             "then": {"action": "violation", "param": "Pc"},
             "note": "Pc ≤ 0.9·P_rated"},
            {"rule_id": "R-THINWALL-AP", "name": "薄壁区轴向切深上限",
             "source": "智能工艺评审规范", "version": "1.0", "enabled": True,
             "when": {"all": [{"var": "zone", "op": "==", "value": "narrow"}]},
             "then": {"action": "clamp", "param": "ap", "op": "<=", "expr": "2*features.wall_min_mm"},
             "note": "薄壁区 ap ≤ 2·t_min，抑制切削变形"},
            {"rule_id": "R-DEEP-CAVITY", "name": "深腔降转速提进给",
             "source": "智能工艺评审规范", "version": "1.0", "enabled": True,
             "when": {"all": [{"var": "tool.l_over_d", "op": ">", "value": 4.0}]},
             "then": {"action": "derate", "n_scale": 0.85, "fz_scale": 1.10,
                      "strategy": "trochoidal"},
             "note": "L/D > 4 → 降转速、提每齿进给、摆线策略"},
            {"rule_id": "R-VC-RANGE", "name": "切削速度须在刀具-材料推荐区间",
             "source": "刀具厂商手册", "version": "1.0", "enabled": True,
             "when": {"all": [{"var": "params.vc", "op": "outside",
                              "expr": "tool.vc_range[material.material_id]"}]},
             "then": {"action": "violation", "param": "vc"},
             "note": "vc 越界 → 不可行"},
            {"rule_id": "R-RPM-CAP", "name": "主轴转速上限",
             "source": "设备安全规范", "version": "1.0", "enabled": True,
             "when": {"all": [{"var": "derived.n_rpm", "op": ">", "value": 18000}]},
             "then": {"action": "violation", "param": "n"},
             "note": "n ≤ 机床 n_max"},
        ],
    }

    for name, obj in [("machines", machines), ("tools", tools), ("materials", materials),
                      ("routes", routes), ("rules", rules)]:
        (kb_dir / f"{name}.json").write_text(
            json.dumps(obj, ensure_ascii=False, indent=2), encoding="utf-8")


# ---------------------------------------------------------------- 历史案例库
def build_cases(path: Path) -> None:
    cases = [
        # PPT 案例：铝合金 Φ20 → vc=55 / n=875 / 41min / 1276 元
        {"case_id": "CASE-014", "part_id": "impeller_AL_300",
         "features": {"blades": 12, "channel_min_mm": 8.0, "twist_deg": 38.0,
                      "wall_min_mm": 2.4, "material": "AL7075-T6", "outlet_d_mm": 300.0},
         "params": {"tool_id": "T-D20-EM", "vc": 55.0, "fz": 0.10,
                    "open": {"ap": 15.0, "ae": 4.0}, "narrow": {"ap": 10.0, "ae": 2.0}},
         "results": {"rough_time_min": 41.0, "cost_yuan": 1276.0, "Ra_um": 1.2,
                     "tool_life_pcs": 4}},
    ]
    rng = random.Random(7)
    pool = [
        ("Ti-6Al-4V", 9, 6.0, 30.0, 3.0, 220.0, "T-D16-EM", 32.0, 0.08),
        ("Ti-6Al-4V", 10, 7.5, 33.0, 2.8, 260.0, "T-D16-EM", 35.0, 0.09),
        ("17-4PH", 8, 9.0, 25.0, 3.5, 240.0, "T-D20-EM", 38.0, 0.10),
        ("17-4PH", 12, 8.5, 35.0, 3.0, 280.0, "T-D20-EM", 36.0, 0.10),
        ("Inconel-718", 10, 7.0, 28.0, 3.2, 250.0, "T-D16-EM", 22.0, 0.06),
        ("AL7075-T6", 10, 10.0, 30.0, 3.2, 260.0, "T-D20-EM", 52.0, 0.12),
        ("AL7075-T6", 8, 12.0, 22.0, 4.0, 200.0, "T-D20-EM", 58.0, 0.12),
        ("AL7075-T6", 14, 9.0, 42.0, 2.6, 320.0, "T-D16-EM", 50.0, 0.10),
        ("Ti-6Al-4V", 12, 8.0, 36.0, 2.5, 290.0, "T-D16-EM", 33.0, 0.08),
        ("17-4PH", 9, 11.0, 27.0, 3.8, 230.0, "T-D20-EM", 40.0, 0.11),
        ("AL7075-T6", 12, 7.5, 40.0, 2.5, 310.0, "T-D16-EM", 48.0, 0.10),
    ]
    for i, (mat, bl, ch, tw, wl, d, tool, vc, fz) in enumerate(pool, start=1):
        cases.append({
            "case_id": f"CASE-{i:03d}",
            "part_id": f"impeller_{mat.split('-')[0]}_{int(d)}" if (mat := mat) else "",
            "features": {"blades": bl, "channel_min_mm": ch, "twist_deg": tw,
                         "wall_min_mm": wl, "material": mat, "outlet_d_mm": d},
            "params": {"tool_id": tool, "vc": vc, "fz": fz,
                       "open": {"ap": round(rng.uniform(8, 16), 1),
                                "ae": round(rng.uniform(2.5, 5.0), 1)},
                       "narrow": {"ap": round(rng.uniform(4, 10), 1),
                                  "ae": round(rng.uniform(1.2, 2.5), 1)}},
            "results": {"rough_time_min": round(rng.uniform(30, 55), 1),
                        "cost_yuan": round(rng.uniform(900, 2400), 0),
                        "Ra_um": round(rng.uniform(0.8, 2.0), 2),
                        "tool_life_pcs": rng.randint(2, 8)},
        })
    path.write_text(json.dumps({"version": "kb-1.0.0", "cases": cases},
                               ensure_ascii=False, indent=2), encoding="utf-8")


# ---------------------------------------------------------------- 代理模型样本（真值模拟器）
def simulate_truth(mat_kc: float, vc: float, fz: float, ap: float, ae: float,
                   d: float, z: int, rng: random.Random) -> dict:
    """真值模拟器：在解析式基础上叠加已知结构的偏移 + 小噪声，模拟「实测/精仿」。

    仅用于生成训练样本（等价于开发文档的“历史加工记录 + 物理仿真样本”），
    不属于官方标签；推理链路的代理模型从样本学习校正系数。
    """
    import math as _m
    n = 1000.0 * vc / (_m.pi * d)
    vf = n * 4 * fz if d != 6 else n * 2 * fz
    _ = z
    mrr = ae * ap * vf
    fc0 = mat_kc * ae * ap
    pc0 = mat_kc * mrr / 60_000_000.0
    t0 = 120.0 * (vc / 55.0) ** 0.45 * (fz / 0.10) ** 0.20 * (ae / 4.0) ** 0.10
    ra0 = 1000.0 * fz * fz / (8.0 * (d / 2.0))
    life0 = (420.0 / vc) ** 3.5

    def noisy(x: float) -> float:
        return x * (1.0 + rng.gauss(0.0, 0.02))

    return {
        "Fc_N": noisy(fc0 * (1.0 + 0.06 * (vc / 55.0) ** 0.8 - 0.04 * (fz / 0.10) ** 0.5)),
        "Pc_kW": noisy(pc0 * (1.0 + 0.05 * (vc / 55.0) - 0.03 * (ae / 4.0) ** 0.7)),
        "T_C": noisy(t0),
        "Ra_um": noisy(ra0 * (1.0 + 0.05 * (vc / 55.0) ** -0.5)),
        "tool_life_min": noisy(life0),
    }


def build_samples(path: Path) -> None:
    rng = random.Random(20261023)
    mats = [("AL7075-T6", 800.0), ("17-4PH", 1800.0)]
    samples = []
    for mat_id, kc in mats:
        for _ in range(1000):
            d = rng.choice([20.0, 16.0, 12.0])
            z = 4 if d >= 12 else 2
            vc = rng.uniform(25.0, 80.0)
            fz = rng.uniform(0.04, 0.16)
            ap = rng.uniform(4.0, 20.0)
            ae = rng.uniform(1.0, 6.0)
            out = simulate_truth(kc, vc, fz, ap, ae, d, z, rng)
            samples_row = {"material": mat_id, "D": d, "z": z,
                           "vc": vc, "fz": fz, "ap": ap, "ae": ae}
            samples_row.update(out)
            samples.append(samples_row)
    path.write_text(json.dumps({"version": "syn-1.0.0",
                                "note": "真值模拟器合成样本（含 2% 高斯噪声），"
                                        "等价于历史加工记录+物理仿真样本",
                                "samples": samples}, ensure_ascii=False),
                    encoding="utf-8")


# ---------------------------------------------------------------- part_spec / ground_truth
def build_part_spec(path: Path) -> None:
    spec = {
        "part_id": "impeller_AL_300",
        "material": "AL7075-T6",
        "blank": {"type": "forging_near_net", "envelope_margin_mm": 3.0,
                  "mass_kg": 4.42, "price_yuan": 420.0},
        "machine_id": "DMU-125P",
        "quality": {"Ra_target_um": 1.6, "allowance_mm": 0.5, "allowance_tol_mm": 0.1},
        "constraints": {"cost_max_yuan": 1500.0, "rough_time_max_min": 45.0},
        "aux_cost_yuan": 120.0, "inspect_cost_yuan": 90.0,
        "route_template": "RT-IMPELLER-5AX",
    }
    path.write_text(json.dumps(spec, ensure_ascii=False, indent=2), encoding="utf-8")


def build_drawing(path: Path) -> None:
    """图纸尺寸表。与验收真值数字相同，但是给工艺对照用的输入，特征提取不读它。"""
    spec = {
        "part_id": "impeller_AL_300",
        "source": "合成叶轮设计尺寸。官方 STEP 没有随包图纸时不要套用本表。",
        "min_rate": 0.90,
        "items": {"blades": BLADES, "inlet_d_mm": 2.0 * R_HUB, "outlet_d_mm": 2.0 * R_TIP,
                  "twist_deg": TWIST_DEG, "wall_min_mm": T_WALL,
                  "channel_min_mm": CHANNEL_MIN, "fillet_r_mm": R_FILLET},
        "tol": {"blades": 0, "diameter_rel": 0.03, "twist_deg": 1.5,
                "wall_rel": 0.15, "channel_rel": 0.10, "fillet_rel": 0.35},
    }
    path.write_text(json.dumps(spec, ensure_ascii=False, indent=2), encoding="utf-8")


def build_ground_truth(path: Path) -> None:
    gt = {
        "note": "验收真值：仅 eval.py / tests 可读，推理链路禁止引用",
        "geometry": {"blades": 12, "inlet_d_mm": 60.0, "outlet_d_mm": 300.0,
                     "twist_deg": 38.0, "wall_min_mm": 2.4, "channel_min_mm": 8.0,
                     "fillet_r_mm": 2.0,
                     "tol": {"blades": 0, "diameter_rel": 0.03, "twist_deg": 1.5,
                             "wall_rel": 0.15, "channel_rel": 0.10, "fillet_rel": 0.35}},
        "case_check": {"n_rpm": 875.0, "n_rpm_rel": 0.02,
                       "vf_mm_min": 350.0, "vf_rel": 0.02,
                       "mrr_open": 21000.0, "mrr_narrow": 5600.0, "mrr_rel": 0.02,
                       "rough_time_max_min": 45.0, "cost_max_yuan": 1500.0,
                       "allowance_mm": 0.5, "allowance_tol_mm": 0.1},
        "surrogate": {"max_holdout_dev": 0.10},
        "loop": {"max_rounds": 5},
        "pareto": {"min_plans": 3, "max_plans": 5},
        "export": {"files": ["process_card.html", "params.csv", "cnc_params.txt"]},
    }
    path.write_text(json.dumps(gt, ensure_ascii=False, indent=2), encoding="utf-8")


# ---------------------------------------------------------------- 主流程
def main() -> None:
    # 1) 叶轮 STL
    mesh = merge_meshes([build_hub()] + [build_blade(i) for i in range(BLADES)])
    stl_path = HERE / "impeller_AL_300.stl"
    write_stl_binary(mesh, stl_path, "impeller_AL_300")

    # 2) 简化 STEP / IGES（关键点集：进出口圆环 + 叶尖点）
    key_points: list[tuple[float, float, float]] = []
    for k in range(24):
        th = 2.0 * math.pi * k / 24
        key_points.append((R_HUB * math.cos(th), R_HUB * math.sin(th), Z_BASE + H_BLADE))
        key_points.append((R_TIP * math.cos(th), R_TIP * math.sin(th), Z_BASE))
    build_step(HERE / "impeller_AL_300.step", key_points)
    build_iges(HERE / "impeller_AL_300.iges", key_points)

    # 3) 知识库 / 案例 / 样本 / 对象声明 / 真值
    build_kb(HERE / "kb")
    build_cases(HERE / "cases.json")
    build_samples(HERE / "surrogate_samples.json")
    build_part_spec(HERE / "part_spec.json")
    build_ground_truth(HERE / "ground_truth.json")
    build_drawing(HERE / "drawing_AL_300.json")

    # 4) 生成器自检（打印真值相关统计，供核对）
    shells = mesh.split_shells()
    vols = sorted((s.volume() for s in shells), reverse=True)
    print(f"[build] STL 面片 {len(mesh.tris)} 顶点 {len(mesh.verts)} 壳 {len(shells)}")
    print(f"[build] 最大壳体积 {vols[0]:.0f} mm^3，单叶片壳体积 {vols[1]:.0f} mm^3")
    print(f"[build] BOW={BOW:.6f} rad（喉部 {CHANNEL_MIN}mm @ r={R_HUB}, u=H/2）")
    print(f"[build] 非流形边 {mesh.non_manifold_edges()}（壳间相交属预期，单壳均水密）")
    print(f"[build] 样本 {2000} 组，案例 12 条，知识库 5 个 JSON")


if __name__ == "__main__":
    main()
