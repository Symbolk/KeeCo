> **最终概念边界：Assistant与Collaboration产品/业务概念及旧服务/入口/外层运行退役；标准模型role="assistant"仅在协议/日志边界保留，成员、委托、指派、审阅、编辑等有效能力迁入 Session 和既有服务；绑定/镜像不是最终交付。详见 Session 契约§2，US08/US11需据此复核。历史数据和迁移证据保留，本轮仅改设计。**

> **下一阶段设计交接（2026-09-29，尚未实施）：** [Harness—Session 全系统设计](docs/plans/2026-09-29-harness-session-system-design.md) 已整合能力装配、模型/工具治理、等待恢复、资源生命周期、中性身份与完整 UX；沿用 US01—US14 研发计划，配套 Harness/Session 契约、24 条 HC 和 93 条 US 验收及智能体提示词。用户允许必要破坏式更新；旧“所有会话以协作行为根”的目标被中性身份替代。既有正确的台账、持久输入、fence、回执和 Cordis 机制继续复用。本轮只改设计与导航，不改变下列已部署状态。

> **2026-09-29 15:02 当前交付：Cordis 通用工具执行与原生包管理闭环已实现并更新本地服务。** 新增包无需专用 executor；支持导入、安装、Profile 配置、启停、卸载；市场、会话与编辑器共用真实 Cordis 安装身份。插件后端 18 文件/219 条、前端 10 文件/74 条定向验证全部通过。构建和类型检查通过，服务本地、数据库资源仍使用 tlaic-dev。完整测试仍有助手会话、旧协议路径及客户端历史失败，不能称全产品已验收。完整实现、验证边界和部署证据见 [本轮交付](KEECO-CORDIS-COMPLETION.md)，新增插件见 [接入契约](runtime/CORDIS-PLUGIN-AUTHORING.md)。
>
> 下方按批次保留的记录属于历史事实；与上述当前交付冲突的“text-tools 专用 / 配置 503 / 尚未部署 / 未测试”表述，均不得作为当前研发决策依据。既有多进程及全业务验收延期范围不变。

> 2026-09-29 系统插件入口补齐：上一轮市场目录不等于会话适配。本轮统一会话/协作运行/Agent 执行/智能体与工作流编辑器/后台安装列表的 Cordis 来源；原生文本插件接入精确 provider 与 governed execution。后端 146 / 前端 60 条定向用例通过，本地服务已更新；行为、未完边界和证据见 [Cordis 插件目录接线](KEECO-CORDIS-PLUGIN-CATALOG.md) 末节。

> 2026-09-29 插件体系口径纠正：本项目插件目录仅展示 Cordis Profile/Loader 条目与真实 Cordis 插件 Fiber，普通 MCP 连接或 Agent Plugins 资料不因登记而成为 Cordis 插件。主程序条目、Harness 核心插件、原生安装插件已接到统一目录；定向 8 文件、28 条通过。具体边界与证据见 [Cordis 插件目录接线](KEECO-CORDIS-PLUGIN-CATALOG.md)。目录可见不等于所有业务适配或独立卸载能力完成。

> 2026-09-29 最新部署状态：**服务在本地运行，远程 tlaic-dev 提供 PostgreSQL/Redis 数据库资源**。tongminglaic/keeco 已备份并从 0145 迁移至 0162；本地 API 已启动，首方 text.normalize 插件已安装并经冷启动装载。统一定向验证为 7 个文件、32 条通过。真实管理员 HTTP 调用、全提供方业务验收和完整进程竞争仍延期，不能据此宣布整个基座完成。详细边界、证据和操作见 [单进程试运行交付](KEECO-RUNTIME-TRIAL.md)。以下早期“未部署/仅静态交付”记录属于当时状态，现以本条与试运行记录为准。

> 2026-09-29 CR01—CR07 修复与统一验证结果见 [修复交付记录](KEECO-RUNTIME-REPAIR-20260929.md)。最终整批修复及回归 17 套件、80 条通过；完整后端按最后执行结果仍有 7 条助手会话失败。CR01—CR05 的本轮缺陷已验证；CR06 必需交互路径已补，但完整 P14/F06/B08 与全 V/A/S 覆盖仍部分完成。旧 P16 文件级 PASS 不作为全规格验收依据。该修复批次结束时新迁移尚未在业务库部署；随后试运行已应用至 0162，见最新部署状态。

# KeeCo Runtime 研发规格与交接单

> 2026-09-28 重写。本文定义目标，不宣称代码已实现。
> 基础设定：学习 DSH 的设计思想，采用 Cordis 内核，设计适合 KeeCo 的系统。可以直接吸收优秀源码、实现逻辑、类型形状、事件与 Profile 语义；不能在生产模块依赖链中引用 DSH 模块，也不照搬其包结构或跟随其升级节奏。
> 开发顺序：先完成核心底座，再完成全部业务适配，最后统一验证。开发期间不运行测试、构建、类型检查、lint、服务、探针或数据库迁移。
> 详细执行顺序与文件交付：[研发计划](KEECO-RUNTIME-DEVELOPMENT-PLAN.md)。本轮审查依据：[文档审查](KEECO-RUNTIME-DOCUMENT-REVIEW.md)。
> 实施状态唯一入口：[状态总账](KEECO-RUNTIME-STATUS.md)。验收定义：[验证规格](KEECO-RUNTIME-VERIFICATION.md)。历史证据：[交付记录](KEECO-RUNTIME-DELIVERY.md)。

## 1. 架构决定与范围

**目标：** 让插件从声明、解析、安装、配置、装载、能力注册、业务调用，到更新、停用、排空、释放和恢复，形成完整链路。Agent 执行、模型、工具、上下文及业务入口均遵循该链路和 KeeCo 的持久权威。

**采用：** 本地 Cordis 负责服务注入和插件生命周期；KeeCo 拥有服务契约、运行状态、配置、执行协议及业务模型。DSH 中成熟且适合的源码/算法/接口行为可直接吸收，接到本地契约并保留许可与出处。自主维护不要求从零重写，也不要求故意设计不同的 API。

**最小必要改动原则：** 优先保持现有业务接口、调用关系、持久协议和已采用的成熟语义。只修改模块依赖和实际不适配的耦合；不为改名、形式统一或证明“自研”重写全系统。必要的类型定义可以本地化并保持形状，不得从 DSH 模块 re-export。局部实现吸收不等于将完整包改名后原样接入。

**不再实施：** 整包复制 DSH、逐包改名、追补上游编译依赖、全套旧包转发、保证任意 DSH 插件直接运行、按上游版本调整整个系统。复制源码数量不是完成度。

**独立演进：** Cordis 及通用库采用固定版本/内容；升级由 KeeCo 主动评估、适配和验证，不自动跟随。上游发布新版本或仓库不可访问，不应改变已经交付的 KeeCo 产物。普通第三方库仍可使用，不要求所有依赖自行重写。

**保留业务范围：** 市场/安装、模型网关、Office/文档/文件、MCP、Skills/记忆、协作、自动化、渠道、工作流、CLI、ACP、A2A、管理与诊断。改变实现路线不能削减这些能力。

## 2. 代码职责与依赖方向

| 位置                                                                        | 自有职责                                                        | 不应承担                                         |
| --------------------------------------------------------------------------- | --------------------------------------------------------------- | ------------------------------------------------ |
| packages/cordis                                                             | 固定的本地 Cordis 内核                                          | 业务权限、Run 账本、模型供应商逻辑               |
| packages/cosmokit、cordis-plugin-loader、cordis-plugin-include、schemastery | 经实际调用确认必要的内核工具/装载/配置支持                      | 作为继续引入 DSH 应用包的入口                    |
| packages/harness                                                            | 运行时契约、宿主、代次、scope、能力注册、Agent/Session 服务边界 | 数据库实现、具体 Office/MCP 服务、第二套业务账本 |
| packages/plugins                                                            | KeeCo 组合、角色配置、publication、装配计划                     | 在每个入口重新定义工具或执行语义                 |
| packages/agent-runtime                                                      | Run/call/attempt 状态与账本、输入及持有权等现有权威             | 和新循环同时推进同一 Run                         |
| packages/plugin-platform                                                    | 安装/管理/发布的持久控制、现有 Session/Run PG adapter           | 直接 import apps 或用数据库记录冒充活跃能力      |
| packages/execution-plane                                                    | 授权、工具、模型、上下文、持久端口与运行时的适配                | 绕过统一宿主的生产捷径                           |
| apps/api、apps/cli                                                          | 进程装配、路由、角色和关闭协调                                  | 独立的插件框架或状态机                           |
| packages/contracts                                                          | 浏览器可用的协议与展示类型                                      | Cordis/Node/PG 或服务实现的传递依赖              |

依赖方向为：入口 → 装配/业务适配 → 自有运行时契约 → Cordis；具体数据库与业务实现通过端口注入。不能因方便而引入反向循环依赖。

现有 harness 与 agent-runtime 已存在，不再“新建同名底座”。已有代码按职责改造，避免一边保留旧实现，一边复制新的登记表、Session 存储和驱动循环。

## 3. 全局不变量

| 编号 | 必须成立                                                                                    |
| ---- | ------------------------------------------------------------------------------------------- |
| I01  | 每个进程中，所有参与同一宿主的插件使用同一 Cordis 模块/服务身份                             |
| I02  | 元数据导入、配置预览与包解析不执行插件代码                                                  |
| I03  | 能力发现、授权绑定和执行引用相同的能力身份、publication 与 generation                       |
| I04  | actor、tenant、installation、run、call、attempt、fence 来自可信调用上下文，不受模型参数覆盖 |
| I05  | scope 是资源/可见性边界，不是租户安全沙箱；不受信任代码使用既有隔离执行设施                 |
| I06  | 候选准备成功并提交前不可对业务暴露能力                                                      |
| I07  | 新准入与旧在途调用有明确版本边界；旧调用不会自动改用新实现                                  |
| I08  | drain 先关闭新准入，再按政策完成或取消已取得的 lease                                        |
| I09  | 释放失败保留 owner/资源键/重试线索，不伪装 released，不影响已发生的业务结果                 |
| I10  | 副作用不因显示、计费后处理、投影或清理失败而自动重做                                        |
| I11  | 配置代次切换、pending、需要重启三种结果如实区分；当前不对运行 publication 原位改配置        |
| I12  | 同一 Run 的推进和所有持久写入服从同一有效持有权；进程内 Map 不构成跨进程排他                |
| I13  | API/Worker 使用封存的同一内容身份；角色差异显式定义                                         |
| I14  | 权限撤销影响后续派发；保留旧代码不等于保留旧授权                                            |
| I15  | 数据库与进程内对象不是一个事务，通过可恢复协议收敛                                          |
| I16  | 实现完成与验证通过分别记录；历史通过不能证明改造后版本                                      |
| I17  | 自有生产运行链和部署闭包不依赖 DSH 应用运行时包或动态下载其源码                             |
| I18  | Session、工具及模型事件使用 KeeCo 契约；来源记录不能成为上游契约依赖                        |

## 4. 身份、状态与权威

| 身份                          | 含义/权威                                             |
| ----------------------------- | ----------------------------------------------------- |
| package + version + digest    | 不可变代码与资源内容；同版本号不代表同内容            |
| installationId                | 租户/工作区内稳定的安装记录                           |
| publicationId                 | 完整代码、配置、角色、能力契约的不可变发布身份        |
| generationId                  | 某发布的运行代次，与 owner 绑定                       |
| controlVersion                | 安装管理 CAS 版本，不复用为执行租约                   |
| ownerId / writerFence         | 一次持有权及防止过期写者推进的凭证；由数据库原子产生  |
| runId / runtimeSessionId      | 业务执行与会话身份，明确映射，不互相冒充              |
| callId / attemptId            | 逻辑调用及一次尝试；receipt 复用原 attempt            |
| inputId / inputSeq / eventSeq | 输入幂等、Run 内持久接纳顺序和 Session 可重放事件顺序 |
| scope / execution lease       | 进程内资源所有权与调用租借；不作为持久安全身份        |

权限由身份/资源授权服务决定；desired/validated/effective 与发布 head 由持久控制记录决定；真实服务可用性由运行宿主决定；Run/receipt/lease/输入由账本决定；资源是否已释放由资源 owner 确认。

管理结果统一为 applied、pending、restart-required、rejected、failed。applied 必须包含实际有效版本；pending 有 operationId/查询路径；restart-required 保留旧运行版本；拒绝与执行后失败分开。错误至少包含 code、phase、相关身份、retryable、清理状态和脱敏原因。

## 5. 自有运行时契约

详细行为定义在 [KeeCo 契约](runtime/KEECO-CONTRACTS.md)，由 C04/C07—C10 共同实现。文档中的逻辑端口名是目标契约，现有符号可复用，但必须满足行为与类型所有权，不要求为名称另造包装层。

| 契约                       | 输入 → 输出                                           | 必须保证                                      |
| -------------------------- | ----------------------------------------------------- | --------------------------------------------- |
| PackageResolver            | 来源/精确版本/摘要/平台 → 已验证闭包与入口            | 解析不激活、不可变内容、正确资源路径          |
| ProfileCompiler            | 自有配置层/角色/政策 → 计划/来源/诊断                 | 确定层序、版本身份、纯数据预览                |
| Host.prepare/activate      | publication/owner/期望版本 → 候选/有效 handle         | 准备不发布、提交有 CAS、失败保旧              |
| CapabilityRegistry         | descriptor + handler + owner → 注册句柄               | 唯一执行登记、scope 可见性、disposer 精确撤回 |
| Host.acquire/Lease.release | 绑定/可信主体/取消 → 调用 lease                       | 授权及版本校验、drain 排他、幂等释放          |
| ModelService               | 模型绑定/内容/可信调用 → 流与终局                     | 治理不能绕过、流与持久结果一致                |
| ToolService                | 能力绑定/参数/可信调用 → 执行结果/控制动作            | schema、授权、intent/receipt、副作用与取消    |
| ContextService             | 会话/pin/预算 → 有来源的上下文快照                    | 层级规则、必需/可选超时、预算、固定字节       |
| SessionPort                | 身份/序列/fence → 日志/追加/flush/fork                | 正确 writer、顺序持久、恢复与隔离             |
| AgentController            | Run/Session/绑定 → create/resume/deliver/cancel/close | 唯一驱动、持久输入、真实终态、完整清理        |
| Lifecycle.reconcile        | 持久意图/owner 事实 → 恢复结果                        | 处理中断、未知效果、排空和失败重试            |

严禁为满足旧 import 而保留 DSH 品牌类型、模块增强或全套转发包。允许受控历史数据解析器，它只转换数据，不加载旧 DSH 运行时。

## 6. 第一阶段：核心实现 C01—C12

### C01 — 本地 Cordis 与构建/部署依赖

**文件入口：** 五个基础包的 manifest/src、所有消费者 package.json、根 package-lock/tsconfig、构建/部署脚本、scripts/check-boundaries.mjs。

1. 逐项确认基础包实际所需能力，不按 DSH 编译图增加包。
2. import、export、declare module、动态解析和 manifest 子路径共同切换至本地身份；每个直接依赖在消费包声明。
3. 所有主体源码真实进入构建、声明、资源和发布产物；不能只改包名、使用残留 dist 或转发远端实现。
4. 按实际依赖图接现有构建；检查模块格式、扩展名、exports/default、资源和源码映射。没有实际需要不另建统一编译框架。
5. 锁文件、独立部署目录和发布恢复一致；允许普通第三方依赖的正常版本隔离，禁止重复内核。
6. 内核升级必须受控、固定内容并单独验证；前端依赖边界继续识别自有内核。
7. 基础包先准备构建/类型/资源，不提前把上游 Agent 等消费者注入新 Cordis。C04/C07—C10 及全部直接消费者替代就绪后，在 P10 一次完成生产模块身份与依赖切换；此前不删除仍有消费者的包制造悬空引用。全部业务场景的深度适配随后进行。
   **完成条件：** 干净源码和部署可以解析到本地内核及自有实现；实际执行结论由最终验证证明。

### C02 — KeeCo 插件描述、配置与组合

**文件入口：** harness/profile.ts、plugins/{profile,compose,bundle}.ts、config、imports 的格式适配。

1. 定义版本化的 KeeCo 插件描述：包身份、entry、必需/可选服务、能力声明、配置 schema、角色及平台要求；自有元数据命名为 keeco.runtime。
2. 组合层序固定为内置默认 → 发布配置 → 被授权的安装覆盖；锁定原始资产摘要、层顺序、编译语义版本及解析身份。
3. 条目 ID、重复项、路径、角色、依赖、未知字段/操作必须校验；覆盖可追踪到源层。
4. 优先保留和吸收已经采用且有价值的 Profile/Include 语义，包括层序、insert、条目匹配、disabled、config、group、inject、intercept、isolate 等；可直接采用相应实现并本地维护。不得仅因来源是 DSH 就丢弃成熟语义或重写 DSL。支持字段、处理顺序与例子写入契约并固定语义版本。
5. 无匹配的修改按已采用的解析语义产生诊断；如果沿用 warn-and-skip，就保持这一行为。部署是否允许缺失由 readiness/必需目标政策另行判定，不以业务政策悄悄改变解析器语义。
6. 市场/普通配置为纯数据；不执行 !!js 或包代码。受信任部署若确有可执行配置需求，必须显式审批、版本化并隔离处理；默认关闭，不作为兼容 DSH 的义务。
7. desired、validated、effective 分开；未运行安装保存配置仅更新期望，不写已生效。
8. 旧 KeeCo/历史 dsh 元数据按 schema 版本显式迁移或拒绝；冲突不得静默任选。保留有价值的配置读取能力不需要引用 DSH 模块；自有命名迁移不应改变配置含义。格式兼容与“运行任意 DSH 插件”分别声明。
   **完成条件：** 不启动插件即可生成有来源的计划；装载和恢复使用同一编译结果。

### C03 — 包解析、内容闭包和可信加载

**文件入口：** harness/packages.ts、plugin-platform/{archive,dependencies,peers}.ts、plugins/{publication,trusted-code}.ts。

1. 区分元数据、下载内容和可运行闭包；来源仅限内置、批准的归档/registry、显式开发目录，模型不能指定导入路径。
2. import 前验证摘要、精确依赖和平台；路径穿越、绝对路径、重复条目、链接逃逸、体积限制与中断残留都处理。
3. publication 使用隔离不可变目录；按合法 exports 和实际模块格式加载，资源不依赖 cwd 或偶然 hoist。
4. 不修改 Node 私有加载器，不用 query string 冒充完整换代，不在线执行任意 install scripts。
5. native addon 核对平台/架构/ABI；不支持替换时明确 restart-required。
6. 产物回收检查运行、发布、挂起和待恢复引用；不得删除旧 Run 所需内容。
   **完成条件：** 独立 Worker 可从真实归档恢复，不靠内存 Map 或开发目录兜底。

### C04 — 自有宿主和服务装配

**文件入口：** harness/{host,index,capabilities}.ts、execution-plane/harness/bootstrap.ts。

1. 宿主拥有 Context、候选/active/retiring generation、取消源、资源栈与 readiness。
2. 装配 KeeCo 本地拥有的工具、模型、上下文、Session/Agent 控制服务；可吸收上游成熟实现并保留有用接口形状，但必须移除 DSH 模块耦合、接入 KeeCo 权威链。不能用空壳或转发上游包冒充本地实现。
3. 能力 registry 同时拥有描述和执行注册，UI/市场投影只持引用，不再建立另一份执行器。
4. 候选在注册、路由和配置上与 active 隔离；只隔离 Loader 名称不足以证明服务隔离。
5. readiness 要求必需插件激活、依赖和持久后端可用、能力可解析；pending 不当 active。
6. prepare 失败按获取逆序清理，错误聚合并保存 owner；close 可重入、幂等，不向普通请求暴露 root Context。
   **完成条件：** 所有入口共享同一宿主契约和真实服务生命周期。

### C05 — 管理状态机、候选切换和恢复

**文件入口：** harness/lifecycle.ts、plugin-platform/{harness-port,harness-gate,activation,owners}.ts、plugins/owner-*。

1. 安装管理带 operationId、幂等键、期望 controlVersion、主体和目标摘要；相同键不同内容拒绝。
2. prepareCandidate → 校验 readiness → 持久 CAS → 发布新准入 → drain/retirePrevious，不能先释放旧实例。
3. 准备、解包、import、apply、readiness 或 CAS 失败均保旧；清理失败持久记录并保留引用。
4. 提交后旧 Run 保留旧绑定；旧释放失败不切回已失效对象，不伪报更新失败而重做副作用。
5. 所有影响配置行为/发布身份的变化（包括 volatile/reload）建立新 candidate/generation，提交后切换；旧 lease 使用旧配置。原位机制不用于当前安装发布更新；不能热换的明确需重启。
6. 更新期间停用、卸载或另一次配置变更通过 controlVersion 排他；恢复依据持久操作阶段，而非进程布尔值。
   **完成条件：** desired/effective/运行态一致可解释，失败不破坏旧服务。

### C06 — Scope 与执行租借

**文件入口：** harness/{scopes,lifecycle,host}.ts、execution-plane/harness/invocation.ts。

1. scope 记录资源 owner、租户/安装/Run 可见性和父子关系；数据库 ID 与内核对象显式关联。
2. 贡献默认沿合法祖先解析，子层覆盖不修改父层，兄弟不泄漏；事件默认仅目标及授权祖先，广播单独声明。
3. acquire 校验主体、绑定、generation、角色和当前授权；drain 与 acquire 有原子准入边界。
4. lease 持有实际资源、取消与释放句柄；重复 release 不误减计数，不操作新代次。
5. 超时/取消等待真实 settle；失去写者租约立即关新派发并拒绝后续写。
6. 清理顺序明确：关准入 → 结束/取消调用 → 持久 flush（仅合法 writer）→ 释放 scope/资源 → writer release。
   **完成条件：** 没有假 lease、提前释放共享资源或不可恢复的 owner 丢失。

### C07 — 工具服务

**文件入口：** harness/capabilities.ts、execution-plane/harness/{tools,native-tool-bridge,catalog-routes}.ts。

1. 描述包含稳定能力键、输入/输出 schema、操作、副作用类别、版本及 owner；注册返回精确 disposer。
2. 发现、选择和执行保持同一身份；同层重名冲突，scope 跨租户隔离，撤回后新调用拒绝。
3. 自有调用顺序固定为可信上下文/绑定校验 → 输入/schema/权限 guard → 持久 intent → handler → 输出校验和 receipt → 结果/控制动作消费。
4. 中间件不能绕过已经拒绝的 guard，观察者不能改权威结果；输出 schema 错误保留真实副作用事实。
5. 只读并发与副作用调用顺序由声明和政策决定，不默认全并发；call/attempt/fence 贯穿全链。
6. 工具返回值可表达结果、延后加入上下文、结束当前 turn 或等待审批等自有控制动作；不能丢弃必要语义；成熟函数名、接口形状和算法均可保留，本地实现不得转发上游模块。
7. 超时、取消、外部未知效果和幂等/对账策略明确；receipt 完成后重放不重新执行。
   **完成条件：** 每个生产工具经同一治理与持久协议，非仅登记可见。

### C08 — 模型服务

**文件入口：** execution-plane/harness/models.ts、model-gateway、usage/quota 与可信调用适配。

1. 自有 ModelRequest/ModelEvent/ModelResult 不依赖上游类型；正文、reasoning、工具调用、多模态能力、usage 和 finish/error 明确表示。
2. 模型目录、凭据、权限、配额、参数治理来自现有业务服务；插件直调模型服务也不能绕过。
3. provider 路由按绑定固定；更新后新请求用新实现，在途请求保持原实现，撤销权限阻止后续派发。
4. 流按块 ID/序号归并；delta 追加，完整 block-end 校验/替换终值而非再追加；usage、finish 去重。
5. UI 暂态流与持久结果分开；终局 receipt 提交前不能让循环推进到下一工具副作用。
6. 成功、失败、取消、无 finish 异常和 external-unknown 分开；重放保持原 outcome、部分输出和 usage。
7. 不支持的输入明确拒绝；凭据缺失不回退为 Worker 身份或 Echo，重试不混合两次输出或重复计费。
   **完成条件：** 用户流、完整结果、账本和重放语义一致。

### C09 — 上下文、Skills 与记忆

**文件入口：** execution-plane/harness/context.ts、agent-context、skills、memory。

1. 统一 contributor 契约：来源、层级、版本、必需/可选、预算、截止和撤回句柄。
2. 系统/安装/Run 上下文按显式顺序组合；覆盖仅影响当前 scope，不污染父/兄弟。
3. Skills/提示词/工具定义及历史引用固定字节/版本；新版本不替换旧 Run pin。
4. 预算涵盖 prompt、工具 schema、Skill、历史和记忆；按确定策略裁剪，不能截断调用与结果的配对。
5. 必需 contributor 失败阻断，可选失败带诊断继续；取消/超时不无限等待。
6. 记忆及外部文档保留来源与信任级别，不自动提升系统权限；资源撤销后新调用重新授权。
   **完成条件：** 组合结果可追溯、可重建、可撤回，支持持久恢复。

### C10 — Agent 驱动、Session 与持久执行

**文件入口：** harness/sessions.ts、execution-plane/harness/{runs,run-orchestrator,recovery-scan}.ts、plugin-platform/{session-persistence,run-ledger}.ts、agent-runtime。

1. 自有 AgentController 管理 create/resume/deliver/cancel/close；默认生产装配有真实 Session 后端，无后端拒绝持久 Run。
2. create 只为没有持久会话的合法状态；resume 从封存 Session/版本恢复。初始化失败保留可恢复状态，不把未创建会话永久当已存在。
3. pending → running 与执行权领取同一事务；旧执行器、API 与 Worker 都服从持久 executionKind/owner/fence。
4. inputId 幂等接纳并核对 role/内容，冲突拒绝；按 inputSeq 恢复顺序。账本接纳、Session 持久接收、驱动处理分别记录；Session 输入事件与接收确认在同一 PG 事务受 fence/lease/序号约束。不能把进程内 followup 返回当作已持久消费，不能在首输入/恢复工作完成前凭 idle 结算。
5. beginDispatch 原子返回 new/completed/in-flight/external-unknown/refused；只有 new 可以外部调用。
6. fence 在持有时捕获且不可变；派发/Session append/输入确认/receipt/终态都用该值校验，不借数据库最新 fence。
7. 数据库时间、行锁/条件写与接管事务排他；领取成功至 preparing/setup/恢复及终态全过程维持租约，renew false 和异常均终止旧准入，迟到写拒绝。
8. receipt 保持原 call/attempt/outcome/usage；提交完成后才交给循环，重放失败/取消不能变成功。
9. 每个 Run 只有一个决策驱动：按执行模式选择本地 Agent 循环或既有 GraphDriver，不同时推进。Session fork 有新身份、明确 parent 和历史引用；独立 Session 使用自己的持久 lease，Run 绑定 Session 使用映射 fence，不共享写者权限或伪造 runId。
10. 业务终态由持久结果、未决调用及取消/失败事实决定；投影失败可重试但不重发副作用。
11. 结束执行清理 timer/listener/资源；释放失败保留句柄与持久 cleanup，不先从 Map 删除唯一引用。
12. 重启扫描领取合法待恢复 Run、加载正确 Session/代码版本并处理未决效果；旧记录兼容由数据迁移负责。
    **完成条件：** 真实进程重启和多写者争用下，既能继续运行又不会重复真实副作用。

### C11 — 发布、角色与恢复

**文件入口：** plugins/{publication,published-recovery}.ts、plugin-platform/archive.ts、API/CLI staging/published-worker。

1. publication 固定源码/产物、配置、角色、能力契约、资源和依赖摘要；HEAD 或 npm version 不代替内容身份。
2. API/Worker 能以同一发布装载角色允许的能力；缺执行资源的监控角色不能 ready 或领取。
3. 活动 head 更新 CAS，旧 Run pin 保留；切换崩溃可 reconcile，回退不倒退 fence。
4. 独立恢复不加载工作区最新文件补缺；历史不兼容程序明确迁移/重新发布，不修改原摘要。
5. 盘点真实旧 DSH 形态存量；没有存量不造兼容层，有存量迁数据/插件/发布，不为其保留完整 DSH 副本。
6. 受保护旧归档、receipt 证据保留，运行引用通过显式迁移映射衔接；未决效果不盲重试。
   **完成条件：** 发布不是元数据清单，而是可独立恢复的真实可执行内容。

### C12 — 诊断、审计与管理投影

**文件入口：** harness/{diagnostics,errors}.ts、monitor、管理 API 和现有 UI。

1. 输出 desired/validated/effective、候选/active/retiring、owner/lease、能力、在途、清理和恢复状态。
2. 查询按 tenant/installation/权限过滤；不泄露凭据、原始配置 secret 或其他租户对象。
3. 错误带阶段、对象、code、是否可重试及 cleanup 状态；诊断观察者失败不篡改业务结果。
4. Run 终态与资源释放分别显示，pending/restart-required 不显示已生效。
5. 记录代码与配置来源/内容版本，不能以市场已安装替代实际可运行。
   **完成条件：** 运维与用户能判断发生了什么、哪一版生效、是否可恢复，且结论来自真实状态。

## 7. 第二阶段：业务适配 B01—B09

每项均需完整输入 → 授权/版本绑定 → 持久领取 → 自有服务 → 真实执行 → 结果/取消/恢复 → 清理链路，不能只证明调用了同一个 helper。

| 任务                             | 必做内容                                                                                                                                    | 主要位置                                                                  |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| B01 启动统一                     | API/Worker/CLI/ACP 共用装配；默认生产 Session 后端；启动恢复；逆序关闭；开发内存模式显式隔离                                                | apps/api/runtime.ts、app.ts；apps/cli/worker.ts、acp-runtime.ts           |
| B02 安装管理                     | 市场导入不执行；安装/启用/配置/升级/停用/卸载幂等；候选失败保旧；desired/effective 真实；API 返回可查询 operation                           | plugin-platform、apps/api/plugin-*                                        |
| B03 能力授权                     | 能力身份封存；主体/安装/operation/schema/generation 校验；派发时重授权；撤销立即影响后续；模型参数不冒充可信身份                            | execution-plane/harness/invocation、catalog-routes、identity              |
| B04 模型业务                     | 目录、模型选择、凭据轮换、参数、配额、计费、实时流与最终错误；usage 幂等；重放不重复调用/收费                                               | model-gateway、quota、usage、models.ts、既有流式协议                      |
| B05 Office/文档/文件             | 现有真实工具进入统一宿主；共享服务与单安装贡献区分；per-call 资源归属；部分成功与释放失败分别记录                                           | office、document、storage、native-tool-bridge                             |
| B06 MCP                          | HTTP/stdio 发现、调用、取消、撤回、重连；动态 schema 更新能力版本；进程 owner 清理；授权和原绑定维持                                        | protocol-mcp、harness/mcp-sync.ts                                         |
| B07 Skills/记忆                  | 安装启停影响新上下文；旧 Run 固定内容；版本授权及预算；记忆来源与信任；撤回无残留                                                           | skills、memory、agent-context、context.ts                                 |
| B08 协作/自动化/渠道/工作流/协议 | 父子 Run 与业务实体映射；发布图节点真实推进；等待/审批/effects/signals/幂等/重试；失败/取消/恢复和协议输出；不能永久 tracked-pending 或 503 | collaboration、automation、channels、agent-platform 工作流、A2A/ACP、apps |
| B09 管理与退役                   | 对应状态投影和现有页面适配；断线乱序收敛；角色诊断；清理失败可重试；逐入口退役旧 executor/直接工厂旁路                                      | 管理 API、现有前端、worker/execution 路径                                 |

工作流必须从真实发布图与权限进入执行，持久节点状态/输出/依赖/等待与已完成 effects；重复 signal 不重复节点副作用，旧图 pin 不被新发布覆盖。协作、自动化与协议层各自验证，不以普通 Run 通过代替。

## 8. 跨模块时序和失败责任

| 时序/窗口                   | 要求                                                            |
| --------------------------- | --------------------------------------------------------------- |
| 导入 → 计划                 | 元数据校验与可信级别确认，不 import 执行入口                    |
| 安装 → enable               | 持久管理意图、验证闭包、prepare、readiness、CAS、再暴露能力     |
| acquire → dispatch          | 精确版本和授权 → lease → intent → 真实调用 → receipt → 循环消费 |
| prepare 任一步失败          | 旧 active 不变，候选逆序释放；清理失败保留 owner                |
| CAS 后进程中断              | 新进程按持久 effective/head/operation 恢复，不猜旧内存是否切换  |
| 获取 writer 后 setup 失败   | 撤销取得的资源或持久标初始化待恢复，不遗留假 Session            |
| intent 后外部执行前/后崩溃  | 已知未执行可重试；无法证明效果时 external-unknown，先对账       |
| receipt 后 Session/投影失败 | 消费同一回执恢复，不再次外部调用                                |
| renew false/异常            | 关准入、取消可取消工作、拒绝旧 fence 写、保留未知效果           |
| terminal 后 close 失败      | 业务终态保留，cleanup 单独重试，不永久续租已结束 Run            |
| 停用/卸载                   | 先关新准入、撤回贡献、处理在途、flush/释放、再确认资源终态      |
| fork/恢复/发布更替          | ID/父子关系/权限和版本 pin 明确；不偷换旧代码/输入              |

详细持久协议：[派发与恢复契约](docs/integration/c10-persistence-dispatch-extension.md)；入口整合：[整合清单](docs/integration/section-18-4-integrator-audit.md)。

## 9. 数据库改名与数据兼容

以下是继续必做的目标设计，未执行迁移。物理结构也要改，不能仅在 adapter 起别名。

| 当前字段/对象                                                | 目标                                                       |
| ------------------------------------------------------------ | ---------------------------------------------------------- |
| agent_session_mappings.dsh_session_id                        | runtime_session_id                                         |
| agent_session_logs.dsh_session_id                            | runtime_session_id                                         |
| agent_session_events.dsh_session_id                          | runtime_session_id                                         |
| agent_call_correlations.dsh_call_id                          | runtime_call_id                                            |
| agent_session_mappings_dsh_session 索引                      | agent_session_mappings_runtime_session                     |
| agent_runs.execution_kind='dsh'                              | 'harness'                                                  |
| agent_runs_bridge_adoptable 的旧部分索引谓词                 | 重建为 harness + pending；改名不会改变谓词                 |
| 自有 JSON 的 dshSessionId/dshCallId、dsh 元数据、dsh: 能力键 | runtimeSessionId/runtimeCallId、keeco.runtime、runtime: 键 |

1. 实施前盘点其他表/列/索引/约束/枚举/视图/函数/触发器/注释/默认值和 JSON schema 路径；当前中性表名无需形式性改名。
2. 新增迁移，编号读取当时最新目录分配，0151/0152 已存在；历史已应用文件及账本/checksum 不修改。
3. 升级使用维护窗口：关旧进程准入并排空或安全交接 → 无旧写者 → 迁移锁/事务 → 结构/值/JSON 转换与检查 → 新版本启动 → 恢复准入。不在混合版本下提前写新枚举。
4. 兼容读取 dsh/harness 均识别为受统一驱动管理；NULL/legacy 保留既定含义；未知非空值拒绝/隔离，不默认为 legacy。所有领取/排除/恢复 SQL 和内存实现同规则。
5. ALTER RENAME 保持行/ID/约束语义；对象名另改，部分索引重建。动态 SQL、函数/视图依赖逐项检查，不能假定自动更新。
6. JSON 按结构路径迁移；旧新键同值归并，不同值拒绝并定位；用户文本、模型名称和工具原文不做 replace。
7. 不重铸 run/session/call/attempt/fence。授权键、能力引用和绑定迁移保持关联；受摘要/签名保护内容保留历史证据，生成规范新版本和摘要，不篡改旧摘要。
8. 对真实旧在途记录制定迁移与恢复映射，不能临时恢复完整旧 DSH 运行时作为永久依赖。
9. 编写回退脚本/说明；新数据写入后须证明可无损回退，不能直接启动只认旧结构的二进制。
10. 最终验证新装与旧库升级结构一致，约束/索引/行数/关联、旧备份恢复和迁移失败回滚正确。开发期仅编写 SQL/用例。
11. 当前 schema 和新业务写入不保留旧命名；许可来源、历史迁移账本、不可变旧证据与显式数据适配记录允许保留。

## 10. 实施工作包与旧任务对应

K 是里程碑，P 是研发计划中的细化任务，C/B 是能力范围，F 是既有缺口/修复语义；不是多套架构。K05 的协议/迁移代码随核心同步编写，不能按编号机械地等到业务结束才开始。

| 工作包  | 范围与交付                                                                                  | 依赖                                                           |
| ------- | ------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| K01     | 自有契约、符号和复用清单；替代上游专属断言                                                  | P01，先完成源码级映射                                          |
| K02     | C01 五个基础包的构建/声明/资源准备；不提前切生产内核                                        | P02，依赖 K01                                                  |
| K03     | C02—C12 核心机制、默认 PG 和最小生产链，F05/F07 及 F02 残余修复；整批替换全部直接模块消费者 | P03—P10；依赖 K01/K02/K05 核心迁移代码，全部就绪才进入业务阶段 |
| K04     | B01—B09 全入口业务适配、F06 和旧业务旁路退役                                                | P11—P14，严格在 P10 核心静态签收之后                           |
| K05     | 数据库与持久事件命名、输入/控制协议、历史发布升级/回退                                      | P09 随核心开发；P15 收口存量/业务迁移，不在开发期执行          |
| K06     | 核心/业务整合、诊断展示、迁移材料与全量静态交接                                             | P15；C11/C12 核心机制已在 K03 完成，不延后到这里才做           |
| K07/F08 | 冻结版本后统一安装/构建/测试/迁移演练，真实结果与覆盖结论分列                               | P16；前述源码、适配、用例和升级材料全部完成                    |

F01 Session 持久化、F02 领取/输入/结算、F03 fence、F04 流和回执继续保留正确行为，但实现须消费 KeeCo 契约。F02 原静态记录不代表持久输入确认已闭合，本轮确认的输入冲突/确认事务/顺序问题在 P05 修复。F05 候选保旧、F06 工作流、F07 获取/释放闭合继续必做。F08 不以旧日志替代新版本。

旧 M01—M07 不是当前工作编号；28 包复制及 23 包撤回属于历史事实。R 编号用于历史问题追踪，不再向研发发出独立指令。

## 11. 阶段完成门槛与交接模板

**核心完成的静态门槛：** P01—P10 齐备；C01—C12 核心机制有真实实现、默认 PG adapter 和最小生产装配调用链；全部直接模块消费者已统一切换本地身份。不存在空端口、假 lease、内存替身补生产缺口、双执行权威或未接持久后端；资源/错误/取消/恢复分支完整。这里的生产消费者指实现已接真实默认装配，不要求 B01—B09 每个业务场景提前完成，也不声称已运行成功。此时只能写“核心实现待统一验证”；实际依赖解析、锁生成和编译结果留待统一验证记录。

**全面开发门槛：** B01—B09 全入口适配、数据库/发布迁移、旧路径退役、用例与环境准备完整；尚未运行验证也不称“验收通过”。

**最终验收门槛：** 冻结源码/锁文件/迁移/配置/产物身份；实际统一验证覆盖全部必要场景。必需场景跳过、无真实入口或仍用替身不能通过。

每个交付必须填写：

- K/C/B/F 编号、负责人、日期、源码内容身份与变更文件/符号。
- 真实入口 → 授权与 pin → 持久事务 → 自有服务 → 真实执行 → 业务结果。
- input/call/attempt/fence 的产生、存储、传递及失效规则。
- 失败、取消、崩溃、迟到写、排空、释放失败和重启路径。
- 迁移/回退、旧数据与旧发布处理；删除路径及消费者替代证据。
- 用例及验证编号、关键断言、未运行/运行结果、未覆盖事项。
- 状态：未实现 / 部分实现 / 实现待统一验证 / 验证通过。

不得通过状态表勾选或把缺口列成“边界”代替实现。禁止 reset/checkout 整个共享工作区；保留其他任务成果。

## 12. 研发入口与文档分工

1. 本文是唯一当前主规格；[契约](runtime/KEECO-CONTRACTS.md) 定义跨模块行为；[复用清单](runtime/ADOPTION-MAP.md) 区分已有实现与参考材料。
2. [状态总账](KEECO-RUNTIME-STATUS.md) 唯一记录当前完成度；[验证规格](KEECO-RUNTIME-VERIFICATION.md) 定义 V01—V100 与新增自主性场景；[交付记录](KEECO-RUNTIME-DELIVERY.md) 区分历史与未来证据。
3. 旧 DSH 三文档与旧迁移方案只保留导航，不保留另一套可执行正文。历史快照位于本轮本地备份，供追溯，不作为当前指令。
4. 本文未恢复此前删除的旧 AGENTS/README/docs 约束，也不要求发送给其他任务或重启已停止的智能体。
5. [研发计划](KEECO-RUNTIME-DEVELOPMENT-PLAN.md) 将能力拆成 P01—P16，给出文件、依赖、实现和交付要求；[文档审查](KEECO-RUNTIME-DOCUMENT-REVIEW.md) 保留本轮发现及代码证据，不另建状态总账。
6. 直接交接要求：先按 K01 审视 KeeCo 需求与契约，保留正确业务代码及成熟 Profile 等语义，可以直接吸收适合的源码和实现逻辑；移除 DSH 模块引用并以最小改动接本地 Cordis/既有业务。不继续整包搬迁，不以任意原生 DSH 插件可运行为目标，开发完成后统一测试。
