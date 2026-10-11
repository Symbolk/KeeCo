# 单条文档渲染对比

纯前端合成内容，不使用数据库、cookie、附件目录、业务 API 或模型。不连接共享服务。正式构建后比较旧的 react-markdown + remark-gfm 与 ResourceDocument，交替顺序，2 轮预热、8 轮采样；计时包含解析、React 挂载和同步布局，不包括网络、图片及异步绘制，不代表低端移动设备。

```sh
node node_modules/vite/bin/vite.js build scripts/acceptance/resource-document --config scripts/acceptance/resource-document/vite.config.mjs
node node_modules/vite/bin/vite.js preview scripts/acceptance/resource-document --config scripts/acceptance/resource-document/vite.config.mjs --host 127.0.0.1 --port 5185 --strictPort
```

打开 `http://127.0.0.1:5185/`，点击“开始测试”。完成后停止进程。真实业务页面的浏览器验收仍使用 `scripts/acceptance/README.md` 中的独立测试数据库入口，不能用本页面替代权限或 API 验收。

## 窄屏排版

```sh
node node_modules/vite/bin/vite.js scripts/acceptance/resource-document --config scripts/acceptance/resource-document/vite.config.mjs --host 127.0.0.1 --port 5185 --strictPort
```

打开 `http://127.0.0.1:5185/mobile.html`。它使用真实共用详情布局、插件文档和正文组件，提供合成长标题、文件路径、五列表格、长代码、链接及嵌套列表；不代表完整智能体/技能业务页的 API 验收。检查 320、375、390、430、768、1280 px：页面不横向溢出，表格/代码只在自身区域滚动；“信息”页签展示来源和版本，切换页签后主要操作仍可用；文档选择、目录定位、复制及文件页可用。正文可用宽度至少 800 px 时显示右侧章节目录，窄屏显示“本页内容”折叠导航。结束时停止服务、重置浏览器视口。

插件介绍与文件页均使用共享文件目录组件。桌面显示可折叠的多级目录；内容区域不超过 680 px 时通过“文件目录”打开抽屉。验收展开多级文件夹、同名文件的路径区分、长文件名省略及路径提示、正文相对链接自动展开目录，以及手机选中文件后关闭抽屉和恢复入口焦点。目录仅浏览接口返回的文件，不提供创建、移动、重命名或删除。
