# 单条文档渲染对比

纯前端合成内容，不使用数据库、cookie、附件目录、业务 API 或模型。不连接共享服务。正式构建后比较旧的 react-markdown + remark-gfm 与 ResourceDocument，交替顺序，2 轮预热、8 轮采样；计时包含解析、React 挂载和同步布局，不包括网络、图片及异步绘制，不代表低端移动设备。

```sh
node node_modules/vite/bin/vite.js build scripts/acceptance/resource-document --config scripts/acceptance/resource-document/vite.config.mjs
node node_modules/vite/bin/vite.js preview scripts/acceptance/resource-document --config scripts/acceptance/resource-document/vite.config.mjs --host 127.0.0.1 --port 5185 --strictPort
```

打开 `http://127.0.0.1:5185/`，点击“开始测试”。完成后停止进程。真实业务页面的浏览器验收仍使用 `scripts/acceptance/README.md` 中的独立测试数据库入口，不能用本页面替代权限或 API 验收。
