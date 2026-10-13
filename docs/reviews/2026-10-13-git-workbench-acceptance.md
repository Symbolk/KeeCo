# Git 工作区真实仓库验收

日期：2026-10-13。使用当前工作区源码、真实 PostgreSQL TEST 数据库、真实 Docker Git 仓库；没有模拟 Git 状态、差异或历史。

## 验收入口与隔离

先编译 `node node_modules/typescript/bin/tsc -b apps/api`，再运行：

```sh
TMPDIR="$PWD/.local/project-runtime" node scripts/acceptance/projects-browser.mjs --git --verify-git
```

去掉 `--verify-git` 保留 4321 浏览器环境。随机 schema、独立 cookie、独立附件目录及仓库；当前 Colima 已共享 `.local/project-runtime`，仅在其中创建本轮随机子目录，没有修改日常运行配置或共享库。退出时关闭 API、回收本轮项目容器、删除 schema 和临时目录。

## 发现与修复

- macOS/Colima 共享挂载短暂保留旧 inode 属性：宿主文件已是 42 字节，容器首次读取仅返回旧长度 39 字节，随后 stat 才更新到 42。Git 首次 diff 因旧 size/mtime 返回空内容。原子替换及 fsync 试验没有解决，均未保留。
- 物化数据库文件后，在同一沙箱边界中按流读至 EOF，校验 SHA-256、完整长度及更新后的 stat。属性刷新后最多重新核验三次，无固定等待；仅一致后才运行项目命令。持续不一致返回不可用，不发布新物化清单，不伪装干净仓库。不使用宿主命令回退。
- 已打开的 Git 标签订阅同项目的保存事件，重新读取状态与当前差异；忽略其他项目的事件。刷新中清空旧差异，避免显示上一次结果。

## 结果

| 流程 | 实际证据 |
| --- | --- |
| 文件树 | 会话右侧「文件 → 项目文件」展开 src，显示 main.ts、untracked.ts，以及根目录 README.md、index.html、.gitignore |
| 编辑保存 | 在 Monaco 正文加入 `// Browser saved through Monaco`，保存后重新读取仍存在；API 回读文件版本为 5 |
| 未暂存差异 | 切回已有 Git 标签，无需手动刷新即显示新增注释与修改行 |
| 已暂存差异 | README.md 显示 `Staged documentation change.`，与 main.ts 未暂存修改分开 |
| 未跟踪文件 | 从 Git 树点击 src/untracked.ts，打开同一工作区的完整编辑标签 |
| 提交与历史 | 通过现有受控提交 API，仅提交 src/main.ts，生成 `4911515 Verify browser Monaco save`；浏览器历史显示此提交、`1aaebdd Verify workbench edit and save`、`72aa919 KeeCo workspace baseline` |
| 不夹带修改 | 提交后仍保留 `M  README.md` 和 `?? src/untracked.ts`，main.ts 退出变更列表 |
| 并发保护 | 旧 expectedVersion 保存返回 409，已保存内容保持不变 |

提交操作通过现有 API 验收，本轮未新增提交或推送按钮。开发期间出现源码热更新引起的页面重载；保存后的内容及 Git 历史在重新打开工作区后保持一致。

自动 API 验收连续两轮通过；独立 `--verify-git` 运行提交为 `b35efc7`，schema `projects_browser_0a9338307fa8c293` 已由脚本清理。浏览器运行 schema 为 `projects_browser_0f59c28a147e60dd`。

结束后已核验上述两个 schema 和前一轮 `projects_browser_d0e03885bcc4edd3` 均不存在；浏览器服务、临时标签已关闭，本轮附件/仓库目录已删除，对应项目标签下无残留容器。日常 4310 API 仍从当前工作区运行。

相关验证：API 编译、客户端类型检查、相关 lint 通过；工作区回归 7 项、Git 标签 3 项、真实数据库与容器完整工作区集成 1 项通过。未运行全仓测试。

浏览器证据：`.local/session-tabs-review/git-workbench-history.png`；API 回读记录：`.local/session-tabs-review/git-browser-evidence.json`。隔离仓库清理后提交仅作为本轮验收记录，不属于 KeeCo 源码仓库提交。
