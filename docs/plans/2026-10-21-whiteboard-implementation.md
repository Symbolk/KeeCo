# 白板完整闭环 Implementation Plan

**Goal:** 在当前工作区交付个人白板、共享会话智能体编辑及可编辑图文笔记导出。

**Architecture:** 受信 Cordis 服务持有数据和授权，SVG 前端消费权威对象，工作区提供挂载。对象版本、原子批次及补偿撤销处理并发；笔记保存固定来源版本，任务通过既有原生工具运行。

**Tech Stack:** TypeScript、React、SVG / Pointer Events、Zod、Cordis、SQLite；复用现有 API 与工作区。

用户已授权按此计划执行，不再等待阶段性确认；不创建新工作树、不切换日常服务、不包含其他工作区改动的提交。

执行状态：个人本地首个闭环已实现并通过隔离验收；实际交付范围、证据和未验收项见 [白板验收记录](../reviews/2026-10-21-whiteboard-plugin.md)。设计中企业扩展、在线服务器存储和完整高级画板能力仍为后续范围。

1. 引擎验证：`scripts/acceptance/whiteboard-engine.mjs`，运行 `node scripts/acceptance/whiteboard-engine.mjs`。检查 1,000 对象、50,000 点、中文文本、PNG 与 SVG 输出。报告 `.local/whiteboard-engine/report.json`。
2. 所有者及契约：新增 `packages/plugins/src/builtin/whiteboard/{model,service,store,index,tools}.ts`；新增 `tests/whiteboard.test.ts`。验证账号隔离、服务卸载、并发、重复写入、权威 ID、撤销和独立笔记恢复。
3. API / 工具：新增 `apps/api/src/whiteboards.ts`，接入 `local-entry.ts` 的真实 Composition、身份及 native tools；HTTP 验证 Origin、结构与资源所有权，不以模型输入决定账号。
4. 编辑器：新增白板 `client/`，接入 `SessionTabs.tsx`、`SessionPage.tsx` 和工作区标签存储。验证输入、选择、移动、连线、缩放、图片、关闭守卫、保存失败及重连。
5. 笔记与导出：独立版本笔记、来源图、原样 SVG/PNG、可编辑 JSON 备份、Markdown 图片包与打印 PDF。模型通过既有任务工具整理，无模型可做确定性的内容归档。
6. 隔离验收：真实浏览器 + 临时 SQLite／账号／cookie／附件范围，测试人写、工具绘图、人续改、撤销冲突、重开、笔记与导出；完成后清理。类型检查与相关测试通过后记录未验收边界。

引擎初验（本机 headless Chromium，2026-10-21）：1,001 SVG 元素、50,000 点，首次绘制 31.8ms，20 帧视口变化 P95 17.8ms；中文文本有有效布局，PNG 输出非空、SVG 保留文字。该结果不等于实体触控笔、系统 IME 或长时压力测试通过。选择原生 SVG 底层，交互和对象协议由 KeeCo 管理，后续可替换渲染适配。
