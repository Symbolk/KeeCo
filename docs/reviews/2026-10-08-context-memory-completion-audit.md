# Context / Memory 原始设计完成审查

日期：2026-10-08。依据当前工作区源码、当前执行的测试与本地运行证据；未提交改动属于审查对象。

## 结论与范围

**记忆架构复核（同日）：** 后续收敛依据[统一记忆系统设计](../plans/2026-10-08-unified-memory-system-design.md)。原实现虽然共用包名，CoreMemory、偏好、经验与材料仍有独立写入和采用规则；个人中心重复入口已撤除，但数据与运行时尚未统一。新设计给出完整场景、事务、迁移和 S1–S12 验收规格，本轮只核对源码并整理设计，不新增运行通过证据。下表中的局部能力不构成统一系统完成证明。

**整体目标未完成，不能标记 complete。** 这份表回到[长运行整体设计](../plans/2026-10-07-long-running-agent-context-memory-system-design.md)和[最初的四模块分离方案](../plans/2026-10-07-harness-context-memory-model-separation-design.md)，不把当前已有实现重新定义为全部目标。

核心未完成项是完整工作集的语义覆盖/容量协商、跨任务/共享/委派的来源治理、计数覆盖/校准与真实质量/成本对照，以及交叉组件替换验收。原方案允许先用关系数据库和精确检索，不要求为了结项新建向量库、图数据库、外部 Harness 或接回 tl-memory；这些可选项不计为硬缺口。

模型协议与中立契约现已从执行器实现中迁出；通用工作集选择框架和原文优先策略已接入，验证见下方补充。共享记忆与完整语义压缩仍未完成；没有用“拒绝所有共享”替代共享功能验收，或用本机 HTTP 模型夹具替代真实模型质量评测。

### 当前交付与后续边界

用户要求回到原文审查并结束目标。本次收尾保留原文验收要求，完成在途的个人材料单任务授权改动及验证；技术结论仍为**部分交付，整体验收未完成**。本次收尾不再自动扩展研发范围。

剩余工作集中为四项，不新增向量库、外部记忆服务或新包名作为结项条件：

1. 工作集：关键事实/约束覆盖、容量驱动的阶段选择，以及按需工具发现。
2. 协作治理：跨 Session、共享/委派材料和派生产物的来源约束；其他记忆类型的单任务授权。
3. 实测验收：固定真实任务集的质量、token、缓存、总费用与 P50/P95，组件替换的完整组合验证。
4. 产品验收：登录后的完整管理/采用/撤销交互，以及统一来源解释和成本分布视图。

全仓架构检查中的既有 websearch 环境变量边界失败单独记录，不扩大这次记忆改动范围。当前开发服务仍运行工作区最新代码；未提交、部署或迁移共享数据库。

## 按原文逐项核对

状态说明：“局部验证”表示下述范围有实现及本轮测试，不能外推；“部分/未完成”表示代码只覆盖部分要求；“未证明”表示缺少对应范围的验收证据。文档描述和测试文件存在本身不算通过证据。

| 原文要求                                               | 当前实现或权威证据                                                                                                         | 判定及剩余交付                                                                                                                 |
| ------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| §1–4 四模块职责分离，原始事实留在既有所有者            | `agent-context`、`memory`、`model-gateway`、两种运行路径；Session/Run/Document 保留权威                                    | 模块依赖边界已验证：Gateway/Context 改依赖中立协议，Memory 与原生 Harness 独立；完整互换语义继续按下列矩阵验收                 |
| 初案 §6/§9 模型协议与共享契约移出执行器实现依赖        | `agent-protocol` 持有中立契约；19 个供应商实现文件迁至 `model-adapters`；Gateway/Context manifest 和源导入不再依赖 runtime | 已实现并验证。生产调用方、TS 引用、锁文件已迁移；独立进程禁止加载执行器仍可调用两协议并复核记忆来源                            |
| §2.1/8.1 完整原始输入、回执与产物保留                  | `session-evidence`、`office-combined-context`、`memory-evidence-lineage` 测试；原生模型输入封存                            | 局部验证。已测 Office/记忆路径；不是所有领域回执的全面证明                                                                     |
| §2.2 完整阅读/精确修改回源，不以摘要冒充原文           | Session/Run evidence reader、Office 精确版本引用；相关来源校验测试                                                         | 局部验证。广泛真实编辑任务质量仍未证明                                                                                         |
| §2.3–4 不恢复任意硬截断；保留 full、策略版本和容量失败 | Context 策略、ContextPack、预算三态；对应测试                                                                              | 局部验证。默认 full；不能据此声称完整通用 working-set 已上线                                                                   |
| §2.5/§11 独立账号与个人优先                            | `MemoryRecord.ownerId`、个人 catalog/account API、`PgPersonalTaskMemoryAccess`；生产装配测试                               | 局部验证。个人基础闭环存在；加入/退出企业的完整跨层来源行为待端到端验收                                                        |
| §2.6 优化正确任务的总成本                              | 已有输入字节归因，原始会话历史离线报告                                                                                     | 未证明。字节不是账单 tokens，缺少固定任务集质量与完整费用对照                                                                  |
| §5 执行证据层与任务工作状态                            | `task-working-state`、`working-checkpoint`、`task-continuation` 测试                                                       | 局部验证。已有确认事实、水位和交接；不是所有阶段/跨 Run/共享状态的完整替代历史证明                                             |
| §5 情节、偏好、程序经验分层                            | 偏好记录、经验候选/审核/来源、个人原文 catalog，互不自动晋升                                                               | 局部验证。通用实体事实/多用途命名空间和共享经验仍未完成                                                                        |
| §5 多模态索引、分层读取                                | Office 特定回执/版本适配及材料全文目录                                                                                     | 部分。通用章节/图片区域/OCR 可重建索引没有整体实现证据                                                                         |
| §6.1 身份、版本、来源、时间、状态和派生记录            | `records.ts`、`experience.ts`、catalog、经验依赖和索引                                                                     | 部分。偏好/经验分别具备具体契约，不是已经覆盖所有类型、audience 和外发政策的通用记录                                           |
| §6.2 明确写入、候选、证据复核、CAS/幂等                | 个人记录/经验/catalog 服务和内存/PG 契约；冲突与遗忘测试                                                                   | 局部验证。显式偏好管理可用；自然语言“请记住/不要记住”的全入口行为未证明                                                        |
| §6.2 事件批处理与异步巩固                              | `consolidation-runtime` 和生产 API/worker 装配                                                                             | 部分。可由本地 counter 或显式供应商计数配置启用；严格预算仍拒绝估算/未知计数，真实巩固质量与成本未验收                         |
| §6.2 不把猜测/失败/计划当事实，不自动升级为 Skill      | 经验 source authority、candidate/review；工作状态事实投影                                                                  | 局部验证。生成质量和程序经验推广不在当前证明范围                                                                               |
| §6.3 授权候选、正文/采用复核、时效/冲突/匹配原因       | 个人召回与索引、catalog 主题策略；采用测试                                                                                 | 局部验证。精确/主题检索成立；语义排序是可选后端，跨命名空间配额/校准仍未证明                                                   |
| §6.4 更正、并发冲突、遗忘与派生清理                    | record conflict、experience dependencies/erasure worker、catalog tombstone                                                 | 局部验证。跨任意摘要、缓存、产物和第三方索引的失效不是已实现能力                                                               |
| §6.4 模型自由文本也不能绕过来源撤销                    | 本轮新增 catalog successful-adoption lineage，普通/原生/恢复测试                                                           | 局部验证，仅当前 Run 与同 Session 的 catalog 采用；跨 Session 复制、其他贡献者和共享产物仍缺失                                 |
| §7.1 中立 ContextPack、来源/版本/信任/采用与派发关联   | `context-pack`、`native-model-input`、生产装配测试                                                                         | 局部验证。契约已迁到 agent-protocol；完整关键约束覆盖清单与跨供应商扩展兼容未全部证明                                          |
| §7.2 当前目标/修正/未决、最近完整交换、资源版本        | 工作状态与 Office 工作资源适配                                                                                             | 部分。working-set-v1 已按完整交换保护最近窗口、全部用户输入与未知来源；语义覆盖证明及按模型容量选择阶段仍未完成                |
| §7.2 按需来源/去重和按阶段工具发现                     | 共用 reference composer、版本化 Office 策略、封存操作 schema 投影                                                          | 部分。原文优先策略已实现；按需工具发现目录未实现，不能把静态 schema 投影等同动态发现                                           |
| §7.3 容量与成本目标分开，tokenizer/计数/校准           | 本地 counter 端口、OpenAI Responses/Anthropic 供应商计数、API/worker YAML 配置及 fits/exceeded/unknown                     | 部分。供应商计数按地址显式启用，估算不作严格预算证明；离线 tokenizer、其他协议、真实 usage 校准及容量驱动工作集仍待完成        |
| §7.3 稳定前缀、供应商缓存、回源/摘要取舍               | Gateway 保留已提供的 usage；历史报告有输入字节                                                                             | 未证明。缺少相同任务/模型上的缓存与质量实测                                                                                    |
| §8.1–3 回执投影、版本去重、参数和冗余轮次优化          | Office combined/history/working 适配；显式 full 回退                                                                       | 局部验证。其他大项及真实少轮次/精确修改收益未证明                                                                              |
| §8.4 恢复成本、相同失败观察、计费不重复                | 已有模型调用/attempt/recovery 标识、原生账本恢复                                                                           | 部分。完整恢复费用视图及任务级对照不在本轮证据内                                                                               |
| §9 启动、阶段、检查点、异步巩固、后续恢复、结束交接    | 普通/原生执行和既有恢复套件、当前工作状态                                                                                  | 部分。本轮未重跑全部 SIGKILL 套件；不能把 Context 检查点视作执行成功权威                                                       |
| §9 多 Agent 权限受限、结果证据、分支采用               | Session 委派和既有绑定体系；个人记忆明确拒绝委派复用                                                                       | 未完成记忆侧闭环。需要带来源/预算/结果契约的授权材料包及共享派生验证                                                           |
| §10 存储/检索/抽取/Context/Harness/Model 可替换        | 内存/PG 同契约、检索中立服务、两条执行路径                                                                                 | 部分。已验证两协议 × 两参考 Composer 使用同一记忆，且不加载执行器；跨 Memory/执行路径的完整交叉矩阵与后续 Run 换执行器仍待验收 |
| §10 工作台边界与退出旧服务                             | `@keeco/memory` 领域根入口，`/workbench` 可选管理装配；retirement/retrieval/migration 测试                                 | 局部验证通过。无需新增 imported-memory；不再接回 tl-memory/OpenViking 旧桥接                                                   |
| §10 插件能力、停用保留归属/导出、索引可重建            | 中立材料归档/存储迁移和经验索引服务                                                                                        | 部分。所有生态插件协议、跨所有者迁移与停用行为未完成统一矩阵                                                                   |
| §11 共享输出 audience、外发范围、企业退出派生限制      | 私有个人采用严格排除企业/共享/委派；领域证据复核                                                                           | 未完成共享能力。拒绝该场景能守住边界，但不能算支持共享                                                                         |
| §11 查看/编辑/纠正/忘记/导出/只用于当前任务            | 个人偏好、经验、原文目录 UI/API；个人材料新增 task usage                                                                   | 部分。材料的单 Session 授权、跨任务隔离、同任务跨 Run 与撤销已验证；其他记忆类型及登录后的浏览器完整交互仍未证明               |
| §11 查看采用来源、原因、完整证据及成本分布             | ContextPack 及现有 trace、材料/经验管理页                                                                                  | 部分。统一用户可见来源解释与任务输入/输出/恢复/记忆/缓存费用视图仍缺少全链验收                                                 |
| §12.1 请求/尝试/用途计量与互斥归因                     | `model-input-size`、Gateway metering/tracing、预算测试                                                                     | 部分。互斥字节归因已测；一致 tokenizer/供应商 usage 对账和全处理费用尚未证明                                                   |
| §12.2 八类场景、硬门槛、P50/P95 与质量                 | 下述 27 文件后端回归；既有专项历史记录                                                                                     | 未达到整体验收。真实固定任务集和跨组件矩阵缺失；不虚构阈值或节省比例                                                           |
| §13 五阶段、发布/回退不改已确认事实                    | 版本策略与单路径派发，测试覆盖部分输入恢复                                                                                 | 部分。各阶段不能因局部实现而整体标为完成；默认 full 不自动推广候选策略                                                         |
| §14 ADR、§15 参考资料                                  | Proposed 决策和历史研究依据                                                                                                | 不作运行能力证据。外部服务/图库/向量库并非本轮额外必建项                                                                       |

## 本轮完成的具体修复

个人 catalog 的模型派生回复加入输入守卫：通过已成功模型调用的采用清单确认依赖，不靠查找原文字符串判断改写内容。普通账本和原生账本通过同一中立 exposure 端口返回来源 ID/版本/digest；SQL 不向应用传输历史原文、transcript 或模型结果。当前 Run 及同 Session 其他 Run 的身份、个人目的地、账本与来源元数据均需复核。

发现并修复一个授权复核缺陷：缓存来源 Run 后，第二次授权检查的条件总为假，导致来源权限变化被跳过。现在重新检查每个来源的授权，并增加“首次允许、复核时拒绝”的回归测试。

`validateDerivedReuse` 不要求“继续”重复最初的主题关键词，但要求证明历史采用及未变化的权限版本。来源撤销、遗忘、版本变化或改为共享目的地会阻止新派发；历史审计仍保留。重新启用后的新版本不恢复旧采用权限。完整材料内容不为这次检查再次加载。

补齐普通执行工具边界、原生正常接续、原生实例重建后接续与撤销拒绝；正常路径和拒绝路径同时验证，避免把所有请求都拒绝的实现误判为通过。增加内存/PG 双实现的元数据验证、跨账号拒绝及读取后授权撤销测试；修复两处测试类型错误。

该守卫保守地认为成功输出可能依赖所有已采用来源，同一 Session 即使已经不选择旧消息也可能被阻止。跨 Session 复制/分支、其他贡献者、导出与共享产物不在此实现范围；没有新增数据库迁移，也未删除历史事实。

## 当前验证证据

- `npm run build:server`：通过。
- `npx tsc -p tsconfig.tools.json --noEmit`：通过。
- `npm run typecheck -w @keeco/client`：通过。
- 本轮六个修改源/测试文件 ESLint、Prettier 与 `git diff --check`：通过。
- 后端统一回归：27 文件，312 通过、1 跳过；跳过项为 memory 后端不适用的 PG 专项，不是未运行 PG。真实 PostgreSQL 使用隔离随机 schema 并清理，未迁移共享业务库。
- 前端个人偏好、经验、巩固、材料目录、工作台和检索组件：7 文件 65 项通过。jsdom 输出既有伪元素 getComputedStyle 未实现提示；测试通过不能替代真实浏览器交互。
- 全仓 `node scripts/check-boundaries.mjs`：**未通过**。当前阻断为 `packages/websearch/src/proxy-policy.ts` 直接读取环境变量；另有已登记的 cordis loader 历史基线。本轮没有通过新增豁免隐藏它，也没有覆盖既有 websearch 改动。
- 本地 4310 PID 46920、父进程 55730，工作目录为当前 KeeCo 工作区，命令为 `apps/api/dist/index.js --config .../config/local.yaml`；8080 live/ready 返回正常，页面包含 `/@vite/client`。这证明当前开发服务在运行，不能代替登录后的产品交互验收。
- 父进程为 `node --watch apps/api/dist/index.js`；构建产物确认含 `validateDerivedReuse` 和修复后的来源授权复核。没有切换到发布快照或其他检出目录。

后端本轮命令：

```sh
npx vitest run tests/personal-catalog-lineage.test.ts tests/personal-catalog-lineage.pg.test.ts tests/personal-catalog-context.test.ts tests/personal-memory-catalog.test.ts tests/personal-memory-catalog-routes.pg.test.ts tests/personal-memory-context.test.ts tests/personal-experience-context.test.ts tests/production-execution-wiring.test.ts tests/memory-service-retirement.test.ts tests/memory-material-retrieval.test.ts tests/memory-workbench-migration.test.ts tests/memory-record-conflicts.test.ts tests/memory-experiences.test.ts tests/context-pack.test.ts tests/context-strategies.test.ts tests/context-budget.test.ts tests/model-input-size.test.ts tests/native-model-input.test.ts tests/task-working-state.test.ts tests/working-checkpoint.test.ts tests/task-continuation.test.ts tests/consolidation-runtime.test.ts tests/experience-index-service.test.ts tests/experience-erasure-worker.test.ts tests/session-evidence.test.ts tests/office-combined-context.test.ts tests/memory-evidence-lineage.test.ts

npm run test -w @keeco/client -- app/pages/memory/PersonalCatalogPanel.test.tsx app/pages/memory/personalCatalogImport.test.ts app/pages/memory/PersonalMemoryPanel.test.tsx app/pages/memory/PersonalExperiencePanel.test.tsx app/pages/memory/PersonalConsolidationPanel.test.tsx app/pages/memory/MemoryWorkbenchPage.test.tsx app/pages/memory/MemoryRetrievalPanel.test.tsx
```

## 结束条件

原目标的 complete 必须有上述缺口的实现及匹配范围的验证，不能由本轮 312 个局部测试代替，也不能修改旧设计删除验收要求后宣称完成。若用户选择结束当前自动推进，应明确记录为暂停和现状交付，保留完整缺口；这与技术验收完成是不同状态。

## 模型与 Context 解耦补充（同日）

原设计的底层依赖缺口已实施：

- `@keeco/agent-protocol` 拥有消息/工具声明、模型调用端口、调用身份事实、ContextPack、来源/历史采用清单、容量计数与输入度量契约及纯校验。执行器继续拥有 driver/Graph 状态转换、账本、工具执行及恢复，未迁入该包。
- `@keeco/model-adapters` 拥有 19 个协议实现文件、HTTP/SSE、参数映射、取消/恢复、native passthrough 和开发模型。生产模型选择、凭证、授权、额度、追踪与费用仍由 Gateway 负责。
- Gateway、Context 的源导入、workspace dependencies 和 TS 项目引用均改为直接依赖对应底层包，不再依赖 `agent-runtime`。执行器里的旧公共导出只引用相同契约/错误类；旧供应商实现目录已移除，相关内部调用和深路径测试已迁移。没有复制第二套实现，没有改变持久字段/版本或数据库。
- 架构检查新增 `agent-component-separation`，遍历包括 type-only 在内的传递依赖；防止共同协议、Memory、Context、Gateway 和适配器反向依赖执行器或其他实现。3 种间接导入拒绝测试和中立契约允许测试通过。

独立 Node 进程在模块解析阶段拒绝载入 `agent-runtime`、`harness` 和 `execution-plane`，再加载实际 Gateway、Context、Memory 与两个 HTTP 适配器。两协议（OpenAI Chat、Anthropic Messages）× 两参考 Composer（注册贡献者、替换端口）发送相同材料并保留用户修正/字面内容；遗忘后旧输入再次发送被拒绝，HTTP 端只收到 4 次成功请求。ContextPack 和回调不出现在供应商正文。这证明脱离执行器的组合可运行，不是仅检查 package.json。

验证结果：第一组 18 文件共 243 项通过、1 项失败；唯一失败为真实仓库的既有 websearch 环境变量边界，不是新分离规则。第二组 12 文件 83 项全部通过，覆盖巩固、输入归因、追踪、历史采用、原生 Context 与生产 API/worker 装配。两组有重叠，不相加为独立用例数。构建、tools 类型检查、修改源及测试 ESLint、格式和 diff 检查通过。

第二组使用：

```sh
npx vitest run tests/model-component-independence.test.ts tests/agent-driver-provider.test.ts tests/context-composition.test.ts tests/model-input-size.test.ts tests/model-trace-timing.test.ts tests/context-history-adoption.test.ts tests/native-model-input.test.ts tests/native-context-identity.test.ts tests/consolidation-model.test.ts tests/consolidation-runtime.test.ts tests/consolidation-runtime.pg.test.ts tests/production-execution-wiring.test.ts
```

本地最新 API PID 65534，cwd 仍为当前工作区；父 `node --watch` 由 `scripts/dev.ts` 管理，8080 live/ready 与 Vite 标记正常。没有调整代理或部署目录。真实供应商质量、成本基准及其他表内缺口仍不能由此次包分离证明完成。

## 工作集选择补充（同日）

Context 新增与领域无关的 `working-set-v1` 和显式 `original-first-v1`。工作集从已验证的领域视图中选择较旧工具交换，默认完整保留最近两个交换；全部用户要求、修正、助手文本、未知结构和缺少回源工具的内容保持原文。发现未决、重复 ID、孤立结果或交换内部穿插用户消息时不跨边界投影。候选必须实际小于所替代的 JSON 输入；不按字符截断，不将源读取失败当作空材料。

复合策略为每个采用项保存 `sourcePolicy` 身份/版本，重放按来源分组执行原领域校验。无法识别来源、策略版本变化、来源争用、适配器函数/工具依赖变化及权限撤销均拒绝继续采用。模型不能通过填写这个字段取得授权。历史证据、完整回执、原始调用参数和副作用所有者保持不变。

API 与 worker 的生产首个来源复用 Office 已有的当前/历史组合适配；领域扩展通过相同注册端口完成，不再让通用 Context 依赖 Office 实现。原生历史容器与 live transcript 分别保留最近窗口，普通组合输入可能比原生路径选择更多历史项；并不宣称两条路径输入字节逐项相同。`original-first-v1` 不调用领域投影，仍执行当前参考资料/输入守卫和网关容量检查。默认配置保持 `full`。

验证：12 文件 174 项全部通过，包括两个独立来源、未知工具、用户修正、技能原文、未决/交错/重复调用、缺少回源、较大候选、来源撤销、策略漂移、普通 Office 组合、原生投影重建后的来源采用校验，以及真实隔离 PG 中 API/worker 使用新策略。构建、tools 类型、相关 ESLint、格式和 diff 检查通过。本地 4310 PID 75686，8080 ready 与 Vite 标记正常。

```sh
npx vitest run tests/working-set-context.test.ts tests/office-combined-context.test.ts tests/context-strategies.test.ts tests/context-history-adoption.test.ts tests/production-execution-wiring.test.ts tests/native-history-context.test.ts tests/office-current-run-context.test.ts tests/task-working-state.test.ts tests/context-pack.test.ts tests/saved-context-reassembly.test.ts tests/native-live-input-refresh.test.ts tests/model-component-independence.test.ts
```

完整工作集仍需要语义约束/关键事实的覆盖证明、基于实际模型容量的阶段选择、更多生产领域回源适配及动态工具发现。此实现不删除任意旧助手文本，不能据此声称所有上下文增长已受控；真实模型质量、token、缓存和任务总费用仍未测得。

## 容量判定与实际派发一致性补充（同日）

修复 Gateway 容量检查中的可变对象问题：原先调用预算保留外部对象引用，诊断回调拿到实际判定对象，而且计数完成后到 HTTP 派发之间没有再次确认输入。现在计数前固定输入摘要、模型能力和调用预算；计数与观测结束、凭证读取结束及 HTTP 派发的来源校验前后均核对这些事实。输入、预算或能力变化时拒绝本次派发；诊断只接收独立副本，不能把超过容量改为通过。普通无 ContextPack 请求也适用。容量守卫不代替来源授权，缺失原来源校验器仍然拒绝。

验证：9 文件 75 项通过。真实 loopback HTTP 检查诊断篡改、计数期间及最终派发边界的输入/预算/能力变化均为零请求；正常有界调用恰好一次发送并保留原输出预算。其他回归覆盖独立组件组合、ContextPack、原生输入刷新、生产 API/worker、记忆巩固及追踪。构建、tools 类型、相关 ESLint、Prettier 与 diff 检查通过。

```sh
npx vitest run tests/dispatch-model-client.test.ts tests/context-budget.test.ts tests/context-pack.test.ts tests/model-component-independence.test.ts tests/consolidation-model.test.ts tests/agent-driver-provider.test.ts tests/production-execution-wiring.test.ts tests/native-live-input-refresh.test.ts tests/model-trace-timing.test.ts
```

这项修复证明判定与实际输入的一致性，没有增加生产 tokenizer、远端计数外发授权或工作集分阶段选择，也没有把字节估计升级为精确 token 数。原先这些缺口继续保留。

## 供应商输入计数补充（同日）

新增生产可配置的供应商输入计数路径：OpenAI Responses `/responses/input_tokens` 和 Anthropic Messages `/messages/count_tokens`。API 与 worker 从 `modelGateway.contextBudget` 读取允许的准确供应商 base URL、计数超时及规划输出预留。本地 counter 优先；未明确配置的地址及其他协议不增加远端计数请求。当前本地配置未启用新的外发，没有用真实用户任务调用供应商。

计数与生成共用消息、技能指令、工具 schema 和参数转换实现，包含结构化输出格式。两次传输使用相同已选路线；模型、路线、授权、来源及凭证均在相应边界重新校验，变化时拒绝生成而非自动改路。重定向不跟随，计数失败不进入生成重试循环。凭证轮换重新读取；计数期间撤权或容量变化会阻止生成。没有新增数据库迁移。

中立契约新增估算精度标记；Claude 返回值按供应商文档记为估算，不能证明严格调用预算 fits。缺少模型容量或规划输出预留仍保留 unknown。追踪保存计数方法、精度和计数耗时；生成 usage 保持供应商实际返回，预检计数不冒充计费 usage。巩固运行器可接受显式供应商计数配置，但其每次有界调用仍须获得可验证预算；不能由开启配置推定全部模型可执行。

验证：最终统一回归 11 文件 107 项通过，覆盖普通/原生 API/worker 的 YAML 装配（隔离 PG）、协议正文一致、结构化输出参数、本地优先、未批准地址、无效计数、超容、严格预算、来源/模型/路线撤权、容量变更、凭证轮换、超时与取消，以及真实 dispatch recovery wrapper 不重试计数失败。构建、tools 类型、相关 ESLint、Prettier 与 diff 检查通过。API PID 90989 的工作目录为当前 KeeCo 工作区，由 `scripts/dev.ts` 的 watch 进程管理；8080 ready 与 Vite 标记正常。

```sh
npx vitest run tests/provider-input-count.test.ts tests/context-budget.test.ts tests/dispatch-model-client.test.ts tests/agent-driver-provider.test.ts tests/v43-v50-model-provider-local-http.test.ts tests/production-execution-wiring.test.ts tests/consolidation-runtime.pg.test.ts tests/consolidation-model.test.ts tests/model-component-independence.test.ts tests/native-live-input-refresh.test.ts tests/model-trace-timing.test.ts
```

配置、协议来源及边界见 [Gateway 说明](../../packages/model-gateway/README.md)。这是实际 HTTP 计数集成及本地契约验证，不是实际供应商质量/费用评测；离线 tokenizer、raw native passthrough 计数、容量驱动分阶段工作集和其余整体验收缺口继续保留。

## 个人材料单任务授权与收尾验证（同日）

个人材料的使用设置新增 `task`，绑定一个产品 Session；该任务后续 Run 可继续参考，其他任务、子任务、企业或共享目的地不继承授权。导入不能赋予该权限；由独立 CAS 命令修改使用设置，原文及 digest 保留。账户权限与目标任务权限分开校验，缺少任务授权器时拒绝操作。关闭、共享或撤权后不能新采用；所有者仍可关闭使用设置或遗忘材料。

Memory 内存/PG 存储按任务精确选取，Context 从当前 Run 的权威输入提供 Session。来源读取后、实际采用及派生回复重用均校验版本/权限；同 Session 跨 Run 的历史依赖继续受控。任务授权不要求用户在每轮重复主题词，不会将原文升级为系统指令。旧主题策略保持原有行为，新采用策略为 `personal-catalog-task-v1`。已有 JSONB 字段承载使用设置，无数据库迁移。

个人材料页面增加“仅用于指定任务”和本站任务链接输入，并显示范围标签。链接只提供定位，API 独立校验目标所有者、个人空间、任务状态及成员。原文导出可查看设置，但再次上传不能恢复授权。当前能力只覆盖个人材料，不外推为所有偏好、经验和共享记忆的任务授权。

本次最终验证：

- 后端 8 文件 **99 项通过**，包括真实隔离 PostgreSQL、API/worker 装配、普通/原生恢复、跨任务拒绝、同 Session 跨 Run、外账号/不存在/关闭/共享目标拒绝、撤权及导入权限防伪。
- 前端材料组件 **8 项通过**，包括任务链接来源检查、独立保存及撤销；客户端类型检查通过。jsdom 的既有伪元素提示不影响测试结果。
- 服务端构建、tools 类型检查、本轮 13 个源/测试文件 ESLint、格式及 diff 检查通过。
- 4310 API PID 93755 的 cwd 为当前 KeeCo 工作区，父链为 `scripts/dev.ts` → `node --watch`；编译产物包含任务授权检查。8080 ready 正常，页面使用 `/@vite/client`。
- 本地浏览器首页已打开并确认可用，但显示“未登录”。未将此记录为登录后的交互通过，也未使用假登录绕过认证。
- 全仓架构检查仍有 websearch 直接读取环境变量的既有失败，未新增豁免或覆盖其他工作。

```sh
npx vitest run tests/personal-memory-catalog.test.ts tests/personal-catalog-context.test.ts tests/personal-catalog-lineage.test.ts tests/personal-catalog-lineage.pg.test.ts tests/personal-memory-catalog-routes.pg.test.ts tests/production-execution-wiring.test.ts tests/personal-memory-context.test.ts tests/personal-experience-context.test.ts
npm run test -w @keeco/client -- app/pages/memory/PersonalCatalogPanel.test.tsx
```

这些结果证明本次具体改动，并不使上方整体验收表自动变为完成。
