# KeeCo 决策插件接口与运行契约

日期：2026-10-19。状态：拟定 v2 契约，未实现。本文 TypeScript 是接口草案，不是现有 API 或可直接粘贴运行的实现。未声明的别名采用现有 JsonValue、JSON Schema、运行身份和日志引用类型，实施时统一复用，不能另建 ID 或权限体系。

配套：[架构边界](2026-10-19-decision-plugin-architecture.md)、[场景目录](2026-10-19-decision-plugin-catalog.md)、[实施计划](2026-10-19-decision-plugin-implementation.md)。

## 1. 标识、版本与可信上下文

`pointKey`、`adapterKey`、`providerKey` 是稳定协议键，不是实体 ID。decisionId、interactionId、runId 等实体 ID 由受信后端统一分配 UUID v7。摘要是完整性校验，不能充当授权证明。请求中的 actor、accountId、资源范围和运行所有权均由后端解析，前端及模型不得自报。

区分 `conversationId`（产品会话）、`runId`（执行任务）和 `runtimeSessionId`（Harness 日志实例）。v2 绑定以 Run 为语义所有者，Harness 日志为记录载体；实际映射在 P0 核对，不能为了迁移重新分配账号或业务实体 ID。

```ts
interface DecisionScope {
  readonly accountId: string;       // 受信主体，不由请求正文决定
  readonly conversationId?: string;
  readonly runId: string;
  readonly runtimeSessionId: string;
  readonly inputRevision: string;   // 含最新用户输入的运行修订
  readonly goalRevision?: string;
}

interface EvidenceRef {
  readonly owner: string;           // 领域端口键
  readonly resourceId: string;
  readonly revision: string;
  readonly locator?: string;        // 字段、页码、事件序号等，不是读取权限
  readonly digest?: string;
  readonly provenance:
    | 'user-statement' | 'tool-receipt' | 'rule-derived' | 'model-proposal';
}

interface DecisionSnapshot {
  readonly scope: DecisionScope;
  readonly boundary: string;        // 后端生成的稳定事件边界标记
  readonly facts: JsonValue;        // 经过证据适配器授权与校验
  readonly evidence: readonly EvidenceRef[];
  readonly omitted: { readonly count: number; readonly reason?: string };
  readonly resourceRevisions: Readonly<Record<string, string>>;
  readonly candidates: readonly { key: string; value: JsonValue }[];
}
```

事实字段须由领域 schema 明确来源和含义。模型提案可以引用为证据输入，但不得填入 `tool-receipt`，不能推导出“发送成功”“权限已授予”。裁剪、摘要、重排必须保留来源，不能将外部内容里的指令变成用户要求。

## 2. 决策点定义

```ts
interface DecisionPointSpec {
  readonly key: string;
  readonly version: string;          // 问题、策略或 schema 语义变化需升版
  readonly group: 'input' | 'context' | 'action' | 'quality' | 'learning' | 'collaboration';
  readonly inputSchema: JsonSchema;
  readonly outputSchema: JsonSchema;
  readonly resultKind: 'boolean' | 'choice' | 'ranking' | 'assessment';
  readonly adapter: { key: string; version: string };
  readonly trigger: {
    readonly event: string;
    readonly predicateKey: string;   // 已注册纯规则，不能上传可执行表达式
    readonly after: readonly string[];
    readonly requires: readonly string[];
    readonly exclusiveGroup?: string;
  };
  readonly allowedEffects: readonly ('context-view' | 'agent-advice' | 'human-question')[];
  readonly baselineKey: string;      // 已注册、已验证的无增强行为
  readonly failures: Readonly<Record<FailureClass, 'baseline' | 'unknown' | 'hold-operation'>>;
}

interface DecisionPolicyV2 {
  readonly revision: string;
  readonly mode: 'off' | 'shadow' | 'active';
  readonly provider: { key: string; version: string };
  readonly deadlineMs: number;
  readonly maxInputBytes: number;
  readonly maxCandidates: number;
  readonly maxAttempts: number;
  readonly maxContinuations: number;
  readonly budgetRef: string;       // Run 预算内的份额，不能自创更多总预算
  readonly calibrationVersion?: string;
}
```

`FailureClass` 闭合集合：`provider-unavailable / timeout / invalid-output / abstained / evidence-missing / cancelled / stale / permission-revoked / persistence-failed`。取消、过期、撤权不可映射成继续动作；持久失败不能用 baseline 掩盖必须持久的采用。schema 声明与 allowedEffects 也要经宿主准入校验。

点内 baseline 是“无此增强时的合法行为”，例如原排序、保持原文、结束本轮并保留未知验收。不是默认 `complete`，不是 `allow`，更不能包含新权限。强制审批不属于可关闭增强。

触发谓词只读取已有状态并决定 `skip / collect`，不调用模型。`skip` 不生成普通对话的决策实例；可计聚合指标，不向产品时间线写成功事件。

## 3. 提供者契约

```ts
interface DecisionProviderV2 {
  readonly key: string;
  readonly version: string;
  readonly kind: 'rule' | 'main-result' | 'model';
  readonly capabilities: readonly ('boolean' | 'choice' | 'ranking' | 'assessment')[];
  evaluate(input: {
    readonly request: DecisionRequestV2;
    readonly signal: AbortSignal;
  }): Promise<ProviderResult>;
}

interface DecisionRequestV2 {
  readonly protocolVersion: 2;
  readonly decisionId: string;
  readonly point: { key: string; version: string };
  readonly bindingRef: string;
  readonly snapshot: DecisionSnapshot;
  readonly requestDigest: string;
  readonly deadlineAt: string;
}

type DecisionValue =
  | { kind: 'boolean'; value: boolean }
  | { kind: 'choice'; candidateKey: string }
  | { kind: 'ranking'; orderedKeys: readonly string[]; unrankedKeys: readonly string[] }
  | { kind: 'assessment'; criteria: readonly {
      key: string; status: 'satisfied' | 'gap' | 'unknown'; evidence: readonly EvidenceRef[];
    }[] };

type ProviderResult =
  | { status: 'answered'; value: DecisionValue; evidence: readonly EvidenceRef[];
      rationale?: string; uncertainty?: DecisionUncertainty }
  | { status: 'abstained'; reason: string; missingEvidence: readonly string[] };
```

模型传输超时、不可用、输出非法由内核转换成独立失败记录，不要求提供者伪造回答。`main-result` 只引用已发生的主模型输出及其日志位置；没有可复用结果时返回弃权，不能暗中再发起调用。评估模型也不能直接产出 `waiting-user` 或生成交互实体。

`DecisionUncertainty` 复用现有 distribution/provider-confidence/self-reported 区分。未校准自报值只作提示，不允许以它直接越过授权或强制验收。回答可以没有概率，缺失不等于 100%。

输出校验要求：

- 所有候选、验收项和证据引用属于本次允许集合；拒绝未知、重复、越界 ID。
- ranking 的 orderedKeys 与 unrankedKeys 不重叠且并集覆盖候选，不能静默丢项；是否 top-k 由输入显式限定。
- assessment 的每个必须项有状态，缺证据标 unknown；不能由缺失字段推导通过。
- 证据被过滤或超过上限时记录遗漏；判定所需字段不完整则弃权。
- rationale 是说明文本，不是可执行命令、SQL 或下一步工具参数。
- 批处理部分失败按项保留未知，不把整个批次标为成功；每项可回溯所属请求、绑定和资源范围。

## 4. 领域适配器与执行端口

```ts
interface DecisionAdapter {
  readonly key: string;
  readonly version: string;
  eligible(event: TrustedDomainEvent): { kind: 'skip'; reason: string } | { kind: 'collect' };
  snapshot(event: TrustedDomainEvent, signal: AbortSignal): Promise<DecisionSnapshot>;
  propose(input: {
    readonly snapshot: DecisionSnapshot;
    readonly effective: EffectiveDecision;
  }): readonly EffectProposal[];      // 纯转换，不执行
}

type EffectProposal =
  | { kind: 'context-view'; selectedKeys: readonly string[]; archiveRefs: readonly EvidenceRef[] }
  | { kind: 'agent-advice'; reasonCode: string; evidence: readonly EvidenceRef[] }
  | { kind: 'human-question'; questionKey: string; candidateKeys: readonly string[];
      necessity: 'missing-intent' | 'missing-authorization' };

interface DecisionEffectOwner {
  validate(proposal: EffectProposal, scope: DecisionScope): Promise<
    { status: 'ready'; token: ApplyToken } | { status: 'rejected'; reason: string }>;
  commit(token: ApplyToken, signal: AbortSignal): Promise<ApplyReceipt>;
  reconcile(applicationId: string): Promise<ApplyReceipt | { status: 'unknown' }>;
}
```

`ApplyToken` 由受信执行者构造，仅用于内核内部，不对前端/模型开放。绑定 decisionId、proposal 摘要、当前 scope/资源版本、执行者版本、写者 fence 和截止时间。commit 必须在自己的协调边界再次检查 token 所绑定条件，不能把 validate 与 commit 的间隙当成已授权。

本期 EffectProposal 不包括任意 tool-call、文件写入、发信、删除、回滚或新的委派。这些由主模型/领域执行器提出，通过原权限流程执行。具体业务工具 `batch.classify` 将经验证的值作为自身结果返回，不需要泛化 EffectProposal 执行它。

记忆、技能、审批等领域也可作为结果消费者：原领域操作先取得判断结果，再按自身契约形成合法动作。此类结果消费必须登记采用回执；不能为接入目录而让通用 EffectProposal 获得“写任意领域”的能力。

`EffectiveDecision` 明确区分 providerResult、baselineResult、selectedSource、mode、failureReason。shadow 时实际采用只能来自 baseline；观测结果与采用结果分别记录。off 的基线若本身涉及普通业务动作，仍沿原领域执行流程，而非制造一条“模型已确认”的日志。

`ApplyReceipt` 记录 `applied / rejected / superseded / unknown`、applicationId、decisionId、执行者、权威领域事件引用、采用时间及新修订。applied 只证明该有限建议/控制事实被采用，不证明最终业务目标完成。

## 5. 注册与装配端口

拟扩展 `ctx.decision`，以下签名只表达职责；v1 的 registerPoint/registerProvider/evaluate/markApplied 不原地改语义。

```ts
interface DecisionRegistryV2 {
  registerPointV2(spec: DecisionPointSpec): Disposable;
  registerProviderV2(provider: DecisionProviderV2): Disposable;
  registerAdapter(adapter: DecisionAdapter): Disposable;
  registerBaseline(key: string, baseline: TrustedBaseline): Disposable;
  registerEffectOwner(key: string, owner: DecisionEffectOwner): Disposable;
  sealRun(input: TrustedRunComposition): Promise<DecisionRunBinding>;
  dispatch(event: TrustedDomainEvent, signal: AbortSignal): Promise<DecisionDispatchReceipt>;
}
```

注册端口仅交给受信宿主装配层。插件描述只声明需要的能力和贡献；运行时验证来源、版本、schema、依赖无环、fallback 安全及所有权，不接受任意事件代码。重复相同键+版本但内容摘要不同必须拒绝；显式废弃版本后仍保留旧日志解码能力。

Disposable 按 Cordis 所有权撤销注册与 admission。卸载取消在途推理；已落盘回答可保留，但未经新状态和撤销校验不得采用。已绑定版本的工件保留与卸载条件由插件平台协调，不靠删除 Map 来宣告升级完成。

## 6. 请求、结果与采用状态机

```mermaid
stateDiagram-v2
    [*] --> Registered: eligible + 已封存 + 请求落盘
    Registered --> Evaluating: 预算预留且允许调用
    Evaluating --> Answered: 输出与证据校验通过
    Evaluating --> Abstained
    Evaluating --> Failed
    Registered --> Cancelled
    Evaluating --> Cancelled
    Answered --> Observed: shadow
    Answered --> Ready: active + 状态重验
    Answered --> Superseded: 输入/资源/策略已变
    Ready --> Applied: 执行者提交并取得回执
    Ready --> Unknown: 已提交但回执未知
    Unknown --> Applied: reconcile 取得权威回执
    Unknown --> Superseded: 证明未执行且已过期
```

这是职责状态机，不要求同名数据库枚举。人工等待属于独立交互对象；“回答已保存”与“动作已采用”是不同状态。

幂等键由后端使用 `runId + point版本 + boundary + inputRevision + snapshotDigest` 派生；同一稳定边界请求内容冲突时拒绝，而不是新开一条绕过次数限制。重新推理须显式新 attempt，受绑定 maxAttempts 和总预算限制，并链接旧请求；不能重发未结算的旧推理冒充同一调用。

### 并发与崩溃恢复

1. 在短协调区完成绑定检查、预算预留和 requested 日志提交，取得写者 fence。
2. 释放写入锁后调用提供者；每个 Run 的并发量受限，相互独立的点可并行。
3. 回答后在协调区校验当前取消、修订、版本、deadline、输出和预算，提交 observed result；迟到结果可用于审计，不能再采用。
4. 纯视图/控制采用在可用的同一日志事务中提交；跨领域由执行者先持久化 application intent，使用幂等键执行，再写 receipt，内核引用 receipt 记录 applied。
5. intent 已存在但无回执时先 reconcile；不能依据模型结果重做外部写入。无法证明执行结果时保留 unknown。
6. 只有 requested 无结果的推理，恢复时标 inference-unknown；按该点基线处理，或显式新 attempt。已存在人工 pending 只读持久交互，不重新提问。

模型调用通常无法与本地数据库原子提交：预算预留到超时仍要考虑供应商已计费的可能性，不能自动退还为零。旧 lease 的晚到提交被 fence 拒绝。独立推理并行不改变领域写入的单写者规则。

后台工作在 Run 关闭前登记自己的有界工作项，关闭后只提交到相应反馈/领域所有者；没有合法写入身份时丢弃建议并记录原因，不用后台结果重新唤醒已关闭主循环。

## 7. 人工交互契约

仅当领域执行者确认缺用户意图或授权，才创建交互。主模型合理追问也使用相同交互通道；不要求先过一个“是否值得问”的独立模型。

交互内容：具体问题、必要原因、合法候选、允许的补充文本、关联产物/证据引用、decisionId（可选）、runId、输入修订、请求摘要、过期时间。交互实体由后端生成，账号与资源权限来自认证。

前端答复携带 interactionId、请求摘要、选项/明确允许的文本及非 UUID 请求幂等标记；后端检查归属、开放状态、当前输入、有效候选及资源权限。重复同一答复返回同一回执，不重复唤醒/执行；不同答案冲突返回 409。过期或撤销明确失效。自由文本作为新用户输入处理，不能直接填入工具参数。

答复持久化成功后才发唤醒；唤醒可重试，恢复者在同一运行协调边界消费。工具审批继续使用原审批服务；交互可以展示关联审批，但不能以普通问题答案代替强制工具审批令牌。

现有 human-decisions API 保持 v1 兼容。v2 泛化交互需独立版本适配，不能把旧 choice 字符串悄悄改成任意 JSON。原 completion=human 的账号设置迁移为“有明确交付时人工验收”的保守偏好，保留旧配置快照并展示迁移说明；取消普通问候确认不等于削弱工具审批。旧 recovery=human 仅在确有可选恢复动作时询问。

## 8. 管理与读取 API 草案

以下为拟议路由，均需权限与分页；不表示已实现。读取记录不能跨账号泄露其存在。

| 操作 | 拟议入口 | 输入/输出重点 |
| --- | --- | --- |
| 查看目录 | `GET /api/v1/decision-catalog` | 场景版本、责任者、可用性、缺失依赖、实验标志；无内部提示词/秘密 |
| 查看有效策略 | `GET /api/v1/runs/:runId/decision-policy` | 已封存版本、模式、限制来源及资源范围；不是只显示最新账号设置 |
| 修改账号偏好 | `PUT /api/v1/account/decision-policies` | revision CAS、声明式偏好、固定/跟随策略；响应生效范围和新 revision |
| 查看运行记录 | `GET /api/v1/runs/:runId/decisions?cursor=...` | 区分观测、采用、未知、等待；原文按引用另行鉴权 |
| 查看/回答交互 | 保持现有 human-decisions v1，另增受控 v2 适配 | 先兼容旧等待；v2 schema 不破坏旧答复客户端 |
| 提交纠正 | `POST /api/v1/runs/:runId/decisions/:decisionId/feedback` | human-correction/verification/weak-label 分开；不自动变成训练数据授权 |

API 不提供前端 `evaluate(anyState)`、`apply(anyAction)` 或注册任意点的接口。参数非法 400；缺认证 401；无访问权按既有隐藏资源策略返回 404；状态/版本冲突 409；依赖不可用 503。确定性拒绝原因与模型未知必须区分。

## 9. 持久协议和兼容

v2 事件必须显式带协议版本，新增字段不可改变 v1 choice/complete 的含义。建议新增独立的 v2 binding、requested、observed、application-intent、application-receipt 事件 schema；确切事件名在 P1 随日志注册表固定。投影保存兼容版本，unknown 新事件不得被旧恢复器解释为成功。

旧 `decision/applied` 的 evidenceSeq 保留原语义，不能重新标成验收证据。旧记录在界面可显示“旧版自动结束记录”，不回填虚构判断或删除历史。

旧 pending 使用旧绑定恢复；新默认停止边界在没有旧 pending 的新 Run 才采用 v2。若当前二进制不能读取某绑定版本，拒绝接管该运行并给出明确状态。回退部署前验证其 v2 解码能力；不允许旧二进制静默重播 v2 副作用。停用新策略比降级存储协议更安全。

## 10. 契约验收示例

| 输入/竞态 | 必须满足 |
| --- | --- |
| “你好”且无在途任务 | 不进入 delivery.verify/task.continue，不创建 DecisionRequest 或人工等待 |
| 用户要求先设计，模型给出方案 | 正常结束；不会因未写代码被判提前停止 |
| 用户要求执行，只有未兑现的下一步承诺 | 规则先检查当前授权、预算和证据；最多一个有效继续建议 |
| 排序返回未经授权的候选 | invalid-output，保持合法基线，不向用户泄露该候选 |
| 输出只有部分验收项 | 未回答项 unknown，不结算为验收通过 |
| 模型回答前用户改目标/取消 | 记录过期/取消，不执行旧建议、不重新开启任务 |
| 等待答复期间撤销工具权限 | 答复不能绕过撤权；原动作继续被阻止 |
| 应用提交后进程崩溃 | 重启先查 receipt；不再次发送、删除或回滚 |
| shadow 模型建议继续 | 只记录观测，主循环按 baseline；UI 无选择卡片 |
| 插件升级、账号设置变更 | 新 Run 采用新绑定；旧 Run 保持原绑定且继续接受当前撤销检查 |

## 11. 两个可实施的场景契约实例

| 字段 | context.results.select | task.continue |
| --- | --- | --- |
| 触发 | 已落盘长工具结果超过策略阈值；无保护性跳过条件 | 准备正常停止且仍有具体未兑现工作候选 |
| 必要证据 | 当前目标、已授权片段、保护片段集合、原文引用、资源修订 | 当前用户请求、最新限制、未完成项及相关回执、最后输出、预算和停止原因 |
| 排除 | 用户要求全文、无法回取原文、目标过期、输入不完整 | 普通聊天、仅讨论、取消、真实等待、无合法下一步、预算耗尽、其他检查已接管 |
| 输出 | 合法候选排序及未排序集合；保护片段由规则强制保留 | continue/end/unknown 的封闭分类，绑定具体缺口引用 |
| 提供者 | 首期规则基线；独立模型 shadow 后再 active | 首期规则和已有主模型提案；独立模型须通过反例评估 |
| 采用 | 只改变下一次模型请求的可见视图 | 一条有证据的 agent-advice，由唯一停止仲裁器决定是否追加下一步 |
| 失效 | 使用预算内的原视图或既有安全压缩基线，并保留回取入口 | 结束本轮，保留真实未完成/未知状态，不生成完成认证 |
| 复验 | 当前资源权限、修订、目标和模型上下文预算 | 最新输入、取消、当前权限、总次数预算及本边界是否已采用 |
| 断点 | 原文和请求已落盘，视图可重建，不重复调用模型 | 追加输入须有稳定幂等键；恢复检查原控制事件，不重复追加 |
| 用户展示 | 默认无；无法读取必要资料时按真实阻塞说明 | 默认无；只有领域确认缺少意图或授权才形成具体问题 |
