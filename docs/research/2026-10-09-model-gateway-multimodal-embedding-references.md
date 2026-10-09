# 模型网关多模态与 Embedding：Codex / ZCode / DeepSeek Harness 源码对照

日期：2026-10-09。状态：源码研究快照。研究结论用于后续实现；实际已交付范围与限制见[实施验收记录](../reviews/2026-10-09-model-gateway-media-implementation.md)，本文不代替验收。

## 结论与研究范围

三个参考项目的共同机制是结构化内容、按模型与协议处理媒体、保留工具结果的媒体语义。KeeCo 可复用这一分工：统一治理层服务内部 agent 与外部 coding agent，内部消息采用中立内容块，外部请求保持原生协议；embedding 使用独立操作及客户端。

不能把“支持附件”“协议注册表有多模态字段”“SDK 有 embedding 类型”视为运行链已经具备对应能力。本文检查了源码及相关测试定义，没有运行这三个项目或调用真实供应商。

| 项目                                                                | 本地检出版本                               | 日期       | 本地目录                                              |
| ------------------------------------------------------------------- | ------------------------------------------ | ---------- | ----------------------------------------------------- |
| [Codex](https://github.com/openai/codex)                            | `57d57df60845f6f59e1c30c71210c8af5246b32d` | 2026-10-06 | `/Users/zhpeng/workspace/opensource/codex`            |
| [ZCode](https://github.com/zai-org/ZCode)                           | `29628c9acdb81b703bbd4080c207a0e7ce5e276e` | 2026-09-24 | `/Users/zhpeng/workspace/opensource/ZCode`            |
| [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) | `5badb15009ae1756c3afe0ae0cef1faafc290ccc` | 2026-10-03 | `/Users/zhpeng/workspace/opensource/deepseek-harness` |

三个检出在研究时均无本地改动；版本日期来自各自 HEAD，不声称为上游最新版本。在线核对官方仓库入口；具体机制以下述本地源码为准。

## 1. Codex：原生 Responses 内容贯穿用户输入和工具输出

- `UserInput` 区分文字、图片引用、本地图片、音频 URL、本地音频；转换时输出 `InputText`、`InputImage`、`InputAudio`，并保留图片 detail。图片引用区分 inline URL 与供应商 file ID。
- 请求保留结构化 `input`、`tools`、reasoning 等字段，使用流式 Responses。客户端另有按供应商能力启用的 WebSocket 传输，不等同于任意 Chat Completions 服务均能兼容。
- `view_image` 先检查当前模型的图片输入能力，工具结果以带 call ID 的结构化 `FunctionCallOutput` 返回图片。
- 文本预览是有损的展示投影；代码明确保留多模态内容作为送往模型的权威载荷。不能将日志摘要反用为模型输入。

证据：

- [用户输入](/Users/zhpeng/workspace/opensource/codex/codex-rs/protocol/src/user_input.rs:16)
- [内容块和图片引用](/Users/zhpeng/workspace/opensource/codex/codex-rs/protocol/src/models.rs:878)
- [输入转换](/Users/zhpeng/workspace/opensource/codex/codex-rs/protocol/src/models.rs:2015)
- [请求构建](/Users/zhpeng/workspace/opensource/codex/codex-rs/core/src/client.rs:996)
- [图片工具能力判断](/Users/zhpeng/workspace/opensource/codex/codex-rs/core/src/tools/handlers/view_image.rs:98)
- [图片工具结果](/Users/zhpeng/workspace/opensource/codex/codex-rs/core/src/tools/handlers/view_image.rs:237)
- [多模态工具输出与纯文本预览的边界](/Users/zhpeng/workspace/opensource/codex/codex-rs/protocol/src/models.rs:2096)

借鉴重点：外部 coding agent 入口必须保留原生内容与事件；内部 agent 的截图工具结果同样必须能进入下一轮推理。源码里的音频类型及序列化是支持证据的一部分，不能据此推断任意模型都接受音频，更不能扩展为通用视频能力已验收。

## 2. ZCode：中立消息、模型能力和供应商格式转换

- `ModelMessageContent` 支持字符串或内容块数组，包含 text、reasoning、image、video、file、resource_link；工具调用、工具结果关联独立保留。
- `Model` 暴露 `generateText` / `streamText`，请求先校验模型能力，再交给 executor。`inputFormat` 分别描述文字、图片、视频、音频和 PDF，输出配置单独描述。
- 供应商格式显式区分 Responses、Chat Completions、Anthropic Messages，再通过 AI SDK 执行。不能只按“OpenAI 类供应商”决定消息转换方式。
- 对 Chat 风格工具结果，保留工具结果及 call ID，再把媒体按顺序投影成后续 user 内容；Responses 不机械套用这种转换。视频工具结果因 SDK 类型限制也需要专门处理。
- 视频通过 `video/*` file part 进入 SDK，再由项目补丁转换为供应商的 video 内容。这是维护中的特定适配，不代表未经补丁的 SDK 或所有供应商都支持视频。
- 对部分不可发送媒体有显式占位提示；携带可操作坐标帧引用但图片不可投递时，结果整体错误化，避免模型依据未见画面执行动作。不同调用层的拒绝和降级策略需要分别阅读，不能概括为一律拒绝或一律降级。

证据：

- [中立内容块与消息](/Users/zhpeng/workspace/opensource/ZCode/apps/zcode-cli/packages/contracts/src/model/index.ts:342)
- [模型能力字段](/Users/zhpeng/workspace/opensource/ZCode/packages/shared/src/model-config.ts:51)
- [模型调用契约](/Users/zhpeng/workspace/opensource/ZCode/apps/zcode-cli/packages/contracts/src/model/model.ts:31)
- [请求能力校验](/Users/zhpeng/workspace/opensource/ZCode/apps/zcode-cli/packages/adapters/src/model/model.ts:155)
- [供应商实现选择](/Users/zhpeng/workspace/opensource/ZCode/apps/zcode-cli/packages/adapters/src/model/model-execution.ts:282)
- [工具媒体转换及消息顺序](/Users/zhpeng/workspace/opensource/ZCode/apps/zcode-cli/packages/adapters/src/model/transform.ts:57)
- [按协议区分工具结果投影](/Users/zhpeng/workspace/opensource/ZCode/apps/zcode-cli/packages/adapters/src/model/tool-result-media-projection.ts:26)
- [用户图片、视频和文件转换](/Users/zhpeng/workspace/opensource/ZCode/apps/zcode-cli/packages/adapters/src/model/transform.ts:412)
- [视频 SDK 补丁](/Users/zhpeng/workspace/opensource/ZCode/patches/@ai-sdk__openai-compatible@2.0.60.patch:1)

借鉴重点：采用中立内容契约、按协议编译和模型级能力检查；工具结果媒体要单独验收。配置中虽然有 `supportsAudio`，本次所读中立内容联合与转换路径未找到独立 audio block，不能只凭字段认定音频闭环完成。

## 3. DeepSeek Harness：附件所有权、请求投影与可回放的图片预算

- 二进制内容由附件服务持有；会话内容保存已持久化的附件引用与元数据。进入供应商请求时才生成具体图片版本与传输格式。
- `ImageBlock` 与 `FileBlock` 明确分开。此检出中通用 file 在请求组装时转换成名称、大小、可读路径等句柄文本，供工具读取；不原样作为供应商原生文档输入。
- 图片能力按具体模型判断，能力未知与明确不支持不同。上层对已知纯文本模型可投影图片占位提示，底层图片适配器仍检查能力与附件服务。
- DeepSeek 适配器支持 user 输入和 tool result 中的图片；序列化成 base64 图片或供应商 file ID。文件上传引用按端点和认证上下文隔离；上传解析失败时存在受预算限制的 inline 路径。
- 图片数量、像素和编码字节预算与文本 token 预算分开。超限适配器返回 `IMAGE_OFFLOAD_REQUIRED`；compaction 插件记录 `image/offload` 事件再重试，使后续投影与恢复一致，原始附件仍保留。
- `prepareCall` 固定一次调用的模型和适配器配置；供应商转换从该准备结果继续，避免查询能力与实际发送使用不同配置。

证据：

- [附件生命周期说明](/Users/zhpeng/workspace/opensource/deepseek-harness/docs/subsystems/attachment.md:5)
- [图片与通用文件契约](/Users/zhpeng/workspace/opensource/deepseek-harness/packages/llm/llm/src/types.ts:73)
- [能力与图片预算](/Users/zhpeng/workspace/opensource/deepseek-harness/packages/llm/llm/src/types.ts:329)
- [请求级文件和图片投影](/Users/zhpeng/workspace/opensource/deepseek-harness/packages/llm/llm/src/index.ts:1058)
- [图片版本和预算校验](/Users/zhpeng/workspace/opensource/deepseek-harness/packages/llm/llm-deepseek/src/images.ts:38)
- [图片与工具结果序列化](/Users/zhpeng/workspace/opensource/deepseek-harness/packages/llm/llm-deepseek/src/serialize.ts:64)
- [Files 与 inline 发送路径](/Users/zhpeng/workspace/opensource/deepseek-harness/packages/llm/llm-deepseek/src/adapter.ts:75)
- [上传引用的作用域](/Users/zhpeng/workspace/opensource/deepseek-harness/packages/llm/llm-deepseek/src/file-store.ts:48)
- [图片卸载事件与恢复](/Users/zhpeng/workspace/opensource/deepseek-harness/packages/compaction/compaction-image-offload/src/index.ts:25)

借鉴重点：附件归附件服务、请求投影归上下文与适配层、治理归网关。其附件后端的内容摘要标识不能照搬成 KeeCo 实体 ID：KeeCo 继续由受信后端生成 UUID v7，摘要只做完整性或去重依据。文件句柄能力也不能等同于模型原生 PDF、音频或视频理解。

## 4. Embedding 的参考边界

在上述检出版本的 Codex 核心/SDK、ZCode 运行时与适配器、DeepSeek Harness 核心及 LLM 包中，检索 `embeddings`、`text-embedding`、`EmbeddingModel`、`embedMany`、`/embeddings` 并检查调用契约，未发现可直接借用的统一向量生成客户端。部分 `embedding host/caller` 描述的是宿主嵌入运行；Exa neural search 也不等于本地 embedding 网关。

这是本次检索范围内的结论，不断言三个项目所有插件或未来版本都不存在相关功能。它们适合参考多模态 agent 调用结构，不能作为 KeeCo 已具备 embedding 的依据。

[OpenAI 官方 Embeddings API](https://developers.openai.com/api/reference/resources/embeddings/methods/create) 使用独立的 `POST /v1/embeddings`；请求包含 model、input，以及模型支持时的 dimensions、encoding_format；结果返回按 index 对应的向量和输入用量。此处只用它核对接口形态，具体模型限额和可选参数应由供应商能力决定。

## 5. KeeCo 建议架构

```mermaid
flowchart TD
  A[内部常规 agent / coding agent] --> B[中立内容块与附件引用]
  X[外部 Codex / Claude Code / 其他客户端] --> N[原生协议入口]
  R[检索 / 知识库 / 索引工具] --> E[Embedding 调用端口]
  N --> G[统一授权、能力解析、路由、配额]
  B --> G
  E --> G
  G --> L[语言模型协议适配器]
  G --> P[原生请求与事件转发]
  G --> V[Embedding 适配器]
  F[附件服务：持久化、授权、校验] --> L
  L --> U[供应商]
  P --> U
  V --> U
  G -.-> T[共享追踪与按操作计量]
```

以下均为待实施的决策提案。

### ADR-1：共享治理，保留不同请求契约

决策：抽取按 operation、model、principal、required capabilities 解析的共同治理能力。内部 `ModelClient.generate`、外部原生请求及 `EmbeddingClient.embed` 使用同一授权、路由绑定、凭据、配额和计量基础。

理由：现有 `resolveModelRoute` 只挑选语言协议，不能直接承担 embedding。共用治理不要求所有请求被压成聊天 transcript，也不要求外部 coding agent 进入 KeeCo 内部执行循环。

代价与边界：需要多个请求/响应契约，但避免同一凭据与授权出现多套实现。多模态、reasoning、工具历史的原生请求优先同协议转发；跨协议只开放有明确语义映射与测试的组合。原生转发也必须鉴权、计量、处理取消，并在重试时重新核验授权。网关不擅自裁剪外部客户端会话。

### ADR-2：结构化内容是模型输入事实，附件引用是持久化事实

决策：扩展 `agent-protocol` 的消息及工具结果内容；普通文本提供受控兼容读取。会话持有附件实体 ID、内容摘要及必要元数据，适配器按实际支持的协议编译为图片、文档、音频或视频内容。

理由：只改 API 请求类型不能修复 Harness 桥接、ContextPack、历史回放和供应商转换中的纯文本假设。预览文本、文档提取文本与原生媒体应明确区分。

代价与边界：持久化、摘要、预算和恢复契约需版本化迁移；不能直接重写历史数据。派生图片版本及卸载决定进入可验证的上下文证据；发送前重新检查资源授权。二进制和临时签名 URL 不写普通追踪。需要读取远程资源时由受控附件入口负责；供应商 file ID / response ID 保持外部标识及来源绑定，不能当作 KeeCo 实体 ID或跨供应商直接复用。

### ADR-3：能力属于具体模型路由及操作

决策：分别描述 operation、input modalities、output modalities、tool-result modalities、streaming、tools、媒体限制；最终能力由模型声明、协议适配器实现与授权策略共同约束。未知能力不能展示为已支持。

理由：协议支持 image 不代表某个模型支持 image；图片输入也不代表图像生成。`supportsAudio` 配置字段存在不代表实际转换器实现完成。

代价与边界：需要逐协议能力测试。对当前任务不可缺少的媒体，不允许自动变成占位符后继续声称完成理解；可选历史图片的卸载由上下文策略记录。PDF 原生发送、PDF 文本提取与文件工具读取应显示为不同处理方式。音频、视频逐条接通和验收，不以图片支持替代。

### ADR-4：Embedding 独立调用，仅向 embedding 模型开放

决策：新增独立 embedding 端口、目录/路由操作支持和适配器；对外 `/embeddings` 与内部检索、索引调用共用实现。保留输入数组与返回 index 对应关系，校验实际维度、编码、批量限制、有限数值和输入用量。dimensions 仅对支持该参数的模型开放。

理由：embedding 没有对话轮次、tool calls、文本流事件或补全重试语义，不能塞进语言 `generate` 再伪装成文本结果。普通 agent 和 coding agent 的索引/检索工具都可能使用它，但其主对话模型无需具备 embedding 能力。

代价与边界：向量索引必须绑定 embedding 模型/版本、维度和预处理规范；切换模型不自动复用旧向量或跨向量空间 fallback。需要迁移时构建新索引并切换引用，不原地破坏历史索引。限流与用量按 embedding 操作计算，不伪造 completion tokens。首个适配器可支持文本 embedding，媒体 embedding 仅在有真实模型和协议实现时单独开放。

## 6. 映射到 KeeCo 当前缺口

| 位置                                                   | 当前缺口                                       | 建议修改方向                           |
| ------------------------------------------------------ | ---------------------------------------------- | -------------------------------------- |
| `packages/agent-protocol/src/messages.ts`              | content 为字符串                               | 中立内容块、工具结果媒体、兼容旧记录   |
| `packages/execution-plane/src/harness/models.ts`       | `joinText` 拒绝 image/file                     | 保留可发送块；与明确文件投影策略衔接   |
| `packages/model-adapters/src/providers/transcript.ts`  | 以文本输入转换为主                             | 按角色、内容种类、协议编译并验证       |
| `apps/api/src/gateway.ts`、`self-gateway.ts`           | 内容字符串化、工具丢失、关闭流；原生入口未接通 | 接入受治理的原生协议执行与事件转发     |
| `packages/model-gateway/src/resolver.ts`、`schemas.ts` | 语言协议专用路由选择与校验                     | 按操作解析，embedding 专门路由         |
| `packages/model-adapters/src/providers/native.ts`      | 原生请求准备函数尚未接到生产发送链             | 补治理绑定、HTTP/SSE、取消、错误与计量 |
| `packages/model-gateway/src/metering.ts`、`tracing.ts` | 现有语言调用包装需扩展                         | 按操作及供应商实际 usage 记录          |

本轮前置核查已执行 4 个相关 KeeCo 测试文件共 67 项，并用内存 Fastify 注入复现图片字符串化、三个原生入口 503、embedding 路由拒绝，以及内部图片/文件块拒绝。这些是现状证据，不是本建议的功能验收。全量构建当时因另一个文件操作模块的类型错误未通过；本轮未修改业务实现、服务配置或共享数据库。

## 7. 实施顺序与验收要求

按用户补充要求，实施顺序调整为以下三阶段；不能把第一阶段缩成图片支持，再将模型已有的原生音频、视频、文件能力推迟到附件理解阶段。具体拆分见[实施设计](/Users/zhpeng/workspace/projects/code/company/KeeCo/docs/plans/2026-10-09-model-gateway-media-embedding-document-design.md)。

1. **模型网关多模态**：确立 operation/能力契约和共用治理边界，贯通内部结构化消息、工具媒体、历史回放，以及外部 Chat / Responses / Messages / Gemini 的原生请求与事件。按已接入模型的真实能力覆盖文字、图片、音频、视频、文件输入和输出，包括所需专用端点与 JSON、multipart、二进制、SSE 传输。支持原生发送的附件先直通，不以文本提取成功作为前置条件；此处不要求完成文档语义解析。WebSocket、上传和供应商状态引用按客户端实际需要单独验收。
2. **Embedding**：接通目录、路由、独立适配器、对外接口及内部调用，仅 embedding 模型开放 embedding 操作，主对话模型不承担或被替换为 embedding 模型。
3. **附件理解**：复用 KeeCo Document / Office 的附件授权、不可变版本、格式检查与提取能力，完善原生输入、结构提取、页面视觉与 OCR 的选择、局部读取和来源引用。解析是增强能力，不能成为模型原生媒体输入的瓶颈。

第一阶段的完成标准是已接入模型的能力矩阵逐项得到端到端证据，而非注册表增加字段或占位错误更明确。未知能力与明确不支持应分开；同协议原生请求不因中立消息类型尚未枚举新字段而丢字段。模型本身不支持、明确的授权限制和资源预算应分别说明，不能掩盖为网关已经完整支持。

| 验收场景                                 | 必须证明的结果                                             |
| ---------------------------------------- | ---------------------------------------------------------- |
| 无企业的个人用户发图提问                 | 图片实际进入上游请求；不只验证上传或界面显示               |
| 常规 agent / coding agent 调用截图工具   | call ID、媒体与说明顺序正确，下一轮仍收到图片              |
| Codex Responses / Messages / Chat 客户端 | 原生字段、工具事件、流式增量、取消和错误语义不丢失         |
| PDF / 音频 / 视频                        | 验证对应供应商载荷；文本提取不冒充原生媒体理解             |
| 图片预算超限与恢复                       | 决策可回放，原附件仍可访问，不伪造输入 token 用量          |
| 批量 embedding、维度和编码               | 结果逐项对应；不支持的参数本地明确拒绝                     |
| 两类 agent 的检索工具                    | 共用 embedding 端口及治理，不绕过网关直连供应商            |
| 模型停用、资源撤权、凭据轮换             | 在发出请求前执行现有治理要求；多阶段上传/发送也受约束      |
| 加入企业、企业资源访问、退出企业         | 个人配置不被覆盖；企业资源约束持续生效；个人账号与资源保留 |

数据库与浏览器验收按仓库约定使用独立测试库临时 schema、附件目录和 cookie，完成后清理。当前研究不需要部署外部参考项目，也不恢复 `tl-memory` 或 OpenViking 旧桥接。
