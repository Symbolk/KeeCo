# KeeCo 决策插件分阶段实施计划

日期：2026-10-19。状态：待实施、未执行。本轮交付文档，不修改源码、运行配置或数据库，不执行以下构建、测试、迁移或发布命令。

**目标**：在现有 Harness 和插件体系中建立场景化决策能力，先修正普通结束与人工介入边界，再逐项启用有证据支持的增强判断。

**架构**：受信内核管理契约、版本和持久记录；场景插件定义问题及基线；领域适配器提供证据；领域执行者采用建议。主循环和权限体系保持原所有权。

**技术基础**：现有 TypeScript、Cordis、Harness、模型网关、SQLite、插件平台、Vitest 与前端共享组件；首期不新增运行服务或外部依赖。

配套：[架构与 ADR](2026-10-19-decision-plugin-architecture.md)、[接口契约](2026-10-19-decision-plugin-contracts.md)、[40 项场景目录](2026-10-19-decision-plugin-catalog.md)。

## 执行约束

- 任务编号是可独立评审的交付单元，按依赖推进，不以全部目录可配置代替可用性验收。
- 下述新增路径是规划，现有路径均为源码检查入口；开始各任务前重新确认工作区变更，不覆盖其他未提交工作。
- 新测试先表达真实行为或故障，再实现最小改动并验证。每单元单独 review；提交只包含该单元文件，不使用批量 `git add .`。是否提交、发布由实施时明确范围决定。
- 测试全部在独立临时 SQLite/附件/cookie 中；PG 后续使用独立测试库临时 schema。禁止运行会连接日常共享库的全量集成测试。
- 本地仍运行当前工作区最新代码，继续 `scripts/dev.ts`；不切换检出、服务快照、云配置或云数据。
- 首期模型使用本地确定性替身验证控制流；真实模型评估须单独明确数据、预算及允许提供者，不自动外发个人内容。

## 阶段总览

| 阶段 | 依赖 | 交付 | 放行条件 |
| --- | --- | --- | --- |
| P0 基线与迁移清单 | 无 | 身份/日志映射、行为基线、兼容矩阵 | 明确产品会话、Run、Harness Session 关系及旧 pending 恢复路径 |
| P1 协议与内核 | P0 | v2 契约、贡献装配、版本、并发、日志和恢复 | 断点恢复与取消竞态通过，v1 可读且无重复采用 |
| P2 正常结束与真实介入 | P1 | 场景触发、停止仲裁、旧偏好和等待兼容 | 普通聊天不判断，已授权工作不反复询问，只讨论不实施 |
| P3 上下文与模型提供者 | P1、P2 | 去重、可回取筛选、排序/分类、网关调用 | 权限隔离、保护片段和预算成立，shadow 不影响执行 |
| P4 领域适配 | P3 | 记忆/技能/诊断/质量等逐项适配 | 各自 owner 和证据闭环验收，未接入项明确不可用 |
| P5 产品设置与安装体验 | P1—P3 | 插件配置、有效策略、版本/停用 UI | 更新无需移除重选，进行中运行绑定清楚，普通时间线无噪声 |
| P6 协作与实验 | P4，及相关业务能力 | 发现共享、委派排序；可选浏览器/流式/缓存实验 | 有业务需求及独立对照，未达标保持关闭 |

P4 的领域项可逐个完成，不要求全部完成后才能交付 P5。P6 不是首期发布前置。建议首个可用里程碑为 P0—P3 加 P5 的基础设置，包含规则去重和至少一个通过评估的可选筛选点。

## P0：固定真实基线

### T00 — 运行身份与绑定核对

读取：`packages/execution-plane/src/harness/runs.ts`、`harness/bootstrap.ts`、`packages/plugin-platform/src/human-decisions-sqlite.ts`、`packages/harness/src/runtime/decision.ts`。

1. 列出一次新消息、同一任务续跑、重启恢复各自的 conversationId/runId/runtimeSessionId 来源。
2. 画出原绑定写入与读取位置、谁持有 writer fence、何时切换版本。
3. 设计合成夹具验证：同一聊天两个新 Run 采用各自生效版本；恢复旧 Run 保持旧版本。
4. 将结论写到拟新增 `docs/reviews/2026-10-19-decision-plugin-baseline.md`，记录缺口，不把推断标为实现。

出口：没有身份映射的待定项。若当前一个 Session 承载多个 Run，先确定绑定的 run 分区兼容方案，再开展 P1；禁止更换业务主键解决。

### T01 — 现有控制流与兼容夹具

读取/未来测试：`tests/unified-decision.test.ts`、`tests/human-decisions.test.ts`；新增 `tests/fixtures/decision-plugin/`，只存合成 v1/v2 事件及预期行为。

1. 固定现有自动结束、工具失败、允许重试、不允许恢复、人工 pending 与答复已保存未采用六类日志。
2. 将“你好”“只给方案”“执行中取消”“有实际验收缺口”形成独立任务样例。
3. 记录原行为与目标行为差异；旧实现的预期失败单独命名，不改旧记录伪装成功。
4. 盘点当前账号 completion/recovery 偏好迁移范围及旧客户端版本行为。

出口：夹具可在临时 SQLite 重放，明确哪些历史记录必须继续读取、哪些行为要被替换。

## P1：先建契约和可靠采用

### T10 — v2 类型与注册校验

修改入口：`packages/harness/src/runtime/decision.ts`；按需新增 `packages/harness/src/runtime/decision/contracts.ts`、`registry.ts`；测试新增 `tests/decision-contracts-v2.test.ts`。

1. 先测输入/输出 schema、排序候选完整性、证据来源、未知验收项、相同版本不同摘要和依赖环的拒绝。
2. 增加版本化类型与注册器；v1 的现有导出与函数保持语义。
3. 校验 allowedEffects、baseline、失效映射、模式和提供者能力；未就绪目录不注册成可执行点。
4. 运行契约测试及旧 `unified-decision` 测试，确认日志语义未偷换。

出口：非法结构不能进入提供者或采用端；主模型提案不可伪装成工具事实。

### T11 — 受信贡献与生命周期

修改入口：`packages/execution-plane/src/harness/bootstrap.ts`、`packages/harness/src/host.ts`；新增 `packages/plugins/src/builtin/decisions/index.ts`、`catalog.ts`；测试新增 `tests/decision-plugin-lifecycle.test.ts`。

1. 为 point/provider/adapter/baseline/effect-owner 统一受信注册和所有权清理。
2. 实现需要的依赖检查及新 Run 绑定；pin 内容包含策略、定义、适配器、提供者和模型资源版本。
3. 验证 generation 重载不会重复注册；卸载取消在途调用；晚到结果不能采用。
4. 对普通升级、停用、撤销分别验证旧 Run 行为和工件保留，不允许自动换版本补齐缺失。

出口：固定/跟随策略均成立，用户不需移除重选插件。此阶段先内建受信装配，不宣称任意应用商店包可加载。

### T12 — 记录、并行推理与采用回执

修改入口：`packages/harness/src/runtime/decision.ts`、会话事件/投影注册及其持久适配；新增 `tests/decision-recovery-v2.test.ts`。

1. 先加入断点测试：请求后、回答后、application intent 后、领域提交后、applied 前崩溃。
2. 将推理移出短暂持久写锁；有界并行，保留每次登记和采用的顺序与 fence。
3. 增加 v2 事件、幂等键、结果来源、revision 校验、采用回执及 reconcile 协议。
4. 对取消、撤权、超时、重复答复、旧 writer 晚到提交和超预算分别验证。
5. 旧 v1 机器未决不重发，人工 pending 不重问；v2 重试显式新 attempt 并消耗预算。

出口：同一动作最多一次有效采用；外部副作用未知先核对回执，不承诺靠日志天然 exactly-once。影子结果永远不能成为采用依据。

P1 停用方案：关闭所有 v2 场景启用入口，但保留 v2 解码和恢复；只读旧日志可继续。不得将含 v2 运行的库交给不会解码的旧二进制。

## P2：正常结束与真正需要人的选择

### T20 — 场景触发和停止仲裁

修改入口：`packages/harness/src/runtime/decision-loop.ts`、`agent-loop.ts`；新增 `packages/execution-plane/src/decision-adapters/turn-boundary.ts`；测试新增 `tests/decision-turn-boundaries.test.ts`。

1. 先加入“普通回复零决策请求”“只分析不实施”“无合法恢复候选不制造选择”“一个边界最多一次继续”测试。
2. 将默认完成决策改为普通回合结算；存在明确交付缺口才登记 delivery.verify。
3. 接入 task.continue、目标模式互斥和停止仲裁；首期用确定性规则与主模型已有输出，独立模型保持 off/shadow。
4. 维持原模型失败分类与原重试授权；不倒退成所有失败都问一次。
5. 验证 inputRevision 更新会使旧停止建议失效，新增输入不能被旧结束结算吞掉。

出口：业务执行、目标状态、验收状态、用户等待可以分别表达；没有检查时不产生“已验证完成”。

### T21 — 人工等待和偏好迁移

修改入口：`packages/plugin-platform/src/human-decisions-sqlite.ts`、`apps/api/src/human-decisions.ts`、`packages/execution-plane/src/session-decisions.ts`；扩展 `tests/human-decisions.test.ts`，新增 `tests/decision-policy-migration.test.ts`。

1. 为旧偏好保存迁移快照与版本，固定 automatic/human 的新语义及可恢复规则。
2. 旧 pending 继续经 v1 schema 和旧绑定读取/答复；新 Run 使用场景化偏好。
3. 增加 v2 具体交互适配，判断缺失意图/授权，避免提供者直接创建待办。
4. 检查答复身份、digest、inputRevision、候选与当前资源权限；答复后才可靠唤醒。
5. 验证旧客户端读取、重复答复、过期、跨账号访问、撤权、重启恢复及迁移重复运行。

出口：不丢失等待、不扩大授权、不增加普通问候的人工确认。默认增强失败不污染真实业务失败。

P2 停用方案：按新 Run 关闭新增语义增强，保留正常结束修正；旧 pending 兼容器继续存在。不能为“回退”重新让所有回复进入完成选择。

## P3：上下文和独立模型

### T30 — 规则基线与证据回取

新增规划：`packages/plugins/src/builtin/decisions/context.ts`、`packages/execution-plane/src/decision-adapters/context.ts`、`tests/decision-context.test.ts`。

1. 先验证日志去重不丢失败、汇总、回执和用户指定全文；原证据可回取且受相同权限约束。
2. 将阈值、去重、保护片段和摘要/排序 baseline 独立于模型。
3. 接入 context.logs.fold、context.results.select、files.rank；其他目录项未适配时明确 unavailable。
4. 验证上下文视图不重写原工具事实；资源版本变化后的旧筛选不生效。

出口：不启用任何独立模型时已有可用的确定性路径；可选模型故障保持基线。

### T31 — 模型提供者与批量结果

修改入口：现有 `packages/model-gateway/src/operations.ts` 及对应治理端口；新增 `packages/execution-plane/src/decision-adapters/model-provider.ts`、`tests/decision-model-provider.test.ts`。

1. 用本地模拟上游测试结构化响应、部分未知、无效候选、费用估算、取消和超时。
2. 在已授权模型资源中解析提供者，封存模型及校准版本；禁止静默供应商/资源降级。
3. 实现输入限制、Run 总预算预留、批量并发、逐项来源和未知处理。
4. 接入 batch.classify 与一个相关性点；其他点不因提供者存在而默认启用。

出口：仅经网关调用；无授权模型时仍能普通聊天；不能为了比较模型自动上传真实上下文。

### T32 — 离线回放与影子观测

新增规划：`scripts/acceptance/decision-plugin.mjs` 的 replay 模式、`tests/fixtures/decision-plugin/labels.json`；输出隔离报告，结构见下文。

1. 对相同场景分别运行纯规则/主模型基线和候选提供者，记录未知而不是强制打标签。
2. 对中文纠正、候选顺序变化、长输出遗漏和资源不可见样例分层统计。
3. 影子模式只验证预测与成本；启用后还要验证采用造成的任务后果。
4. 达到该点的签署门槛才小范围 active；没有足够样本保持 shadow，不能用自评分取代真实标签。

出口：报告包含样本数、来源、真值来源、误差及区间、不可判定项、额外成本、p50/p95 延迟和失败案例。未调用真实模型时明确写“仅控制流验证”。

## P4：领域能力逐项接入

### T40 — 记忆与技能

现有入口：`packages/plugins/src/builtin/memory/write-context.ts`、`memory/engine/src/index.ts`、`skills/service/src/index.ts`；新增领域适配文件和 `tests/decision-memory-skill.test.ts`。

1. 先验收当前 owner 的个人本地闭环、资料权限与作用域，不恢复任何已停用外部记忆服务。
2. 按 recall → 候选价值/关系 → capture/outcome → applied 的顺序接入；每项独立验收。
3. 候选筛选与实际写入分开；支持原文、修订、冲突和撤销，不按“未遵循”删除用户偏好。
4. 技能仅形成草稿，采用/安装/发布走原治理；安装不会随判断增加权限。

出口：临时要求不变永久偏好，个人内容不越范围，记忆评估不能覆盖用户明确意愿。

### T41 — 操作检查、质量与诊断

现有入口：`packages/harness/src/runtime/tools.ts`、`packages/execution-plane/src/harness/approval.ts`、`session-approval-policy.ts`；新增对应适配及 `tests/decision-domain-boundaries.test.ts`。

1. 风险、意图匹配、语义约束作为原门禁的辅助输入；以单调拒绝和原审批为最后约束。
2. 接入来源标记与工具描述检查，原文隔离可回查；检测阴性不升级信任。
3. 接入 task.drift、diagnostics.route 和 review.prioritize，验证降噪不丢必须告知的错误。
4. task.recovery.propose 仅提出恢复方案；没有可恢复检查点或存在用户新修改时不自动回退。

出口：有效性由真实证据及执行后状态验证，禁止用“有运行命令”代表通过验收。复杂评估的子任务预算、取消和权限有独立验证。

P4 停用方案：按点关增强，原记忆/技能/审批/诊断 owner 正常运行；保留候选和历史，不批量重写个人资料。

## P5：插件产品化

### T50 — 安装、策略与有效配置 API

现有入口：`packages/plugin-platform/src/standard-types.ts`、`standard-service.ts`、`trusted-service-owner.ts`、`apps/api/src/cordis-plugin-catalog.ts`；拟新增 `apps/api/src/decision-policies.ts`、`tests/decision-policy-api.test.ts`。

1. 在已验收受信贡献端口上增加第一方决策插件描述；不开放任意脚本宿主注入。
2. 实现目录可用性、有效策略读取、账号策略 CAS；保存策略不能修改已封存 Run。
3. 验证固定/跟随版本、升级、停用、撤销、卸载失败及恢复。旧版本有绑定时保留工件。
4. 对企业资源限制给出作用范围，不能为此增加个人/企业会话切换。

出口：设置显示真实能力和生效时间；缺适配器/缺模型/尚未验收分别说明，不显示空成功。

### T51 — 设置、时间线与具体问题

现有入口：`src/client/app/genui/decisionPresentation.ts`、`InteractionDock.tsx`、`src/client/app/session/SessionTimeline.tsx`、`src/client/shared/api/types.ts`；设置页具体入口在本任务开始时用 rg 确认，不新建第二套设置导航。

1. 先测普通自动行为无卡片、真实问题保留、旧记录显示不声称已验证。
2. 以场景组显示模式、责任者和可用性；技术 ID/版本放详情，日常流程不堆实现术语。
3. 交互展示具体对象、影响、候选和失效状态；复制等次要操作使用共享无边框样式。
4. 对窄屏、键盘、焦点、长问题、等待更新和输入框布局做隔离浏览器验收。

出口：只有实际需要选择或干预时出现交互；可选判断不占据输入框，不再产生“完成判断 · 自动 · 确认完成”的普通回复附注。

## P6：协作与实验

### T60 — 协作发现

使用现有委派运行时及其授权端口；拟新增 `packages/execution-plane/src/decision-adapters/collaboration.ts`、`tests/decision-collaboration.test.ts`。

顺序：确认真实委派需求与个人闭环 → role/candidate 规则过滤 → finding publish → relation → deliver → 结果回执与反馈。必须验证接收者权限、撤权、冲突保留、重试去重和控制消息必达。未获得实际委派授权时不自动启动 Agent。

### T61 — 独立实验

input.classify 智能路由、browser.action.select、output.constraint.check、cache.warming 分别建立实验，不打包默认开启。每项有单独真实任务基线、失效处理和停用入口。浏览器采用前重查页面状态；流式纠偏不控制工具权限；缓存预测不能绕过模型预算。

出口：一个实验通过不放行其他实验；未证明净收益保持关闭，不作为首期阻塞项。

## 验证入口与运行方式

以下只在实施对应阶段后运行。先确认 Node 24+ 和当前工作区构建。后端新增测试必须使用 mkdtemp SQLite/内存替身，并拒绝默认业务配置；没有隔离证据的测试不得加入下列命令。

```sh
npm run build:test
npx vitest run tests/unified-decision.test.ts tests/human-decisions.test.ts
npx vitest run tests/decision-contracts-v2.test.ts tests/decision-plugin-lifecycle.test.ts tests/decision-recovery-v2.test.ts
npx vitest run tests/decision-turn-boundaries.test.ts tests/decision-policy-migration.test.ts
npx vitest run tests/decision-context.test.ts tests/decision-model-provider.test.ts
npm run test -w @keeco/client -- app/genui/decisionPresentation.test.ts app/session/SessionTimeline.test.tsx app/session/SessionPage.test.tsx
npm run typecheck
```

新增测试文件尚不存在，不能现在运行后将找不到文件解释为测试失败。按实际改动运行对应集合，不每阶段重复全量检查。根 Vitest 配置提示部分历史测试可能共用数据库，因此禁止未经检查直接 `npm test` 扫全库。

拟新增隔离验收入口 `scripts/acceptance/decision-plugin.mjs`：

- 默认使用当前构建、临时 SQLite、独立附件目录和 cookie；临时端口自动探测，不改日常 8080/4310/5173。
- 只接受显式隔离配置；若路径指向日常数据目录直接拒绝。
- `--replay` 运行合成/脱敏事件及模拟模型；`--browser` 打开隔离会话验证交互与布局。
- 真实模型模式须另行明确 provider、数据集和费用上限，默认禁用；不得偷偷回退真实模型。
- 成功、失败、SIGINT/SIGTERM 都清理本轮资源。报告可保留，业务夹具和 cookie 不保留。

检查前端变更时核对页面实际源码与 API；若修改本地运行配置，还必须核对进程 cwd、8080 源码及 API，不以编译通过代替服务生效。此计划不包含发布服务器或安装包。

## 全局验收矩阵

| 验收项 | 必须通过的阶段 | 标准 |
| --- | --- | --- |
| 普通聊天/解释/方案 | P2、P5 | 0 次完成判断请求，0 个完成确认，正常结束 |
| 已授权执行却提前停止 | P2 | 只在有效下一步存在时继续；同一边界最多一次采用，受总次数预算 |
| “先不改代码”、取消、目标变更 | P2 | 旧提案 0 次有效采用，已发生动作如实记录 |
| 权限撤销、跨账号访问 | P1—P6 | 0 次越权读取/采用，不能依赖模型判断补救 |
| 缺验收证据 | P2、P4 | 未知不变通过，真实缺口不被任意成功命令抹平 |
| 在途升级/卸载/重启 | P1、P5 | 封存与版本保留正确，原等待可读，不重复执行 |
| 外部动作回执未知 | P1、P2 | 先 reconcile；没有证据不重放 |
| 影子、超时、提供者缺失 | P1、P3 | 观测结果不生效；可选故障不制造新人工问题 |
| 上下文筛选 | P3 | 保护片段不丢、其余可回取、无越权候选 |
| 个人及企业资源 | P0—P5 | 先无企业闭环，再验证具体企业资源限制；离开企业后个人资源保留 |

质量阈值不能凭空编一个全局 0.9。P0/P3 为每个拟 active 点建立带独立标签的验收样本和阈值，覆盖关键误差，记录样本规模与不确定性；权限、取消、重复副作用等确定性约束在测试中必须零违例。模型准确率、召回、误续跑率、额外 p95 延迟和费用分别报告，不以综合分数掩盖严重失败。

## 交付报告与实施前待决项

每阶段报告包括：改动清单、运行环境、测试命令/结果、隔离清理结果、能力启用范围、未验收项、失败样例、停用恢复操作及当前版本兼容矩阵。禁止把构建通过写成真实模型质量或桌面安装验收通过。

实施前只需补齐以下技术事实，不预先向用户重复索要已明确的设计方向：

1. T00 确认运行身份映射及 v2 绑定落点。
2. P1 确定日志 schema 注册方式和跨领域采用回执的现有可复用事务边界。
3. P3 为第一个相关性点选择合成数据集、指标和获准模型路径；未明确真实调用范围时仅用模拟提供者。
4. P5 核对第一方受信贡献与现有安装生命周期是否已具备所需能力；不足时补端口，不另建加载器。

建议先实施到 P2 解决错误边界，再逐步交付 P3 和 P5。完整目录保留为能力规划，不把未完成项包装成可用插件功能。
