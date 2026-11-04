# H2H / Intent Router Implementation Plan

**Goal:** 交心、桌面主页发起的普通会话和项目会话共用意图路由，所有去向先建议再点击。

**Architecture:** Cordis `ctx.h2h` 管理交心职责与能力上限；`ctx.intentRouter` 解析授权目标并管理建议交接。复用 Session、Projects、GenUI；目标写入只由用户动作调用原业务 owner。

**Tech Stack:** TypeScript、Cordis、PostgreSQL、Fastify、React、Vitest。

用户已要求直接实施并隔离验收；使用当前工作区，保留既有未提交改动，不创建其他运行检出目录。

2026-10-13 状态：第 1–4 项完成，9 个协议隔离场景、浏览器点击验收及清理通过。第 5 项后续已完成：旧实例停止，迁移应用至 0245，当前工作区 8080 页面与 API 核验通过。详细证据与检查限制见 `docs/reviews/2026-10-13-h2h-intent-router.md`。

1. 新增 `packages/h2h`、`packages/intent-router`，实现服务、上下文、建议契约与持久化；测试目标解析、权限、幂等、失效与无点击无副作用。
2. 接入 API / worker 装配及模型工具；交心使用受信能力上限，三个入口均获得 `intent.suggest`。
3. 新增建议 GenUI 组件和点击适配；保留摘要编辑、明确按钮语义、目标草稿，支持刷新和重复点击。
4. 运行服务端构建、相关 Vitest 与前端检查；独立 TEST 临时 schema、附件、cookie 下验证真实 API、模型工具、点击及清理。
5. 使用当前工作区开发链路核实运行状态，记录实现与隔离验收证据及实际限制。
