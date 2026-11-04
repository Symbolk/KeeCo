# A8 决策材料 · 09_karyotype SDPC 专有格式支持路线选项

- 日期：2026-11-03
- 范围：只读研究 + 写作，**不改动 09 任何代码**；供 C 档 C2 决策（① 维持不支持 / ② 为 09 放宽零依赖约束）
- 仓库根：`D:\yingyong\KeeCo`；项目路径：`D:\yingyong\KeeCo\ai4s_code\projects\09_karyotype`
- 截止背景：S7（09）榜单 11-06 截止（`ai4s_code/分析文档/12_九赛道交接总览.md:7`），自今日起约 3 天

## 1. 现状与依赖矛盾

### 1.1 SDPC 解析需要什么（代码实况）

**容器格式（`src/sdpc.py`，已逆向完成）**：

- 头部 magic `SQV`（实测头串 `SQV1.1.10.2024091`，`src/sdpc.py:73`）；在偏移 18..220 区间扫描全幅宽高与 tile 尺寸（合法 tile ∈ {128,256,512,672,1024}，`:76-86`）。
- 层级标记 `IFz\x00`：每层层号/列数/行数/payload 总长/结束偏移（`_parse_layer`，`:89-101`）；每层后跟 count×4 字节瓦片长度表（`table_offset = payload_offset - count*4`）；逐级缩层形成金字塔（`_layers`，`:104-129`）。
- 头部区内嵌 JPEG macro 预览与 BMP thumb（`_previews`，`:171-201`）——这是**无 libde265 时仍可导出的部分**。
- 自洽性已被测试钉死：`tests/test_smoke.py:115-133` 自建最小 mini.sdpc，断言尺寸/层级/瓦片字节原样读回。容器解析本身不依赖任何第三方库。

**瓦片解码（真正的依赖点）**：

- 瓦片编码为 **HEVC/H.265，4:2:0**，解码走 ctypes 调系统 libde265（`src/hevc.py`：`de265_new_decoder/push_data/flush/decode/get_next_picture/get_image_plane/free`，`:20-46,96-134`）；候选库名 `libde265.so.0 / libde265.so / libde265.dylib / de265.dll` + `find_library("de265")`（`:9-17`）。
- HEVC 解码调用点共 3 处：`src/sdpc.py:252`（瓦片导出）、`src/sdpc.py:285`（总览拼贴）、`export_cells.py:56,106`（细胞裁切）。

**numpy 使用点（全部函数内懒加载，边界清晰）**：

| 位置 | 用途 | 有无标准库回退 |
|---|---|---|
| `src/hevc.py:60-72` | YUV420→RGB | **有** `_yuv420_to_rgb_slow` 纯 Python 逐像素（`:75-93`），慢但不依赖 numpy |
| `src/cellframe.py:109-125` | 对照图画幅双线性缩放 | **无** |
| `export_cells.py:24-26,65-82` | mask 构建、跨瓦片画布拼贴 | **无**（另有 cv2 可选懒加载 `:28-33`，缺失时返回空） |

**懒加载边界与 serve 现状**：

- `serve.py` 模块级只 import `src.batch / src.pipeline / src.review / agentkit.a2a`（`:34-38`），**从不 import sdpc/hevc**；`.sdpc` 判定仅靠扩展名（`serve.py:49-50`）直接抛 `UnsupportedError("SDPC 通道依赖 libde265 解码与 numpy，本机不可用（unsupported）")`。
- HTTP 侧：`POST /analyze` 命中 `.sdpc` 返回 **501** `{"unsupported": true, "reason": ...}`（`serve.py:153-154`）；A2A 侧：任务正常 completed，载荷内联 `{"unsupported": true, ...}`（`serve.py:69-74`）。
- 推理链 `pipeline.analyze_slide`（`src/pipeline.py:13-100`）只吃 `imageio.load_image` 的 BMP/PNG 自研编解码（`src/imageio.py`，struct+zlib），与 SDPC 路径物理隔离。

**改动面结论**：容器解析与测试已就绪，缺的不是代码而是**运行时依赖可用性**。若走支持路线，代码改动集中在：摘掉 `serve.py:49-50` 扩展拒绝分支、F-01 接入层增加「.sdpc → 解码拼 RGB Image」分支、把 `test_a2a.py:89-95` 的 unsupported 断言替换为真实 .sdpc 端到端冒烟（现有 mini.sdpc fixture 的瓦片是裸 `b"TILE"`，不是 HEVC，端到端测试需要真 HEVC 瓦片样本）。

### 1.2 约束原文证据（引用）

| # | 原文（逐字） | 路径:行 |
|---|---|---|
| E1 | 「环境：`python3` = 3.8.10（语法兼容已验证 compileall 通过；勿用 3.9+ 特性）」 | `ai4s_code/BOOTSTRAP.md:6` |
| E2 | 「硬约束：零第三方依赖（仅标准库）；推理链路禁读 fixtures/ground_truth.json」 | `ai4s_code/BOOTSTRAP.md:7` |
| E3 | 「**零第三方依赖**：推理链路只用 Python 标准库；**数据预处理脚本可放宽**。」 | `ai4s_code/分析文档/12_九赛道交接总览.md:12` |
| E4 | 「零依赖约束｜官方真实数据规模（S2 244.7 GiB）与纯标准库处理能力冲突｜**数据预处理脚本可放宽；提交的推理链路仍保持纯标准库**」 | `ai4s_code/分析文档/11_远端官方数据核查与就绪度重评.md:127` |
| E5 | 「硬约束：仅使用 Python 标准库；推理链路不读取 ground_truth.json（仅 eval.py/tests 可读）。」 | `projects/09_karyotype/config.py:4` |
| E6 | 「纯标准库、离线可运行；镜像内不含样例以外的任何外部依赖。」 | `projects/09_karyotype/Dockerfile:2` |
| E7 | 「HTTP 服务入口（stdlib http.server，零第三方依赖）」 | `projects/09_karyotype/serve.py:2` |
| E8 | 「A2A 传输层共享助手（JSON-RPC 2.0 over HTTP，纯标准库，Python 3.8 兼容）。」 | `ai4s_code/agentkit/a2a.py:2` |
| E9 | 「官方 `.sdpc` 的瓦片是 HEVC。导出 PNG 时如果系统有 `libde265` 就用它解码，没有则只导出玻片里原有的 JPEG/BMP 预览」 | `projects/09_karyotype/README.md:6` |

**关键解读（矛盾的精确边界）**：约束并非一律禁止第三方，E3/E4 的既有裁决是「**推理链路**只用标准库；**数据预处理脚本可放宽**」。因此矛盾的本质不是「SDPC 能不能解码」，而是「**解码发生在哪个域**」：

- 解码在运行时推理链上（serve 收到 .sdpc 当场解码分析）→ 直接撞 E2/E5/E7 字面硬约束；
- 解码在赛前/离线预处理（`export_sdpc.py` / `export_cells.py` 批量转出 PNG/BMP，再喂纯标准库推理链）→ 落在 E3/E4 的明文豁免区内，现有两个 export 脚本正是这个角色。

证据一致性附注：`12_九赛道交接总览.md:96`（2026-10-29）把官方切片描述为「672×672 JPEG 瓦片金字塔」，与当前 README:6 / `src/sdpc.py` docstring 的「HEVC 瓦片」不一致；以当前代码与 README 为准（JPEG/BMP 仅指头部内嵌预览）。

## 2. 路线①：维持不支持（BMP/PNG 通道交付）

- **交付口径**：HTTP 501 / A2A `{"unsupported": true, "reason": "...libde265..."}` 如实返回；推理链只交付 BMP/PNG 输入的检出/计数/可疑标记 + overlay PNG + 人工复核回写（已实测：正常 38/40、异常 40/42，误差 ≤5%，见 `README.md:104-109`）。
- **影响面**：零代码改动；`test_a2a.py:89-95` 的 unsupported 断言、agent card 技能描述（`serve.py:91-97`）、README 交付说明（`:100-101`）均已是当前口径，自洽。
- **工作量**：≈0。
- **风险**：`12_九赛道交接总览.md:24` 已将 09 列为 D 级「官方图不可用 + SDPC 专有格式未解析」。**若官方验证数据全为 .sdpc 且评分管线直接喂 .sdpc 文件**，路线①意味着评分时 09 拿不到任何输入，交付缺口可能升级为评分零分；反之若评分方接受「PNG/BMP 输入」或认可赛前导出产物，则风险不存在。此风险的存在性取决于一个未确认事实（官方评分输入形态），这也是 C2 决策的前置问题。

## 3. 路线②：为 09 放宽零依赖约束

### 3.1 子方案 ②a：Docker 镜像内置 libde265 + numpy

- **依赖安装方式**：在 `Dockerfile`（当前 `python:3.14-slim`）中 `apt-get install -y libde265-0`（或从源码编译）+ `pip install numpy==1.24.4`。镜像自包含，评分方 `docker build && docker run` 即获得 SDPC 能力。
- **违反口径与豁免理由**：推理链运行时直接依赖系统库 + numpy，**违反 E2/E5/E7 的字面硬约束**；只能援引「官方数据为专有 HEVC 容器、无标准库解码路径」作为事实性豁免理由，等价于向评分方声明「本题目依赖超出标准库的运行时」。
- **竞赛规则冲突风险**：**高**。E2 是远端环境的明文硬约束；同类项目 README 已自述「评测环境无 pandas / numpy / LightGBM」（`projects/02_steel_fault_diagnosis/README.md:4`），说明评分机很可能不具备 pip/系统库安装条件。镜像内置依赖只有在评分方「接受 Docker 镜像原样运行」时才成立；若评分方在纯净 Python 3.8.10 裸机上跑 `python serve.py`，镜像内的依赖不随代码走，等于没有。
- **python 3.8 影响**：numpy 2.x 不支持 3.8，远端 3.8.10 需 pin `numpy==1.24.4`（3.8 末版）；当前 Dockerfile 用 python:3.14-slim 与 E1 的 3.8.10 语法兼容要求本身就存在口径张力，镜像内实测无法替代裸机 3.8 验收。
- **工作量（含回归）**：约 0.5–1.5 人日。Dockerfile 改两行；`serve.py` 摘分支 + F-01 加解码分支；新增真 HEVC 瓦片样本 fixture 与端到端冒烟；回归 test_smoke 17 项 + test_a2a 6 项 + eval 复核。
- **风险**：镜像/裸机验收环境不一致（本机 Windows 无 de265.dll，只能远端 Linux 验收）；依赖声明从「零第三方」变为事实非零，横向复盘的「9 赛道 · 0 第三方依赖」叙事（`横向复盘/路演PPT大纲.md:29`）需要同步修正。

### 3.2 子方案 ②b：独立解码服务 / 离线解码进程

- **依赖安装方式**：libde265+numpy 只存在于解码侧。两种形态：① **HTTP 微服务**（stdlib `http.server` 包一层 `src/sdpc.py:export_sdpc` / `export_cells.py`，收 .sdpc 路径，产出 PNG/BMP 路径或字节）；② **离线进程**（赛前在远端 Linux 用 `apt-get install libde265-0` + `pip install numpy==1.24.4`，批量把官方 .sdpc 导出为 PNG 瓦片/细胞图，纳入交付物）。
- **违反口径与豁免理由**：推理链与 serve.py **保持纯标准库不变**；依赖只存在于解码预处理域，**符合 E3「数据预处理脚本可放宽」与 E4 的既有裁决先例**。对约束的违反口径为「零」（按既有裁决框架），只需在交付材料中显式声明解码预处理域的依赖清单。
- **竞赛规则冲突风险**：**低**。推理链契约（E2/E5/E7/E8）全部保持；争议点仅在「评分方是否接受分两跳：先解码转图、再 analyze」。若评分输入必须单进程直吃 .sdpc，本方案不成立。
- **python 3.8 影响**：解码侧若用 3.8 跑需 pin numpy==1.24.4；推理侧代码无需任何版本动作。
- **工作量（含回归）**：微服务封装约 0.5 人日 + 联调；离线导出路径利用现成 `export_cells.py`（已是对照图画幅细胞图导出器）几乎零开发。推理链零回归。
- **风险**：多一个进程/端口的生命周期面（微服务挂 = 数据不可达，需在卡片与文档声明依赖）；A2A 对端从一跳变两跳，契约文档需写明「先解码后分析」顺序；验收环境需同时具备解码侧与推理侧两套环境。

## 4. 对比表

| 维度 | ① 维持不支持 | ②a 镜像内置 | ②b 独立解码/离线 |
|---|---|---|---|
| 交付完整性 | 仅 BMP/PNG 输入；.sdpc 输入 501 unsupported | .sdpc 全通道可用（含总览/瓦片/细胞图） | 推理链同①；解码产物可覆盖 .sdpc 官方数据 |
| 约束合规 | 完全合规（E2/E5/E7） | 违反推理链零依赖字面约束（E2/E5/E7），依赖评分方豁免 | 推理链保持合规；解码侧落 E3/E4 预处理豁免区 |
| 工作量 | ≈0 | 0.5–1.5 人日（含真 HEVC fixture 与端到端测试） | ≈0.5 人日封装 / 离线导出近零开发；推理链零回归 |
| 主要风险 | 官方验证数据若全为 .sdpc → 评分零分缺口 | 评分机无 Docker/系统库则能力不随代码走；3.8 pin 与镜像口径张力 | 两跳契约复杂度；解码服务生命周期与验收一致性 |
| 可维护性 | 最高 | 依赖膨胀、跨环境复现难 | 推理链不膨胀；解码域独立演进 |
| 对 A2A 契约影响 | 无（现状即契约） | agent card 与 `test_sdpc_unsupported` 需从 unsupported 改为支持声明（契约增强） | 推理侧卡片不变；解码服务需另起卡片/端口声明（新契约） |

## 5. 本机探测结果（2026-11-03，Windows 本机，非远端评分机）

- **Python**：本机为 3.14.7（DoubaoWork sandbox runtime），**不是** E1 的远端 3.8.10；本机探测结果不代表远端评分环境。
- **numpy**：初始未安装；该 Python 禁用 user site-packages（`--user` 报「User site-packages are disabled」）；改装到 TEMP 探针目录后 **numpy 2.5.4 导入成功**（`import numpy` 通过），探针目录已清理。注意：远端 3.8.10 只能用 `numpy==1.24.4`，numpy 2.x 不兼容。
- **libde265**：PATH 无 `de265*`；`C:\Windows\System32 / SysWOW64 / Windows` 均无 `*de265*` 文件；`ctypes.util.find_library("de265")` 返回 `None` → **本机无 libde265，09 的 Windows 端 HEVC 解码当前不可用**（与 serve.py 的 unsupported 口径一致）。Linux 远端可经 `apt-get install libde265-0` 获得，09 `hevc.py` 的候选名 `libde265.so.0/.so` 与之匹配。

## 6. 结论建议（供 C2 / 用户定夺）

**倾向路线 ②b（解码归预处理域，推理链保持纯标准库），并以一个前置确认作为分支条件**：

1. 先确认官方评分输入形态（评分管线是否直接喂 .sdpc 文件、是否接受 Docker/分跳）。
2. 若评分输入已是/可接受 PNG/BMP 或赛前导出产物 → 选 ②b 的离线导出形态（`export_cells.py` 现成），推理链零改动、约束零违反；路线①亦可接受。
3. 若评分必须单进程直吃 .sdpc 且允许镜像内置依赖 → 选 ②a，但须在交付材料显式声明豁免理由与 numpy pin（3.8 → 1.24.4）。
4. 路线①仅在确认「官方验证数据非 .sdpc」或「接受 BMP/PNG 交付口径」时风险闭合；否则不建议单独承担「全 .sdpc 评分 → 零输入」缺口。

最终决策由用户 / C2 做出；本材料仅提供选项、证据与倾向，未实施任何代码变更。
