# Office、PDF 与网页文件工作区真实验收

日期：2026-10-13。使用当前工作区未提交源码，真实 PostgreSQL、附件存储、Office compute 和浏览器。未使用模拟 Office 响应，未写入日常共享数据库。

## 验收结果

| 类型 | 真实接口 | 浏览器工作区 |
| --- | --- | --- |
| DOCX | 创建、段落修改、版本递增、重新 inspect、导出 ZIP、重新导入摘要及文本一致 | 我的文件打开原有 Word 编辑器；段落改为 `Browser Word verified`；切换保留；关闭提示可取消；保存后原生编辑器显示保存内容 |
| XLSX | 创建、A1 修改、版本递增、重新 inspect、导出与再导入一致 | 原有表格编辑器 A1 改为 `Browser Excel verified`；关闭保护；自动保存完成；刷新并切换标签后 A1 内容一致 |
| PPTX | 创建、演讲者备注修改、版本递增、重新 inspect、导出与再导入一致 | 原有幻灯片画布和备注；改为 `Browser PowerPoint verified`；切换保留；关闭取消；保存、刷新后重新展开备注回读一致 |
| PDF | 真正两页 PDF/xref；inspect 两页且 editable=false；render 下载字节与原件一致、SHA-256 一致；修改请求被 4xx 拒绝且摘要不变 | PDF.js 页面画布实际渲染；翻到第 2 页，切换文件标签后仍为第 2 页；保存和页面修改禁用；关闭无虚假的未保存提示 |
| HTML | 附件导入为原有 code 文档；精确原文 patch 写入版本；文件目录消费同一 documentId | 附件进入 Monaco；同一草稿切换渲染；真实按钮 `Run → Rendered`；标签切换保持运行状态；保存、关闭重开、后端 inspect 回读；取消关闭保留草稿、确认放弃后重开恢复已保存原文 |

PDF **不支持页面编辑和保存**，本次验证只读能力与拒绝修改，不能据此宣称 PDF 编辑已实现。Excel 本次实际修改保存覆盖单元格内容，不宣称未实现的样式和排序功能可用。网页只运行文件自身内联脚本和允许的内嵌资源；外部网络依赖仍受沙箱限制。

HTML 浏览器保存后后端回读为第 3 版，摘要 `e0c3e327c12a392bab8a66873804b6601427d6b9dc6a50732b9a0b46299962cb`。证据：`.local/session-tabs-review/office-html-browser-revision.json`。

## 本次实际发现并修复

1. HTML 附件原先只能看渲染结果。统一接入已有 Office 文档所有者、源码编辑器、版本和保存接口，增加悬浮源码/渲染切换；保持 Monaco 挂载以保留编辑状态。没有新文件表或另一套预览应用。
2. `srcdoc` 继承主应用 CSP，导致文件内联事件实际无法执行。共享 HTML 渲染组件改用无状态沙箱响应，通过限定子窗口的消息传递当前文件源码。该响应没有文件读取/写入能力；`sandbox allow-scripts` 不含同源、顶层导航或表单权限，CSP 禁止网络、子框架和 worker。主应用继续禁止内联事件。浏览器实际执行按钮验证通过。
3. 文档缓存导致“放弃修改并关闭”之后重开仍出现被放弃草稿。共享 `useOfficeSession.canLeave` 在确认后清理暂存、值和草稿历史；若存在未确认保存则先读取权威版本，失败保持打开。已在真实 HTML 文档上复现旧行为并验证修复。
4. 多标签溢出时，激活文件可能处于不可见部分。标签栏在激活变化时将当前标签滚动到可见区域。

## 可重复运行与自动检查

```sh
node node_modules/typescript/bin/tsc -b apps/api
node scripts/acceptance/projects-browser.mjs --office --verify-office
# 浏览器联调保留环境：去掉 --verify-office；SIGINT/SIGTERM 退出清理
```

验收入口 `scripts/acceptance/office-workbench.mjs` 使用生产 HTTP 插件入口及真实文档/附件所有者，覆盖三种 Office 格式导出再导入、PDF 只读、HTML 保存、统一文件目录及渲染 CSP。浏览器检查按上表逐项执行，自动脚本不冒充浏览器关闭保护验收。

- 最终真实 API 验收通过，自动清理返回 `passed / cleaned: true`。
- 9 个前端测试文件，113 项通过；包含原文编辑、文档会话、Office 工作区、标签、文件入口和 HTML 渲染。
- 1 项真实 Fastify/Helmet 渲染边界测试通过，确认主应用 CSP 未放宽。
- 当前 API 编译、全量客户端类型检查及修改相关文件 lint 通过。
- 共享源码联调中其他改动触发了 Vite 重载。此类重载独立记录，重新打开后继续验收；未将重载当作标签切换验证。

## 隔离与清理

仅加载 `.local/test-database.yaml`，使用随机 schema、独立附件根目录和 cookie。个人账号无需企业或管理员配置。浏览器两轮 schema `projects_browser_2af334e2a620e07a`、`projects_browser_4b8218e21ec62b09`，最终自动验收 schema `projects_browser_5e9c4f647444dcf8` 均已通过数据库查询确认不存在。两轮浏览器附件目录已删除，4321 临时服务和临时浏览器标签已关闭。未切换日常 8080/4310/5173 服务或写入其业务配置。

截图：

- `.local/session-tabs-review/office-pptx-verified.png`
- `.local/session-tabs-review/office-pdf-verified.png`
- `.local/session-tabs-review/office-html-verified.png`
