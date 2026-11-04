# 当前工作区提交与测试环境发布

2026-10-13（Asia/Shanghai）。用户授权提交本地全部代码修改并部署测试环境。

## 发布结果

- 应用代码提交：`8f5ef9bba39bfc9851840bd8b4ee19111e2a97f1`，已推送 `origin/test`。
- 测试地址：<https://testplatform.tlaic.ac.cn>。
- 镜像：`keeco:test-8f5ef9bb`；release：`independent-execution-e494ba650415`。
- 服务器发布目录：`/mnt/user/zhoupeng/keeco-test/releases/test-8f5ef9bb`，`current` 和私有 Compose 镜像配置已更新。
- 本记录同批补交宣传文档和视频制作脚本及其内容/时间线输入；这些文件不属于服务镜像输入，不改变已发布源码摘要。原始录屏、媒体导出、制作中间产物、缓存保留在本地。

## 数据与恢复

既有 251 条迁移校验和全部匹配。正常停止本地 `com.keeco.api` 和测试 API 后，使用正式 CLI 应用 `0254_account_model_preferences.sql`、`0255_matter_history_readonly.sql`，未绕过运行锁。

备份：`/mnt/user/zhoupeng/keeco-test/backups/test-8f5ef9bb/`，包含 `keeco.dump`、附件/项目/插件配置归档及旧配置、容器元数据。已检查 pg_dump 归档目录和附件归档目录；未执行完整恢复演练。旧镜像在发布前已因迁移版本不匹配而不健康，回退不能仅替换旧镜像。

本地开发服务已恢复：API cwd 为当前工作区，8080 页面包含 `/@vite/client`，本地和测试环境 readiness 均为 true，且 release 一致。

## 验证

- 本地前后端与文档构建通过；服务器从提交归档重新构建通过。
- 镜像构建前、构建后、依赖清理后源码摘要一致；全部 4,693 个编译产物哈希匹配。
- 独立 PostgreSQL 容器中执行镜像账号 HTTP 验收：default 自动初始化、重启后账号/会话/项目连续性、来源限制、无企业个人账号通过。
- 同一独立数据库中，通过正式 API 子进程完成智能体调试快照 → Session → 模型调用 → 成功收敛。模型为确定性协议替身，调用一次；不代表真实供应商质量或 OpenSandbox 完整验收。
- 上述验收使用独立临时 schema、附件目录和 cookie；结束核验无遗留临时 schema，并移除测试数据库容器、卷、网络及临时凭据。
- 后端六个针对性集成测试文件最终通过，共九项。账号前向迁移测试原先把“迁移到最新”硬编码期待为 0253；本次将该测试的执行和幂等性检查明确限定到 0253 后重跑通过。
- 公网 `/health/live`、`/health/ready`、首页、构建 JS 资源均为 200；匿名 `/api/v1/me` 为 401。

## 未通过的检查

前端全量：506 个文件，504 个通过、2 个失败；3,804 项测试，3,800 项通过、4 项失败：

- `AppLayout.test.tsx`：旧任务偏好 localStorage 键断言；账号设置中的“修改密码”入口断言。
- `AgentInputComposer.test.tsx`：两处仍匹配“模型…自动选择”的菜单名称，当前默认名称已为“跟随默认模型”。

边界扫描另报告三处环境变量读取：`packages/config/src/plugin-configuration.ts`、`packages/execution-plane/src/project-workspace.ts`、`packages/websearch/src/proxy-policy.ts`。没有增加扫描豁免或声称全量检查通过。完整本地日志在 `.local/deploy-all-20261013/`；服务器验证日志在发布目录的 `validation/` 和 `deployment-evidence/`。

公开验证证据见 [public-verification.json](evidence/2026-10-13-workspace-test-release/public-verification.json)、[artifact-integrity.json](evidence/2026-10-13-workspace-test-release/artifact-integrity.json)、[cleanup.json](evidence/2026-10-13-workspace-test-release/cleanup.json)、[local-runtime.json](evidence/2026-10-13-workspace-test-release/local-runtime.json)。
