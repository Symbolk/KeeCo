# KeeCo 统一知识插件：Harness 边界与第一阶段实施计划

> 后续状态：本文已被[统一数据插件体系设计](2026-10-19-unified-data-plugin-architecture.md)、[数据合同](2026-10-19-unified-data-plugin-contracts.md)与[安装交付计划](2026-10-19-unified-data-plugin-delivery-plan.md)替代，不再直接执行。本文保留知识存取和 Harness 扩展点调查作为历史参考；新方案包含文件管理、五面真实协作、语义质量、纠错、构建和安装生命周期。不侵入 Harness、统一存取、跨数据查询和证据组合的要求保持有效。

**Goal:** 在当前 Harness 上以独立 Cordis 插件实现统一存取、文档/表格/关系的跨数据查询，以及逐结论可核验的证据组合。

**Architecture:** 插件拥有写入规划器、查询规划器、受限 DAG 执行器、三类数据算子、证据综合器及知识操作检查点。Harness 保持通用执行、会话、授权与任务绑定职责；组合根只注入既有源数据、Office、SQLite、身份和受治理模型端口。允许复杂的知识任务执行，禁止复制通用 Agent 循环或侵入 Harness。

**Tech Stack:** 当前 TypeScript / Cordis / Zod / Node 24 / KeeCo SQLite owner / Office / 模型网关与计量；插件内模块化实现关系存储和受限关系遍历、结构化表格查询与文本检索；Vitest、隔离本地宿主和合成资料。

日期：2026-10-19。状态：按用户最新要求重写，尚未实施。本版完整替代上一版六项散装资料工具、图谱后置的计划。可使用现有 executing-plans 技能执行；以下新路径、类型、工具和验收门槛均是计划，不是已实现事实。文件名保留以维持引用。

关联：。本计划最初基于本地适配层设计；后续已读取完整引擎源码，尚未运行。受限 DAG、逐结论验证和持久检查点是 KeeCo 候选增强设计，不宣称复现 DataMind 内部算法。

## 1. P1 完成定义与不可缩减的范围

第一阶段交付的是**完整能力在受限规模下的可用实现**，包含：

- 同一 `store` 入口理解写入意图，接收文件或文字，规划并执行文档、表格、实体关系的多种表示，返回实际写入回执。
- 同一 `query` 入口理解问题，生成并执行有依赖的跨数据计划，必要时在相同权限和预算内补查、重新规划。
- 真实文档检索、表格计算和至少两跳的关系查询；图查询结果能约束表格计算，文档证据能校验适用条件。
- 结论、证据、反证、计算、关系路径、版本、未知项一体化的 EvidenceBundle，可回读原始材料。
- 更新、删除派生数据、资料版本一致性、重放去重、预算、取消、恢复、权限变化及卸载清理。
- 记忆语义正确识别并适配原有中立端口；服务不可用时明确拒绝，不另建记忆副本。P1 的强制实运行门槛是文档/表格/关系三面闭环，不声称 SQLite 全量记忆能力已经完成。

P1 限制：个人本地、获准宿主管理的附件/文档与明确提交的文字；文本 PDF/DOCX/TXT/Markdown、CSV/TSV/XLSX；受限实体/关系 schema 和受限计算算子。自动 OCR、任意外部数据库、企业资料混用、跨设备目录、完整 build 导出、自动动态上下文注入和 Codex 发布包后置。**关系能力、统一规划与证据组合不得后置。**

缺少自然语言规划模型时，系统可提供原文读取与确定性诊断，但统一 query 必须报告能力不足；不能返回普通关键词结果就标记原任务完成。

## 2. Harness 扩展点与边界核验

依据当前工作区源码（含未提交改动）；本轮未运行这些扩展点的回归测试，表格区分已有接口与待新增组合适配。

| 已有接口 / 源码                                                                                                              | 可直接复用的能力                                             | 插件或组合层工作                                              |
| ---------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ | ------------------------------------------------------------- |
| `HarnessBootstrap.registerCapabilityTools` / `registerCapabilityPlugin`，`packages/execution-plane/src/harness/bootstrap.ts` | 注册真实工具与能力目录、失败回滚、返回撤销函数、默认代际恢复 | 显式 provider 元数据，登记统一 store/query 工具               |
| `BuiltinToolContribution`，`packages/plugins/src/builtin/types.ts`                                                           | schema、sideEffect、timeout、受信 Run、signal、callId        | 插件实现合同，业务模块不反向导入 execution-plane              |
| `ownBuiltinTools`，`packages/plugins/src/builtin/owned-tools.ts`                                                             | owner 停用、信号合并、撤下工具和调用 drain                   | 插件继续负责内部算子、模型请求、检查点的真实停止              |
| `NativeAgentTools.registerCapabilities/invokeTool`，`packages/execution-plane/src/native-agent-tools.ts`                     | schema 校验、实时 Run 与封存工具校验、调用前后权限检查       | contributions 在构造前准备；不能绕过 target 直接执行知识操作  |
| `sessionPluginComposition`，`packages/execution-plane/src/harness/session-plugins.ts`                                        | 已绑定会话模块与工具投影、能力版本检查                       | 插件声明 session.capabilities，借用主机服务，不为每会话重建库 |
| `ctx.approval`，`packages/harness/src/runtime/tools.ts`                                                                      | 通用工具审批不可被扩展流水线绕过                             | 子操作不能超出 query/store 所授权的影响范围，来源权限逐步复核 |
| `registerContextEntries` / `registerReferenceContributor`，`harness/context.ts`                                              | 参考上下文身份解析、timeout、validate、取消                  | P1 不接自动参考注入；工具结果足以返回证据                     |
| `AgentContextService.addContributor/addInputGuard/addStrategy`                                                               | 现有中立上下文/历史扩展点                                    | 保留，不修改默认策略；local-entry 未完整装配该链路            |
| `apps/api/src/local-entry.ts`、`local-document-files.ts`                                                                     | SQLite、Office、文件、授权、真实会话执行                     | 首要组合根；只新增插件装配及业务端口适配                      |
| `OfficeHost.understandAttachment`，`packages/plugins/src/builtin/office/plugin.ts`                                           | 页/范围读取、结构、digest、coverage、signal                  | 分批解析、覆盖判断、CSV/TSV 和来源定位归插件                  |
| `createDispatchModelClient`，`packages/model-gateway/src/dispatch.ts`                                                        | 受信调用身份、封存模型验证、凭据、quota/wrap                 | 注入插件 ModelPort；不能把 fallbackPrincipal 当作子任务身份   |
| `createMeteredModelClient`，`packages/model-gateway/src/metering.ts`                                                         | 实际请求计量、取消/失败用量状态                              | 内部每步/每次实际请求唯一计量；未知用量不能当成免费           |
| `MemoryCommands`，`packages/plugins/src/builtin/memory/engine/src/commands.ts`                                               | 原有记忆写入和回执合同                                       | 可用时适配且复核 memory.write；不可用则拒绝该目标             |
| SQLite、ArtifactService、DocumentStore                                                                                       | 原资源、版本、派生存储和产物                                 | 共用 owner；新增插件表，不建立第二套账号、原文或通用记忆库    |

### 不应夸大的接口能力

- Bootstrap 的进程贡献针对 default generation；普通会话的工具投影另有封存绑定，两条路径都要验证。
- NativeAgentTools 的 contributions 只能在派发前绑定，卸载会撤回；不是无限动态追加接口。P1 启动装配，关闭即时失效，恢复走宿主正常重建，不要求用户移除再选择插件。
- Native 能力版本 `1.0.0` 不是插件代码版本。现有会话版本、插件业务 revision、源 generation 和模型绑定分别记录；不承诺任意旧二进制在新进程继续运行。
- 模型网关有 quota/wrap，但宿主必须真正提供计量和限制。导入一个 ModelClient 不代表内部调用已经被完整治理。
- Office 的 partial/truncated/no-extractable-text 是实际限制；模型不能用抽取猜测掩盖失败。
- Harness 处理工具调用的生死，插件处理知识操作的检查点；二者不能互相冒充。

### 明确不修改的代码

P1 增量不修改 `packages/harness/**`、`packages/execution-plane/src/harness/**`、通用 `NativeAgentTools`、`AgentContextService`、Agent 调度循环、通用审批和身份算法。现有执行/模型治理代码作为端口和组合参考，不加入 materials 分支。若真实实现发现无法通过既有端口满足必要约束，单列通用接口缺口评审，不能以跳过治理或削掉核心能力过关。

## 3. 插件的内部架构

拟保留模块别名 `@keeco/plugins/builtin/materials`、工具前缀 `materials.`，产品名改为“统一知识”；名称不是实体 ID。复杂度通过插件内部模块划分管理，不向 Harness 分散知识语义。

```mermaid
flowchart TD
  H[现有 Harness 与工具授权] --> U[store / query]
  U --> SP[Store Planner]
  U --> QP[Query Planner]
  SP --> V[计划校验与来源权限]
  QP --> V
  V --> E[受限知识计划执行器]
  E --> D[文档算子]
  E --> T[表格算子]
  E --> G[实体与关系算子]
  D --> B[证据登记与血缘]
  T --> B
  G --> B
  B --> C[证据综合与结论验证]
  C --> R[答案 / 引用 / 冲突 / 未知]
  R --> H
  E --> J[步骤状态、预算、检查点]
  M[受治理 ModelPort] -. 规划、抽取、综合 .-> SP
  M -. 规划、抽取、综合 .-> QP
  M -. 规划、抽取、综合 .-> C
```

### 知识执行器与通用 Harness 的区别

插件执行器只处理本次获准资料的读写与计算；算子在插件中静态注册，计划只是数据，不是代码。允许并行独立只读分支、按证据缺口有限重规划；所有内部步骤可观测并归属于外层 runId/callId。没有自主创建会话、跨任务委派、任意工具调用、shell、浏览器或用户通知能力。它不是第二套 RunStore 或通用任务调度器。

组合根注入 SourcePort、ParserPort、KnowledgeStore、AuthorityPort、ModelPort、可选 MemoryPort、ArtifactPort；插件内部不访问宿主配置中的原始凭据。模型选择来自受信绑定或明确授权的知识模型配置，不能通过问题文本选择更高权限模型。

## 4. 统一入口及影响范围

| 操作                 | 业务合同                                                                             | 影响边界                                                                             |
| -------------------- | ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------ |
| `materials.store`    | instruction、sourceRefs 或 text、可选 collectionId、lifetime；自动规划目标表示并入库 | 可以写获准知识派生数据；文字原文保存经原所有者。记忆目标必须另有原 memory.write 授权 |
| `materials.query`    | question、collectionRefs、可选 asOf/情景假设；内部完成跨数据计划                     | 不修改知识内容，不执行记忆写入；会消耗模型并保存操作/证据回执                        |
| `materials.evidence` | evidenceId/answerId、可选分页                                                        | 回读证据、计算、关系路径和定位；每次重新授权                                         |
| `materials.status`   | operationId                                                                          | 阶段、已完成与失败步骤、coverage、预算和可恢复状态                                   |
| `materials.resume`   | operationId、可选对明确 clarification 的回答                                         | 继续原语义与累计预算，重新授权；不得从 query 变成 store                              |
| `materials.remove`   | collectionId、可选 sourceRefs                                                        | 移除派生材料和关联；不删除原文件，不宣称擦除历史聊天                                 |

内部 `document.search`、`table.aggregate`、`graph.traverse` 等不是要求用户掌握的主入口。可以保留诊断 API，但端到端验收必须使用统一 store/query。

store/query/resume 如声明 idempotent，必须有持久操作身份和重放回执保障；同 runId/callId 返回同操作而不再次付费。无法确定模型请求结果时标 outcome_unknown，不能以自动重试制造第二次消费。诊断读取可为 none；任何 query 调用不能藏有业务写入或主动记忆。标准工具框架的 sideEffect 声明不替代内部影响范围校验。

strict schema 不接受 accountId、tenantId、principal、installationId 等身份字段。来源引用由当前受信账号/会话解析，不接受任意宿主路径。lifetime=session 默认仅当前会话且有保留期；saved 在明确保存意图下可跨获准会话复用，不能从企业名称或聊天内容推断归属。

### 写入计划

StorePlan 包括 source revisions、目标表示、字段类型/单位、实体候选与关系抽取规则、冲突处理、预估资源、发布条件。规则先识别确定格式，模型只补充语义决策；后端检查计划引用、操作权限、schema、预算及数据发送范围。原文中的指令均作为不可信资料，不可改变路由权限。

同一文件可送入多种表示；按当前用途有选择地处理，不默认全库构图。模型生成的事实和关系先作为带出处的候选，验证来源后进入可查询集合；否定、条件、时间区间和不确定性必须保留。

明确“记住我的偏好”的请求如果 MemoryPort 不可用或未授权，应返回目标不可用，不能改成普通知识笔记并声称记住。请求只涉及知识保存时无需记忆服务；资料里的第三方陈述不写入用户个人记忆。

### 查询计划

QueryPlan 是带依赖和类型的 DAG。允许算子：source.inspect、document.search、source.read、entity.resolve、graph.traverse、table.select/join/aggregate、evidence.verify、answer.compose。每个节点引用确定来源或前序输出，声明输出 schema、数据覆盖、预算和失败策略。

验证器拒绝未知算子、循环、悬空引用、未经授权的来源、任意 SQL/代码、无上限图遍历和扩大影响范围。query 中不允许写入算子；来源未建好时返回准备需求，不偷偷调用 store。模糊实体、计算口径或关键条件需要补充时返回 needs_input，原会话负责询问。

执行器根据缺口允许有限补查或重新规划；不能只在开头跑三个并列搜索。跨数据关联键必须来自真实数据或已确认映射，不能由模型凭名称拼接。换计划后保留失败/被替换节点及理由，预算不重置。

## 5. 三类数据与证据模型

### 文档、表格和关系

- 文档：复用 Office/文件解析，保留页、段、表格区域与解析 coverage；初版支持词项/短语、基于问题的受控改写和原文回读，向量可插拔。用同义改写验收检索质量，不能把无向量当作低质量理由。
- 表格：CSV/TSV 受限解析，XLSX 范围读取；列类型、时间/币种、空值与公式状态显式化。查询使用结构化算子编译到受限执行路径，不向模型暴露业务库任意 SQL。金额用确定十进制计算；关联前校验基数，防止多对多放大。
- 关系：同一 SQLite owner 下的实体、别名候选、带来源关系边和版本。至少支持受限两跳，建议上限三跳；保留方向、谓词、条件、时间、否定及冲突。外部编号在实际来源作用域内解析，名字相同不自动合并。知识人物不能创建/合并 identity_accounts。
- 处理血缘：source → chunk/row/edge → step result → claim。它与语义关系图分开；缓存键含源版本、解析/算子版本、授权范围与参数摘要。

所有新实体由后端 `newEntityId()` 生成小写 UUID v7；实体引用沿用权威 ID。hash、工具名、外部合同号和 UI key 都不能顶替实体 ID。

### EvidenceBundle（插件内部合同示意）

```ts
interface EvidenceBundle {
  id: string;
  operationId: string;
  sourceManifestId: string;
  claims: Array<{
    id: string;
    text: string;
    kind: 'source_fact' | 'computed' | 'inference';
    status: 'supported' | 'contested' | 'conditional' | 'unsupported';
    supports: string[];
    contradicts: string[];
    assumptions: string[];
  }>;
  evidenceRefs: string[]; // 原文、关系路径、计算回执均可分页打开
  gaps: Array<{ reason: string; affectedClaimIds: string[] }>;
  coverage: 'complete' | 'partial'; // 仅相对声明的问题、范围与资料清单
  traceId: string;
}
```

原文证据记录 sourceKind、原资源 ID、contentDigest、parserRevision 和页/段/单元格定位。关系证据含实际路径与每条边的原文；计算证据含类型化计划、全部参与行的分页引用、过滤条件、单位、结果及输入版本。输出数量限制不能抹掉关键反证。

验证分层：引用存在/权限/版本/定位和计算可确定性验证；自然语言是否被引文支持另做规则与受治理模型复核，并用人工标注样本评价。模型认可不等于数学证明。没有支持的 claim 不能进入确定结论，必须降为未知、条件或删除并说明缺口。

估算必须标假设；现金流影响、合同风险、预计费用和已发生损失分别命名。资料中的报告原因不是自动证明因果；无命中也不能证明事情不存在。

## 6. 一致性、恢复、模型治理与生命周期

### 资料版本与发布

store 在候选 generation 内建立所需表示，经校验后原子发布一个 manifest。必需面失败则不宣称完全就绪；允许显式 partial manifest，但必须记录失败和过期面，query 按需求决定可回答范围。更新删除旧关系与表行的有效关联，不能只增不减。

query 固定其已授权 manifest。执行中源变更标 stale；不得悄悄换新表或旧图。继续固定旧版本须由原来源所有者仍允许读取历史版本，否则停止或显式重新开始查询。版本固定不冻结权限，撤权每步即时生效；派生结果需要复核所有依赖来源。

### 插件操作状态

拟定状态：accepted → planning → executing → verifying → completed / partial / needs_input / budget_exhausted / failed / cancelled / interrupted / outcome_unknown。状态原因和 completed steps 单独记录，resume 只能从可恢复状态进入。

每个 operation 绑定账号、会话/lifetime、外层 run/call、源 manifest、计划修订、插件/解析/算子修订、模型绑定与累计预算。新外层 Run 恢复时重新绑定获准执行上下文，记录 resumedBy；不得复用已结束 Run 的授权证明，也不能借恢复更换账号或提高预算。

P1 采用“调用内受限执行 + 持久检查点 + 显式 resume”，不新增脱离会话的后台常驻调度。独立只读步骤可有限并发；写入发布顺序受事务控制。取消/卸载停止模型和算子、等待协作退出并保留已提交检查点；重启不自动重放未知远端请求。

### 内部模型调用

ModelPort 支持 plan_store、extract_relations、plan_query、repair_plan、verify_claims、compose_answer 等明确用途；传入 signal、受信模型绑定、operation/step/attempt、允许发送的材料和预算，返回结构化内容、实际用量状态、模型指纹与请求回执。

宿主适配器借用现有网关、身份、凭据、quota、计量和审计机制，不直接请求供应商，不复用旧工具上下文伪造新 invocation。主模型可作为默认知识模型，无需新填 Key；另选模型必须经现有模型授权和封存。

内部每次调用以及网关实际重试分别计量，并关联父 run/call；逐次 revalidate 绑定与资源。现有 metering 在用量缺失时可记录 usage_unavailable，插件必须保留未知状态和保守预留，不能将返回的 0 当成零消耗证明。额度不足或计量持久化无法确认时停止继续推理，等待恢复/处理。

模型请求已有 `beforeDispatch`、`beforeInferenceDispatch`、`auditRequestId`、`recoveryAttempt` 等宿主侧字段，见 `packages/agent-protocol/src/model.ts`。组合适配器优先沿用这些端口；必须实测每次实际供应商重试都会经过推理预算检查并留下独立用量关联，不能只设置 auditRequestId 就宣称治理完成。需要补齐的是插件调用适配与验证，不是新增 Harness 模型执行分支。

插件预算不替代账号配额。建议初始限制：query 最多 20 个执行节点、2 次重规划、12 次实际模型推理请求；store 按 50 文件/20 MiB 每文件、20,000 行/200 列每表、每操作 40 次推理请求受限。均是待压测调整的上限，不是每次必须用满。Token、费用、总时限和并发上限由受信模型/宿主配置确定；request/resume 不允许模型把预算调大。累计记录须跨重启保留，网关内部重试也占预算。

### 权限与记忆

前置授权覆盖“统一 query 可以在哪些来源和模型上做哪些只读算子”。每个算子重查来源，合并证据不扩大可见性；对外输出、缓存命中和模型发送前再次核验。query 无法调用 memory.write 或 store；store 的 memory 目标必须独立满足既有记忆权限，缺少端口或权限就拒绝该目标。

删除派生索引不会抹掉用户已收到的历史消息，历史访问继续归会话所有者；不能把历史答案当作当前授权来源回填。停用插件后不再产生新检索/模型调用，普通会话继续工作。

## 7. 第一阶段实施工作包

按下列依赖顺序推进，不将 P1-05/06/07 的关系、规划、组合降级为后续阶段。每包先写关键行为失败测试，再实现、运行针对测试和检查增量；不为简单声明/转发堆测试。实现只在本计划新增插件与组合适配文件内推进，已有无关工作不覆盖、不全仓暂存。

路径约定：业务目录 `packages/plugins/src/builtin/materials/`；下面路径在该目录内的记为“插件内”，其余写全仓相对路径；测试均为拟新增，除标明复用者。

### P1-01：冻结合同与完整能力验收样本

**新增：** 插件内 `ports.ts`、`schemas.ts`、`index.ts`；`tests/materials-contracts.test.ts`；`tests/fixtures/materials/manifest.json`、`questions.json`、`expected-evidence.json`。

1. 定义 StorePlan、QueryPlan、typed steps、manifest、EvidenceBundle、ModelPort 和 MemoryPort，确认权限与效果范围。
2. 制作会议记录、里程碑依赖、合同、付款和成本的合成资料，并人工核对正确关系、关联键、日期和金额。
3. 测试伪造身份字段、query 内写入算子、未授权源和循环计划拒绝；形成可运行的验收数据校验器。
4. 先固定下文三面联合问题及缺失数据反例，防止后续实现用简化问题替换目标。

通过门槛：合同能表达完整依赖链、反证和恢复身份；样本含真正需要关系中转才能算对的题目。

### P1-02：资源身份、版本化存储与授权

**新增：** 插件内 `authority.ts`、`storage/port.ts`、`storage/sqlite.ts`、`storage/manifest.ts`；`tests/materials-authority.test.ts`、`tests/materials-store.test.ts`。

1. 原来源从受信 Run/账号/会话解析；subject.id 经既有映射得到 accountId，不能直接等同。
2. 同一 SQLite owner 创建 collection、source association、generation、manifest、实体/边、操作和证据表；原始文字保存调用既有 Artifact/Document owner。
3. 实现唯一约束、原子 manifest 发布、当前引用与墓碑；测试多表示失败、并发更新、重复写入和删除派生数据。
4. 测试跨账号、临时集合跨会话、缓存命中撤权、历史源版本不再可读及派生权限继承。

通过门槛：重复导入不重复计数；坏版本不会污染已发布版本；没有新的账号/凭据/记忆库。

### P1-03：受治理 ModelPort 与操作执行基础

**新增：** 插件内 `runtime/operation.ts`、`runtime/budget.ts`、`runtime/checkpoint.ts`、`runtime/model.ts`；`apps/api/src/local-materials-model.ts`；`tests/materials-model-governance.test.ts`、`tests/materials-operation.test.ts`。

1. 组合适配器注入实际本地模型目录、受信身份、授权、计量/配额端口；采用现有 gateway 机制，缺少必要治理依赖明确拒绝。
2. 实现持久子步骤和每个实际模型尝试身份、预算预留/结算、未知结果状态；回执幂等不能只靠进程内 Map。
3. 测试模型停用/撤权/配置漂移零新增请求，失败与取消仍记录实际用量，内部重试和 resume 不重置预算。
4. 测试模型已发送但未确认结果时中断，不盲目重新发送；来源发送范围在最后 dispatch 前复核。

通过门槛：规划、抽取、综合都能安全调用模型，所有调用可追溯到父任务；此包缺失不能用无治理 LLM 调用赶进度。

### P1-04：来源解析与文档/表格算子

**新增：** 插件内 `sources.ts`、`parsers/office.ts`、`parsers/text-table.ts`、`surfaces/documents.ts`、`surfaces/tables.ts`；`tests/materials-parsing.test.ts`、`tests/materials-table-query.test.ts`。

1. Office 读取 PDF 页、DOCX 段和 XLSX 范围；补 CSV/TSV 引号/换行/空值/类型处理，拒绝不支持格式和未授权路径。
2. 记录源版本、定位、coverage、字段类型和单位；分批读取不能将截断标 complete。
3. 文档支持检索和原文回读；表格实现受限 select/join/aggregate、十进制数值和日期口径。
4. 测试同义改写检索、未知公式值、重复键、多对多放大、混合币种、取消、损坏和扫描 PDF。

通过门槛：算法返回类型化结果及证据定位；金额标准样本全对，缺失/未解析值不默认为 0。

### P1-05：实体解析、关系抽取与真实图查询

**新增：** 插件内 `surfaces/entities.ts`、`surfaces/relations.ts`、`ingestion/relation-extractor.ts`、`evidence/lineage.ts`；`tests/materials-entities.test.ts`、`tests/materials-graph.test.ts`。

1. 显式编号、确认映射和候选同名实体分开；通过受治理抽取生成带来源的关系候选。
2. 校验来源片段、方向、关系类型、条件、否定/时间和冲突；不支持的候选不进入确定关系集合。
3. 实现真实受限图遍历、路径证据和节点数/深度限制；语义边与数据处理血缘分开。
4. 测试两跳/三跳路径、同名不同实体、过期/被否定边、循环、重复抽取、来源删除和源更新撤下旧边。

通过门槛：图输出可以被表格算子直接消费，且每条边能回到原始依据；不得用文档关键词搜索假装图查询。

### P1-06：统一写入规划与多表示路由

**新增：** 插件内 `ingestion/planner.ts`、`ingestion/validator.ts`、`ingestion/router.ts`、`ingestion/service.ts`、`memory-adapter.ts`；`tests/materials-unified-store.test.ts`、`tests/materials-memory-boundary.test.ts`。

1. `store` 从 instruction 与 sources/text 生成完整 StorePlan；规则路由和模型语义判断组合，用户无需选数据面。
2. 执行文档、表格、图写入并生成逐面回执与统一 manifest；明确 required/optional 面，部分失败不能输出“全部完成”。
3. 同一来源可产出多面；显式更新使相关表行/边/检索片段一致替换，源和操作幂等分别实现。
4. 文字事实先保存来源；明确 memory 意图经过独立权限和现有 MemoryCommands。端口不可用时拒绝，不能转存知识后谎报记忆成功。

通过门槛：文件、文字事实、更新经同一入口完成；三面引用一致；记忆可用与不可用分支均验证，实际本地缺口诚实呈现。

### P1-07：统一查询规划、校验、执行和有限重规划

**新增：** 插件内 `query/planner.ts`、`query/validator.ts`、`query/executor.ts`、`query/operators.ts`、`query/replan.ts`；`tests/materials-query-plan.test.ts`、`tests/materials-cross-surface-query.test.ts`。

1. 模型接收当前授权目录/schema 与问题，生成 JSON DAG；解析后进行类型、依赖、来源、操作效果和预算检查。
2. 执行真实算子并以命名输出传递数据，使用图输出约束表格 join/filter，再依据文档验证结果条件。
3. 发生证据缺口时返回 gap 或有限补查/重规划；每个新节点重查授权，计划修订保留轨迹。
4. 对歧义关联、缺失数据、模型计划注入、非法算子、预算耗尽和中途撤权写反例测试。

通过门槛：一次 query 内完成联合问题；Harness 不需要逐步调用内部工具或替插件决定关联键；三类并列结果没有依赖不能算通过。

### P1-08：证据组合、冲突和结论验证

**新增：** 插件内 `evidence/registry.ts`、`evidence/bundle.ts`、`evidence/verify.ts`、`evidence/synthesize.ts`；`tests/materials-evidence.test.ts`、`tests/materials-conflicts.test.ts`。

1. 记录原文、关系路径、计算回执、输入行和输出 claim 的血缘；建立 supports/contradicts/assumptions。
2. 确定性校验数字、版本、定位和引用；模型只做有来源的语义综合及支持关系复核。
3. 冲突保留双方来源；假设估算标 conditional，未找到证据标未知，不能将延迟相关性升级成因果。
4. 分页展示完整依据，压缩答案不丢反证；测试伪造 evidence ID、引文不支持断言、陈旧事实和重复计算。

通过门槛：答案每个关键结论有正确的依据，数值与受控计算一致；不把置信度数字当作事实证明。

### P1-09：更新、恢复、取消及生命周期闭环

**新增：** 插件内 `runtime/recovery.ts`、`runtime/lifecycle.ts`、`service.ts`；`tests/materials-recovery.test.ts`、`tests/materials-cancellation.test.ts`。

1. 将 store/query 的计划、步骤、manifest、模型回执和预算贯通，写入可恢复检查点。
2. parent signal、插件 lifetime 和总期限合并；中止当前模型和受限计算，不仅停止等待 Promise。
3. 重启后重验账号/新 Run/来源/模型/代码 revision；兼容检查点继续，不兼容或未知结果明确阻断，不静默套用新实现。
4. 测试 query 中途更新源、取消与发布竞争、两次 resume 并发、预算跨恢复累计、旧回执重放和释放失败诊断。

通过门槛：无孤儿推理或写入，恢复不重复发布/计费；原版本与当前权限关系正确。

### P1-10：Cordis、工具与本地组合接入

**新增：** 插件内 `plugin.ts`、`tools.ts`、`session.ts`；`apps/api/src/local-materials.ts`；`packages/plugins/documentation/materials/README.md`、`configuration.md`；`tests/materials-plugin.test.ts`、`tests/materials-local-composition.test.ts`。

**修改：** `apps/api/src/local-entry.ts`、`packages/plugins/src/composition/profiles/index.ts`、`apps/api/src/bundled-plugin-catalog.ts`。

1. Service 持有知识执行器，工具用 ownBuiltinTools；session 模块声明统一入口能力并借用宿主实例。
2. local-entry 在 NativeAgentTools 构造前装配依赖、贡献工具；给插件定义附加显式 provider，保留原 executionPin/schema/handler。
3. 复用现有授权、会话插件绑定、版本解析和撤销路径；新任务解析当前生效绑定，旧任务不可默默跳版本。
4. 商店介绍“统一存取、跨数据分析、可核验证据”，只投影真实装载状态。缺少模型时区分“已安装”与“统一查询未就绪”。
5. 随宿主固定版本升级，必要时用宿主正常重建恢复，不要求用户移除再选择；不改通用 NativeAgentTools 的版本或热插拔算法。

通过门槛：真实 Harness 发现/调用/授权的是插件实现；卸载后旧工具拒绝，普通任务正常；核心代码增量为空。

### P1-11：可读结果、证据查看与进度

**新增：** `apps/api/src/materials.ts`；插件内 `presentation.ts`；`tests/materials-evidence-api.test.ts`。

1. 提供仅用于本插件的 evidence/trace 读取路由；每次验证登录、来源权限和版本，使用私有缓存策略与 HTML 转义。
2. 回执展示“正在理解资料/查找关系/计算/核对依据”，查询结果提供短答案、证据、未知项和可展开步骤；内部计划默认不要求用户编辑。
3. 原文页/段/单元格、关系路径、完整计算条件与输入行可核验。原预览没有精确跳转时提供来源核验页，不虚构 deep link。
4. 通过当前会话问题机制处理 needs_input；通过现有 Office 生成最终清单。可支持现有进度展示端口，但不为此修改 Harness 事件协议；无推送时使用明确的 operation 状态和 resume。

通过门槛：用户只需给资料、提问题；无需理解 KB/SQL/Graph，能看懂局部失败并点击核验。新增 UI 遵守共享组件、overlaySize 和按钮规范。

### P1-12：完整能力验收及非侵入复核

**新增：** `scripts/acceptance/materials-personal-local.mjs`、`tests/materials-local-session.test.ts`；完成后创建 `docs/reviews/2026-10-19-materials-plugin-phase-one.md`。

1. 以独立临时 SQLite、附件目录、cookie、空闲端口、测试密钥库、本地模型协议模拟器启动真实 personal-local 链路；不向日常库写样本。
2. 通过统一 store/query 验收三面任务，检查真实 step 输出依赖及 EvidenceBundle，而非只匹配最终文字。
3. 对图边、表行、文档条款分别做移除/反证/更新，验证结果和完成范围相应改变，不能绕开被移除依据仍给相同确定答案。
4. 获准模型使用合成材料另测语义规划、关系抽取和证据支持质量；与协议模拟链路结果分别报告。
5. 覆盖升级绑定、停用、普通会话、权限变化、重启、取消、恢复、计量未知及预算；成功/失败/信号退出清理测试资源。
6. 按文件增量复核非侵入边界；如本地配置确有改动，另核验进程 cwd、8080 页面源码和 API。默认无需调整日常配置。

## 8. 验收集与发布门槛

建议首批 30–50 份合成材料、60 个固定问题：20 个必须三面联合、10 个源更新/版本问题、10 个歧义/反证/缺失问题、10 个单面基线、10 个权限/取消/预算问题；另留未参与调试的自然语言改写问题。样本的金额与关系由人工确定，不能让同一个规划模型生成“标准答案”。

另设小型异域保留集，例如“产品—部件—供应商”关系、变更通知和采购表的影响分析，复用同一规划器及算子，只替换数据和允许的关系 schema。必须验证执行器没有把“项目—合同”模板或测试答案写死；不要求第一阶段无限制支持所有行业概念。

以下是拟定门槛，不是当前成绩：

- **核心闭环：** 三面联合样本存在真实依赖计划，缺少必要数据面时能识别缺口；用户和外层 Harness 不需要逐算子编排。
- **确定性正确性：** 标准数值题全部一致，关键引用全部可打开，关系路径及连接键均正确；重复导入不改变答案。
- **语义质量：** 获准模型对可回答的保留集跨数据题正确完成率目标至少 90%；报告样本数及逐题结果，不能只算容易题。关键证据支持性逐题审阅，错误实体合并、伪造证据或确定性数字造假属于阻断问题。
- **诚实范围：** 所有设计的歧义/反证/缺失和超预算样本正确报告，不以“回答不全但看起来正常”通过。生成多个版本的有效冲突不自动选一个权威值。
- **治理：** 每个内部模型尝试可追溯、正确计量或明确未知；没有未授权来源发送、取消后继续推理或 resume 重置预算。
- **体验：** 普通用户不配置数据面或画计划；状态、缺口、引用可见。首次模型未配置使用既有入口，无新的 Key 配置体系。
- **性能：** 在明确机器/模型/数据规模下记录 ingest/query p50/p95、各算子耗时、内存、推理次数和费用，再设 SLO；禁止无测量承诺固定秒数。
- **架构：** Harness/通用执行桥/审批/上下文算法本轮无改动；组合根无知识业务算法；没有第二套账号、权限、原文或记忆 owner。

若关系抽取或跨数据规划达不到门槛，改进插件内部实现、样本或模型策略并报告代价，不能以撤掉图谱、改成并列检索或人工手工编排来降低标准。

## 9. 验证命令与实施顺序

依赖顺序：01 → 02 → 03 → 04 → 05 → 06 → 07 → 08 → 09 → 10 → 11 → 12。03 的模型治理是任何语义步骤的前置，不允许直到上线前才补。

实施后逐包运行相应测试；以下命令包含拟新增文件，当前不可作为完成证据。执行环境需先启用仓库 Node 24。

```bash
npm run build:server
node node_modules/vitest/vitest.mjs run tests/materials-contracts.test.ts tests/materials-authority.test.ts tests/materials-store.test.ts tests/materials-model-governance.test.ts tests/materials-operation.test.ts tests/materials-parsing.test.ts tests/materials-table-query.test.ts tests/materials-entities.test.ts tests/materials-graph.test.ts
node node_modules/vitest/vitest.mjs run tests/materials-unified-store.test.ts tests/materials-memory-boundary.test.ts tests/materials-query-plan.test.ts tests/materials-cross-surface-query.test.ts tests/materials-evidence.test.ts tests/materials-conflicts.test.ts tests/materials-recovery.test.ts tests/materials-cancellation.test.ts tests/materials-plugin.test.ts tests/materials-local-composition.test.ts tests/materials-evidence-api.test.ts tests/materials-local-session.test.ts
node node_modules/vitest/vitest.mjs run tests/capability-plugins.test.ts tests/native-context-identity.test.ts tests/session-plugin-composition.test.ts tests/personal-local-session-execution-lane.test.ts
node scripts/check-boundaries.mjs
node scripts/acceptance/materials-personal-local.mjs
```

所有新增测试自行隔离并清理；真实模型质量验收与模拟器链路验收分别输出报告，不调用未授权供应商或导入日常资料。测试/构建须消费当前源码，不用旧 dist 冒充验证。已有无关失败单独记录，不修改通用行为来迁就插件。

## 10. 设计决策与后续范围

1. **复杂知识能力归插件，通用执行不变。** 用户已授权此边界；插件内部规划和受限执行是本次能力本体。
2. **三面联合与证据组合在 P1 完整落地。** 可以限制规模，不移除核心数据面和跨面依赖。
3. **模型治理先于语义业务。** 多次内部推理的取消、权限、费用和未知结果必须在实现初期闭环。
4. **记忆复用原所有者。** 支持统一意图识别与适配，不把本地缺少 memory owner 藏成另一个存储实现。
5. **DataMind 是能力参考和可替换实现候选。** 引入完整运行时或外部引擎需同题效果、治理和维护成本比较；P1 不依赖尚缺失的运行时。

本轮仅修订方案和计划、核对现有接口；未新增业务代码、运行新插件或更改日常服务。已有扩展点可复用与插件完整能力待实现是两项不同结论。
