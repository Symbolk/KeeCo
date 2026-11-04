# 输入框调整：测试发布准备与共享数据库阻塞

状态：镜像已构建并完成隔离启动验收，公开测试站尚未切换。生产未操作。

## 发布范围

- 独立分支：`codex/composer-bottom-test-release`，已推送。
- 提交：`ae065de237f81146170fc2c362908feb8f36bc0e`。
- 基线：已完成主要操作按钮恢复的 `53115647`。
- 仅 18 个前端组件、样式和测试文件。未包含当前工作区中未完成的 Office / 文件管理改动；无后端、依赖、迁移或部署代码变更。
- 会话输入区底部停靠，手机输入单行并将次要选项折叠到“＋”；保存、复制及消息卡片样式不在本次差异中。
- 本地工作区未切换，发布由独立工作树提取和测试服务器构建。

## 验证

- 独立发布源 180 项组件测试、3 项移动视口测试通过，前端 TypeScript 检查通过。
- 测试主机镜像：`keeco:test-ae065de2`。
- 发布标识：`independent-execution-266dca31c91a`。
- 镜像源码清单和 4717 个产物摘要校验通过。
- 独立临时 PostgreSQL、schema、附件目录、cookie 验收通过：正式监督进程及迁移准入检查，ready/live/SPA 200，25 个入口资源及输入框 JS/CSS 摘要匹配，匿名受保护 API/文档 401。
- 验收后临时 schema、容器、网络和私密配置已清理，`infrastructureRemoved: true`。
- 既有本地明暗主题、移动尺寸和交互验收见 `2026-10-14-composer-bottom.md`；尚未完成公开测试站浏览器验收，未宣称真机软键盘通过。

## 当前公开测试站的阻塞

`https://testplatform.tlaic.ac.cn` 本次操作前即返回 502，仍运行 `keeco:test-4613de4c`。配置加载、凭据读取、数据库连通均通过；严格迁移清单校验失败。

该站与本地开发共用数据库。数据库现有 258 条迁移，稳定发布基线期望 255 条；多出未完成的 `0257_document_identity_bindings.sql`、`0258_document_draft_snapshots.sql`、`0259_document_operations.sql`。`0260_model_catalog_defaults.sql` 已在稳定基线中，不属于未完成改动。没有删除表或账本，也没有放宽准入检查或混入上述迁移。

已请求用户选择独立空白测试库、先准备保留数据的副本迁移方案，或暂不切换。配置与数据去向尚未获确认，因此公开测试站版本未改变。既有共享数据未改动。

证据：[evidence/2026-10-14-composer-bottom-test](evidence/2026-10-14-composer-bottom-test)。服务器构建与验收目录 `/tmp/keeco-composer-bottom-ae065de2`。
