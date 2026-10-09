# 灵玑 OS：面向整个应用层的 Skill 接口

当前主图为 [v23：操作系统目标范围调整](2026-10-09-lingji-os-host-targets-v23.md)。操作系统适配区暂时移除 iOS，保留 Android、Linux、Windows、macOS；其他内容沿用 v22。以下保留本文件对应版本的说明。

[架构图 PNG](../research/lingji-os-2026-10-08/lingji-os-structure-v21.png) · [可编辑 SVG](../research/lingji-os-2026-10-08/lingji-os-structure-v21.svg) · [绘图源文件](../research/lingji-os-2026-10-08/draw-structure-v21.mjs)

Skill Hub 的“应用技能服务接口”连接整个“通用智能体应用”区域的边界，覆盖 MiClaw、CoClaw、OpenClaw、自建 Agent / 应用、外部智能体服务及后续接入的应用。

两条蓝色连接增加指向使用方的箭头：Hub → 通用智能体应用层；Hub → 内部工具与技能服务。箭头表达服务提供方向，具体接口仍可以包含双向请求与响应。

候选 Skill → Skill 评测平台 → Skill Hub 的绿色发布箭头继续向上。运行经验和能力转化仍先进入候选 Skill。[v20 的接口职责与版本边界](2026-10-09-lingji-os-skill-hub-interfaces-v20.md) 继续适用，对外接口的使用范围扩大到整个应用层。

校验了两个服务箭头的端点和方向、与卡片的交叉、文本边界和网格对齐，并检查了 PNG 预览。
