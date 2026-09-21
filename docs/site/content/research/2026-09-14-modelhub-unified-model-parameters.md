# ModelHub 统一模型参数体系：主流模型调研与 Schema v2 设计

- 调研日期：2026-09-14
- 文档性质：研究与实施设计，不是现行代码事实或 ADR
- 调研范围：文本/多模态生成模型的思考模式、推理强度、推理预算、思考回传、速度与服务层级，以及它们与工具调用的兼容关系
- 资料原则：参数事实只采用模型厂商或云平台官方文档；模型能力会快速变化，生产配置必须绑定模型快照或可审计的配置修订

## 1. 结论先行

建议把 ModelHub 建成模型参数的唯一控制平面，但不要把所有差异压成几个固定字段。正确的统一方式是：

1. 平台维护稳定的**语义参数**，例如 `reasoning.mode`、`reasoning.effort`、`execution.speed`；应用只提交这些语义值。
2. 每个模型资产声明它实际支持的值、默认行为、约束和推理状态续传规则。
3. 每条协议能力声明如何把语义值编译到最终上游请求的 body、header 或 query。
4. 前端从同一份配置生成 Render Schema，网关从同一修订生成 Execution Schema。
5. 网关必须在**路由已确定、协议转换已完成之后**写入原生参数，并对最终原生请求再次校验。
6. 不支持的组合默认拒绝；只有 ModelHub 显式声明的等价映射或降级才能执行，并记录 requested/effective/native 三组值。
7. 思考状态续传是独立能力，不是一个参数。Kimi、GLM、Claude、Gemini 等模型在工具循环中可能要求原样保留 `reasoning_content`、thinking block/signature 或 thought signature；遗漏会直接造成 4xx 或上下文退化。

现有 `thinkingEffort = low|standard|high` 和 `speedPreference = fast|balanced|stable` 只能覆盖少量接口，而且混淆了不同语义。建议由通用的、带类型的参数定义替代；其中 `standard` 作为历史别名迁移到业界更通用的 `medium`。

## 2. 为什么不能只做 `thinking + effort + speed`

截至本次调研，主流模型已经出现以下彼此独立的控制面：

| 语义 | 典型问题 | 不能混在一起的原因 |
| --- | --- | --- |
| 思考模式 | 不思考、强制思考、自适应思考、使用模型默认值 | `auto/default/adaptive` 的含义不同；有些模型永远不能关闭 |
| 推理强度 | low、medium、high、xhigh、max | 是软引导，不一定是 Token 上限；各模型支持的档位子集不同 |
| 推理预算 | 允许思考多少 Token | 是硬数值或近似上限；部分新模型已弃用预算而改用 effort |
| 思考展示 | 不展示、返回摘要、返回供应商定义的推理字段 | 是否展示不等于是否思考，也不等于是否计费 |
| 输出上限 | 最终输出和思考合计的硬上限 | Gemini、Claude、Kimi 等都可能把思考 Token 算进输出上限 |
| 同模型速度 | standard、fast、ultrafast | 通常价格更高但不改变模型能力；可能需要 beta header |
| 服务层级 | auto、standard、priority、flex | 影响排队、容量、价格或 SLA，不等于降低思考量 |
| 模型变体 | standard model、highspeed model | 是不同模型/路由资产，不应通过任意改写 `model` 参数实现 |
| 推理状态续传 | reasoning item、签名、thinking block、reasoning_content | 决定多步工具调用能否继续，不能靠前端展示字段代替 |
| 工具兼容性 | auto/none/required/named 与思考模式是否兼容 | 某些组合会稳定返回 400，重试没有意义 |

因此，ModelHub 应统一“语义和配置机制”，而不是假设所有供应商拥有相同字段和行为。

## 3. 主流模型与官方参数事实

### 3.1 对比矩阵

下表只记录本设计相关的接口事实，不尝试罗列模型全部能力。

| 厂商与当前代表家族 | 思考开关/模式 | effort 或预算 | 速度/服务层级 | 工具与状态注意事项 |
| --- | --- | --- | --- | --- |
| OpenAI GPT-5.6、GPT-5.4/Pro | 通常以 `reasoning.effort=none` 表示不推理，具体默认值按模型不同 | Responses：`reasoning.effort`；Chat：`reasoning_effort`。当前梯度可覆盖 `none/low/medium/high/xhigh/max`，但 Pro 等型号只支持子集 | `service_tier` 支持 auto/default/flex/fast(priority)/ultrafast 的模型相关子集 | Responses 的 reasoning items 可用于多轮/无状态延续；参数支持必须按具体模型而非厂商推断[^1][^2][^3] |
| Anthropic Claude 5、4.8、4.7、4.6、4.5 | 新模型用 `thinking.type=adaptive`；部分模型默认开启或不可关闭；老模型用 enabled/disabled | 新模型 `output_config.effort=low..max`；老模型使用 `thinking.budget_tokens`，且 4.7+ 对手工预算返回 400 | `service_tier=auto|standard_only`；部分 Opus 通过 beta header + `speed=fast` 提升同模型输出速度 | 手工 extended thinking 与 forced tool choice 不兼容；工具循环中 thinking blocks/signature 必须原样回传[^4][^5][^6][^7] |
| Google Gemini 3.5/3.1、2.5 | Gemini 3 以 thinking level 控制；Gemini 2.5 的 0 可关闭、-1 表示动态思考，但 2.5 Pro 不可关闭 | 3.x：`generationConfig.thinkingConfig.thinkingLevel`；2.5：`thinkingBudget` | 模型/消费能力可有 Batch、Flex、Priority；不是统一的 GenerateContent 单一“速度档位” | `includeThoughts` 返回思考摘要；Gemini 3 function calling 必须原样回传 thought signature，否则 4xx[^8][^9][^10] |
| xAI Grok 4.6、4.5、4.3 | 4.6/4.5 推理不可关闭；4.3 可用 none | Responses：`reasoning.effort`；4.6 支持 low/medium/high/xhigh，模型子集不同 | Chat/Responses 可使用 `service_tier=priority` | 可选返回加密 reasoning 供后续延续；presence/frequency penalty 和 stop 在部分推理模型上不支持[^11] |
| 阿里云百炼 Qwen 3.8/3.7/3.5 | Chat 常见顶层 `enable_thinking`；Responses 新接口推荐 `reasoning.effort`；纯 Thinking 型号不可关闭 | `thinking_budget` 或 Responses `reasoning.effort`；Qwen 3.8 只原生支持部分档位，其余档位会映射 | 主要由模型型号/部署与平台服务决定 | `enable_thinking` 是非 OpenAI 标准扩展；工具选择能力随模型和协议变化，不能只按 Qwen 家族推断[^12][^13] |
| DeepSeek V4 | `thinking.type=enabled|disabled`；默认行为按协议/平台配置 | OpenAI 兼容接口可用顶层 `reasoning_effort`，Responses 用 `reasoning.effort`；支持值和映射按协议不同 | 多由部署平台或模型版本决定 | 思考 + 工具时需保留 `reasoning_content`；官方集成说明还指出部分接口不接受 `tool_choice`[^14][^15] |
| 智谱 GLM-5.2/5.1/5 | `thinking.type=enabled|disabled`；不同版本的 enabled 可能是动态判断或强制思考 | 5.2+ 支持顶层 `reasoning_effort`，公开枚举虽为七档，但 low/medium、xhigh 等会映射到实际档位 | 多由平台或模型版本决定 | 支持交错思考；工具循环中必须显式保留并回传 `reasoning_content`，`clear_thinking` 又控制历史保留行为[^16][^17] |
| Moonshot Kimi K3、K2.7 Code、K2.6 | K3 始终推理且不支持 `thinking`；K2.6 用 `thinking.type=enabled|disabled`；K2.7 Code 始终开启 | K3 顶层 `reasoning_effort=low|high|max`；K2.6 无相同 effort 梯度 | 主要由模型型号/平台决定 | `thinking.keep` 控制历史思考；单次工具循环必须回传 `reasoning_content`；K2.6 的 temperature 不可修改[^18] |
| 字节火山方舟 Doubao Seed | 常见 `thinking.type=enabled|disabled|auto`，但具体型号只支持子集 | 新型号可能提供 effort，必须按该型号的正式 API 定义登记，不能从家族名推断 | 多由接入点、部署或模型型号决定 | 官方模型页已经展示 Responses 中的 `thinking` 配置；能力应以具体 endpoint/model 为粒度[^19] |
| MiniMax M2.7/M2.5 | 当前 M2.x 属于推理模型，公开 Chat API 没有通用思考开关 | 公开 Chat API 主要返回 `reasoning_content`，没有通用 effort 参数 | 通过独立 `-highspeed` 模型 ID 提供更快变体，而非请求内 speed 参数 | `tool_choice` 公开值为 auto/none；highspeed 必须建成独立模型资产或受控等价路由，不能任意改写 model[^20] |
| Mistral Small Latest、Medium 3.5 | 用 `reasoning_effort=none` 获得最少推理/不返回 thinking chunk | Chat 顶层 `reasoning_effort=none|minimal|low|medium|high|xhigh` | `service_tier=auto|standard_only` | 最新通用模型取代了旧的 always-reasoning Magistral 路线；参数仍需按模型支持声明[^21][^22] |
| 百度千帆聚合接口 | 同一个 OpenAI 兼容入口可能因承载 Qwen、DeepSeek、ERNIE 而分别使用 `enable_thinking` 或 `thinking` | 部分模型支持 `thinking_budget`，少量模型支持 `reasoning_effort` | 由千帆资源与模型配置决定 | 这是“协议相同、模型语义不同”的直接证据，配置粒度必须落到模型资产 + 路由协议[^23] |

### 3.2 调研得到的共同规律

1. **模式与强度已经分离。** Claude 明确区分 `thinking.type=adaptive` 与 `output_config.effort`；Kimi K3 则根本没有 thinking 开关。
2. **`none` 是供应商编码，不应成为平台里的第二个开关。** 平台可把 `reasoning.mode=disabled` 编译成 OpenAI/Mistral 的 effort none，避免出现“模式 enabled 但 effort none”的矛盾状态。
3. **`auto` 至少有三种含义。** 平台默认（省略字段）、模型自适应思考、服务容量自动选择完全不同。
4. **档位不是数学等价。** Qwen、GLM、DeepSeek 会把标准七档压缩到各自的少量真实档位。映射必须显示 effective value，不能把“接受该字符串”误报成“原生支持该强度”。
5. **预算正在从主流控制退居兼容层。** Gemini 2.5、Claude 4.5 仍需要预算；Gemini 3 和 Claude 新模型更推荐离散 effort/level。
6. **速度和优先级已分家。** Claude 同时存在 `speed=fast` 与 `service_tier`；OpenAI 的 Fast/Ultrafast 又编码在 `service_tier`；MiniMax 用模型变体表达速度。
7. **请求成功不证明请求语义被执行。** 一些服务会映射、忽略或回落到标准速度，必须解析响应中的实际 service tier/speed 和 usage。
8. **工具循环是高风险边界。** 推理字段的保存、签名、顺序和是否允许 forced tool choice 都可能是协议不变量，而不是普通 UI 配置。

## 4. 统一模型：Parameter Profile，而不是固定表单

### 4.1 单一事实来源与两个投影

ModelHub 保存一份 `ModelParameterProfile`，发布时生成同修订的两个投影：

```text
ModelHub ModelParameterProfile (source, revisioned)
        │
        ├── Render Schema ───────> 前端按能力渲染、校验、提交 canonical values
        │
        └── Execution Schema ────> Gateway 选路由后编译为 native body/header/query
```

Render Schema 不包含供应商密钥、内部 header 和敏感路由信息；Execution Schema 不包含 UI 文案。二者共享参数 ID、值域、默认语义和 revision，避免前端与网关各维护一套事实。

### 4.2 平台级稳定参数词汇

首期建议内建以下稳定 ID，但底层机制允许以后增加其他带类型参数：

| 参数 ID | 类型 | 推荐 canonical 值 | 说明 |
| --- | --- | --- | --- |
| `reasoning.mode` | enum | `default`, `disabled`, `enabled`, `adaptive` | `default` 表示不覆盖供应商/模型默认值；不等于 adaptive |
| `reasoning.effort` | ordered enum | `minimal`, `low`, `medium`, `high`, `xhigh`, `max` | 只表达启用思考后的软强度；历史 `standard` 归一为 `medium` |
| `reasoning.budgetTokens` | integer | 模型声明的 min/max/step | 兼容仍使用手工预算的接口，不把 -1/0 这种供应商哨兵暴露给应用 |
| `reasoning.report` | enum | `default`, `hidden`, `summary` | 控制供应商是否回传思考摘要；前端是否展示是另一项本地 UI 策略 |
| `execution.speed` | enum | `default`, `standard`, `fast`, `ultrafast` | 同一模型推理配置的速度，不表示减少思考 |
| `execution.serviceTier` | enum | `default`, `auto`, `standard`, `priority`, `flex` | 资源调度/容量层级；仅展示模型和租户真正可用的值 |
| `generation.maxOutputTokens` | integer | 模型声明范围 | 必须注明是否包含 reasoning tokens |
| `response.verbosity` | ordered enum | `low`, `medium`, `high` | 与 reasoning effort 正交；不是首期必做但应由同一机制承载 |

这里的 `default` 是平台保留值，编译语义永远是 `omit/remove managed target`。它解决“模型默认值不断变化”时平台不应擅自写死旧默认的问题。

### 4.3 不进入通用用户参数的内容

以下内容虽然和推理相关，但不应作为普通输入控件：

- reasoning signature、encrypted content、thought signature、`reasoning_content`：由 Host/Gateway 作为不透明状态保存和续传。
- `anthropic-beta` 等功能 header：由 Execution Schema 依赖自动产生，用户不能编辑。
- `tool_choice`、tools、messages、model、URL、Authorization：各自由现有请求、授权和路由边界管理，参数映射不得覆盖。
- 模型厂商推荐 temperature：属于独立生成参数；如果以后动态化，应以同样的 typed control 加入，而不是塞进 reasoning 配置。
- 跨整个 Agent 循环的任务预算：与单次模型请求的输出上限不同，应由 Harness/context-budget 等拥有，不能只映射一次上游请求。

## 5. 建议的 ModelHub Schema v2

下面是一个表达完整机制的示例。字段名可以在实现前按现有 Go/TypeScript 习惯调整，但语义边界应保留。

```json
{
  "schemaVersion": "model-parameter-profile.v2",
  "profileId": "qwen3.7-plus@sophnet",
  "revision": "sha256:...",
  "controls": [
    {
      "id": "reasoning.mode",
      "type": "enum",
      "default": "default",
      "options": [
        { "value": "default", "label": "模型默认" },
        { "value": "disabled", "label": "关闭" },
        { "value": "enabled", "label": "开启" }
      ],
      "ui": {
        "component": "segmented",
        "label": "思考模式",
        "order": 10,
        "advanced": false
      }
    },
    {
      "id": "reasoning.effort",
      "type": "ordered-enum",
      "default": "high",
      "options": [
        { "value": "low", "label": "低" },
        { "value": "high", "label": "高" },
        { "value": "max", "label": "最大" }
      ],
      "activeWhen": {
        "control": "reasoning.mode",
        "in": ["default", "enabled", "adaptive"]
      },
      "ui": {
        "component": "select",
        "label": "思考强度",
        "order": 20,
        "advanced": false
      }
    }
  ],
  "protocolBindings": [
    {
      "protocol": "openai.chat.completions",
      "control": "reasoning.mode",
      "cases": {
        "default": [{ "op": "remove", "target": { "location": "body", "path": ["enable_thinking"] } }],
        "disabled": [{ "op": "set", "target": { "location": "body", "path": ["enable_thinking"] }, "value": false }],
        "enabled": [{ "op": "set", "target": { "location": "body", "path": ["enable_thinking"] }, "value": true }]
      }
    },
    {
      "protocol": "openai.chat.completions",
      "control": "reasoning.effort",
      "cases": {
        "low": [{ "op": "set", "target": { "location": "body", "path": ["reasoning_effort"] }, "value": "low" }],
        "high": [{ "op": "set", "target": { "location": "body", "path": ["reasoning_effort"] }, "value": "high" }],
        "max": [{ "op": "set", "target": { "location": "body", "path": ["reasoning_effort"] }, "value": "max" }]
      }
    }
  ],
  "compatibilityRules": [
    {
      "id": "thinking-forced-tool-choice",
      "when": {
        "all": [
          { "request": "toolChoice", "in": ["required", "named"] },
          { "control": "reasoning.mode", "in": ["enabled", "adaptive"] }
        ]
      },
      "resolution": {
        "action": "override",
        "set": { "reasoning.mode": "disabled" },
        "reasonCode": "forced_tool_choice_requires_non_thinking"
      }
    }
  ],
  "continuation": {
    "strategy": "reasoning_content",
    "withinToolLoop": "required_exact",
    "acrossTurns": "omit",
    "responsePath": ["choices", 0, "message", "reasoning_content"],
    "requestPlacement": "assistant_message"
  }
}
```

### 5.1 Control 定义

通用 Control 至少需要：

- `id`：稳定语义 ID，不能是供应商字段名。
- `type`：`boolean | enum | ordered-enum | integer | number | string`；首期不开放自由 JSON。
- `default`：应用未选时的 canonical 值。
- `options` 或 `minimum/maximum/step`：有效值域。
- `activeWhen`：共享的执行语义；条件不成立时 Gateway 不得发射该 control 的 binding。
- `ui.visibleWhen/ui.enabledWhen`：只负责展示，并从相同条件生成，不能代替 Gateway 校验。
- `ui`：组件、文案、顺序、是否高级设置、帮助说明和风险提示。
- `scope`：`request | turn | conversation`，防止工具循环中途改变不允许改变的参数。
- `costHint/latencyHint/qualityHint`：用于 UI 提示，不用于网关决策。

渲染组件只允许平台登记的安全集合，例如 switch、segmented、select、slider、number-input。禁止把任意前端组件名、HTML、脚本或表达式保存在 ModelHub。

### 5.2 Binding 定义

Binding 的目标只能是结构化位置：

```json
{ "location": "body", "path": ["reasoning", "effort"] }
{ "location": "header", "name": "anthropic-beta", "merge": "token-set" }
{ "location": "query", "name": "api-version" }
```

允许的操作首期限制为：

- `set`：写入经过 schema 校验的常量或映射值。
- `remove`：删除由该 profile 管理的目标字段。
- `omit`：不对请求做任何写入。
- `ensure-token`：仅用于 ModelHub 允许名单中的 token-list header，支持 Claude Fast Mode 这类“body + beta header”组合；不是通用字符串拼接。

禁止脚本、模板执行、JSONPath 写入、任意字符串插值和完整请求重写。一个 canonical 值可以生成多个受控操作，例如 Claude Fast Mode 同时写 `speed=fast` 并确保 beta token 存在。

### 5.3 值映射与等价性

每个值必须区分三种支持状态：

- `native`：上游原生支持该语义和档位。
- `mapped`：上游接受其他值，ModelHub 声明了明确映射，例如 canonical `medium` -> native `high`。
- `unsupported`：无法保证该语义。

前端默认只展示 native 值。跨模型保存的工作区策略如果选中了 mapped 值，可以执行，但 UI 和调用追踪必须展示“请求 medium，实际 high”。unsupported 不得静默省略。

## 6. 前端渲染与提交合同

### 6.1 授权模型返回 Render Schema

授权模型列表中的每个选项应返回当前用户、租户、模型资产和可用路由共同计算出的有效配置：

```json
{
  "modelId": "...",
  "displayName": "Qwen 3.7 Plus",
  "parameterProfile": {
    "revision": "sha256:...",
    "controls": ["...render-safe controls..."],
    "defaults": {
      "reasoning.mode": "default",
      "reasoning.effort": "high"
    }
  }
}
```

这里返回的是所有当前可执行路由的安全交集，或带 route requirement 的可选并集。首期建议使用**交集**：只展示不依赖临时换路由也能兑现的参数，行为更可预测。

### 6.2 应用提交 canonical values

应用不得提交原生字段路径，只提交：

```json
{
  "modelParameterRevision": "sha256:...",
  "modelParameters": {
    "reasoning.mode": "enabled",
    "reasoning.effort": "high",
    "execution.speed": "default"
  }
}
```

建议在内部 `InferenceCommand` / Harness model request 上增加这个结构，并在网关入口消费后剥离。兼容 OpenAI 的公共 API 可继续接受其标准字段，但应先规范化为 canonical values；不能让应用把 ModelHub 的原生 binding 当作请求内容传入。

### 6.3 Revision 处理

- Profile 发布后不可原地修改，revision 使用内容寻址或等价的不可变版本。
- Gateway 至少保留当前版本与短期历史版本，保证已经开始的工具循环能按同一语义完成。
- 新请求带未知或过期 revision 时返回 `409 model_parameter_profile_stale`，前端刷新模型能力后让用户确认变化。
- 工具循环中固定 revision；不能在某次 tool result 后自动切换到新配置。
- 保存的 Agent/工作流既保存 canonical values，也保存当时 revision；升级时运行显式迁移/兼容检查。

## 7. 网关编译与路由顺序

正确顺序如下：

```text
鉴权并解析模型
  -> 加载并校验 profile revision
  -> 校验 canonical values 与组合约束
  -> 从参数语义派生 route requirements
  -> 过滤无法表达该语义的路由
  -> 选择最终 route / upstream protocol
  -> 将 ingress request 转换为 upstream native request
  -> 应用 ModelHub bindings 到 body/header/query
  -> 应用 continuation/state 规则
  -> 对最终原生请求做 protocol + model 校验
  -> 发送上游
  -> 解析 observed effort/speed/tier/usage 和推理状态
```

不能在协议转换前写原生字段，否则转换器可能丢弃它；也不能先随机选一条路由再发现该路由无法表达用户参数。

结合当前代码，最合适的单一编译点是 `ProviderBridge.transportRequest` 完成 `EncodeRequest` / `rewriteNativeRequest` / 跨协议转换之后、构造 `ProviderTransportRequest` 之前。ModelHub 配置应随授权路由进入 Gateway domain，而不是让网关运行时反向依赖管理页面或让 Harness 猜供应商。

### 7.1 路由能力判定

每条 route 的可执行能力是：

```text
model asset parameter profile
  ∩ protocol binding
  ∩ provider/endpoint feature availability
  ∩ tenant entitlement
```

只有交集能兑现用户选择。若请求指定 `execution.speed=fast`，网关只能选择声明了同语义 fast binding 的路由。它不能选普通路由后删除 speed，也不能自动换成另一个模型 ID。

MiniMax 的 `-highspeed` 是独立模型变体。首期把它作为独立资产展示；未来若要支持家族级自动切换，必须新增显式 `equivalentVariant` 关系、价格/能力校验和用户授权，仍不能允许 binding 直接写 `model`。

### 7.2 兼容规则

兼容规则使用受限 AST，条件只能读取：

- canonical controls；
- 已规范化的 `hasTools`、`toolChoice`、`stream`、输入模态；
- route protocol 和模型 profile 内的静态能力。

允许的 resolution：

- `reject`：默认策略，返回稳定错误码和可展示原因。
- `override`：仅在 ModelHub 显式配置、且替代语义经过验证时使用，例如特定 Qwen 路由在 forced tool choice 时关闭 thinking。
- `map`：档位映射，必须记录 effective value。
- `require-route`：要求路由具有某项 binding/feature。

不允许规则修改 model、messages、tools、tool_choice、stream、凭据、URL 或内部授权 header。对用户可见的降级不能仅写日志；响应元数据和调用追踪都要能看到。

### 7.3 错误与重试

- 参数不支持、组合冲突、revision 失效属于确定性错误，不应盲目重试同一路由。
- 只有另一条路由能编译出**相同 canonical 语义**时才允许切路由重试。
- 降低 effort、关闭 thinking、删除 forced tool choice 都属于语义变化，必须由已发布兼容规则授权，不能由通用重试器临时猜测。
- 上游返回“参数被忽略/回落”的事实时，记录 requested/effective/observed，不把 200 等同于完全兑现。

## 8. 推理状态续传模型

建议在 profile 中增加独立的 `continuation` 声明：

| 字段 | 建议值 | 作用 |
| --- | --- | --- |
| `strategy` | `none`, `reasoning_content`, `content_blocks`, `thought_signature`, `reasoning_items`, `encrypted_reasoning` | 指定原生状态形态 |
| `withinToolLoop` | `required_exact`, `optional`, `forbidden` | 工具结果回传时的强制要求 |
| `acrossTurns` | `preserve`, `last_turn`, `omit`, `provider_managed` | 普通多轮对话策略 |
| `modelSwitch` | `drop`, `reject`, `portable` | 换模型时如何处理供应商绑定状态 |
| `scopeLock` | `turn`, `conversation` | 哪个范围内不得切换 reasoning mode/profile revision |

实现上应保存完整原生 assistant 片段，而不是只保存前端展示的文本。推理文本可以不展示，但签名/opaque block 仍需保留。状态必须：

- 原样、按顺序、不可由模型输出之外的内容伪造；
- 与产生它的 provider/model/protocol/revision 绑定；
- 不跨不兼容模型搬运；
- 经过现有消息真实性、租户隔离、审计和保留策略；
- 在追踪中只记录元信息/摘要，敏感原始内容沿用受控 payload capture。

这部分应该由协议 codec/continuation handler 执行，ModelHub 只声明策略，不执行任意转换脚本。

## 9. 安全边界与发布校验

### 9.1 写入允许名单

ModelHub 发布器应按协议维护可写目标允许名单。至少禁止：

- body：`model`、`messages/input/contents`、`tools`、`tool_choice/toolConfig`、`stream`、文件内容和平台追踪字段；
- header：`authorization`、`cookie`、`host`、`content-length`、租户/用户身份、内部签名 header；
- query/path：认证参数、完整 URL、操作路径和模型路由选择。

允许名单中仍要做类型、范围、枚举和字段冲突校验。配置保存成功不代表可发布；发布必须为每个 protocol binding 编译出静态执行计划并运行合约样例。

### 9.2 配置发布门禁

建议至少校验：

1. control ID 唯一，依赖无环，默认值位于值域内；
2. UI 组件与 control type 匹配；
3. binding 目标在协议允许名单内；
4. 每个展示值在所有可用 route 上都有 native/mapped/reject 的明确结论；
5. 多个 binding 不会写入冲突值；
6. compatibility rules 无环、无未覆盖分支；
7. continuation 策略与 protocol codec 能力一致；
8. response observation 定义只读且不会影响计费/授权事实；
9. 示例请求能通过最终原生 schema；
10. revision 生成结果稳定，相同内容产生相同 revision。

## 10. 当前实现差距

当前实现已经有一个可复用的起点，但尚不是上述通用系统：

- `PreferenceControls` 只有 `thinkingEffort` 和 `speedPreference` 两个固定槽位。
- thinking canonical 值固定为 `low|standard|high`，speed 固定为 `fast|balanced|stable`。
- 允许的原生路径写在 Go switch 中；新增协议参数必须改代码。
- `WithPreferences` 已经选择在协议转换后写入，这是正确方向，也已有 forced tool choice fallback 的雏形。
- 前端输入组件和默认值仍重复硬编码固定档位；管理端没有通用参数配置器。
- 当前 Gateway route/domain 没有携带完整的 ModelHub execution profile，最近的请求绑定路径因此可能绕过已有 fallback。
- Harness model request 还没有 revisioned canonical model parameters 与 opaque reasoning continuation 的完整合同。

因此不建议继续给 `PreferenceControls` 添加更多固定字段。它应演进为通用 `ModelParameterProfile` 编译器，并让现有两个字段通过迁移适配进入新结构。

## 11. 分阶段实施建议

### 阶段 0：先修复当前确定性故障

- 恢复 qwen3.7-plus/SophNet 路由在 forced tool choice 下的已验证 fallback。
- 确保配置从 ModelHub/授权路由传到最终 ProviderBridge 编译点。
- 对该组合增加真实请求形状回归：thinking + `tool_choice=required/named` 必须按配置关闭思考或在发送前拒绝，不能到上游后重试三次。

### 阶段 1：Schema v2 与现有两类参数迁移

- 引入 revisioned profile、Render Schema、Execution Schema。
- 首批 control：`reasoning.mode`、`reasoning.effort`、`execution.speed`、`execution.serviceTier`。
- 历史 `standard -> medium`；历史 fast/balanced/stable 通过一次迁移映射到明确的 speed 或 service tier，不再保持歧义。
- 前端改为通用 renderer；旧字段只保留读取兼容，禁止新写入。

### 阶段 2：预算、思考展示与状态续传

- 增加 `reasoning.budgetTokens`、`reasoning.report`。
- 为 OpenAI Responses、Anthropic、Gemini、Kimi/GLM/DeepSeek 分别实现 typed continuation codec。
- 工具循环固定 profile revision 和 reasoning mode，保存原生状态块。

### 阶段 3：路由能力与观测闭环

- 参数语义进入 route eligibility；同语义路由才能故障转移。
- 解析 upstream 的实际 effort/speed/service tier、reasoning token usage 和回落信息。
- 管理端提供 profile 草稿、静态校验、样例编译 diff、发布/回滚和影响范围预览。

### 阶段 4：扩展为完整模型参数平台

- 用相同机制接入 verbosity、采样参数、结构化输出细项和模型特有但有业务价值的控制。
- 仍坚持稳定 canonical ID 优先；实在无法标准化的参数可用命名空间 ID，例如 `provider.anthropic.contextManagement`，但必须走同样的类型、UI、allowlist 和 revision 约束。

## 12. 验收标准

### 12.1 配置与前端

- 更换模型后，控件、选项、默认值和帮助文字完全来自该模型的 Render Schema。
- 不支持的参数不展示；mapped 参数明确展示有效档位。
- 前端提交中不存在 `reasoning_effort`、`enable_thinking` 等供应商字段名。
- profile 更新不会改变已经运行中的工具循环。

### 12.2 网关

- 同一组 canonical values 在 OpenAI Chat、Responses、Anthropic Messages、Gemini GenerateContent 上生成预期原生位置。
- binding 始终在协议转换后执行；body/header/query 都有结构保真测试。
- 禁止路径和 header 无法通过配置发布或运行时写入。
- unsupported/conflict 不会被重试器掩盖；等价路由切换不改变 canonical 语义。
- requested、effective、native、observed 四层信息可在调用追踪中核对。

### 12.3 工具与推理状态

- Kimi/GLM/DeepSeek 的 `reasoning_content`、Claude thinking block/signature、Gemini thought signature 能在工具循环中原样续传。
- 丢失、篡改、换模型或中途换 profile 时产生稳定、可解释的本地错误，而不是上游随机 400。
- forced tool choice 与 thinking 的每个模型组合都有配置驱动测试。
- 隐藏思考展示不会删除协议继续执行所需的 opaque state。

## 13. 最终建议

把“ModelHub 是超级配置”落实为以下边界最合理：

- ModelHub 决定**有什么参数、如何展示、什么值有效、如何映射、有哪些冲突和状态规则**。
- 应用决定**用户选择了哪些 canonical values**，不理解供应商协议。
- Gateway 决定**本次实际路由，并唯一负责把 canonical values 编译进原生请求**。
- Harness/协议 codec 保证**工具循环与推理状态的真实性和连续性**。
- Provider response 提供**实际兑现证据**，平台不能仅凭配置或 HTTP 200 宣称某个速度/强度已经生效。

这套模式能够覆盖当前主流模型已经出现的差异，同时避免每增加一家模型就在前端、应用、网关各增加一个厂商分支。

## 资料来源

[^1]: OpenAI, [Models](https://developers.openai.com/api/docs/models)；当前模型按型号列出 reasoning 档位。
[^2]: OpenAI, [Create a model response](https://developers.openai.com/api/reference/cli/resources/responses/methods/create)；`reasoning` 与 `service_tier` 请求结构。
[^3]: OpenAI, [GPT-5.4 Pro](https://developers.openai.com/api/docs/models/gpt-5.4-pro)；Pro 型号只支持部分 reasoning effort。
[^4]: Anthropic, [Thinking](https://platform.claude.com/docs/en/about-claude/models/extended-thinking-models)；adaptive/manual thinking、工具限制和 thinking block 续传。
[^5]: Anthropic, [Effort](https://platform.claude.com/docs/en/build-with-claude/effort)；`output_config.effort` 和模型档位差异。
[^6]: Anthropic, [Fast mode](https://platform.claude.com/docs/en/build-with-claude/fast-mode)；`speed=fast`、beta header 和实际 speed 回执。
[^7]: Anthropic, [Create a Message](https://platform.claude.com/docs/en/api/http/messages/create)；`service_tier=auto|standard_only`。
[^8]: Google, [Gemini thinking](https://ai.google.dev/gemini-api/docs/generate-content/thinking)；thinking level、budget、includeThoughts 和输出 Token 关系。
[^9]: Google, [What's new in Gemini 3.5](https://ai.google.dev/gemini-api/docs/generate-content/whats-new-gemini-3.5)；不同 3.x 型号的 thinking level 子集与 thought preservation。
[^10]: Google, [Thought signatures](https://ai.google.dev/gemini-api/docs/generate-content/thought-signatures)；function calling 中签名原样回传要求。
[^11]: xAI, [Reasoning](https://docs.x.ai/developers/model-capabilities/text/reasoning) 与 [Release notes](https://docs.x.ai/developers/release-notes)；Grok effort、不可关闭、加密 reasoning、不兼容参数与 Priority Processing。
[^12]: Alibaba Cloud Model Studio, [Use deep thinking models via API](https://help.aliyun.com/en/model-studio/deep-thinking)；`enable_thinking`、`thinking_budget` 与 thinking-only 模型。
[^13]: Alibaba Cloud Model Studio, [Responses API](https://help.aliyun.com/zh/model-studio/qwen-api-via-openai-responses)；七档标准入口和具体模型的实际档位映射。
[^14]: DeepSeek, [Thinking mode](https://api-docs.deepseek.com/guides/thinking_mode/)；不同兼容协议的 thinking/effort 形式。
[^15]: DeepSeek, [Tool calls](https://api-docs.deepseek.com/guides/tool_calls/) 与 [Oh My Pi integration](https://api-docs.deepseek.com/quick_start/agent_integrations/oh_my_pi/)；思考模型的工具调用、推理上下文与部分接口的 `tool_choice` 限制。
[^16]: Zhipu AI, [深度思考](https://docs.bigmodel.cn/cn/guide/capabilities/thinking)；GLM thinking 与 reasoning_effort。
[^17]: Zhipu AI, [思考模式](https://docs.bigmodel.cn/cn/guide/capabilities/thinking-mode)；交错思考和 `reasoning_content` 回传。
[^18]: Moonshot AI, [思考模型](https://platform.kimi.com/docs/guide/use-thinking-models)；K3/K2.x 的模式、effort、thinking.keep 与工具循环。
[^19]: Volcengine Ark, [模型与 Responses 调用示例](https://www.volcengine.com/docs/82379/1795150) 与 [多模态深度思考](https://www.volcengine.com/docs/6492/2165078?lang=zh)；具体模型 endpoint 的 thinking 请求形态及模式子集。
[^20]: MiniMax, [文本合成 API](https://platform.minimaxi.com/docs/api-reference/text-post) 与 [API 概览](https://platform.minimaxi.com/docs/api-reference/api-overview)；推理输出、tool_choice 和 highspeed 模型变体。
[^21]: Mistral AI, [Reasoning](https://docs.mistral.ai/studio/conversations/reasoning)；通用模型的 `reasoning_effort`。
[^22]: Mistral AI, [Chat API](https://docs.mistral.ai/api)；reasoning effort 与 service tier 枚举。
[^23]: Baidu AI Cloud Qianfan, [Deep Thinking](https://intl.cloud.baidu.com/en/doc/qianfan/s/Wm95lyynv-intl-en)；同一兼容接口承载不同模型时的参数差异。
