# 文档站恢复

## 原因与范围

`https://platform.tlaic.ac.cn/docs/app/coding-agent` 和本地 8080 均返回 `NOT_FOUND`。KeeCo 保留 `/docs` 服务路径、不允许回退到产品 SPA，但迁移遗漏了原独立 Docusaurus 文档源码、构建和已登录用户的静态服务入口。

用户确认恢复完整文档站并修复线上入口。本次从原检出目录恢复三个分区的 89 个导航文档及一篇被引用的插件发布说明，源码与图片置于 `src/documentation`，不再依赖旧仓库或旧 API。生产构建生成 92 个 HTML 文件（含设置和 404 页面）。

## 实现

- `apps/api/src/documentation.ts`：独立 `/docs` 路由，复用当前账号会话；HTML、脚本、样式、图片均检查登录。无身份服务也返回 401，不自动公开文档。
- 优先解析 `.html` 页面，解决文档索引页与子目录同名时的 404；支持 HEAD、尾斜杠和查询参数。路径限制及真实路径检查拒绝隐藏文件、目录穿越和跨根目录符号链接。
- 未找到的文档和资源保持 404，不返回应用 SPA。旧 `/docs/app/aaas` 仅保留为兼容重定向，当前目录命名为 AgentCatalog。
- 文档构建加入根 `npm run build`，由现有 Dockerfile 将 `dist/documentation` 带入镜像；发布清单排除 Docusaurus 生成缓存。
- `scripts/dev.ts` 在当前工作区构建并监听文档源码；已重启现有 `com.keeco.api` 管理进程，未改到发布快照目录。
- 内联启动脚本在构建时外置，保持当前 CSP；浏览器路由切换后更新配置示例中的平台地址。文档翻页操作去掉描边容器。

## 验证

- 文档映射检查：89 个导航文档、3 个分区通过。
- Docusaurus 完整构建及站内链接检查通过。
- 文档、开发代理和 SPA 边界相关 10 项测试通过；新路由和验收脚本的 ESLint 通过。
- 独立测试 PostgreSQL：临时数据库/schema、独立附件目录和 cookie，真实个人账号注册后检查 92 个页面及全部 115 个静态资源；匿名、无效 cookie、注销、HEAD、缺失路径验证通过。数据库和附件已清理。证据 `.local/documentation-result.json`。
- 浏览器确认 Coding Agent 索引、Codex 教程跳转、全站搜索、平台地址替换；未见控制台错误。截图 `assets/2026-10-12-documentation-codex.png`。
- 本地 4310 进程工作目录为当前 KeeCo 工作区；8080 页面含 Vite React Refresh 源码，`/health/ready` 返回 ready；匿名文档请求返回 401。
- 工作区存在并行修改；初次全 API 编译出现插件目录类型签名错误，广泛 foundation 测试中现有 readiness 精确对象断言未包含 release 字段。本次没有改写这些无关实现/断言。发布包基于线上版本单独叠加文档改动，必须以其完整镜像构建和隔离验收作为上线依据。

## 发布记录

发布证据目录：生产 `/mnt/deploy/keeco-documentation-20261012`，本地 `.local/docs-deploy-20261012`。以 `keeco:unified-plugin-20261012` 为基线，只叠加文档相关源码；执行前比较源文件摘要及变更清单。发布和回滚流程见 `scripts/maintenance/2026-10-12-deploy-documentation.sh`，镜像隔离验收见 `scripts/maintenance/2026-10-12-validate-documentation.sh`。

2026-10-12 15:38:57（北京时间）完成线上恢复，原链接已使用真实登录会话在浏览器复核。目录、正文和动态模型列表正常，平台地址占位符已替换，控制台无错误；截图见 `assets/2026-10-12-documentation-production.png`。

- 最终镜像 `keeco:documentation-20261012`，镜像 ID `sha256:4ed5932d779e857618a6f603ea7af624211c66866109ee0109445314aef2bd24`，发布标识 `independent-execution-d1e49a96e697`。相对线上基线仅叠加 125 个文档相关文件，完整镜像构建通过。
- 镜像内直接 API 验收、认证转发服务验收均覆盖 92 个页面和 115 个资源；临时测试数据库、附件、容器和网络已清理。转发单元测试另覆盖无 cookie、失效/禁用账号、重定向、异常响应及认证上游不可用，均拒绝放行。
- 原计划整体切换 API，但已有模型请求未在 180 秒内排空；脚本自动恢复流量，未更换或重启主 API。随后通过 `scripts/maintenance/2026-10-12-deploy-documentation-bridge.sh` 部署独立文档容器 `keeco-production-documentation`，本次请求的文档恢复已完成。
- 文档容器使用上述固定镜像及只读 `documentation-host.mjs`，无数据库、后台执行器或业务秘密。每次文档请求将 cookie 转交现有主 API `/api/v1/me` 验证有效账号；认证失败或上游不可用时不返回文档。容器健康检查通过，公网匿名原链接仍返回 401。
- Caddy 仅将平台域名下 `/docs`、`/docs/*` 的两个既有上游改为文档容器，其余配置保持一致。主 API 保持 `independent-execution-37e3801c4f61`，公网健康状态 ready。Caddy 通过持久化自动保存配置及 `--resume` 保留此次路由，文档容器配置自动重启。
- 回滚时加载证据目录中的 `caddy-before-documentation-bridge.json` 后移除文档容器。后续正常主 API 发布已包含本次文档路由及构建时，可验收后将两个上游恢复为主 API，再移除独立文档容器；当前访问不依赖该后续收敛。

## 边界

本次恢复已有文档内容、导航和服务能力，不代表旧文档描述的所有产品功能已逐项重新验收。未向日常共享库写入验收账号或测试业务实体。
