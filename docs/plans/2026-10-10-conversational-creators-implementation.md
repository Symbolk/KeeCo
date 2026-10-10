# Conversational Creators Implementation Plan

**Goal:** 在当前会话通过两个独立插件完成智能体/技能创建；智能体自动创建缺失技能，真实测试后确认发布个人库。

**用户追加目标（2026-10-10）：** 完成当前创建流程后，研究 [AKO4ALL](https://github.com/TongmingLAIC/AKO4ALL)，评估其机制用于 Agentic Agent Optimization 与 Agentic Skill Optimization 的可行性，并在可行时分别形成 Cordis 插件设计。此项纳入同一目标的后续验收，不能在仅完成 Creator 后将整项工作标为完成。具体研究范围和交付条件见 [AKO 优化阶段任务](2026-10-10-agentic-optimization-ako-intake.md)。

**Architecture:** 两个 Cordis Creator 插件依赖通用会话创作宿主，业务数据与发布仍由 Agent/Skill 领域服务所有。宿主持久化创建关联、冻结的确认集合和逐步提交回执；客户端只呈现同会话命令、进度、预览和决定。

**Tech Stack:** TypeScript、Cordis、Fastify、PostgreSQL、现有 Agent Runtime/Session、React、Vitest。

用户已经授权直接实施。按当前工作区约定原地开发，保留其他未提交改动；不另开检出目录，不向日常库写测试资料。

## 1. 插件契约和创建状态

新增 `packages/development-runtime/creator-runtime/src/` 的契约、注册表、状态存储、确认与提交协调；新增 `packages/development-runtime/skill-creator/src/`、`packages/development-runtime/agent-creator/src/` 的独立 Cordis 插件。命令目录从活跃插件产生，Agent 插件通过能力契约调用 Skill 插件。

验证 `tests/conversational-creators.test.ts`：无技能时组合创建、命令冲突、版本绑定、停用、权限、冻结内容、过期/重复确认、部分发布失败恢复；先写行为测试再实现。

## 2. 领域和 MCP 适配

新增 `apps/api/src/creator-domain.ts`、`apps/api/src/session-creators.ts`，修改 `packages/skills/src/service.ts` 及必要存储契约；为会话来源增加真实引用和草稿 CAS。Agent 适配复用 authoring、construction、validation、admission、personal activation，不另建目录。工具适配输出 MCP 形状并挂接既有运行授权。

验证 `tests/creator-domain.test.ts`、隔离数据库测试：生成不提前发布，个人归属，首次 Skill 候选，无发布版本的受控测试，真实 Agent 发布绑定。

## 3. 真实测试与会话接入

在 `packages/execution-plane/src/native-agent-tools.ts` 增加通用插件工具贡献入口；Session 接纳/上下文增加命令与状态贡献端口。由 `apps/api/src/app.ts` 与既有插件装配链挂载。测试走模型网关及现有执行链，持久关联源 Session；草稿技能仅在候选测试上下文可用。

验证命令生成工具调用、追问后继续、自动缺失技能创建、真实候选执行和不改正式绑定。不能以模型自报或纯 schema 校验代替运行测试。

## 4. 会话内交互

修改 `src/client/app/session/SessionComposerAdapter.tsx` 接入插件命令目录；在 Session 内新增通用创建结果/确认组件及 API。自然语言决定与按钮消费同一宿主决定，任何网页/工具文本不能成为真人确认。

客户端用例检查没有页面跳转、即时修改、草稿、结果预览、组合发布、部分失败和刷新恢复。

## 5. 隔离验收和完成审计

新增独立 schema/附件/cookie 的 Creator 浏览器验收入口并登记 `scripts/acceptance/README.md`。验证个人账号从零完成两个命令及 Agent 自动建 Skill，检查实际库、修订、权限与后续可执行性。运行相关后端/客户端测试、构建和差异检查，并核对当前工作区服务。

每项完成以代码与验收结果为依据，进展记录追加在本文；个人库核心流程已完成，实际范围和运行环境切换状态见末节及验收文档。

## 实施记录：第一阶段

已落地（2026-10-10）：

- 三个包：`@keeco/creator-runtime`、`@keeco/agent-creator`、`@keeco/skill-creator`。两项 Cordis 插件注册独立命令和能力；Agent 插件通过 `skill.create` 契约组合创建缺失技能，未导入 Skill 插件实现。
- 创建记录、请求幂等、草稿修订、候选与测试证据绑定、不可变确认摘要、确认过期、发布回执及依赖顺序恢复。内存与 PostgreSQL 存储；迁移 `0228_session_creators.sql`。
- Skill 领域支持受信 Session 来源、草稿 CAS、发布事务内的草稿与元信息检查。Creator Skill 适配调用真实 SkillService/SkillPublicationService，不提前发布。
- 实际 MCP server 工厂及共用原生工具适配，已用 MCP Client + InMemoryTransport 验证工具发现/调用。没有模型侧确认工具。NativeAgentTools 增加通用贡献端口及名称冲突检查。

验证：API TypeScript build 通过；4 个新测试文件 21 项通过（包含独立 PostgreSQL 临时 schema，结束删除）；既有 Skill 内存生命周期回归 7 项通过。全仓 `tsconfig.tools.json` 检查仍在其他测试文件报错，日志 `.local/creator-tools-typecheck.log`；不能据此宣称全仓类型检查通过。

### 第一阶段当时的待办（历史记录，后续状态见第二阶段）

- 上述插件、服务和 MCP 工具尚未装配进生产 `app.ts` / worker；目前用户会话中还不能执行命令。
- Agent 领域适配、真实候选 Skill/Agent 运行与评测尚未实现。现有契约测试中的测试执行端口是显式 fixture，不是模型效果或完整运行证明。
- 个人归属和会话权限的生产授权器、真实模型/资源目录、插件版本/配置在持久运行中的绑定需要接入。
- 命令目录、当前会话草稿/进度/测试/发布确认组件，以及自然语言真人确认和相关恢复需要实现。
- 发布协调当前可恢复部分失败；仍需完善进行中取消的跨进程信号和补偿边界、插件卸载/重启恢复及同一确认的来源审计。
- 需完成隔离真实 API/浏览器验收，以及日常当前工作区服务验证。没有运行日常库测试或修改日常配置，没有声明目标完成。

下一步先完成 Agent 领域适配和候选测试端口，再挂载通用插件工具、会话命令和确认交互；沿同一方案推进，不把目标缩减为仅生成文档或仅调用模型。

## 实施记录：第二阶段

已实现两个独立插件的领域适配，分别位于 `packages/development-runtime/agent-creator/src/domain.ts`、`packages/development-runtime/skill-creator/src/domain.ts`；Agent spec 编译放在 Agent 插件内部。通用运行层位于 `packages/execution-plane/src/creator-{platform,tools,candidate-tests}.ts`，负责依赖装配、模型网关、实际图执行和 MCP/原生工具共用定义。生产 `app.ts` 与 worker 均已接入。

`apps/api/src/session-creators.ts` 提供命令目录、会话创建状态与真人决定接口。`SessionCreationCards`、`useSessionCreators` 及输入器提供同会话创建、预览、测试回读、组合确认、草稿保留、部分成功恢复，以及发布后原会话使用。新增迁移 `0229_session_creation_tests.sql` 持久保存候选执行证据。

验证：后端 31 项通过，客户端 38 项通过，API 构建、客户端类型检查和定向 lint 通过。独立 PostgreSQL schema 的完整 API 验收完成两个命令及同会话后续使用；浏览器完成 Agent + 自动生成 Skill 的组合发布和试用。模型上游使用确定性协议模拟器，不能宣称真实供应商生成质量通过。所有临时 schema/附件/模拟服务已清理。

剩余边界：首版指令 Skill 与模型/Skill Agent；更广泛基础设施的候选执行、跨进程即时取消、跨部署旧插件二进制保留尚未完成。用户已授权停止远端旧测试 API，两项迁移已应用，本地当前工作区的 8080 页面、API 就绪与进程目录核验通过。独立 worker 的预装配工具路径已补齐 Creator 绑定，新增测试与相关回归后总计 53 项后端测试通过。证据与精确限制见 [实施验收](../reviews/2026-10-10-conversational-creators.md)。

随后补做真实供应商验收，使用共享模型目录的只读连接和隔离业务 schema。最终 `deepseek/deepseek-flash` 一轮 29 次调用完成两个命令、自动新建技能、候选执行、真人确认发布和同会话后续使用；检查运行成功、实际输出及正式修订绑定。根据回归证据补齐“确认卡后结束回复”的插件指令，以及向后续主运行注入最新发布状态的通用宿主端口；临时资源已清理，日常本地 API 保持就绪。

### 完整设计完成审计：仍有必补项

主流程真实验收通过后，继续保留目标为进行中。原设计中的结构化命令接纳、取消后中止后续步骤、选定部分产物发布、普通插件升级后的旧任务恢复，不能仅通过“当前路径成功”推定完成。后续以这些确切缺口推进；更广泛基础设施端口仍按设计中“端口可用时接入”的边界处理。

## 实施记录：结构化命令与分步发布

Session 接纳阶段解析开头的真实斜杠命令，在输入 authority ceiling 保存插件/配置绑定；分发时以权威 input ID/seq 接纳 collecting 创建记录。模型补齐输入时填充该记录，追问后可继续唯一待补齐任务；引用、代码块和普通正文不触发命令。忙碌会话的新命令排入下一轮；已选智能体时提交 Creator 命令切回会话助手。隔离端到端检查持久化源输入与插件绑定一致。

发布准备支持 artifactKeys，并计算依赖闭包、保存更小的不可变确认集合。卡片可仅准备发布某个 Skill，标明 Agent 本次保留草稿；完成后 Skill 可立即在原会话使用，Agent 稍后经新确认发布。已发布 Skill 保留原候选和修订，重复确认不重发；重试失败提交不扩大确认范围。保留的 Agent 可重新测试，已发布技能的候选不能被重测覆盖。完整保留已发布依赖后的任意内容修订仍需进一步审计，现有 revise 明确拒绝改动含已发布产物的创建任务。

验证：本轮 42 项 Creator/领域/路由/worker 测试与 19 项原生工具/审批回归通过；客户端卡片及输入器合计 41 项通过。API 构建、客户端类型检查、定向 lint 通过。新增 `--split-publication` 隔离 API 验收通过，21 次确定性上游调用，分别验证技能及智能体的正式绑定和原会话实际输出，清理完成。

目标仍在进行中。下一步继续解决跨进程取消与提交竞态、普通插件升级保留旧任务实现，以及完成审计发现的其他明确要求。

## 实施记录：持久取消栅栏与测试中止

取消现在通过独立、鉴权的 JSON 状态更新记录请求，不等待任务 advisory lock。每个领域写入/测试先原子保存 activeStep，取消先到则拒绝接纳后续步骤；checkpoint 在短行事务中合并不可丢失的取消请求和单调版本，外部 IO 不持有行事务。测试以 250ms 检查持久取消状态并传递 AbortSignal，跨服务实例可中止上游请求。

发布步骤若已接纳，取消返回 cancelling，待其回执写入后再进入 cancelled；已发布技能不会删除，后续 Agent 发布被栅栏阻止。若发布响应丢失，activeStep 和 failure 保留为 cancelling，不谎称回滚，也不自动重放提交。此类不确定结果的领域查询/恢复仍是下一步待办，不能将取消全场景标为完成。

会话卡片提供停止操作，发布请求繁忙时仍可发送取消；精确“取消/取消创建/停止创建”经过宿主鉴权、目标唯一及其他交互检查，歧义不猜测目标。已停止卡片保留草稿和实际发布状态。

验收：真实 API + 独立数据库的 `--cancel-during-test` 成功中止上游评测连接，仅启动一个 Skill 测试，Agent 测试未启动，两份草稿保留、零发布，临时 schema/附件清理完成。双 PostgreSQL 连接测试证明取消不等待 advisory lock、检查点不覆盖取消、后续步骤被拒绝、他人不能取消。相关回归结果见实施验收。

## 实施记录：停止后的已完成写入恢复

状态读取现在用非阻塞 advisory lock 核对停止任务；仍有 worker 持锁时直接返回，不抢占其步骤。已失去 worker 的测试步骤可结束为 cancelled，不制造测试通过证据。Skill 按候选的来源与清单摘要找回原修订，Agent 按原构建请求找回精确修订并核对实际个人安装；恢复不构建、不审批、不发布、不激活新版本。Skill 的不可变发布索引缺失时允许从已有正式修订重建索引。未启用的 Agent 只显示“版本已保留，当前不可用”，后续模型上下文也不会声称它已可用。

草稿写入前保存实际输入和领域解析的资源版本。Agent 通过只读创建幂等键查询与原规格比对，Skill 核对来源、内容及元信息；只有完整一致的既有草稿才回填卡片。恢复不重新选择模型或插件，不补做失败步骤。旧任务缺少上下文、草稿只写入一部分、未找到可证实的发布结果时仍保持待核对，不将“查不到”当作已回滚。

验证：74 项相关后端测试、43 项客户端测试通过；追加独立 PostgreSQL 用例证明换用新服务实例后可从数据库找回已提交但回执丢失的 Skill 草稿，且没有再次写入或发布。取消执行及分步发布隔离 API 验收均通过并清理。API 构建、客户端类型检查、定向 lint、diff 检查和日常 8080 就绪检查通过。

目标仍在进行中：不完整领域写入的归档/恢复边界、普通插件升级保留旧实现及完整设计审计尚待收尾；之后执行已登记的 AKO 机制研究和两个优化插件设计。

## 实施记录：部分发布后继续创作与 Cordis 生命周期

技能单独发布后，可以继续修改未发布 Agent。已发布槽位保存稳定输入摘要，复用时保留候选、测试与正式回执，不写入 Skill；旧记录没有摘要时由领域端核对冻结内容。修改未发布内容使旧确认和相关测试失效。若要改变已发布 Skill，使用新的草稿 key；不再引用的已发布产物仍保留在结果中。处于不确定写入步骤的任务不能借 revise 覆盖未核对结果。

修复 Cordis 普通升级释放旧实例时移除旧实现的问题：已注册实现保留在进程内，当前入口使用新绑定；停用、卸载阻止旧绑定执行。相同绑定重新装配复用保留实现，旧实例的清理回调不能误删新装配。

验证：78 项相关后端测试通过，覆盖新旧产物记录、修改后重新确认、已发布 Skill 改写拒绝、新草稿替换依赖、升级释放/停用/卸载。`--split-publication` 的实际会话修订链路通过，27 次确定性模型调用，检查正式 Agent 修订的新指令与原 Skill 修订，schema `creators_53844ac3e3c4afa3` 已清理。API 构建、定向 lint、diff 和日常就绪检查通过。

跨进程旧实现恢复仍待完成。现有可复用基础是 `packages/plugins/src/trusted-code.ts` 的 firstPartyClosure 与 `published-recovery.ts` 的 PublishedCodeRecovery，以及 CLI worker 的归档装配；Creator 目前仍由 API/worker 直接挂载当前包。后续须覆盖完整代码摘要、持久绑定、策略贡献和领域实现，不能只把旧版本号重新注册到新代码。完成后继续核验原设计的模型缺失草稿、受控引用材料及权限验收，再进入 AKO 阶段。

## 实施记录：Development Runtime 分区与代码归档基础

按用户要求，将 `creator-runtime`、`agent-creator`、`skill-creator` 三个独立工作区包移入 `packages/development-runtime/`，保持原 npm 包名、Cordis 标识和会话命令。根工作区、项目引用、锁文件及源码测试引用已同步；架构检查识别嵌套包，第一方代码归档和部署归档按实际 manifest 发现包位置，恢复器支持嵌套包且继续拒绝混合包内容。分区职责见该目录 README，后续优化插件优先归入同一开发能力分区。

新增 `CreatorCodeArchive`，复用 ArtifactService、firstPartyClosure、PublishedCodeRecovery，保存完整可执行闭包；代码摘要覆盖所有第一方依赖，恢复时校验保留字节、版本、配置和贡献摘要。按闭包摘要隔离安装目录，避免工作区相同 manifest 版本的新字节覆盖旧安装。3 项测试证明替换/移除源码后重新实例化加载器仍能加载旧策略、领域工厂和依赖，同时拒绝篡改；真实 Agent Creator 完整闭包加载通过。此时它尚未接入生产任务接纳和领域选择，不能宣称跨部署旧任务恢复已经完成。

移动目录后的 12 文件、102 项 Creator/归档恢复回归通过，API 构建、定向 lint、diff 通过；分步发布加会话修订验收 27 次模拟请求，schema `creators_9a318d8e07e86843` 清理完成。API/Vite cwd、8080 Vite 页面与就绪接口仍对应当前工作区。架构测试的嵌套包用例通过，但全仓检查仍在 `packages/execution-plane/src/project-workspace.ts` 和 `packages/websearch/src/proxy-policy.ts` 报 yaml-config；本轮未修改这两处，也未追加豁免。

下一步将归档绑定接入 API/worker 的 Creator 装配、注册表旧绑定恢复及按任务版本选择领域工厂，并核验停用/权限变更。不能把当前已通过的加载器测试替代会话任务升级恢复验收。

## 实施记录：生产归档绑定、缺模型草稿与引用材料

API 和 worker 现在在宿主装配时保留第一方 Creator 可执行闭包，注册实际归档加载出的策略贡献；会话输入和创建任务固定同一归档 pin。CreatorRegistry 可从持久绑定按需恢复旧贡献，CreatorService 依据任务绑定选择归档内的领域工厂。新任务使用当前实现，旧任务不随更新漂移，停用/卸载仍阻止执行。模型工具投影只保留版本和摘要，不传递整份归档地址。没有归档证明的历史任务不能被静默映射成当前实现。

4 项代码归档测试包含新服务/注册表在源文件替换并删除后继续旧任务，实际策略与领域实现均来自旧字节；新任务使用新字节；停用后旧任务不能继续写入。取消中不确定结果的读取在插件不可用时保留任务、在途步骤和原因，不把只读接口变为错误或重新提交。

Agent Creator 允许省略 modelId，保存含未解析图端口的真实 Agent 草稿及配套技能，不生成虚构模型资源或修订；冻结候选前要求选择真实模型。选择后 revise 同一任务和 Agent ID，再测试。Skill Creator 支持最多 8 项、每项 8000 字符的命名文本引用快照，Agent 的 newSkills 使用同一输入契约。引用与指令一起形成实际候选/正式修订字节，走同一测试与摘要；不自动解引用路径、网址或模型提供的资源 ID。文件/连接器引用解析仍须经后续受控端口，不能认为任意附件已接入。

验证：9 文件 86 项后端回归、独立 PostgreSQL 用例、API 构建、定向 lint 与 diff 检查通过。隔离实际 API 的分步发布及同会话修订验收完成 27 次确定性模型调用，新增检查输入/任务归档绑定和已测试引用快照，schema `creators_91b3211a4893ea79` 已清理。代码归档恢复测试使用可控策略/领域 fixture；本轮没有重做供应商质量实验或声称完成真实部署升级演练。8080 ready=true，页面包含 Vite client，API/Vite cwd 对应当前工作区。

## AKO 阶段：研究与设计已交付

固定 AKO4ALL 提交 `bbd0e1cf1ce2fb19d4322a932680f4c3d175d80e`，阅读循环协议、轨迹脚本、评测器、模板和许可。详细机制、现有 AkoService 复用、两个独立 Cordis 插件契约、预算/版本/取消/采用、会话对比及对照实验方案见 [AKO 与 Development Runtime](../research/2026-10-10-ako-development-runtime.md)。建议新增 optimization-runtime、skill-optimizer、agent-optimizer 至本分区，先技能再智能体，未开始实现或运行优化收益实验。

后续收尾仍应核验取消后在同一会话继续使用保留草稿的入口，以及跨个人/企业资源的全入口权限验收；不能将目前核心创建闭环通过替代这些检查。更广泛的插件、工作流、沙箱候选执行仍按可用宿主端口推进。历史实施记录中的“尚未接入归档”“尚不支持引用/无模型草稿”已由本节进展替代。

## 完成记录：个人 Creator 首版及 AKO 设计

上述恢复与权限收尾已完成：原会话按钮/真人文本可恢复已停止且结果明确的任务，原实体和版本绑定保留，旧测试和确认失效；双 PG 连接证明原子恢复后新的取消仍生效。发布决定另行保存，不会因分步发布后的修订或恢复丢失。引用材料也已进入确认卡的可展开内容。

隔离 E2E 分别覆盖取消恢复完整发布、两个命令与分步修订发布；删除目录角色后个人闭环仍成功，其他账号不能发现/读取/确认这些资源，个人与团队资源隔离、退出团队后个人资源继续实际运行均通过。实际 Agent MCP 协议用例和已有技能复用用例补齐。最终逐项证据、确切测试数量、schema 清理与运行核验见 [验收最后一节](../reviews/2026-10-10-conversational-creators.md#最终收尾恢复入口授权记录与归属验收)。

用户要求的个人会话创建闭环、UI 统一、development-runtime 分区及 AKO 源码研究/两个优化插件设计均完成。Optimization 插件实现与收益实验、企业/公共发布及未具备执行端口的基础设施扩展作为后续工作，不算本次已上线能力。没有创建 PR 或切换发布快照；当前本地服务持续运行工作区代码。
