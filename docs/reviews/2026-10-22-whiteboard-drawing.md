# 白板绘图升级验收

日期：2026-10-22。范围：当前工作区源码、个人本地后端、共享会话组件。

## 结果

- 白板默认空白、画笔可直接使用，移除网格、空态说明、重复标题和常驻对象／笔记操作。浮动工具栏、底部色板、侧边笔宽、撤销重做、勾选回填；其余能力收纳于菜单，既有数据保留。
- Cordis UI 插件贡献 `/draw`、`/whiteboard` 和编辑器。首页和会话共享输入区均可调用；首页导航到共享会话工作区的白板标签。未装配白板服务的后端不显示入口。
- 新会话可直接添加图片附件，无需预先发消息；已有会话沿用受控选区授权。添加不会自动发送，原草稿由共享输入框保留。
- 同一对象连续编辑后的撤销／重做追踪受信补偿链；独立修改即使文字相同仍触发冲突，不据内容相等绕过版本校验。

## 自动检查

| 检查 | 结果 |
| --- | --- |
| 服务端 `npm run build:server` | 通过 |
| 客户端类型检查 | 通过 |
| 客户端 Vite production build（独立输出） | 通过；既有依赖 eval／大块提示保留 |
| 白板及相关入口 ESLint、diff whitespace | 通过 |
| `tests/whiteboard.test.ts` | 12 项通过 |
| `DesktopHome`、`SessionPage`、`SessionComposerAdapter`、`WhiteboardCommands` | 117 项通过 |
| 真实编辑器／API／Cordis 隔离浏览器 | 13 项通过，页面错误 0，`cleaned=true` |

浏览器入口：`node --import tsx scripts/acceptance/whiteboard.mjs`，使用临时 SQLite、临时 UI 入口和独立 Cookie，不连接日常库。涵盖空画布、中文／手写、撤销重做、HMR、截图附件、工具选区授权、图形修改、笔记 ZIP／PDF、PNG、刷新、390px 布局和无会话附件。证据位于 `.local/whiteboard-acceptance/`，其中 `blank.png`、`board.png`、`narrow.png` 为本轮界面截图。

浏览器用真实编辑器但共享宿主是专用验收壳；首页导航与共享输入框行为由组件测试覆盖，不把它表述为完整桌面端浏览器验收。浏览器脚本初轮遇到重名定位器和已移入菜单的旧按钮定位，修正定位后重新完整运行通过。

日常运行只读核验：后端工作目录仍为当前 KeeCo 工作区；8080 返回 200，页面含 `/@vite/client` 和 `/app/main.tsx`；未认证白板能力 API 返回 401。现有 `scripts/dev.ts` 已编译并由桌面宿主加载当前后端，未切换检出目录或配置。

## 边界

未新增图像生成供应商，不声称已实现草图生成成品图片。真实模型质量、物理手写笔、系统 IME、Electron 安装包和在线 PostgreSQL 后端仍未验收。原有轮询刷新、图片内嵌、容量、导出与崩溃前未保存草稿边界沿用插件 README。
