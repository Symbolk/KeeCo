# 会话内 Cordis 插件组合复核

## 原因及本轮纠正

此前把插件选择转成工具授权，再注册工具包装器。即便包装器本身是 Cordis 插件，也没有把用户选中的原模块、配置和服务依赖组成会话运行环境。首页与会话入口的旧工具组 UI 也不一致。这是实现层的问题。

现在组合独立于工具授权保存到执行绑定，真实注册模块通过现有 Cordis Loader 批量装配；前端四个会话入口共享同一组合编辑器。详细边界见 [设计](../plans/2026-10-12-unified-plugin-catalog-design.md)。

## 工作区证据

- 177 项相关后端测试通过，覆盖原模块装载、无工具插件、配置/依赖、作用域释放、原生工具隔离、安装包解析、绑定授权、图式执行和会话完成。
- 6 个前端文件 91 项通过；4 项依赖已移除推荐入口的旧测试未纳入本轮通过数。不是全仓测试通过。
- 服务端构建、前端类型检查通过。
- 隔离 HTTP 验收：37 个目录项、5 个会话可组合项；Office＋foundation＋monitor(capacity=17) 在普通会话、调试 Agent、已发布 Agent 成功执行，三条路径分别持久化实际 DOCX。缺少依赖、错误配置被拒绝。结束删除临时数据库和附件。
- Chrome：从首页加入基础插件，自动加入其 monitor 依赖，再加入 Office；修改配置、调整顺序、保存并发送。在新会话重新打开编辑器，三项、顺序和 capacity=17 保持；数据库中的成功运行绑定也相同。删除依赖后保存被拒绝，取消保留原组合。
- 浏览器首次验收因日常 Vite 重启导致代理流中断，隔离服务退出。已按唯一测试会话定位并清理其临时库和附件；随后使用当前工作区的独立测试 Vite 端口完成验收并正常清理。没有向日常共享库写测试实体。
- 日常 API 4310 的 cwd 仍为当前工作区；8080 readiness=true，页面源码含 Vite 热更新入口。未切到发布快照。

工作区证据位于 `.local/cordis-session-composition/`。浏览器结果见 `browser-verification.json`，隔离 API 结果见 `.local/unified-plugin-catalog-result.json`。

## 发布状态

候选以当时最新生产镜像 `keeco:gateway-body-128-v2-20261012` 为基线，仅应用本轮 33 个源文件差异，新增 2 个源文件。发布身份 `independent-execution-6303aa227fa0`。构建时发现遗漏导出文件，已补入本轮差异并重新构建；失败候选从未上线。

2026-10-12 17:08:21 +08:00 已部署，镜像 `keeco:cordis-composition-20261012`，摘要 `sha256:840ca94fcdbef16f9c563c0259f5dc642028f5356c8e89db7e34bca5a26855b0`。候选镜像在独立 Docker 网络和全新 PostgreSQL 上通过三类会话的组合/DOCX 验收，以及 Creator 自动优化、个人使用与问答续跑回归。测试库、附件、容器、网络与临时凭据配置已清理。

部署使用共同发布锁，确认任务空闲、短暂关闭入口并排空在途请求后切换。启动探针的短暂连接失败由重试收敛；最终容器 healthy，公网 ready=true 且发布身份一致。7 项公网前端资源摘要与镜像清单一致；匿名目录请求仍为 401。原文档服务容器保持运行。没有新增迁移，没有备份数据库，没有向生产提交测试消息或创建验收实体。

服务器证据：`/mnt/deploy/keeco-cordis-composition-20261012/`；本地 `image-validation.json`、`cleanup.json`、`deployment-verification.json` 和 `final-release.log` 位于上述证据目录。发布脚本见 `scripts/maintenance/2026-10-12-deploy-cordis-composition.sh`。
