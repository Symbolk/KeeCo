# 模型能力与统一推理网关

本次范围为联网搜索的模型能力管理，以及向量、重排、图像和语音的同步 HTTP 接口。视频、媒体 SSE 和实时语音 WebSocket 后续接入。

## 三层职责

| 层次 | 负责内容 | 持久化位置 |
| --- | --- | --- |
| 平台模型资产 | 模型身份、类型、上下文、工具/推理/搜索能力及官方接口声明 | `model_specs.protocol_capabilities` |
| 租户或个人模型 | 绑定资产、原生搜索使用策略、各接口计价、授权 | `models.model_spec_id`、`web_search_enabled`、`inference_pricing` |
| 供应商渠道 | 实际 URL、凭据、模型调用 ID、原生路由、健康状态及执行证据 | 现有渠道与协议路由配置 |

同一资产被不同供应商提供时共用模型能力。渠道不可覆盖资产的搜索、工具、推理和偏好控制声明。媒体接口的 `nonStreaming` 也由资产决定。渠道故障不改变资产能力；是否能执行仍必须满足租户授权和已配置的渠道接口。

读取目录和授权模型时按资产 ID 批量读取当前声明，不依赖复制到各个租户的旧快照。资产更新在下一次解析生效；租户关闭搜索只影响自己的配置。缺失绑定资产返回错误，避免用推测值继续运行。

此前持久化适配器重新定义了一套不完整的能力字段，保存时会丢弃搜索及偏好控制。本次改为保存服务层已经验证过的完整 JSON 对象，新增能力无需再穿过一套容易遗漏的持久化字段清单。

## 联网搜索

| 原生接口 | 模型资产声明 | 请求参数 |
| --- | --- | --- |
| OpenAI Responses | `web_search` | `tools: [{type: "web_search"}]` |
| GLM Chat | `web_search_tool` | `tools: [{type: "web_search", web_search: {enable: true, search_result: true}}]` |
| 部分通义兼容 Chat | `enable_search` | `enable_search: true` |
| OpenAI 搜索 Chat | `web_search_options` | `web_search_options: {}` |
| Anthropic Messages | `web_search_20250305` | 原生版本化搜索工具 |
| Gemini GenerateContent | `google_search` | `tools: [{googleSearch: {}}]` |

官方文档确认 Qwen 3.7 Plus、DeepSeek V4 的 Responses 搜索接口；不能据此推断所有 Chat 接口都接受 `enable_search`。GLM 的搜索是 API 托管工具，并非模型权重自行联网。资料见 [通义联网搜索](https://help.aliyun.com/zh/model-studio/web-search/)、[DeepSeek Responses](https://api-docs.deepseek.com/guides/responses_api/)、[GLM 对话补全](https://docs.bigmodel.cn/api-reference/模型-api/对话补全)。

`webSearchEnabled` 允许模型使用声明的原生搜索，由模型决定是否调用。运行时保留原有函数工具，不重复注入同类搜索工具。租户关闭时，模型可见能力不再包含搜索，直接 API 携带原生搜索参数也会被拒绝；仅在文本中提到搜索或普通函数命名为 `web_search` 不会被误判。

资产新增搜索声明不改变日常对话的默认协议顺序。先按已配置路由选择接口，再编译该接口的能力；不能因为某个接口支持搜索，就把全部对话和函数调用迁过去。Qwen 的 Chat 路由与 Responses 搜索可同时存在，Responses 的一次搜索成功不证明它支持相同的流式强制函数调用。需要通过 Responses 使用搜索时，外部调用明确选择该端点；内建对话只有在其选中接口声明搜索时才注入。直接规划、外部编排器的动作规划及模型 Host 调用共用同一能力编译入口，并限制搜索请求走原生路由。

已声明能力、已发送搜索参数、已执行搜索是不同证据。只有供应商返回的工具调用及来源回执可以证明实际搜索。GLM 顶层 `web_search` 来源列表按真实回执解析。没有来源不得伪造引用、宣称完成检索或默默切换成其他搜索产品。平台级 `required` 强制搜索及无回执失败策略尚未交付；本次不把“允许自动搜索”标成“保证每轮搜索”。博查等独立搜索插件仍按其工具契约执行。

## 非语言接口

同一个注册表 `sharedkernel/inferenceapi` 定义协议 ID、路径、请求类型和响应类型。API 进程、独立网关及登录会话入口均挂载同一处理器。

| 类型 | 协议 ID | 相对路径 | 请求 / 响应 |
| --- | --- | --- | --- |
| 向量 | `openai.embeddings` | `/embeddings` | JSON / JSON，沿用现有 Token 结算 |
| 重排 | `cohere.rerank` | `/rerank` | JSON / JSON，解析 `meta.billed_units.search_units` |
| 生图 | `openai.images.generations` | `/images/generations` | JSON / JSON |
| 编辑图像 | `openai.images.edits` | `/images/edits` | multipart 或含 `images` 数组的 JSON / JSON |
| 图像变体 | `openai.images.variations` | `/images/variations` | multipart / JSON |
| 语音合成 | `openai.audio.speech` | `/audio/speech` | JSON / 音频二进制 |
| 语音识别 | `openai.audio.transcriptions` | `/audio/transcriptions` | multipart / 上游原生格式 |
| 音频翻译 | `openai.audio.translations` | `/audio/translations` | multipart / 上游原生格式 |

实例或网关令牌入口为 `/api/gateway/v1`，登录会话入口为 `/api/self/v1/gateway`。Cohere 未填写版本的 BaseURL 默认补 `/v2`；显式版本保留。各模型必须实际实现所选协议，不能把厂商的异步任务接口、私有语音协议或 Gemini 图像内容接口直接当作 OpenAI 图片/语音接口。

媒体请求只允许同协议原生路由，不能进入语言模型的跨协议转换。认证、模型授权、端点作用域、配额预留、供应商限流、路由选择、追踪和可靠结算共用现有网关流程。视频协议未注册；请求中的媒体 `stream:true` 或 `stream_format:sse` 在供应商调用前拒绝。

上传最多 64 MiB，租户限额更低时取更低值；最多 128 个 multipart 部分，普通字段最多 1 MiB。只重写模型控制字段并移除平台追踪字段，保留文件字节、文件头和重复图片字段。模型字段重复、缺少必要文件、无效数量等在入口失败。响应最多 128 MiB 或更低的供应商响应限额。供应商自身限额仍适用，例如 Whisper 的上传限制可能更低。

语音响应保留 Content-Type 和二进制字节。HTTP 200 中包含错误对象、空图片结果或错误响应类型会被识别为失败，不继续透传为成功。此类结果不触发自动重试。已有响应体捕获以原始字节保存，仍受现有追踪授权和保留策略管理。

## 计价和额度

每个媒体接口显式选择一个计费单位。不存在计价配置时调用前返回 `model_pricing_not_configured`，不能默认免费。币种沿用模型价格配置。

```json
{
  "openai.images.generations": {
    "unit": "image", "pricePerUnit": "0.02", "reserveTokens": 32000
  },
  "openai.audio.transcriptions": {
    "unit": "audio_second", "pricePerUnit": "0.001", "reserveQuantity": "600"
  }
}
```

以上价格仅为配置格式示例，不是任何供应商报价。单位包括成功请求次数、图片张数、输入 Unicode 字符数、音频秒数、重排搜索单位，或复用已有 Token 分段价格。未知最终数量的单位必须配置正数 `reserveQuantity`，用于预留费用；这不是上游工作量的硬上限，实际费用按回执结算。上游同时消耗 Token 时配置 `reserveTokens`，实际 Token 仍独立累计；不把文件大小、图片张数或音频秒数伪装成 Token。

音频优先采用 `usage.seconds` 中的计费时长，再采用原生 `duration`。缺失所选单位的回执时进入待结算；可靠投递、重算都保留 `metered_usage`，无法恢复计量的记录进入人工复核，不能重算为零。观察到的 0 与没有计量必须区分。按请求或输入字符计费不依赖不相关的 Token 分段配置。

## 配置与迁移

1. 在平台模型资产中声明有官方证据的能力与原生媒体接口。
2. 在租户或个人模型中绑定资产，设置搜索策略及媒体计价。
3. 给供应商填写真实调用 ID 和 BaseURL，为所需接口配置原生路由并授权用户。
4. 使用 MaaS API 示例执行一次确定的验收，检查响应、用量、费用、追踪和来源证据。

租户创建、列表编辑、详情分区编辑和个人模型共用 `ModelCatalogForm` 的搜索开关与资产驱动的媒体计价字段。字段不再由各页面可选插槽决定是否显示；只编辑价格时也读取表单中保留的资产 ID。列表保存和启停操作均保留已有搜索策略、媒体价格，创建时提交明确的租户搜索策略。

`0374` 新增资产能力和租户搜索策略，仅将旧租户配置中没有冲突的能力事实提升至资产，并声明已查证的 Qwen、DeepSeek 和 GLM 搜索接口。`0375` 扩展协议注册、数据库约束与完整路由矩阵，新增媒体计价和事件计量字段，并声明 OpenAI 官方图片/语音资产的已知同步接口。现有路由不改，新边默认拒绝，迁移不配置供应商凭据或猜测价格。

发布时先备齐新镜像，再协调暂停旧 API 与网关进程、在同一事务内执行这两项前向迁移，随后启动新 API、Gateway A/B 和前端。完整路由矩阵从 36 条扩展为 169 条，旧进程的矩阵校验与新数据不兼容，因此这次测试环境发布存在短暂的接口停机窗口，不能宣称滚动发布无中断。按本次用户要求不备份数据库。部署记录和实际外部联调结果另行记录，自动测试通过不能替代真实供应商可用性结论。

## 验证依据

自动回归覆盖跨供应商资产继承、能力变更、租户禁用隔离、持久化字段保留、原生搜索工具合并、媒体文件与二进制保真、计量和重算、调用次数及错误结算。迁移事务演练确认 36 个现有模型完整扩展为每模型 169 条边，原有路由未变，新增开放路由为 0。

2026-09-09 真实验收已取得 Qwen 3.7 Plus Responses 的 `web_search_call`、来源列表及 `usage.x_tools.web_search.count=1`；GLM 5.2 当前渠道无开放路由，未到达上游。更多结果及失败记录见 [发布验收记录](../testing/2026-09-09-model-inference-acceptance.md)。

接口依据：[OpenAI 图像](https://developers.openai.com/api/reference/resources/images)、[GPT Image 2](https://developers.openai.com/api/docs/models/gpt-image-2)、[语音合成](https://developers.openai.com/api/reference/resources/audio/subresources/speech/methods/create)、[语音识别](https://developers.openai.com/api/reference/resources/audio/subresources/transcriptions/methods/create)、[Cohere Rerank](https://docs.cohere.com/v2/reference/rerank)。
