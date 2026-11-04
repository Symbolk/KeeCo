# 灵玑 OS 结构修订

当前主图为 [v23：操作系统目标范围调整](2026-10-09-lingji-os-host-targets-v23.md)。操作系统适配区暂时移除 iOS，保留 Android、Linux、Windows、macOS；其他内容沿用 v22。以下保留本文件对应版本的说明。

日期：2026-10-08。状态：依照用户最新确认绘制的概念图；其中机制与能力为候选内容，不代表已经实现。

最新主图为 [v12 图稿](../research/lingji-os-2026-10-08/lingji-os-structure-v12.png)，呈现说明见 [v12 连线说明与右侧高度](2026-10-08-lingji-os-layout-v12.md)，核心定义仍见 [v10：通用智能体共性基础设施](2026-10-08-lingji-os-core-v10.md)。v11 去掉小字，顶部左侧为“灵玑OS客户端形态”、右侧为“通用智能体应用”，AtomUI 提供接口连接到客户端区。底部操作系统适配、右侧技能评测与 Hub、能力转化路径均保留。以下保留 v5 修订记录，其中旧技能顺序与 ToC / ToB 行已被后续版本替代。

历史图稿：[v5 PNG](../research/lingji-os-2026-10-08/lingji-os-structure-v5.png) · [SVG](../research/lingji-os-2026-10-08/lingji-os-structure-v5.svg)。删除图内“沿用草图”“待细化”“暂不展开”等编辑说明；两组应用接口收至左侧四列，并改为连接服务边界的圆形提供接口。Skill Hub 区域向上延伸至接口行，运行时以“技能沉淀”箭头连接 Skill Hub。上层名称统一为 Agent Harness，去掉 Runtime / Context 并列副标题；上下文策略保留在 Harness 内。尺寸为 3840 × 2238。

## 本轮落实的结构

1. 保留原草图三个范围：Harness、灵玑 OS、传统 OS；两条斜线带是真实的范围交集。
2. ToC / ToB 明确为系统承载或发行形态，放在靠近传统 OS 的区域。Android 与 Linux（统信）只沿用草图示例，不定义完整支持范围，不再放入个人助理、客服等应用场景。
3. Skill Hub 和评测平台位于右侧独立区域，纵向覆盖接口、运行时、资源管理与能力转化部分。运行时通过实线箭头向 Skill Hub 沉淀技能；资源管理、能力转化保留虚线关联；Skill Hub 连接评测平台。
4. Agent-UI、AtomUI / UI SDK 使用圆形提供接口和连接短线，挂在服务区域的上边界，不使用方向箭头表示接口。
5. 应用层显示 MiClaw、CoClaw、OpenClaw、自建 Agent / 应用及“……”。
6. 主体采用一致列网格；ToC / ToB 各占两列，右侧独立区域占两列。接口各占两列，合计占左侧四列。普通单列卡片纵向对齐。

## 重叠区填充项（候选）

上方从 Harness 共享的公共机制：运行标识与状态接口、检查点持久化、取消与恢复接口、工具执行记录。任务策略、上下文选择与业务恢复语义继续由 Harness 保留。

下方从传统 OS 提供的适配：进程与隔离 → Agent 执行环境；文件与存储 → 工作区；设备与 I/O → 可调用工具；系统权限 → 身份与权限映射。传统 OS 的原有基础机制保留在底层。

## v5 历史交付

- [PNG 原图，3840 × 2238](../research/lingji-os-2026-10-08/lingji-os-structure-v5.png)
- [可编辑 SVG](../research/lingji-os-2026-10-08/lingji-os-structure-v5.svg)
- [矢量图绘制源文件](../research/lingji-os-2026-10-08/draw-structure-v5.mjs)
- [布局检查结果](../research/lingji-os-2026-10-08/structure-v5-check.json)

本版从原生矢量源绘制，保留清晰中文和固定坐标。浏览器渲染检查：100 个文本元素，无卡片文字溢出、无文本相互重叠，普通卡片列网格对齐；上下交集的纵坐标分别为 570–780 和 1950–2130。已查看渲染预览。

本轮只修改图稿和设计记录，未修改产品实现或本地运行配置。
