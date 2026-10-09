# 按职责命名，移除 AaaS 业务表达

用户已同意清理数据库表、反馈接口、智能体相关类型与方法、样式和文案。迁移保持现有业务语义、记录 ID 和内容。

## 当前实现

| 原名称 | 当前名称 |
| --- | --- |
| `AaasAgentView` / `useAaasAgents` | `AgentCatalogView` / `useAgentCatalog` |
| `AaaSAgentGrant` / `AaaSAvailableGrant` | `AgentGrant` / `AvailableAgentGrant` |
| `AaaSVisibilityPolicy` | `AgentGrantVisibilityPolicy`（与智能体自身的可见性策略区分） |
| `AaaSReleaseProjection` | `AgentReleaseProjection` |
| `AaasAgentRequestView` / `CreateAaasAgentRequest` | `FeedbackRecordView` / `SubmitFeedbackRequest` |
| `aaasApi.createRequest` / `useCreateAaasAgentRequest` | `feedbackApi.submit` / `useSubmitFeedback` |
| `/api/self/v1/aaas/requests` | `/api/self/v1/feedback` |
| `aaas-*` 样式及资源文件前缀 | `market-*` |
| “AAAS 托管运行时” | “智能体运行时” |

新前端只调用新反馈接口。旧 POST 地址保留同一处理器，并返回 Deprecation 和 successor-version 标记。`/aaas` 等旧书签仍跳转当前应用商店；历史网关追踪中的 `aaas_runtime` 仍可识别，不生成新标签。导入脚本改名为 `import-feedback-records.mjs`，目标为新表，旧源表名称继续用于识别历史数据。

## 数据库切换

用户已授权提交 `test` 并部署 `tlaic-dev`。迁移纳入正式清单 `migrations/0217_feedback_records.sql`，通过协调两端停写、备份和发布执行。

迁移将物理表改名为 `feedback_records`，同时改名主键约束、状态约束和租户索引。使用 PostgreSQL RENAME，保持关系 OID、原有行、ID、处理状态及权限，不复制或重建数据。

本地 8080 服务和 tlaic-dev 测试服务共用同一业务 schema。服务启动和 readiness 对完整迁移清单及校验和作严格核验，迁移还要求所有写入者释放 schema admission lock。因此改表必须与两端版本协调切换，不能仅在本地执行后留下旧测试容器，也不能绕过锁或削弱清单校验。

当前 API 通过 `feedback-store.ts` 内的受控兼容解析适配迁移前后的表名，让工作区最新代码在迁移前保持可运行。切换后自动选择新表，无需覆盖业务配置。

执行顺序：

1. 已获得同步更新远程测试服务的授权；确认参与切换的源码版本，不包含其他进行中的改动。
2. 按正式迁移链验证：先迁移到 0216 并写入旧表，再通过标准迁移器升级到 0217，验证所有原记录及关系身份保留。
3. 构建可回溯的测试发布镜像，保留旧镜像；按 `deploy/test/README.md` 备份数据库与附件并核验备份。
4. 停止本地及测试环境写入者，通过正常 CLI 取得独占迁移锁并执行新迁移。
5. 恢复测试服务及工作区 `scripts/dev.ts` 服务，检查工作目录、8080 页面源码、真实反馈 API、两端 readiness。
6. 在独立测试库执行反馈提交和回读验收，清理临时 schema、附件与 cookie。

已执行的历史迁移不改写。数据迁移保留旧源名称的识别逻辑；兼容入口和数据库过渡适配集中标注，不应误报为当前业务命名。

## 验证记录

- 服务端与前端构建、前端类型检查、改动文件 lint 通过。
- 受影响前端测试 312 项通过；2 项模型预设测试失败，已用改名前版本复现相同失败。
- 隔离 PostgreSQL 的反馈与改名迁移测试 4 项通过，覆盖记录及关系身份保留、新旧 API、迁移后修改。
- 旧数据导入演练 10 项通过，临时 schema 已清理。
- 独立浏览器验收确认应用商店布局正常；回复反馈提交后查到真实数据库记录，刷新再打开能回填原因和详情。截图：`.local/feedback-verification/naming-feedback-reloaded.png`。
- 本地 8080 readiness 正常，页面仍来自工作区 Vite，API 进程工作目录为当前工作区。
