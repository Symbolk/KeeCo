# 文档站

从原 `TongminLAIC-AI-Platform/frontend/docs` 及其 `docs` 内容目录恢复的独立 Docusaurus 站点。源码和图片均在当前仓库；构建及运行不依赖旧检出目录、旧 Go API 或旧容器。

- `npm run build:docs`：构建到 `dist/documentation`，检查 Markdown 与站内链接；`npm run build` 和正式 Docker 镜像包含此步骤。
- `npm run docs:verify -w @keeco/client`：检查三个导航分区的文档映射。
- `scripts/dev.ts`：启动时构建，并在本站源码变化后重新构建。浏览器刷新即可读取工作区最新产物。
- API 的 `/docs`、`/docs/*` 使用现有账号会话校验，包括脚本、样式和图片。无有效会话返回 401；无数据库的基础模式也不公开文档。文档不存在时返回 404，不回退到应用 SPA。
- 旧 `/docs/app/aaas` 仅作已发布链接的兼容重定向，当前文档使用 `/docs/app/agent-catalog`。
- `plugins/external-scripts.js` 将构建产物中的内联启动脚本外置，沿用现有 CSP。
- `node scripts/acceptance/documentation.mjs`：独立测试数据库、临时账号、附件目录和 cookie 中验证全部页面、引用资源、认证失效和路由边界，最后清理。加 `--browser` 可保留隔离页面至 SIGINT/SIGTERM。
- 加 `--bridge` 验证独立文档服务通过主 API 校验会话的部署方式。线上恢复采用此方式以保留正在执行的模型请求；部署、回滚及后续合并回主 API 的记录见 `../../docs/reviews/2026-10-12-documentation-restoration.md`。

本次恢复保留既有文档结构与内容；历史更新记录不代表当前产品能力已全部重新验收。
