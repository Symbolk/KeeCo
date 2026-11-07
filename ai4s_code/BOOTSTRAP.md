# AI4S 比赛代码接管引导（远端）

## 布局
- 代码：`/data/ai4s_code/`（projects/ 9 个赛道 + 分析文档/ + 横向复盘/ + 开发文档/）
- 官方数据：`/data/opc赛事/`（9 个数据材料文件夹，共 249G，含 orders.csv、SDPC、rar 等）
- 环境：`python3` = 3.8.10（语法兼容已验证 compileall 通过；勿用 3.9+ 特性）
- 硬约束：零第三方依赖（仅标准库）；推理链路禁读 fixtures/ground_truth.json

## 上手顺序
1. 先读 `分析文档/12_九赛道交接总览.md`（全局视图 + 动工顺序）
2. 主攻赛道读各 HANDOFF/README，如 `projects/07_capacity_scheduling/HANDOFF.md`
3. 重建数据与 fixtures（示例 S6）：
   ```bash
   cd /data/ai4s_code/projects/07_capacity_scheduling
   mkdir -p data
   cp '/data/opc赛事/有限产能智能排产与动态重排智能体数据材料-34（数据待发）-待keeco验证/上报文件/orders.csv' data/
   python3 fixtures/_build.py
   python3 run.py && python3 eval.py
   ```
4. 其他赛道：把各自数据从 /data/opc赛事 对应文件夹拷入项目 data/，按 README 重建

## 已验证（2026-10-29）
- S6 在远端 3.8 环境实跑通过：fixtures 重建成功、run.py 全链路 0 违反
- 文档中的 `d:\lel_work\...` 路径是本机开发路径，远端等价根目录为 `/data/ai4s_code`

## 数据就绪核查（2026-10-30 实测）

| 赛道 | 官方数据（/data/opc赛事 下） | 状态 |
|---|---|---|
| 07 S6 排产 | `有限产能...-34（数据待发）.../上报文件/`：`orders.csv` 9.6K（120 单）、`J599Z圆形电连接器工艺路线.docx` 71K、`J599Z_产品结构树.html` 70K | **已接入**：拷入项目 `data/` 后 `python3 fixtures/_build.py` 生成 165 批/1155 工序，run.py 实跑通过 |
| 08 S10 叶轮 | `开式叶轮...-14（数据待发）.../开式叶轮机加工工艺参数智能推荐智能体8562188.zip` 29.7M，**已解压**到 `数据-美云数智-.../`：刀具参数.png、加工方案&工艺路线.docx、机床及加工能力.pdf、叶轮材料.xlsx、叶轮3D.rar | **8 个 STEP 已解出**。2026-11-02 起带面的 STEP 可网格化，`python run.py --model <官方.stp>`。`AMI4011-Z1` 已提取几何。默认演示和 14/14 仍是合成 STL。docx 是图片，xlsx 是物理性能。详见项目 README「官方数据现状」 |
| 01/02/03/04/05/06/09 | 各数据材料文件夹（06 为 245G publish 集，09 为 SDPC 专有格式） | 按各项目 README 接入，未逐一复核 |

### 工具与环境变更（已执行）
- 远端已 `apt-get install p7zip-full p7zip-rar`（支持 RAR5 解压）；用法：`7z x -y <file>.rar`
- `/data` 剩余 467G（解 06 的 245G publish 集前请先确认余量）

模型凭据通过运行环境的 `AGENT_LLM_API_KEY` 注入。设置 `AGENT_LLM_URL` 和 `AGENT_LLM_MODEL` 可直接运行，也可用本地忽略的 `agentkit/llm.json` 指定地址和模型。
