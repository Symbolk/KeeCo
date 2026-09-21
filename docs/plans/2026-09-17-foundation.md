# KeeCo Backend Foundation Implementation Plan

本文件对应[系统级重构与迁移总计划](2026-09-17-system-refactoring.md)中的 S0 基础工程部分，不是完整业务迁移计划。

多端与云化边界以总计划第 3 节为准。S0 同步建立 `docs/migration/platform-matrix.md`，盘点服务地址、认证、路径、进程关闭、原生依赖和 OS/CPU 假设，补齐 contracts/未来 SDK 的依赖守卫；首批目标平台的真实支持由验证证据决定。该清单与资产、接口、协作基线、数据映射盘点已随 S0 建立（见 `docs/migration/`）。S0 不新增桌面/移动客户端、不要求手机运行完整 Node 后端；业务、执行与云存储适配按 S1—S3 实施。

**Goal:** 建立独立、无 Go 依赖的 Node.js / TypeScript 后端核心工程，保留现有前端。

**Architecture:** npm workspaces；应用启动入口直接使用官方 Cordis 装配服务，Monitor 作为自有插件接入，Fastify 提供 API，可选 PostgreSQL 提供持久化；不保留独立 cordis-runtime 框架封装包。CLI 使用相同诊断 API；原前端制品由同一 Node Gateway 托管，统一端口与启动，不部署独立前端服务。旧前端的业务 API 和实时协议作为后续后端兼容基线，不要求前端迁入新协议。

**Tech Stack:** Node 24、npm 11、TypeScript、官方 Cordis、Fastify、Zod、YAML、PostgreSQL、Vitest。

## 1. 工作区

目标保留 apps/api、apps/cli 及 contracts/config/monitor/storage，建立严格类型、ESM、锁文件和架构守卫。应用和需要使用框架的插件直接依赖官方 cordis。验证安装及构建。

## 2. 后端基础设施

实现 YAML 校验、Cordis scope 激活/释放、有界诊断、健康检查、API 与 SSE。验证错误隔离、缓冲淘汰及关闭清理。

### Cordis 原生接入调整（已完成）

已按最新要求完成调整：根 Context 创建与关闭协调位于应用启动入口 `apps/api/src/runtime.ts`，观测以 Monitor 插件接入，独立 `packages/cordis-runtime` 包已移除（workspace、依赖、TS 引用与架构守卫同步更新）。原任务列表留作验收对照：

1. 将根 Context 创建、插件挂载及关闭协调移到应用启动入口，直接调用官方 API，不另建 Runtime/Context 封装接口。
2. 将观测注册与撤销组织为 Monitor 插件，保留现有有界采集、异常隔离和 HTTP/SSE 契约。
3. 由各业务资源所属模块确认实际清理结果。现有 foundation 清理标记只证明回调执行，不扩展成通用释放证明。
4. 更新应用依赖、workspace 锁文件、TypeScript 引用、测试与架构守卫，删除独立 cordis-runtime 包。
5. 验证正常激活、初始化失败清理、重复关闭、SSE 订阅释放、Monitor 异常隔离；执行 `npm run check`，核对既有前端契约。

本调整不实现协作回退。后续业务运行时独立实现持久检查点、Run 级回退屏障、迟到回执处理和外部副作用策略。

## 3. 数据与运维

实现连接池、事务迁移与校验和、CLI、开发 Compose 和后端镜像。用临时真实 PostgreSQL 验证并发迁移、失败回滚与不可改写历史。

## 4. 原前端兼容准备

只读检查原前端传输契约，记录方法、Cookie、租户和协作 WS 语义及文件摘要；不修改前端。不在本切片伪造登录、模型、Document 或协作业务 API。

增加原前端制品导入、摘要校验和 Node 静态托管，验证 SPA 回退不覆盖 API/缺失资产，保持旧前端源码不变。

## 5. 交付验证

执行 lint/typecheck/unit/integration/build/format、实际启动/CLI/SSE 检查和前端基线核对。记录 Docker daemon 等未验证限制。后续逐域补齐业务兼容和原生运行时核心。
