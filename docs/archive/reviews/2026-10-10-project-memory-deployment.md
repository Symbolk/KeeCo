# 项目 Markdown 记忆部署验收

日期：2026-10-10。用户已明确授权同步 tlaic-dev 测试环境、短暂重启测试 API 并应用迁移。本轮完成；本地仍运行当前工作区的未提交代码。

## 功能与数据

项目记忆内容为 `{"text":"Markdown 正文"}`，每项目一份。项目页与记忆应用复用同一编辑组件及 `/api/v1/projects/:projectId/memory` 接口；记忆板块并列提供全局、团队、个人、智能体、项目分类。修订号与启用状态为独立元数据。其他记忆范围既有记录不改写。

`0227_project_memory.sql` 扩展范围约束并建立 `memory_project_document` 唯一索引。共享库已应用，校验和与工作区迁移文件一致，索引存在。授权、CAS、幂等、修订来源沿用 CoreMemory；项目记忆限项目所有者的个人会话，未向共享/委托执行开放。

## 版本与备份

- 测试镜像：`keeco:project-memory-366925377f7c`。
- 镜像 ID：`sha256:16938be3870a21fb2c1cea90cadc8fa37ab397d74560108051132c071d6fa462`。
- 基线：`d7981199`，只叠加项目会话、项目记忆及必需依赖共 30 个实现文件；没有将工作区所有无关改动发布。覆盖文件清单保存在 `.local/project-memory-release-files.json`。
- 发布目录：`/mnt/user/zhoupeng/keeco-test/releases/project-memory-366925377f7c`，`current` 已指向该目录。
- 容器内与 HTTPS 健康接口均返回 `independent-execution-366925377f7c`。镜像构建中源码 manifest 校验、全量后端和前端编译成功；有现存的大 bundle 提示，无构建错误。
- 备份目录：远端 `/mnt/user/zhoupeng/keeco-test/backups/project-memory-366925377f7c`；本机 `.local/backups/project-memory-366925377f7c`，均为私有目录。
- 在测试 API 和本地 LaunchAgent 停止后，备份 keeco schema、远端运行配置、compose 环境文件、Caddy 配置、附件目录与项目工作区。数据库最终由数据库所在主机执行 `pg_dump`，避免本机数据库链路慢；本机第一次传输的未完成备份已废弃并清理。
- 数据库归档 36,786,319 字节，SHA-256：`4f8474400e5480abfbdcaa459218944e5d3eac1218abb0d65ef38809fc8a1acb`。归档列表与完整解码验证通过，本机拷贝校验和一致。未进行完整恢复演练。
- 标准镜像 CLI 迁移退出 0，仅应用 0227。没有绕过 schema admission 或执行所有权锁。测试 API 与本地 scripts/dev.ts 已恢复；原 edge、OpenSandbox 和数据服务保持运行。

## 验证

- 相关 87 项测试通过（客户端单份记忆、分类入口、项目概览、草稿附件与分屏依赖，以及 PostgreSQL 范围、版本、幂等、停用、移动/移出测试，去重统计）。客户端类型检查、修改文件 ESLint/格式检查和 API 编译通过。
- 隔离浏览器验证 Markdown 创建与编辑、两个入口的保存回读、未发送草稿和真实上传的合成附件保留。schema `projects_browser_86b6c9e78943a186` 清理后数量为 0；独立附件目录、合成文件和验收页均已清理。没有向共享日常库写测试实体，没有调用真实模型；运行材料选择通过数据库集成测试验证。
- 测试 HTTPS `/health/live`、`/health/ready`、SPA 与 `/assets/index-hXF7MDnS.js` 均 200；记忆范围和项目记忆接口未认证时 401。
- 前端资源 SHA-256：`03c94f41103e8e02b90ca3332d037ade393ba3ca7c5bcb049a7b8b6df1012599`。
- 本机 8080 `/health/live`、`/health/ready` 均 200，记忆接口未认证 401。HTML 包含 `/@vite/client` 与 `/app/main.tsx`，实际代理的 MemoryPage 模块包含项目记忆分类与所属项目选择器。
- 本机 API 4310 进程 cwd 为 `/Users/zhpeng/workspace/projects/code/company/KeeCo`，Vite 5173 cwd 为该目录的 `src/client`，仍由 `com.keeco.api` / `scripts/dev.ts` 管理。未使用任何发布快照替代本地工作区。

## 范围说明

当前项目记忆由用户手动维护，暂不自动提炼或允许模型直接写入。既有历史记忆来源校验未放宽；修改/停用/移动后，采用旧来源的历史任务可能要求新建不携带旧历史的会话。无需企业成员身份即可完成个人项目记忆闭环。

![记忆板块的项目分类](assets/2026-10-10-project-session/memory-project-section.png)
