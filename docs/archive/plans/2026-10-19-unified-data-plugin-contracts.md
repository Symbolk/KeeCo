# KeeCo 统一数据插件：数据与执行合同 v0.1

日期：2026-10-19。状态：供实施评审的设计基线；以下类型、接口、状态及表均为拟建合同，不是现有 API。关联[体系设计](2026-10-19-unified-data-plugin-architecture.md)与[交付计划](2026-10-19-unified-data-plugin-delivery-plan.md)。

## 1. 受信上下文与统一引用

每个服务调用都接收宿主构造的 `DataInvocation`，与模型/HTTP 输入分开。字段：`accountId`、受信 `installationId`、`releaseDigest`、`configRevision`、`operationId`、`callerKind`、可选 `runBinding` 或后台 `delegationRef`、`deadline`、`budgetRef`、`signal`。安装 ID 等属于实体引用，digest/版本/幂等键不是实体 ID。

`callerKind` 为 session、human 或 background；其他插件调用仍须携带可验证的原始调用链和获准范围，不能借此升级为 human。服务工厂只接受受信适配器产生的上下文；TypeScript 类型本身不是安全边界。账号、安装实例、策略和预算不接受模型参数覆盖。后台委托可撤销、限定来源/操作/期限；安装或账号停用后不能继续使用旧委托。

资源引用采用判别联合：

```ts
type ResourceRef =
  | { kind: 'keeco'; owner: string; entityId: string }
  | { kind: 'external'; bindingId: string; externalKey: string };

type VersionRef = {
  resource: ResourceRef;
  revision: string; // 所有者返回的不透明版本，不自行按时间猜测
  observedAt: string;
  digest?: string;
  readMode: 'immutable' | 'conditional' | 'observed';
};
```

- KeeCo 原始资源始终引用原 ID；插件创建的集合、事实、操作等由后端 `newEntityId()` 分配 UUID v7。
- 外部标识和 digest 不转换成 KeeCo 实体 ID。确需本地副本时，新建独立实体并记录映射，不能冒充原始资源。
- `immutable` 可精确回读该版；`conditional` 回读时用 ETag/版本前置条件；`observed` 仅证明当时读取，若未保存获准快照，后来不可承诺重现。
- 文件路径是 locator，可变；内容哈希相同不自动合并资源、权限或归属。
- 访问拒绝与不存在的对外区分服从原所有者策略；内部诊断也不得泄露调用者无权知晓的名字或存在性。

## 2. 持久模型与所有权

建议插件元数据使用独立的 SQLite 迁移域 `unified-data`，由受信宿主注入数据库；不新建账号/密码/密钥数据库。具体放在现有数据根下的哪个文件由存储所有者分配。不要把用户实体放到包安装目录或临时解析目录。

| 拟建对象/逻辑表              | 最小字段与约束                                                                            | 数据归属与恢复方式                                                                       |
| ---------------------------- | ----------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `data_source_bindings`       | id、accountId、provider、authorityRef、capabilities、mode、configRevision、status、cursor | 插件保存连接描述；凭据只保存秘密所有者引用；mode 为 reference、snapshot 或 managed       |
| `data_resource_catalog`      | 来源定位键、ResourceRef、当前版本、类型、元数据、状态、lastCheckedAt                      | 目录投影，可重建；原 ID 不重分配；唯一键包含 binding/owner 作用域                        |
| `data_collections`           | id、ownerAccountId、名称、规则或固定成员、revision                                        | 用户资产；虚拟集合求值仍按当前权限过滤                                                   |
| `data_records` / revisions   | id、accountId、schemaRef、内容引用、revision、来源、有效时间                              | 插件负责的明确知识记录；持久、有版本、可编辑/导出，不是索引缓存                          |
| `data_semantics` / revisions | id、类型/字段/指标定义、单位、时间口径、适用范围、状态、revision                          | 用户或受信提供方确认的定义；候选不能静默覆盖已确认定义                                   |
| `data_entity_links`          | id、实体引用对、候选/确认/拒绝、依据、作用域、revision                                    | 语义关联，不变更 identity_accounts；合并和拆分都有历史                                   |
| `data_generations`           | id、输入版本集合、processorPins、requiredSurfaces、status、manifestDigest                 | 一次多表示发布；不可变发布清单；head 更新使用 CAS                                        |
| `data_representations`       | id、generationId、kind、存储引用、覆盖率、状态、qualityReportRef                          | chunk、表投影、图边、索引等；记录可重建性，允许按类型保留                                |
| `data_assertions`            | id、来源/定位、subject/relation/value、有效时间、observedAt、提取方式、状态               | 已保存知识断言保留；自动抽取断言可重建；两者不混合删除                                   |
| `data_operations` / steps    | id、版本绑定、输入、状态、lease/fence、预算、各步回执、时间                               | 持久任务与真实效果账本；保留未知效果，不靠重试猜测结果                                   |
| `data_receipts`              | id、operationId、每项真实结果、原所有者回执引用、部分失败                                 | 插件证明协调过程；原所有者回执证明实际写入                                               |
| `data_dependencies`          | 上游版本、下游对象、关系类型、计算/抽取操作引用                                           | 区分 derived_from、references、mentions、candidate_version；仅真实派生关系驱动确定性失效 |
| `data_corrections`           | id、对象/版本、修改、范围、理由、前置条件、状态                                           | 保留用户修正；源版本变化后按前置条件重验                                                 |
| `data_change_inbox/outbox`   | 事件身份、源游标、资源/版本、状态、重试、去重约束                                         | 插件可重放变化日志；事件 ID 为自身 UUID v7 或显式外部协议 ID                             |
| `data_builds`                | id、根集合、冻结版本清单、归属/授权引用、资产引用、状态                                   | 构建是用户资产；导出交由 Artifact/Document owner 保存                                    |

SQL 投影和向量/词法/图索引存放在插件获准的分析存储中。模型生成 SQL 只能访问本次查询获准的表/视图，不得连到 KeeCo 业务数据库运行自由 SQL。SQL 守卫、只读连接、允许表/函数、超时和行数预算同时生效；禁止跨表越权和文件/网络扩展。

任何跨 owner 的旧 `userId`/tenantId 兼容参数都由受信适配器从 accountId 解析；不能由插件自行猜测或模型填写。资源加密与密钥保留使用宿主既有机制。

## 3. 服务端口与能力发现

所有接口返回结构化结果或稳定错误码；所有列表有有界分页和不透明游标；所有耗时调用接受取消与截止时间。以下名称为拟建端口，不声称已有同名接口。

| 端口                   | 最小方法                                                     | 合同重点                                                                 |
| ---------------------- | ------------------------------------------------------------ | ------------------------------------------------------------------------ |
| ResourcePort           | describe、list、readVersion、resolveLocator、retain、release | 当前授权、来源版本、字节/页/行定位；旧版本不可读明确返回                 |
| MutationPort           | prepare、commit、lookupReceipt                               | 前置版本/幂等、真实副作用；不支持某动作即拒绝；prepare 不写业务数据      |
| ChangePort             | capabilities、scan、changes、ack                             | 声明 snapshot/cursor/none 能力；只有持久入 inbox 后才能 ack              |
| PolicyPort             | authorize、resolveConstraints、authorizeDerivedUse           | 使用宿主策略；同时覆盖存取、模型发送、管理、导出和结果读取               |
| ModelPort              | generate、embed、recoverUsage                                | 使用宿主模型与授权/配额/计量；内部每次实际尝试、改写和抽取都计入         |
| ProcessorPort          | inspect、extract、transform、validate                        | 声明格式、版本、网络需求、覆盖率、预算；对压缩包、符号链接和媒体有界处理 |
| AnalysisPort           | publish、search、queryTable、traverse、dropGeneration        | 只接受类型化有界请求；发布前不可作为默认查询对象                         |
| MemoryPort / SkillPort | discover、read、prepareWrite、commitWrite                    | 委托现有 owner；沿用各自 scope/发布规则；不映射成另一套 profile 权限     |
| OperationStore         | admit、claim、checkpoint、recordEffect、transition、finish   | 原子租约和 fence；相同幂等请求回同一操作，异载荷冲突                     |
| AssetPort              | save、open、retain、export                                   | 原始文档和结果资产交给现有所有者；证据引用参与 GC 保留                   |
| InstallationPort       | resolvePin、health、closeAdmission、drain、release           | 后端解析安装与版本；单次操作 pin 不漂移；停用/撤销即时生效               |

能力描述包括 enabled/available、read/write、格式、版本回读、变化信号、原子提交、幂等和取消支持。源或工具没有声明的能力不推断存在。缺少写端口时可以读取，但用户要求修改时必须明确不可执行。

## 4. 用户与模型可见操作

使用统一服务，经工具与 HTTP/UI 适配，不在每个入口重写业务逻辑。产品名称暂定“数据”，技术别名 `@keeco/plugins/builtin/data`；这是新包设计，不迁移既有用户数据。此前 materials 未实施路径由此替代。

| 拟建工具         | 业务输入                                                               | 返回                                                       | 权限/副作用                                                  |
| ---------------- | ---------------------------------------------------------------------- | ---------------------------------------------------------- | ------------------------------------------------------------ |
| `data.discover`  | query、kind、获准资源引用、cursor、limit                               | 可见资源、处理状态、可用操作                               | 只读，不暴露不可访问名称                                     |
| `data.store`     | instruction、resourceRefs 或 inline payload、可选目标引用、幂等键      | operation handle 或完整 receipt                            | 可写原始知识记录/多表示/既有 Memory/Skill；按实际目标授权    |
| `data.query`     | question、resourceRefs/collectionRef、consistency、可选已确认语义引用  | answer、claims、evidence、coverage、warnings、operationRef | 业务只读；不让 Retrieve 路径修改源数据、记忆或方法           |
| `data.manage`    | typed action、targets、expectedVersions、apply 或 preview、幂等键      | 具体变更/影响或执行回执                                    | 管理动作走原有授权；preview 无业务写入，必要任务记录可持久化 |
| `data.correct`   | targetRef、expectedVersion、correction、scope                          | correction receipt 与受影响对象                            | 用户纠错不能直接升级系统指令或权限                           |
| `data.evidence`  | evidenceRef、分页范围                                                  | 精确来源内容、计算记录或不可用状态                         | 重新校验所有来源约束                                         |
| `data.operation` | operationRef、action=status/cancel/resume                              | 当前状态、真实效果、下一步                                 | status 只读；cancel/resume 为控制操作，授权合同分别描述      |
| `data.build`     | action=prepare/freeze/verify/export、collection/buildRef、选定导出目标 | manifest、校验结果或资产引用                               | verify 只读；其余有写效果，分别按 action 授权                |

工具 schema 不包含 accountId、installationId、原始 DB 连接串或任意 shell。带多个 action 的工具必须使用 discriminated union，并由宿主可识别的操作合同区分权限/副作用；若现有运行时无法分 action 表达，则拆成独立工具，不能统一标记为只读。

`data.query` 默认只读已发布数据面；遇到未索引资料可通过获准临时读取/解析回答并标记覆盖率，持久建索引必须通过 store 或既有获准接入规则执行，不偷偷扩大 Retrieve 写权限。

查询一致性默认 `latest-available`：使用当前可用表示并返回各来源版本和过期状态；`fresh` 要求适配器确认当前版本且表示匹配，否则返回 `STALE_DATA` 或等待已有刷新操作；`pinned` 使用指定精确版本，版本不可回读则失败。`latest-available` 也不能使用已经无权访问的数据。

## 5. 查询与证据合同

规划器输出类型化节点：resolve、read、search、filter、join、aggregate、traverse、apply-method、verify、synthesize。节点引用依赖输出和获准资源；运行前校验 DAG、算子、资源范围及预算。模型只能选择算子和参数，不能提交任意代码、任意 SQL 连接或调用通用工具目录。

执行器记录：queryPlanVersion、nodeId（局部序号，不是实体）、输入/输出引用、语义定义版本、截断、耗时、失败、模型尝试和成本。bounded replan 保留历史、复用仍有效结果、累计预算，不重新开启无限预算。

EvidenceBundle 至少包含：

| 字段            | 含义                                                                              |
| --------------- | --------------------------------------------------------------------------------- |
| answer / claims | 自然语言回答与单独结论；结论状态 supported、conditional、conflicted、insufficient |
| evidence        | Source VersionRef、locator、读取/抽取/计算引用、方法与权限依赖                    |
| relations       | supports、contradicts、derived_from；不得按同源副本数增加证据强度                 |
| calculations    | 输入表/列/行范围、过滤、Join 键与基数、公式、单位、时间/币种口径、精度/舍入和输出 |
| coverage        | 已查源、未查原因、解析覆盖、行数截断、过期状态、关系抽取限制                      |
| unresolved      | 缺失证据、歧义、冲突、待核对项及是否影响主要结论                                  |
| execution       | 插件/处理器/模型/语义 pins、operationRef、当前用量与未知用量状态                  |

文档 locator 使用页/块/字符范围与解析器版本；表使用表/列/稳定行键或该快照的行号；媒体使用时间段/帧及转换依据；图边保留断言来源。前端可以展示偏移，但不能将解析文本偏移冒充 PDF 原始字节偏移。

精确财务和计数使用确定性整数/十进制算子；币种换算需显式汇率来源及日期。Join 默认拒绝未确认的多对多放大；有意多对多必须记录规则与基数。事实与模型推断区分，不能仅凭邻接关系宣布因果。

## 6. 语义、质量与纠错

SemanticDefinition 包含字段类型、空值定义、唯一键、单位/量纲、时区、有效区间、聚合规则、实体匹配依据和版本。推断产生 candidate；用户或受信领域规则确认后才成为 confirmed。没有单位/映射时允许原样展示，影响计算时返回歧义。

QualityReport 至少包含文件/页/行覆盖、读取异常、类型失败、缺失值、重复、来源版本、截断与冲突。级别 informational、warning、blocking；阻断只影响需要该项保证的操作，不使整个资料集合不可读。

Correction 的适用范围必须是此资源版本、同资源后续兼容版本或明确集合/语义定义；默认此版本。变更保留旧值、依据和操作者，先生成新表示再切换 head。实体错误合并允许通过关联记录撤销，并重算受影响 Join 和图查询。

## 7. 持久任务状态机与恢复

```mermaid
stateDiagram-v2
    [*] --> queued
    queued --> running: claim + fence
    running --> waiting: 必要决策或依赖
    waiting --> queued: 条件满足且授权有效
    running --> reconciling: 副作用结果未知或失联
    reconciling --> queued: 已证实可安全重试
    reconciling --> succeeded: 确认全部提交
    reconciling --> partial: 确认部分提交
    reconciling --> failed: 确认未提交且不可继续
    queued --> cancelled
    waiting --> cancelling
    running --> cancelling
    cancelling --> cancelled: 已确认无未决效果
    cancelling --> partial: 已有提交且无未决效果
    cancelling --> reconciling: 仍有未知效果
    running --> succeeded
    running --> partial
    running --> failed
```

恢复不是把终态记录直接改成 running：失败/部分完成重试创建关联的新尝试记录，保留同一逻辑操作历史和剩余预算；每步使用稳定幂等键。未知效果先 lookupReceipt/核对远端，不能盲目再次提交。

操作租约带单调 fence；checkpoint 与 publish 用 CAS 拒绝旧 worker。fence 只有接收方也校验才阻止外部副作用；外部系统不支持 fence 时使用单写者、原系统幂等键或核对，不宣称 exactly-once。进程崩溃后以账本为准恢复，日志只用于诊断。

同一资源上的变更按 owner 版本串行化；多资源操作按稳定顺序获取插件协调权，但不持有数据库事务等待网络/模型。源数据已提交、插件事件未提交的窗口通过重放原 owner 回执或定期对账修复。

## 8. 多表示发布、同步与删除

构建新 generation 时旧 head 保持可读。各必需表示全部达到质量门槛后，在插件元数据事务中原子切换 head；可选表示失败记录 degraded。禁止发布清单说 Graph 已完成而图实体仍未持久化。跨进程索引就绪由实际读取探测验证。

去重依据包括 source revision、目标、操作参数、处理器/模型/语义版本；不能仅按内容哈希吞掉用户明确的新记录。对于分析投影，失败重试不重复导入；对原数据 append 只有显式幂等请求才去重。

变化输入按每源 cursor/sequence 去重和排序；没有顺序保证时以 owner 最新版本条件读取。扫描删除只有在完整、无截断、无权限收缩的扫描完成后确认；分页失败或权限拒绝不能当作全量删除信号。移动依据稳定外部 ID；仅路径型源将变化标为待解析，不能按内容相同跨权限自动合并。

删除分为：移出集合、解除接入、删除派生索引、删除插件知识记录、删除原始资源。只有最后一项通过原 owner 执行源删除；UI 和工具明确区分。删除事件写 tombstone，后续旧任务不得复活该资源。引用保护/保留策略仍由对应 owner 决定，失败返回明确状态。

授权撤销先拒绝读/用/发给模型，再安排物理清理。敏感变化无法由缓存版本证明时回源授权；授权服务不可用则 fail closed。派生结果访问根据保留的来源依赖求值，不能让一份可见报告泄露当前不可访问的明细。对外分享、去标识化或聚合例外须有明确策略，插件不自行推断。

## 9. 真正的构建冻结与导出

冻结流程：固定集合成员 → 取得每个来源的精确版本或获准快照 → 固定已发布表示与方法版本 → 写完整 manifest → retain 所引用资产 → 标记 frozen。源不能固定且不允许复制时，该源不能加入可复现构建；可另生成明确标注的引用清单，不能冒充同等级构建。

manifest 记录资源版本、内容摘要、表示、依赖闭包、解析器/模型/配置/语义版本、缺失项、授权依赖、导出级别；校验包括清单自身摘要、全部列举内容、包内非预期文件和引用完整性。冻结不封锁源日常编辑。

导出级别明确为仅清单、派生结果、含原文；每种逐资源校验。默认不含原文、秘密、审计敏感载荷或非选定 profile 文件。备份由数据库一致备份和对象引用闭包构成，不直接复制正在写入的 SQLite 文件。恢复先 staging 验证，再 CAS 发布；索引可重建，用户记录和结果不得靠重建假装恢复。

## 10. 稳定失败语义与成本边界

| 错误码                                         | 默认行为                                     |
| ---------------------------------------------- | -------------------------------------------- |
| ACCESS_DENIED / SOURCE_UNAVAILABLE             | 不扩大范围；按 owner 的存在性隐藏规则返回    |
| VERSION_CONFLICT / STALE_DATA                  | 保留原计划与当前版本提示；重新规划前重验授权 |
| UNSUPPORTED_FORMAT / PARTIAL_EXTRACTION        | 返回真实覆盖，不伪造全文解析                 |
| AMBIGUOUS_ENTITY / SEMANTIC_CONFLICT           | 需要明确映射或条件化结果，不静默选一个       |
| BUDGET_EXCEEDED / DEADLINE_EXCEEDED            | 停止新步骤，保留已完成结果和实际消耗         |
| EFFECT_UNKNOWN / USAGE_UNKNOWN                 | 进入核对状态；未知用量保留预占，不填零       |
| DEPENDENCY_UNAVAILABLE / INSTALLATION_DISABLED | 返回缺失能力；不借用另一安装或云端账号       |
| MIGRATION_FAILED / RELEASE_UNCONFIRMED         | 不切换生效指针或不报告卸载完成               |

每次 ModelPort 调用前校验资源可发送范围与剩余预算；包括 Agent 规划、改写、抽取、NL2SQL、验证和最终回答，embedding/OCR 独立计入。使用宿主 beforeDispatch/beforeInferenceDispatch、审计关联、结算/恢复等真实能力，不能把任意 HTTP 模型客户端称作已受治理。

首版建议的可配置上限用于验收而非性能承诺：单文件 20 MiB，批次 50 文件，单表 20,000 行/200 列；查询 20 节点、2 次重规划、12 次实际生成请求；入库 40 次实际生成请求；每账号 2 个交互数据操作、1 个后台写任务。超限返回实际已处理范围及分批入口，不能静默裁剪后报告完成。重试和恢复共用累计限额；磁盘/内存/时间硬预算由宿主分配并在安装健康信息中可见。
