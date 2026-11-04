# 本地项目运行时启用与编译修复

日期：2026-10-10。承接 `2026-10-09-project-workspace-fixes.md` 中的编译和本地 Docker 环境阻塞。

**后续已完成发布与恢复**：用户随后授权提交代码并部署远端测试环境，再启动本地。2026-10-10 08:37 两端页面与健康接口均返回 200，分别持有自己的执行归属。最终提交、备份和验证见 部署记录（历史文档已清理：`2026-10-10-project-runtime-deployment.md`）。本文下方“尚待切换”保留的是 04:31 的历史状态，不代表现在仍不可用。

## 已完成

- 修复 readonly 插件封印结果、exact optional 字段、取消标记的 unique symbol、连接器导出与可选字段、调试配额端口及前端发布流程参数的类型错误。前后端构建均通过。
- 前端发布共用流程明确要求调用方已完成默认值归一化；不再错误要求未使用的 digest。缺失头像传递空值供既有组件处理。
- Colima `super-entry` 只增加当前工作区 `.local/project-runtime` 的可写共享；保留原有容器和数据。重启后恢复原有 PostgreSQL、对象存储和 Redis 容器。
- 本地 `config/local.yaml` 配置项目目录、运行时镜像、180 秒超时和 65,536 字节输出限制。配置与 Colima 原文件均在忽略目录 `.local/backups` 中备份。
- 解决 macOS 共享文件的 UID 映射触发 Git dubious ownership：容器环境中的 safe.directory 仅指定 `/workspace`，不全局信任任意目录。
- 继续由现有 LaunchAgent 启动当前工作区 `scripts/dev.ts`。已核验 dev supervisor、API watcher 的 cwd 为本仓库，Vite cwd 为本仓库 `src/client`，没有切到发布快照。
- 本机 NetBird 数据库连接还遇到 Node 自动切换地址族超时。两次关闭自动切换的只读连接成功，随后仅为本地 LaunchAgent 配置 `NODE_OPTIONS=--no-network-family-autoselection`，重新加载并核验生效；原 plist 已备份。未修改系统 DNS 或通用数据库端口实现。

## 验证

- `npm run build:server`、`npm run build:client` 通过；Vite 仍提示既有大 chunk 警告。
- 项目相关 11 个测试文件、52 项测试通过，包含个人项目、资料、文件、上下文、原生工具回执以及 PostgreSQL + Docker 工作区联调。
- 前端 `agentPublishFlow.test.ts` 的 10 项测试通过。
- `scripts/acceptance/project-sandbox.mjs` 在本机直接通过：正常子进程、文件和网络隔离、超时、取消、后台进程及遗留容器回收、Git、镜像缺失拒绝。
- 测试使用 `.local/test-database.yaml` 的独立临时 schema；临时附件、cookie、工作区与容器均清理。没有向日常库写入验收实体。
- 额外抽查其他并行开发模块时，调试会话、连接器和旧沙箱测试仍有失败；本报告不声称全仓测试全部通过，也未为使其通过而放宽生产行为。

## 日常服务尚待切换

当前日常配置连接 `tlaic-dev` 共享数据库，已执行到 0219，缺少 0220–0226。远端 `keeco-test-api-1` 仍持有运行锁。本地 API 按 schema 兼容性守卫拒绝启动，因此 8080 返回 502；Vite 5173 返回 200。

已向用户明确提出切换范围：先验证共享 schema 备份，再停止远端测试 API，使用标准 CLI 获取独占迁移许可并执行迁移，最后让本地当前工作区接管执行，远端测试 API 保持停止。不发布新的远端镜像。共享环境变更等待确认。

切换准备已完成：2026-10-10 04:31（Asia/Shanghai）取得共享 `keeco` schema 的 custom-format 备份，大小 36,490,413 字节，权限 0600，路径 `.local/backups/keeco-before-project-runtime-20261010.dump`。`pg_restore --list` 及将完整归档解码到 `/dev/null` 均成功；未声称已在另一数据库完成恢复演练。SHA-256 为 `4e8fbbd9af24f54529863f049db22bc8290d595376ccbf5f2513af74458d7a1d`。首次超时的未完成归档已删除。迁移前若间隔较长或共享写入继续，应重新取得停机窗口内的最终备份。

最后核验：8080 首页及 `/health/ready` 均为 502；5173 页面包含 `/@vite/client`，属于当前工作区 Vite；项目标签容器无残留。未停止远端测试 API、未迁移共享数据库、未发布远端镜像。
