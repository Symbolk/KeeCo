# SQLite 通用插件与 MCP 统一装配

**Goal:** 当前 SQLite 宿主复用共享目录、标准插件生命周期、MCP 管理与会话执行，并完成隔离 HTTP/浏览器、权限、撤销及重启验收。

**Architecture:** 保留 StandardPluginService、InstalledMcpOwner、现有管理路由和会话输入/执行权威。增加 SQLite MCP 存储与管理请求持久化端口；原生数据插件与通用插件共享同一个标准插件服务。目录、审批、安装及会话选择使用同一接口和共享组件，不按 Web/客户端派生业务实现。

**Tech Stack:** TypeScript、SQLite/PostgreSQL 适配、Fastify、共享 React、Vitest、Chromium、隔离 MCP 对端与模型协议。

## 实施与验收

1. 在 protocol-mcp 增加 SQLite 审批/连接所有权及调用意图适配；验证事务回滚、分区隔离、幂等竞争、重启与未知副作用不重放。
2. 抽出目录安装计划和激活命令的持久化端口，PG 与 SQLite 复用现有目录及生命周期路由。补安装版本读取、升级/停用/撤销与错误状态。
3. SQLite 装配同一 InstalledMcpOwner、审批管理路由与执行目标；数据插件继续复用共享 StandardPluginService，保持其签名校验和运行绑定。
4. 两个后端将标准 MCP 插件接入同一会话选择与封闭执行绑定；运行前及实际调用校验当前身份、审批、安装版本与工具范围；通过共享工具同步进入 Harness。
5. 共享页面增加可用的 MCP 连接授权和生命周期操作，不传输密钥回显，不自动授予私网或 stdio 权限。
6. 使用临时 SQLite 根目录、独立附件/cookie 和临时 PG schema 验收：上传→目录→安装→审批→启用→会话调用→停用/撤销→重启恢复；HTTP 与浏览器均验证。验证原数据插件、标题及草稿无回归。
7. 保存日志和截图，更新 Harness 回执；日常服务仍由 scripts/dev.ts 运行当前工作区，不写测试业务数据。

## 完成记录

上述实施已完成；额外补齐共享 MCP 输入表单、API/Worker 持久化答复、多安装身份及原开发迁移兼容。验收、边界与证据见 [回执](../reviews/2026-10-20-sqlite-standard-plugins.md)。
