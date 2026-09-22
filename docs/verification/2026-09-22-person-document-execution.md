# 个人及团队 Document 执行验证

## 本批实际修复

- Office 执行适配与 Document/制品适配从 API 层移至 `packages/execution-plane`。API 和独立 worker 使用相同的实现，核心包不依赖应用包；worker 在具备制品配置时装配真实 Document 存储和 ComputeHost。
- Office 工具声明 `operation + arguments`，只将操作参数交给 Office 严格解析器，修复原来无法传参以及把 operation 误传给领域解析器的断点。
- 运行时插件键改为符合 Agent 配置标识约束的 `keeco-office`，能力版本 1.1.0。历史 `keeco/office` 包和发布闭包不改写、不自动重解释；如存在这种安装记录，须显式生成有效的新配置再运行。HTTP Office 安装标识保持不变。
- 变更幂等键绑定 runId/callId，恢复到新 attempt 后重放既有文档回执。输入改变仍返回幂等冲突。
- 新增标准 `/api/v1/plugins/:installation/tools/:tool`，旧 self 路径薄映射到同一处理器。前端保持冻结。

## 行为证据

`tests/office-execution.test.ts` 经真实 PluginExecutionTarget 和 Office 内核验证：

- 模型工具 schema 能表达操作参数，创建的文档是可重新读取的 PPTX 字节。
- 同一逻辑调用换 attempt 后返回同一回执；不同参数拒绝重放。
- 嵌入 tenantId 的参数被拒绝，其他主体不能读取原文档；模型为真实 proposal 发起 confirm 被明确拒绝。

`tests/person-document-execution.pg.test.ts` 在隔离 PostgreSQL schema 和临时制品目录中验证：

- 真实注册 Cookie 配置个人模型；API 的两个 Agent 分支通过 HTTP 模型协议夹具实际调用 Office，落库两个 PPTX。
- 通过标准 API 检查文档，人工编辑创建第二版，导出实际制品；另一个个人账户读取被拒绝。
- 关闭 API 后，独立 worker 以团队成员主体生成 Document，持久记录团队用量和追踪。
- 已接受的团队 Run 在成员退出后由 worker 拒绝执行，模型端没有收到新调用；同一账户仍能完成个人文档任务。
- 个人历史版本保持 1、2；个人与团队用量分别为 6、2 次模型调用。无制品配置的 worker 明确拒绝需要 Office 的发布配置。

首轮检查还暴露了旧 Office 键不符合发布闭包约束的问题，已修正。随后版本断言按 PostgreSQL bigint 返回字符串的行为修正。最终本批相关 7 个文件、99 项测试通过：`/tmp/keeco-person-document-focused.log`。

交付检查已完成：

- `npm run check` 完整退出 0，包含 lint、类型检查、测试、构建和格式检查；当前共享工作区后端 263 个文件、2,903 项通过，另有 2 个文件、26 项跳过；前端 390 个文件、2,984 项通过。日志：`/tmp/keeco-person-document-check.log`。这些是整个工作区的检查结果，不把其他并行改动归为本批成果。
- `npm run frontend:check` 通过，原前端 3 个契约基线文件未变。
- 覆盖账本更新后只读校验通过：536 条原接口中 95 条 implemented-unverified、440 条 partial、1 条 unsupported；129 条 Node 新增路由、2 条未解析路由、125 条标记项。迁移仍未完成。日志：`/tmp/keeco-person-document-ledger-verify.log`。
- `git diff --check` 通过。构建中的既有前端依赖 eval 和大文件警告未作为已修复事项。

## 不代表完成的范围

- 本次模型是本地 HTTP 协议夹具，不是真实厂商模型；真实厂商的 Agent→Office→模型闭环仍需单独验收。
- Agent 发布配置是明确标注的批准夹具，未通过伪造用户界面的成功响应完成发布。生产 candidate configuration 的解析端口仍待接通，不能宣称自助创建/发布流程完成。
- 验证的是个人和独立团队范围；企业额外认证、企业共享资源的完整连续旅程仍待完成。
- Document 保留原 `tenant_id + owner_user_id` 行为。团队成员文档落在团队范围，不代表其他成员已获得共享编辑权限；团队文档共享和人员交接后的访问还需专项验收。
- 本批确认的后续入口：`apps/api/src/document-host.ts` 当时未接入成员存续权威，不能借普通 API/worker 的撤权测试证明已签发 Host capability 失效。后续已补上逐请求复验和真实数据库反例；最新证据与并发/恢复边界见 [Host 成员撤权验证](2026-09-22-document-host-membership.md)。
- 当前 Office 原生引擎支持 PPTX，其他 Document 格式未据此宣称可用；原前端没有新增工作上下文或本批功能入口。
