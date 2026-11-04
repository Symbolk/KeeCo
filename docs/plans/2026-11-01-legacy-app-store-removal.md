# 删除旧应用商店实施计划

**Goal:** 按用户最新要求立即删除旧商店实现，保留新 App Store 和独立领域运行能力。

**Architecture:** 删除旧目录／安装／offer／selection 权威及其页面，不保留兼容写入。实际 Cordis 运行控制和发布属于原运行权威，脱离旧商店路径；历史表及迁移不删除、不改写。本工作区包含大量未提交工作，直接在当前文件上做定向修改。

**Tech Stack:** Node 24、TypeScript、Fastify、React、SQLite／PostgreSQL。

1. 后端：删除 `apps/api/src/plugin-market*.ts` 和 `standard-market*.ts` 专属实现，清除 app/local 组合根注册、导入时的旧投影写入及 candidate 的旧 selection 分支；保留通用执行工具但移出旧商店模块。
2. 前端：删除 `MarketPage` 与旧商店详情，去掉 AppStorePage 的回退；清理旧目录、安装、配置组件及 hooks；管理台保留真实运行管理，旧详情路径回到相应新分类，不伪造旧 ID 到新条目的映射。
3. 收敛：清理旧专属测试／验收脚本与活跃调用；更新相关运行 API 客户端及测试，保留新商店和原生执行回归。
4. 验证：后端编译、客户端类型检查、相关隔离测试、lint／边界、全仓 check；浏览器使用隔离验收入口，记录实际结果。测试失败不恢复旧商店，也不伪造新能力。

记录和验收结果统一写入 `docs/reviews/2026-11-01-legacy-app-store-removal.md`。

执行状态：旧商店删除及隔离入口验收已完成，详见 [执行记录](../reviews/2026-11-01-legacy-app-store-removal.md)。全量检查、额外会话组合超时和日常宿主来源漂移阻塞如实保留，不代表新 App Store 全部能力完成。
