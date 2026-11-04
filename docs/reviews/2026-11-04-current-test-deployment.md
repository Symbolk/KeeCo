# 当前工作区提交与测试部署

用户原话：提交并部署测试环境。

范围：提交当前工作区已有改动并推送 test，构建不可变源码镜像，隔离冒烟通过后部署公共测试 Web/API/Worker，核验发布标识、HTTPS、静态资源和未认证边界。
设计图：无。
不做范围：生产发布、安装包重新打包、本地开发服务切换；不覆盖其他智能体改动，不向日常业务库写验收实体。

## 进度

- 已核对 Git 状态、部署规范及服务器实际容器。旧镜像 keeco:web-qual-5b86f5234bef，旧发布目录 test-20261104-5b86f5234bef，保留恢复资料。
- 提交推送、不可变镜像构建、隔离冒烟、部署及公共端核验已完成；全量测试失败与真实模型未验证范围见下文。
- 健康检查和确定性逻辑测试不代表真实模型验收；未完成部分如实记录。

## 提交与预检查

- 当前源码已提交为 `4000af3ab` 并推送 origin/test；主工作区当时干净。
- 架构边界、样式令牌、lint 与完整 typecheck 通过，ESLint 有 5 项警告。
- 综合 check 在进入后端测试前主动拆分，避免读取日常工作区的测试数据库配置。后端测试改在固定提交的隔离 checkout 中运行，无测试数据库配置时 PG 套件跳过；真实 PostgreSQL 升级与业务冒烟由服务器独立容器承担。
- 格式检查存在既有未格式化文件；不会以全仓格式重写扩大本次部署范围。前后端测试及镜像构建尚在运行。

## 构建与测试结果

- 不可变源码归档服务器与本地 SHA-256 一致。镜像 `keeco:test-4000af3ab`，发布标识 `independent-execution-c8d0095f9772`。服务器、前端及文档生产构建完成。
- 与原测试版本相比有 41 个源码文件变化；所有 PostgreSQL 迁移及 Compose/Caddy 配置一致，无需数据库迁移。
- 会议及办公输入 5 个套件 49 项逻辑回归通过（独立临时 SQLite/附件）。不表示真实模型调用通过。
- 前端全量：759 个文件中 757 通过、2 失败；6128 项中 6126 通过、2 失败。失败为 `admin/navigationAvailability.test.tsx` 仍期望 34 个企业导航项（实际新增会话监控后为 35），`admin/docsNavigation.test.ts` 预期字典缺少 session-monitor。
- 后端全量在隔离 checkout 中出现 repository-git-runtime、resource-api-tick-isolated.pg、coding-real-model-acceptance、repository-clone-runtime、meeting-research-policy 失败后停止，没有宣称全量通过。PG 配置未提供，不能将此轮当作 PostgreSQL 验收。
- 格式检查 10 个文件失败，日志在 `.local/deploy-20261104-current/format.log`；其他本轮日志同目录。保留已有改动，不执行全仓格式重写。
- 本轮无真实模型调用，真实模型端到端验收未完成。

## 部署完成

- 2026-11-04 09:10（北京时间）切换成功；API/Worker 运行 `keeco:test-4000af3ab`，API 健康，Worker 新心跳通过。
- 隔离冒烟通过：0382 schema、11143 个产物摘要、内置应用准备幂等、账号/项目/会话/通知/搜索、HTTPS 管理凭据签发/读取/撤销、跨站拒绝、API/Worker 排空。临时容器、网络、卷已清理；本地临时验证 checkout 已移除。
- 公网核验：ready=true 且 release=independent-execution-c8d0095f9772；9 个页面、116 个资源摘要一致；匿名管理/会话监控 401，同源无登录签发 401，跨站签发 403。
- 服务器发布与日志：`/mnt/user/zhoupeng/keeco-test/releases/test-20261104-4000af3ab`。旧版 `test-20261104-5b86f5234bef` 保留；无 schema 改动，自动回滚未触发。
- 提交后其他任务持续产生架构演示文档改动，保留在工作区，不纳入此次固定源码镜像。日常开发服务未切换。
