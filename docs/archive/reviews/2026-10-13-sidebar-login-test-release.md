# 侧栏与登录按钮恢复：测试环境部署

- 测试入口：https://testplatform.tlaic.ac.cn
- 镜像：`keeco:test-ui-eed7dc06451c`。
- 公网实际 release：`independent-execution-eed7dc06451c`。
- 源码：基于 `4cb210f9a0c0945721c75d541617900bf55fcce5` 的当前工作区快照，包含未提交侧栏与登录按钮修复；不是只发布 HEAD。新组件 SidebarNavigation.tsx/CSS 已包含。
- 相对前一镜像 `keeco:test-8f5ef9bb`，发布清单仅 13 个前端文件变化。全部非前端源码、数据库迁移及校验和不变；未执行迁移，未停止或切换本地开发服务。未部署生产。

## 验证

- 镜像内服务端、前端与文档构建通过。构建及依赖清理后源码摘要一致，3566 个源码文件；4694 个编译产物逐文件哈希验证通过。
- 本次相关 UI 定向回归此前 5 文件、28 项通过；明暗及移动显示证据见 [UI 验收记录](./2026-10-13-ui-acceptance.md)。登录按钮显式 primary + solid，保存仍为主题色文字与透明背景。
- 新镜像使用独立 PostgreSQL 容器、测试数据库、临时 schema、附件及 cookie，账号初始化、重启后的账号/会话/项目连续性、来源限制、无企业个人账号检查通过；快照→会话→模型调用→结算流程通过（确定性模型替身，不代表真实供应商或完整 OpenSandbox 验收）。schema、附件、数据库容器与网络清理通过。
- 公网 `/health/live`、`/health/ready`、首页及本站 JS/CSS 均成功；首页引用的本站资源哈希与新镜像清单一致，匿名 `/api/v1/me` 为 401。测试容器 healthy，current 指向新发布目录。本地 8080 readiness 仍正常。
- 首次切换因验证脚本误将外部字体 CDN CSS 纳入镜像哈希检查而自动回退。修正为仅核对同源资源后，第二次切换及完整检查通过；保留首次失败日志。

## 发布与恢复位置

- 服务端发布目录：`/mnt/user/zhoupeng/keeco-test/releases/test-ui-eed7dc06451c`。
- 配置、旧容器元数据及 Caddy 配置备份：`/mnt/user/zhoupeng/keeco-test/backups/test-ui-eed7dc06451c-retry1`；旧镜像保留。本次未改数据库，因此无需数据迁移回退。
- 构建、隔离验证及切换日志均保存在发布目录。本地源快照与脚本：`.local/deploy-ui-20261013`。
- 可提交证据：[public-verification.json](./evidence/2026-10-13-sidebar-login-test-release/public-verification.json)、[artifact-integrity.json](./evidence/2026-10-13-sidebar-login-test-release/artifact-integrity.json)、[result.json](./evidence/2026-10-13-sidebar-login-test-release/result.json)、[cleanup.json](./evidence/2026-10-13-sidebar-login-test-release/cleanup.json)。

本记录只确认本次部署与列明的检查。未重新宣称全站 UI 验收完成；此前记录的 BenchmarkEvaluation.css 六条应用侧样式覆盖及未覆盖业务状态仍待整改。
