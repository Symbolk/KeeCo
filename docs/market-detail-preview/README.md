# 应用商店详情：Docusaurus 视觉试用

使用当前工作区已安装的 Docusaurus 3.10.2 和原版 `preset-classic`，没有自定义主题、CSS 或主题组件替换。仅添加使用入口示意组件，使用官方 Infima 类名与提示组件。

- 智能体、技能是明确标注的内容样例，不代表已发布资源。
- 插件介绍来自 `packages/development-runtime/skill-creator/README.md`，流程和限制页面直接复制随包文档。
- 不连接 API、数据库或附件服务；按钮仅展示预览提示，不会安装、发布或启动任务。
- 不编译外部上传的 MDX；这里仅编译仓库内可信的预览内容。
- 此目录保留完整文档站主题的视觉对照。正式应用已在后续轮次采用官方主题样式的轻量嵌入方案，评估见 `../reviews/2026-10-11-resource-document-rendering.md`。

```sh
npm run preview:market-docs:build
npm run preview:market-docs
```

构建输出到忽略的 `docs/market-detail-preview/build/`。
第二条命令在 5184 提供纯静态预览，供独立浏览器检查及用户查看：
`http://localhost:5184/market-docs-preview/`。

8080 / 4310 / 5173 的正式开发链路保持原状。预览没有被复制到应用的 public 目录，也不会随正式前端打包。

此独立预览不等同于正式应用的动态 Markdown 渲染；不要将业务 Markdown 直接作为可信 MDX 执行。
