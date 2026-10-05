# 任务执行流程图

访问：`/ux/execution-trajectory.html`。发布文件为 `public/ux/execution-trajectory.html`，使用现有网关和 Nginx `/ux/` 路径，不覆盖业务页面。

这是原执行轨迹的可读性重排，不是新的实现验收。数据快照保留 `2026-10-01T15:15:46.032Z`，包含 134 个源码步骤和 196 条连接。蓝色仅表示源码接通；橙色为明确缺口或验收未闭环。总流程按执行阶段归纳；模块详图保留模块内连接，跨模块连接与完整触发条件可从图下表格或节点详情查看。断开的节点表示并行的生命周期或验收步骤，不自动添加虚构执行边。

- `data.json`：原快照，不执行其中的文本。
- `page.html`：页面模板，常规流程图与步骤详情。
- `dot/`：生成的 Graphviz 源图，可用常规工具编辑和导出。
- `build.mjs`：仅生成这个静态 UX 文件；依赖现有 `@viz-js/viz`，不更改项目依赖，不构建应用。

生成命令：`node docs/ux/execution-trajectory/build.mjs /absolute/path/to/@viz-js/viz/dist/viz.cjs`。

生成文件自包含，图形预渲染，无 CDN 或业务 API 调用。外层保留 `sandbox="allow-scripts"` iframe，内外层都使用 CSP；文本通过转义进入图和详情。后续正常客户端构建会自动携带 `public/ux/`；本次还将同一静态文件同步到现有 `dist/client/ux/` 以供当前部署读取。
