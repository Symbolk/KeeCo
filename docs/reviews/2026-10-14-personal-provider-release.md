# 个人供应商直通发布验收（2026-10-14）

生产已于北京时间 2026-10-14 02:47:46 完成切换。个人供应商支持 `zai/glm-5.3` 格式，无需登记个人模型；状态文案为“已启用”，同时说明该状态不代表连通性或模型权限已经验证。

## 来源与发布流程

- 修复提交 / 测试验收版本：`4613de4c6b73961e37820d98cd8c70e133f11080`，已推送 `origin/test`。
- 测试验收通过后，以非快进合并将 test 合入 master：`21bd1e864a7e45c45cc11b8c10acb82c0a148775`，已推送 `origin/master`。
- 生产 Git 工作区 `/mnt/deploy/apps/KeeCo` 执行 `git pull --ff-only origin master`，确认 master 提交和工作区干净，在生产主机独立构建镜像 `keeco:master-21bd1e86`。没有向生产传输测试镜像或本地源码快照。
- 测试镜像 `keeco:test-4613de4c` 与生产镜像的源码摘要均为 `9f5bb578d4a614305b69cb325130dc3b20df8705a4717c8fc4840145ca19b32f`，发行标识 `independent-execution-9f5bb578d4a6`。两台主机分别核验各自产物的 4,700 个文件摘要。
- 新旧迁移清单相同；本次无数据库迁移。切换先暂停新请求并等待已有请求结束，保留原服务单元、入口配置及旧镜像；就绪后恢复入口。

## 验收结果

测试、生产镜像分别在独立 PostgreSQL 容器中运行完整 API 验收：临时 schema、独立附件目录和 cookie；验证 provider-only JSON、SSE、嵌套模型名、count_tokens、零模型记录、用量与追踪、供应商所有权、Key scope/撤销、停用、跨模型共享 RPM，以及无法核验的严格预算拒绝。另运行统一身份主线隔离验收。两套环境均通过且完成清理。

两个公网入口的 ready/live/SPA 验证均通过，24 个页面资源摘要与当前镜像匹配，匿名账号接口和文档接口均返回 401。另核验个人模型接入页面的懒加载资源摘要，确认包含“已启用”和直通说明，不再包含误导性的“已连接”。

生产切换后，对现有个人 ZAI 供应商执行只读所有权与路由校验；其凭据仅在生产主机私有 tmpfs 中短暂用于隔离验收。使用正在运行的同一生产镜像、独立测试数据库、合成账号与网关 Key 调用真实上游 `zai/glm-5.3`：HTTP **200**，1 个内容块，输入 17 token、输出 3 token；模型表 **0 行**，测试用量记录 1 行。没有向生产业务数据库写入验收实体。schema、附件、测试容器/卷/网络和临时凭据文件均已清理。

真实请求验证的是当前供应商及其模型权限，并非所有供应商/模型的连通性保证。未登记模型缺少可信容量/价格时，严格 TPM 或费用预算仍按设计拒绝，未绕过限制。

## 证据与回退

脱敏结果位于 [证据目录](2026-10-14-personal-provider-release/)：`test-*` 为测试验收，`production-isolated-*` 为生产镜像的隔离验收，`production-real-provider.json` 和 `production-real-cleanup.json` 为真实模型调用及清理结果，`production-public-verification.json` / `production-ui-verification.json` 为公网核验。

生产主机操作目录：`/mnt/deploy/keeco-personal-provider-4613de4c`，备份位于其 `backup/`，旧镜像 `keeco:master-a1e982d9` 保留。测试主机发布目录 `/mnt/user/zhoupeng/keeco-test/releases/test-4613de4c`，备份目录 `/mnt/user/zhoupeng/keeco-test/backups/test-4613de4c`，旧镜像 `keeco:test-9ad6c9de` 保留。

本地工作区继续保持 test 分支，API 与 Vite 进程工作目录仍是当前工作区及其 `src/client`；未改动本地运行配置或切换本地服务目录。发布仅包含指定提交，其他并行开发中的未提交改动未纳入镜像。
