# 设计令牌收敛与标准页面骨架：实施记录

设计依据：`docs/plans/2026-10-30-design-tokens-and-page-skeletons.md`。

## 用户要求（2026-10-30 原话）

- "第一第二你能帮我设计一下吗"（第一：收敛设计令牌；第二：建标准页面骨架）。
- 确认项：页面主标题 / 次级标题 20px / 16px；弹窗、抽屉、浮层圆角 12px；列表默认行式、图片为主的目录才用卡片网格；设置页开关与选择即时生效、凭据与模型等批量表单用底部保存；下一步开始第 1 批。

## 验收标准

- 每批改前改后截图对比（亮色、暗色、桌面、窄屏），`npm run lint`、`npm run test:client`、`npm run build` 通过。
- 第 1 批不产生视觉变化。

## 不做范围

不换 UI 框架或 CSS 方案，不改主题包配色与明暗机制，不改文档内容排版，不借迁移改变功能、路由和业务流程。

## 进度

### 第 1 批：令牌与检查（已完成，2026-10-30）

- `components/basic/foundations.css`：补齐字号、字重、间距、圆角、宽度令牌，旧 `--tlaic-page-*` 等变量保留原值或改为等值别名。
- `shared/appearanceTypography.ts`：新增 label、body、section、title、display 字号与行高，随用户字号设置缩放。
- `shared/theme.ts`：随主题输出 `--keeco-shadow-popup`、`--keeco-shadow-modal`。
- `scripts/check-style-tokens.mjs` 与 `scripts/style-token-baseline.json`：8 条规则的只减不增检查，已接入 `npm run lint`。基线（359 个文件）：颜色字面量 3,369、档位外字号 581、字重 248、圆角 371、阴影 193、`!important` 407、页面级 `.ant-*` 覆盖 255、旧别名引用 4,235。
- `AGENTS.md` 前端规则增加令牌与骨架要求。

### 待办

- 第 2 批：共享组件（`ComponentsProvider` 的 `borderRadiusLG` 12 与标题字号、`ProPageContainer`、`SettingsLayout`、`DataProDetail`、`QueryState`／`ContentState`）改用令牌；新增 `PageHeader`、`ListToolbar`、`ListRow`、`SettingsSection`、`SettingsRow`；`--tlaic-page-title-size` 切到 20px。会产生视觉变化，需截图验收。
- 第 3 批：样板页（建议技能目录、插件详情、外观设置、创建项目弹窗）。
- 第 4 批：存量迁移，按违规数从高到低。
- 第 5 批：清理 `--app-*`／`--admin-*`／`--aurora-*` 别名。
- 更新仓库外的 `product-first-frontend` Skill，加入骨架示例页路径（需用户同意）。

## 本轮实施（2026-10-30）

用户原话：`/Users/zhpeng/workspace/projects/code/company/KeeCo/docs/reviews/2026-10-30-design-tokens-implementation.md 实现一下这几个部分`。

按以上待办逐批推进；设计依据沿用本文引用的设计文档，无另附设计图。验收沿用明暗、桌面/窄屏截图及 lint、客户端测试、构建；遵守隔离存储要求。不覆盖工作区已有改动，不改变授权、数据归属、模型调用或业务路由，不修改仓库外 Skill（该项原记录需单独同意）。存量迁移与别名删除只在对应使用方实际迁移后完成，不提前移除兼容变量。

- 进行中：第 2 批共享组件与状态、列表/设置骨架。
- 未完成：第 3 批样板页、第 4 批存量迁移、第 5 批引用清零后清理，以及逐批浏览器验收。

### 本轮代码落地

- 第 2 批代码已落地（整批验收尚未闭环）：共享 `PageSkeletons.tsx/css` 导出 `PageHeader`、`ListToolbar`、`ListRow`、`SettingsSection`、`SettingsRow`；SettingsLayout、DataProDetailHeader、CatalogItem、AppearanceRow 复用这些骨架。ModalFormSection 默认单列、标题可省略，避免为套骨架额外增加标题。
- ComponentsProvider：浮层大圆角 12；标题随用户字号同步，默认主标题 20、次级标题 16；Card 标题同步次级字号。旧页面标题变量切为主标题令牌，不再在窄屏改回 22。
- SettingsLayout：设置导航 240、正文 720 加两侧页面边距，工作区保留全宽；标题使用 PageHeader，保留原有工具栏挂载点、窄屏导航和返回路径。
- DataProDetail：间距令牌化，分区默认去掉标题分隔边框与卡片表面，保留显式 headerBordered；描述表格及响应式列仍由原组件负责。
- QueryState：已有数据刷新时不卸载内容（新增草稿保留回归）；失败仍不显示旧内容，使用实际错误分类标题与重试。ContentState 使用标准文字、间距和宽度令牌。
- 第 3 批部分落地：技能目录默认行式、行底分隔线与桌面/移动最小行高，显式布局选择及路由筛选保留；插件详情共享布局的文字、颜色、间距、阅读宽度迁移；外观设置接入 SettingsSection/SettingsRow，原保存回调保持。创建项目弹窗本轮只受到共享浮层令牌影响，尚未完成表单骨架迁移。
- 截图发现默认目录仍是网格，已修为默认行式；发现列表底边沿旧卡片圆角弯曲，已将行式圆角归零。
- 样式检查在通过后执行 `--update`，收紧 143 处违规，没有调高任何基线。当前仍有 4,157 处旧别名引用，因此不能删除主题兼容输出。

### 本轮验证与边界

- 定向回归：7 个文件、52 个测试通过，覆盖目录键盘/行内操作、详情描述、页面容器、QueryState 刷新草稿/错误重试、外观设置、技能目录排序和显式布局切换、插件详情。
- 本轮改动 TS/TSX 与隔离验收脚本 ESLint 通过；样式令牌检查通过。客户端最终 typecheck 通过。
- `npm run check` 在全仓 ESLint 阶段失败（当次 219 errors / 5 warnings），包含其他验收脚本浏览器全局未声明等已有/并行问题，不因此放宽规则。完整客户端测试另行执行，结果见后续追加。
- 首次构建服务器编译通过，客户端因并行连接功能测试缺少 `expiresAt` / ProviderManifest 字段失败；后来客户端 typecheck 通过后重新执行构建，结果见后续追加。
- 改前创建项目隔离入口因现有 UI 已无 `details` 而超时，`cleaned=true`、无页面异常，保留 `.local/design-tokens/before/failure.png`。仅这一张可作为改前对照，其余页面无完整改前矩阵，不能声称完成逐批前后对比验收。
- 新增 `scripts/acceptance/design-tokens.mjs`，明暗、1440/390px 的创建项目弹窗、外观设置、技能与插件目录截图检查已通过（`verified` / `final` 报告均 passed=true、cleaned=true、pageErrors=[]）；列表直线分隔修正后又执行 delivery 轮，以最后报告为准。没有向日常库写入测试数据，没有模型调用或模拟模型。
- 未验收：插件详情完整浏览器路径、项目真实提交/失败重试、外观设置持久化恢复、所有共享组件使用方的视觉覆盖；本轮截图/单元测试不能替代这些检查。

### 继续推进的明确剩余项

1. 第 2 批整批视觉验收补齐与全仓检查恢复；第 3 批创建项目表单及插件详情完整样板路径。
2. 第 4 批尚未进行全量存量迁移：session.css、AgentInputComposer.css、AppConsoleNavigation.css、AgentPage.css 及其余页面，仍需分批检查实际界面，不能机械替换全部色值/间距。
3. 第 5 批未开始：旧别名引用清零后才删除 theme.ts / themeStyle.ts 输出。
4. 仓库外 Skill 未修改，保留原记录的单独同意要求。

本轮为部分实施，不代表上述待办全部完成。

### 最终已确认结果

- 后续重跑 `npm run build` 完整通过（服务端、Vite 客户端、文档站点），文档 CSS 转换警告仍存在；客户端 typecheck 通过。
- 交付轮浏览器报告：[`report.json`](evidence/2026-10-30-design-tokens/report.json)，16 张明暗/桌面/窄屏截图保存在同目录；`passed=true`、`cleaned=true`、`pageErrors=[]`。已人工查看明暗外观设置、技能目录和创建项目弹窗，并与唯一可用的改前弹窗截图核对容量、内容位置和圆角。
- 本轮文件 ESLint、Prettier 与令牌检查通过；定向 7 文件 / 52 测试通过。QueryState 的初次加载即使传入空数组仍保留加载态，只有已有非空内容刷新时保留挂载。
- 完整 `npm run test:client` 运行约 7 分钟，已报告工作流画布、AgentWorkbench、会议等多组失败，未得到完整结束汇总；为避免继续消耗于已失败全仓运行，发送 SIGINT 结束本轮进程。日志在 `/tmp/keeco-design-full-tests.log`。不能记为全量测试通过；期间默认布局变更导致的旧断言已更新，最终定向 SkillsHubPage 回归通过。
