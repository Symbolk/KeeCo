# 会话样式恢复：生产发布

2026-10-14 20:14:22（Asia/Shanghai）完成部署。

- 范围：仅本次会话样式恢复的 9 个代码文件。相对上一生产版本没有后端、依赖、数据库迁移变化；Office、文件管理等其他未提交工作未包含在发布中。发布前将生产镜像源码清单与上一版本逐项比对，变化集合严格等于预期 9 个文件。
- 测试提交：`6916fd95`。固定提交回归测试 5 文件、72 项通过；测试服务器完整构建及独立 TEST 数据库验收通过。
- `test` 合入 `master`：`43f0fc7751b6412d15a81e298452c78458ae1a69`。合并树与测试提交完全相同。生产服务器在 `/mnt/deploy/apps/KeeCo` 拉取远端 master，在服务器完整构建 `keeco:master-43f0fc77`；没有传输本地源码快照或测试镜像替代生产构建。
- 两端 release 均为 `independent-execution-bfd0ec0f991f`，产物摘要校验 4,716 项通过。独立验收 schema、附件目录、数据库容器和网络已清理。
- 等当前请求、额度预留和 Agent 执行排空后切换；历史请求和额度记录保留，不做数据库迁移。旧镜像 `keeco:master-cef52e42` 保留用于回滚。
- 切换后服务 active，容器 healthy、RestartCount=0，生产仓库干净。直连 API 与公网 ready/live、页面均正常；24 个入口资源及样式恢复对应的 2 个 CSS、1 个 JS 内容与发布镜像摘要一致。另从本地直接访问公网复核本次资源摘要，确认外部访问获取的是新版本。
- 本地工作区仍为 test；4310 API 与 5173 Vite 分别从当前仓库与其 src/client 运行，8080 仍返回 Vite 开发页。其他未完成工作保持未提交状态。

生产操作记录：`/mnt/deploy/keeco-session-appearance-6916fd95`。证据：[发布核验目录](evidence/2026-10-14-session-appearance-release/)。原样式验证：[会话外观恢复记录](2026-10-14-session-appearance-restoration.md)。本次发布核验不代表此前全站整改清单已经完成，也未在生产创建测试会话或 fixture。
