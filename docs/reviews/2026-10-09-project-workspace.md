# 项目执行工作区、受控进程、Git 与工作台面板 — 实现范围与验收记录（2026-10-09）

后续审查发现的六项缺陷及修复、容器隔离运行条件和回归证据见[修复与复审](2026-10-09-project-workspace-fixes.md)。涉及宿主机进程和隔离边界的旧实现说明以该复审为准。

依据：[统一入口与项目设计 §8 第三阶段](../plans/2026-10-09-project-unified-entry-design.md)、[Coding 差距评估 §4 工作包 3/4/5/6、§7、§8](../research/2026-10-09-coding-agent-gap-analysis.md)。本文记录第三阶段其余工作包（执行环境、Git、上下文收尾、界面投影）；未验证项如实标注，不冒充完成。代码先按开发规则静态交接；2026-10-09 晚间经用户明确要求执行验证轮（构建 + lint + 隔离测试，按 `scripts/acceptance/README.md` 隔离政策），结果见「测试」。

## 交付内容（代码完成，静态交接）

### 1. 执行环境（工作包 3）

- 配置：`packages/config` 新增 `projects` 段（`workspacesDirectory` 本地目录 + `commandTimeoutMs`/`commandOutputBytes` 上限），显式操作员 opt-in。不配置时进程/Git 工具失败关闭、工作区 API 返回 503；数据库文件工具不受影响。执行工作区不用 artifacts 配置（其 blob 存储可能是 S3，没有本地目录语义）。
- `packages/execution-plane/src/project-workspace.ts`：`ProjectWorkspaceManager`。每项目工作区 `<workspacesDirectory>/<tenantId>/<projectId>/`，prepare→run→sync-back 全程持有专用连接上的 PG advisory lock（`pg_try_advisory_lock` 轮询，120 秒上限后 `project_workspace_busy`），同一项目命令串行。
  - **物化**（懒获取，ADR-5）：`project_files` 为文件权威；`.keeco/manifest.json` 记录 path→{version,digest}；digest 一致的文件不重写（保留 mtime），不一致以数据库为准重写；数据库已删除的路径从磁盘与清单移除。忽略目录（node_modules/dist/build 等 15 项）不物化、不回写，避免误判"进程删除"。
  - **同步回写**：逐文件 digest 对比 → 新文件走 `store(expectedVersion 0)`、进程修改走 `store(数据库版本 CAS)`；命令运行期间数据库被其他工具写入的路径如实报告 `conflicts`（database_moved/unknown_base，带数据库当前版本），绝不静默覆盖；>1MiB 文件 `skippedOversized`；配额拒绝进 `rejected`；扫描 >5000 文件 `scanTruncated`。
  - **受控 spawner**：argv 数组（拒绝 shell 字符串与空字节）、env 白名单（PATH/HOME→工作区/LANG/TERM/TMP 系列/KEECO_WORKSPACE，Windows 追加 SystemRoot 等系统变量；绝不继承其他宿主环境变量）、cwd 必须是工作区内相对目录（规范化 + 前缀校验）、超时钳制 1s–600s、POSIX 进程组 SIGTERM→5s→SIGKILL / Windows `taskkill /T /F` 整树终止、stdout/stderr 首段+尾段有界采集（截断字节数如实报告，输出中注明"已截断中间 N 字节"）。**网络未隔离**，工具描述中如实声明。
- `packages/session/src/project-files.ts` 扩展：`store()` Buffer 级条件写入（write/edit 与同步回写共用同一写入权威；UTF-8 嗅探写 `is_text`，二进制行照常存储）、`snapshotForWorkspace`/`aliveVersions`、search 增加 `AND is_text` 过滤。迁移 0221（未应用，随本轮修订）补充 `is_text` 列与 `project_workspace_state` 表。
- 原生工具 `project.process.run`（`packages/execution-plane/src/project-process-tools.ts` + native-agent-tools 薄委托；`NativeSessionCapabilities.projectProcess` 缺席失败关闭）。每次调用按会话→属主项目复核；归档项目拒绝。结果包含 exitCode/signal/timedOut/canceled/durationMs/分段输出与工作区回写报告；非零退出、超时、取消一律如实呈现，不冒充成功。
- 重启后核对（§7 要求的范围内）：数据库是权威，工作区随时可重新物化；`.git` 与清单随目录持久，服务重启不丢失；执行中的命令没有进程外任务账本——进程随服务终止被杀死，下一次操作从数据库权威重建，不伪造已完成状态。跨重启的后台任务句柄/续读偏移不在本片。

### 2. Git（工作包 4）

- `project.git.status/diff/log/commit` 四个原生工具 + 属主 API，实现均在 manager（同一锁内、同一工作区）。
- 首次物化时在工作区内 `git init -b main`（旧 git 回退 `git init`）、写入默认 `.gitignore`（若项目未提供）、对物化树做 "KeeCo workspace baseline" 基线提交——diff/log 因此有真实基准。git 不可用时如实失败（`git_unavailable`），不降级伪装。
- **受控 stage/commit**：只 stage 显式路径（1–100 个，拒绝 `.`/`..`/反斜杠/绝对路径），其他脏文件保持未提交（已有脏文件保护）；提交身份取 `identity_users` 的 display_name/email（缺省 'KeeCo 用户'）；返回提交前后脏文件数（变更前后基线）与短哈希。
- **历史读回**：`project.git.log`（oneline、≤50 条、可按路径过滤）。仓库历史（.git）持久于工作区目录：目录被删除则历史丢失，数据库文件权威不受影响——这是有意的取舍，已如实声明。push/远程/PR 不在本片。

### 3. 代码上下文收尾（工作包 5 余项）

- 新 contributor `keeco.project-workspace`（order -89，与资料快照分离）：项目会话属主可见 `AGENTS.md` 索引（≤10 个路径，来自 project_files）+ 分支/脏文件数/最近命令（来自 `project_workspace_state`）。身份=projectId+AGENTS 索引（漂移=硬错误）；分支/脏文件/命令随运行变化属内容漂移 → 一次重组（ReferenceMaterialChangedError）。API 与 worker 用同一 `pgProjectWorkspaceFactsSource`。文件版本事实已随 WP2 的 read/write 返回进入上下文。

### 4. 工作台投影（工作包 6 首批）

- 属主 API：`GET /api/v1/projects/:id/workspace`（记录状态 + 实时 status）、`…/workspace/diff`、`…/workspace/log`、`POST …/workspace/commit`（与工具同一实现）。401/403/503 语义与其他项目路由一致。
- 前端（ProjectOverview 内）：`ProjectFiles`（单层目录浏览 + 面包屑 + 20k 字符分页文本读取 + 二进制如实降级说明）与 `ProjectWorkspacePanel`（分支/未提交数/最近命令、差异预览、提交历史；未配置时显示如实说明而非假按钮）。不自行拼接宿主路径、不生成实体 ID。
- 命令日志/停止与结果定位：模型侧命令记录走既有工具回执与 Session 时间线（`project_workspace_state.last_command` 为项目级最近事实）；UI 命令面板的完整形态（列表/停止控制）属工作包 6 后续，不在本片冒充。

## 测试（2026-10-09 验证轮已运行，全部通过）

- `tests/project-workspace.pg.test.ts`（1 用例，真实 PG + git + 进程全链路）：独立 schema + 临时工作区目录——物化、进程创建文件回写入库、命令期间数据库写入→database_moved 冲突（带版本）、进程删除→墓碑 404、二进制 is_text 存储 + 读取降级 + search 过滤、忽略目录不回写、超时整树终止如实报告、非零退出保持非零、workspace facts（AGENTS 索引有序有界、最近命令 exitCode）、属主 API 200/401/403、git 循环（status/diff/commit 前后基线/log ≥2 条，按 git 可用性守卫）、未关联会话与第二账号 `project_session_required`。teardown 嵌套 finally 逐一 DROP SCHEMA/删临时目录（验收 README 完整生命周期要求）。
- `tests/project-process-tools.test.ts`（7 用例）：argv 校验矩阵、env 白名单不泄漏宿主变量、OutputCollector 首尾截断与计数、parseGitStatus（分支/脏数/detached）、工作区目录 id 段校验、stage 路径矩阵、忽略清单。
- `src/client/app/session/ProjectViews.test.tsx`（8 用例）：文件浏览器（逐层进入 + 分页读取）、工作区面板（分支/脏数/最近命令/差异/历史）、503 未配置如实呈现且无假按钮；项目创建/归档、资料、草稿隔离等既有用例。
- 回归：`tests/projects-isolated.pg.test.ts` + `tests/native-tool-receipt-replay.test.ts` + `tests/unified-session-admission.test.ts` 共 22 用例、`SessionLayout`/`useSessionView`/`timelinePresentation` 客户端回归 61 用例通过；`npm run build:server` 与 `npm run lint`（本片文件）通过。
- 验证轮发现并已修复：`apps/api/src/projects.ts` 工作区路由 operation 未透传 `reply`（真实运行时缺陷）；工作区测试 teardown 此前不 DROP SCHEMA（每次运行泄漏一次性 schema，已按资料测试的嵌套 finally 模式修复并补清历史泄漏）；`applyFileEdit` replaceAll 计数按重叠出现数而非实际替换数；git 引导 `.gitignore` 曾被首条命令的同步回写误记为命令产物（改为引导时以 expectedVersion 0 存为真实项目文件）；并发创建同路径文件曾以唯一索引冲突 500 裸露（项目行改为单语句属主校验 + FOR UPDATE，竞态收敛为 200/409 且不发生锁升级死锁）；5 处 lint 错误（2 处 rethrow 未带 cause、manifest 无效初始赋值、spawner timer prefer-const 重排）。

## 明确未交付

- **容器/系统级沙箱**：进程在宿主 OS 上运行，仅工作目录与环境变量受控；网络未隔离，CPU/内存/进程数配额未实现（§7 的完整清单不据此折算）。操作员以 `projects.workspacesDirectory` 显式开启，默认关闭。
- **依赖获取**（npm install 联网装依赖会受忽略目录保护不入库，但依赖本身可用性不在本片）、长命令后台任务句柄与续读偏移、崩溃命令的跨重启状态核对、worktree 并行、PTY 交互终端、push/远程、真实模型 M1 验收。
- AGENTS.md 仅索引进入上下文；"触达更深目录后刷新适用指令"的动态刷新不在本片。
- 隔离测试与 lint 已于 2026-10-09 验证轮运行通过；真实模型编码闭环验收仍未运行，留待统一验证（K07/F08 约定）。全量 `npm test` 与客户端全量套件本轮未运行（仅运行本片相关与回归套件）。

## 工作包对照（差距评估 §4）

| 工作包 | 要求 | 状态 |
|---|---|---|
| 3 执行环境 | 受控进程树、cwd/env 策略、输出分段、退出/超时/取消、重启后核对 | 进程组整树终止、env 白名单、首尾分段、四态如实报告已实现+测试；网络隔离/资源配额/后台任务账本未交付 |
| 4 Git | init/status/diff/log、受控 stage/commit、基线、脏文件保护、历史读回 | 已实现（基线提交 + 显式 stage + 前后脏数 + log）+测试（git 可用性守卫）；远程/push 未交付 |
| 5 代码上下文 | AGENTS.md 目录作用域、项目/分支/环境事实、文件版本 | AGENTS 索引 + 分支/脏/命令 + WP2 文件版本已实现；动态指令刷新未交付 |
| 6 界面与验收 | 项目入口、文件与 Diff、命令日志、真实闭环 | 项目入口（第一阶段）、文件浏览器、Diff/历史面板已实现；命令面板完整形态与 M1 真实验收未交付 |
