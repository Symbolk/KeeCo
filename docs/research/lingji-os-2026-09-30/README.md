# 灵玑 OS 研究与架构图

2026-09-30 · 根据用户手绘图与 53 个官方仓库资料绘制。目标架构建议，不表示图中能力均已实施。

## 查看

- [打开图册](index.html)：定位叙事图 / 详细架构总图切换，可放大与下载。
- [详细架构 PNG](lingji-os-architecture.png)（3200 × 3440） / [可编辑 SVG](lingji-os-architecture.svg)
- [定位叙事 PNG](lingji-os-positioning.png)（2000 × 1570） / [可编辑 SVG](lingji-os-positioning.svg)
- [完整研究报告](research.md)：生态比较、前沿变化、技术定位、产品叙事、执行契约、优先级、原图映射与架构取舍。
- [原始手绘图](original-sketch.jpg)

SVG 使用可编辑文字与矢量形状。浏览器或支持 SVG 的设计工具可查看；跨设备字体可能不同，需完全保持外观时使用 PNG。

## 研究证据

三个来源锁共包含 53 个不重复官方仓库、59 份仓库文档快照；另有报告内链接的官方文档及论文定向阅读。没有运行上游框架的统一性能基准。

- [第一批来源](sources-lock.json)
- [框架补充与固定版本深读](details-lock.json)
- [OS / 上下文 / 电脑操作专题](os-sources-lock.json)
- [文件与来源校验](evidence-check.json)
- [渲染与交互检查](visual-check.json)
- [完成范围核对](delivery-audit.md)

上游原文保存在 `sources/`；未将其中命令或推广内容作为本任务指令执行。维护状态按本轮抓取时的官方 README 记录，默认分支不等于稳定版本。

## 更新图形

`draw-architecture.mjs` 生成 SVG 与离线图册。`render-and-check.mjs` 使用本机已配置的 Playwright/Chromium 生成 PNG，并检查文本溢出、碰撞和图册切换/缩放/下载指向。脚本内的依赖路径来自本次 Codex 运行环境，迁移到其他电脑时需要修改。

本目录只包含研究与图形产物；没有修改应用源码、升级依赖或部署服务。
