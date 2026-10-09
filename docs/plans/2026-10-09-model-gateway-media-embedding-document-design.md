# 模型网关多模态、Embedding 与 Document 附件理解实施设计

日期：2026-10-09。状态：三条主链路已实施，完成本地 mock 与隔离 API 验收；供应商实测和剩余协议扩展未完成。本文落实用户指定顺序，替代此前研究中“先图片，embedding 后再补其他原生媒体”的顺序。

**目标：已接入模型原生支持的能力能经 KeeCo 网关完整调用，供常规 agent 与 coding agent 共用；随后补齐独立 embedding 操作，再通过 Document 提升附件理解。**

参考依据：[Codex / ZCode / DeepSeek Harness 源码对照](/Users/zhpeng/workspace/projects/code/company/KeeCo/docs/research/2026-10-09-model-gateway-multimodal-embedding-references.md)。以下保留目标设计与任务拆分；实际文件、测试、覆盖范围和剩余差距以[实施验收记录](../reviews/2026-10-09-model-gateway-media-implementation.md)为准，不能把设计目标当成已验收事实。

## 1. 三阶段边界

| 阶段              | 负责的能力                                                                    | 完成条件                                                                    |
| ----------------- | ----------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| 1. 模型网关多模态 | 内容块、原生协议、专用媒体操作、流式事件、输出、工具媒体、历史回放和共同治理  | 已接入模型的能力逐项通过网关到达上游并正确返回；两类 agent 都可调用         |
| 2. Embedding      | 专用模型、调用契约、路由、向量返回、输入计量                                  | 内部检索/索引与外部 `/embeddings` 共用治理，普通对话模型无需 embedding 能力 |
| 3. 附件理解       | 复用 Document / Office 的授权、版本与解析；选择原生文件、结构、页面图像或 OCR | 文档内容可按任务读取并引用来源；扫描件、表格和长文档有明确处理路径          |

第一阶段必须包括原生文件传输和直接媒体附件输入。第三阶段增强文档解析与选择策略，不能成为前两阶段的前置依赖。图片上传成功、日志显示文件名、声明 `supportsAudio` 都不构成功能验收。

```mermaid
flowchart TD
  N[外部 coding agent / 原生 API 客户端] --> G[共同治理：身份、模型与操作、授权、路由、配额]
  A[内部常规 agent / coding agent] --> C[结构化消息与工具结果]
  C --> G
  I[检索与索引调用方] --> E[独立 Embedding 请求]
  E --> G
  G --> P[原生协议执行：保留原字段与事件]
  G --> T[按目标协议编译中立内容]
  G --> V[Embedding 适配器]
  P --> U[模型供应商]
  T --> U
  V --> U
  R[已授权附件与固定版本] --> D[Document / Office：结构、范围、页面视觉]
  R --> C
  D --> C
  G -.-> O[按操作追踪与实际用量]
```

## 2. 当前证据与需要保留的边界

| 当前实现                                                     | 证据与影响                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 网关把消息内容字符串化，丢弃工具并关闭流                     | [gateway.ts](/Users/zhpeng/workspace/projects/code/company/KeeCo/apps/api/src/gateway.ts)、[self-gateway.ts](/Users/zhpeng/workspace/projects/code/company/KeeCo/apps/api/src/self-gateway.ts)：原生客户端的图片和工具循环无法完整通过                                                                                                                                                                                     |
| 内部消息 content 为字符串，Harness 的文本拼接拒绝 image/file | [messages.ts](/Users/zhpeng/workspace/projects/code/company/KeeCo/packages/agent-protocol/src/messages.ts)、[models.ts](/Users/zhpeng/workspace/projects/code/company/KeeCo/packages/execution-plane/src/harness/models.ts)：只改 API 入口不能修复内部 agent                                                                                                                                                               |
| 原生调用准备与能力目录已有基础，未接入完整生产执行链         | [native.ts](/Users/zhpeng/workspace/projects/code/company/KeeCo/packages/model-adapters/src/providers/native.ts)、[catalog.ts](/Users/zhpeng/workspace/projects/code/company/KeeCo/packages/model-adapters/src/providers/catalog.ts)：需要实际发送与治理集成                                                                                                                                                               |
| 媒体检查存在错误归类                                         | [modalities.ts](/Users/zhpeng/workspace/projects/code/company/KeeCo/packages/model-adapters/src/providers/modalities.ts)：`input_file`、任意 Gemini `inlineData` / `fileData` 被计为 image；应依目标协议位置、内容类型和 MIME 判定                                                                                                                                                                                         |
| 路由类型与 resolver 仍限语言协议                             | [catalog/types.ts](/Users/zhpeng/workspace/projects/code/company/KeeCo/packages/model-gateway/src/catalog/types.ts)、[schemas.ts](/Users/zhpeng/workspace/projects/code/company/KeeCo/packages/model-gateway/src/schemas.ts)、[resolver.ts](/Users/zhpeng/workspace/projects/code/company/KeeCo/packages/model-gateway/src/resolver.ts)：专用媒体和 embedding 操作需要操作级路由                                           |
| Document 已有用户范围内的附件读取、不可变内容与版本证据      | [document-attachments.ts](/Users/zhpeng/workspace/projects/code/company/KeeCo/packages/execution-plane/src/document-attachments.ts:54)、[version-reader.ts](/Users/zhpeng/workspace/projects/code/company/KeeCo/packages/document/src/version-reader.ts)：复用身份和版本，不新建一套附件事实                                                                                                                               |
| Office 已复用既有引擎提取 PDF、DOCX、XLSX、PPTX 文本         | [plugin.ts](/Users/zhpeng/workspace/projects/code/company/KeeCo/packages/office/src/plugin.ts:80)、[attachment-text.ts](/Users/zhpeng/workspace/projects/code/company/KeeCo/packages/office/src/attachment-text.ts)：可复用引擎，但纯文本投影会丢失部分结构与视觉信息                                                                                                                                                      |
| 会话对非文本附件统一要求文本提取成功，部分提取也会拒绝       | [session-run-port.ts](/Users/zhpeng/workspace/projects/code/company/KeeCo/packages/execution-plane/src/session-run-port.ts:734)：支持原生输入的模型也会受此限制；第一阶段就应解除这个硬依赖                                                                                                                                                                                                                                |
| 现有 render 不等于通用页面图像服务                           | [pdf-format.ts](/Users/zhpeng/workspace/projects/code/company/KeeCo/packages/office/src/pdf-format.ts:331) 返回 PDF 原字节；[docx-format.ts](/Users/zhpeng/workspace/projects/code/company/KeeCo/packages/office/src/docx-format.ts:2250) 和 [xlsx-format.ts](/Users/zhpeng/workspace/projects/code/company/KeeCo/packages/office/src/xlsx-format.ts:2353) 返回检查元数据；PPTX 有 SVG 与覆盖度报告。栅格化和 OCR 仍需补齐 |

## 3. 阶段一：模型网关多模态

### 3.1 两种调用契约，共同治理

外部原生请求进入同协议执行链：保留载荷、工具定义、工具结果、reasoning、媒体、扩展参数、错误和事件；只改写已约定的路由字段，例如对外模型别名映射到上游模型名。不能先转成 KeeCo 文本对话，再拼回供应商请求。

内部 agent 使用中立结构化内容：文字、图片、音频、视频和文件；保留内容顺序、MIME、来源引用和必要的 detail、时间区间等元数据。工具结果也允许媒体，并绑定原工具 call ID。按供应商协议编译；Chat、Responses、Messages、Gemini 的工具媒体位置和语义分别实现，不能机械套用一种格式。

所有入口共用身份解析、模型授权、操作路由、凭据、限流、预算、取消和计量。原生请求不是绕过治理的反向代理。外部调用者继续拥有自己的 agent 循环；内部 agent 继续由 KeeCo Harness 执行。

### 3.2 能力矩阵与原生扩展

模型和路由按以下维度描述能力，并记录来源及验证状态：

- operation：对话生成、图像生成/编辑、语音合成/识别等实际已接入操作；embedding 在下一阶段开放。
- 输入、输出、工具结果的 modalities 分开记录，分别描述 MIME、编码、引用形式、尺寸/时长/数量限制。
- 协议及传输：JSON、multipart、二进制响应、SSE；WebSocket 在真实调用方需要时单独接通和验收，不能宣称 SSE 等于 WebSocket 兼容。
- 工具、reasoning、流式事件、供应商文件引用和会话状态依赖独立记录。

区分“支持”“明确不支持”“未知”。模型能力、协议适配能力与资源策略分别记录，避免用最终交集掩盖网关缺失。发布模型时暴露差距；该模型支持而网关尚未接通的项目仍是第一阶段未完成事项。

同协议原生执行保留未知扩展字段；在已授权且配置完成的操作路由上，不因中立联合类型未枚举新字段而剥离它。未知能力不自动展示为已验证。跨协议转换仅开放有明确映射及测试的组合，缺失必要语义时给出明确错误，不静默转文本或返回成功占位符。

检查器只检查协议定义的媒体位置与 MIME，不递归把工具参数里恰好出现的 `image`、`type` 等业务字段当成输入媒体。

### 3.3 原生媒体与输出闭环

接通已声明和已配置操作的实际发送能力，包括 Chat / Responses / Messages / Gemini，及模型所需图片、音频等专用端点。请求体、multipart 文件、二进制响应和 SSE 使用各自适合的传输；不能全部限定为 JSON。

上游生成的图片、音频及文件结果必须可返回。外部接口保持协议约定；内部结果保留结构化媒体或持久化引用，同时提供可选文本预览。二进制不强塞进 `content: string`，预览不作为下一轮的权威输入。

上传、发送和回收供应商文件引用需要固定 provider、端点、凭据上下文及文件生命周期。`file_id` / `previous_response_id` 等标识不能跨供应商自动 fallback；上传到发送之间再次检查撤权。非幂等的上传或生成不盲目重试。

原生流应保留事件顺序、终止标记、工具参数增量和 usage；支持背压、客户端断开、上游取消及已开始响应后的错误。不能先缓冲完整结果再伪装流式响应。不得向客户端透出供应商密钥或不应转发的响应头。

### 3.4 内部消息、会话与附件直通

升级消息、工具结果、上下文组装、持久化、压缩与回放的契约。旧字符串记录兼容读取；新媒体保存受信宿主管理的附件 ID、内容摘要与不可变版本，发送时才物化传输形式。保留现有 reasoning、工具调用和缓存用量改动。

第一阶段将会话入口的“所有非文本附件都必须提取文本”改成：已授权附件若能由选定模型原生接收，直接构造相应媒体/文件内容块。保留原有文本提取路径供已有调用使用。附件上传状态、原始字节可读状态和解析状态分开；解析失败不再否决可原生发送的附件。

当前必要图片不能被压缩策略变成文件名或占位符后继续执行截图操作。历史媒体的卸载、重新读取、版本及预算决定需要可回放。模型不支持某种媒体时明确解释能力差距，不声称已理解。

### 3.5 第一阶段验收门槛

每个已接入模型建立“模型 × 操作 × 协议 × 模态 × 输入/输出/工具结果 × 流式”的适用矩阵；不适用项有上游能力依据，适用项有实际请求及响应证据。

至少覆盖：文字加图片、音频、视频、原生文档；模型支持的媒体输出；工具截图进入下一轮；同轮多个工具结果的顺序；跨轮回放；JSON/multipart/二进制/SSE；未知原生扩展字段；取消、预算超限、撤权、凭据轮换与供应商引用失效。两类内部 agent 和外部 coding 客户端分别验证。

供应商 mock 验证协议契约；真实供应商验证实际模型能力。未完成后者时注明“协议契约通过、真实模型待验证”，不能写成完整端到端验收。

## 4. 阶段二：Embedding

新增独立 `EmbeddingClient.embed` 和 `EmbeddingRequest` / `EmbeddingResponse`，与语言生成端口共享治理。输入是模型支持的单项或批量输入，输出是按 index 对应的向量和实际输入用量；不经过聊天消息、tool calls、completion 结果或 token 流。

模型目录、路由类型和 API 校验均开放 embedding 操作，且仅允许具有 embedding 能力的模型选择该操作。主对话模型选择器排除仅 embedding 模型；常规 agent 与 coding agent 的检索工具可绑定独立 embedding 模型，无需替换主对话模型。个人用户可独立配置，加入企业不覆盖个人绑定。

外部 `/embeddings` 和内部客户端统一实现。保持单项/批量、输入顺序及返回 index；校验返回项数量、index 唯一性、向量有限数值、实际维度与编码。`dimensions`、token ID 输入、base64 等仅在对应模型/协议支持时启用；不能无条件把文本协议当成多模态 embedding。

用量记录输入 tokens 和供应商提供的计费信息，不伪造 completion tokens、媒体 token 换算或未知价格。跨模型 fallback 不得悄然改变向量空间。

检索/索引调用方固定 embedding 模型与可用版本标识、维度、预处理规范和距离度量。切换绑定需要重建或显式迁移索引，不将新向量混入旧空间。网关提供向量，Document 附件理解本身不强制先建向量索引；新记忆端口不恢复 `tl-memory` 依赖。

验收包括：仅 embedding 模型可调用、普通对话仍选择原模型、批量顺序、维度与编码、错误返回与取消、限流计量、个人授权和企业资源约束；两类 agent 调用同一受治理端口。

## 5. 阶段三：以 Document 为基础的附件理解

### 5.1 复用的能力与新增契约

复用 `DocumentHostAttachments` 的授权和字节读取、Document 的固定版本证据、Office 格式检查与 bounded worker。解析结果在现有格式引擎检查数据上建立结构化投影，不另建一套 PDF / Office 解析器。

新增附件理解结果契约，至少包含：权威 artifact/document ID、版本/内容摘要、解析器及版本、已处理范围、剩余范围、结构节点、来源定位、派生媒体引用和完整度。来源定位按文档格式区分 PDF 页/区域、DOCX 块、XLSX 表/单元格范围、PPTX 幻灯片/元素；不把不稳定的渲染页码当作 DOCX 唯一身份。

派生结果实体由后端 `newEntityId()` 分配 UUID v7；摘要用于缓存键与校验，不充当实体 ID。已有 `parsed_<digest>` 兼容读取需保留，后续写入不能复制这个历史 ID 方案。缓存命中不绕过原附件的当前授权。

### 5.2 按任务选择材料

| 材料与任务                                      | 默认处理路径                                               | 必须保留的证据                                |
| ----------------------------------------------- | ---------------------------------------------------------- | --------------------------------------------- |
| 图片、音频、视频的原生理解                      | 直接调用第一阶段的媒体输入                                 | 原始引用、MIME、版本、必要时间范围            |
| 模型可原生接收的 PDF/文件，任务适合整体理解     | 原生文件，可辅以结构定位                                   | 文件版本；原生发送和本地提取分别标记          |
| Word 内容与表格、Excel 数据/公式、PPT 文本/备注 | Document / Office 结构检查及范围读取                       | 块、单元格、公式/计算状态、幻灯片等来源       |
| 扫描 PDF、版式、图表和页面视觉问题              | 原生文件视觉能力，或按需栅格化后送视觉模型；OCR 按需要补充 | 页面/区域、渲染覆盖、OCR 置信或失败、派生关系 |
| 超长文件与大表格                                | 先目录/结构，再按页、区域、块或表格范围读取                | 已读与未读范围，不能将局部结果声称为全文      |

原生输入和结构提取可以组合；不能仅由扩展名决定“全部提取文本”。文件导入校验需结合 MIME、字节和现有格式引擎识别。解析失败、渲染不完整和模型不支持分别表达，不用一条“附件不可用”吞并原因。

实施后已增加 PDF 页面栅格化端口，并以真实 PDF worker 输出 PNG 验证；尚无独立 OCR 引擎，也未实现 DOCX/PPTX 全页视觉渲染。不能把 PDF 图片可生成推断为真实供应商扫描件识别已验收。已有 PPTX SVG 的未覆盖视觉项仍须传播给调用方。

### 5.3 工具与交互

常规 agent 与 coding agent 共用查看附件结构、读取范围和读取页面视觉的工具结果契约，通过第一阶段的模型内容链进入下一轮。界面展示文件及来源位置、处理状态和必要失败原因；实现细节不堆入用户流程。

附件理解默认读取，不隐含获得修改文档权限。写入继续使用 Document 已有提案、版本校验与授权。退出企业或撤销资源授权后，原附件、解析缓存和派生媒体均不能绕过资源本身的限制。

## 6. 按依赖顺序的实施任务

每项先建立能暴露当前缺口的断言，再完成实现与对应回归；以下新测试文件在实施时创建。单纯修改文档不运行数据库或浏览器验收。

| 顺序                            | 文件范围（新增以“新增”标注）                                                                                                                                                                                                                                            | 首个失败断言与交付                                                                                        |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| 1. 操作与能力契约               | `packages/model-gateway/src/{catalog/types,schemas,resolver}.ts`；`packages/model-adapters/src/providers/{types,catalog,modalities,plan}.ts`；新增 `tests/model-operation-capabilities.test.ts`                                                                         | 原生文档不能误判 image，Gemini 按 MIME 分类，专用操作可选到正确路由，工具参数中的业务字段不误触发媒体校验 |
| 2. 共同治理执行边界             | `packages/execution-plane/src/model-governance.ts`；`packages/model-gateway/src/{dispatch,metering,tracing}.ts`；新增 `tests/model-operation-governance.test.ts`                                                                                                        | 原生、语言、后续 embedding 共用身份/撤权/限流；一次调用及取消的用量不重复，未知用量不伪造                 |
| 3. 原生传输                     | `packages/model-adapters/src/providers/{native,http,sse}.ts`；新增 `tests/model-native-transport.test.ts`                                                                                                                                                               | 本地 HTTP mock 收到原内容、工具和未知扩展；multipart 文件字节与 MIME 一致；二进制/SSE 不丢失；断连会取消  |
| 4. 两类 API 网关接入            | `apps/api/src/{gateway,self-gateway,app}.ts`；`tests/api-gateway-key-surface.test.ts`；新增 `tests/api-gateway-multimodal.test.ts`                                                                                                                                      | 两入口均保留媒体、tools、stream 和工具结果；已配置原生入口实际调用上游，移除固定 503 占位行为             |
| 5. 中立媒体消息与历史           | `packages/agent-protocol/src/messages.ts`；`packages/model-adapters/src/providers/{transcript,openai-chat,openai-responses,anthropic,gemini}.ts`；`packages/execution-plane/src/harness/models.ts`；上下文与持久化调用方；新增 `tests/model-multimodal-history.test.ts` | 文字/媒体顺序、工具 call ID、多轮回放和输出媒体保持一致；旧字符串历史兼容，预算处理不静默删必要图片       |
| 6. 附件直接输入与专用媒体操作   | `packages/execution-plane/src/session-run-port.ts`；`apps/api/src/agent-attachments.ts`；模型目录/选择 UI 的现有调用方；新增 `tests/session-native-media.test.ts`                                                                                                       | 对已支持的原生附件，即使文本提取失败也可发送；非文本输出可消费；目录暴露已验证操作及真实缺口              |
| 7. 第一阶段整体验收             | 扩展 `tests/model-protocol-surface.test.ts`、`tests/v43-v50-model-provider-local-http.test.ts`；新增隔离验收入口 `scripts/acceptance/model-gateway-media.ts`                                                                                                            | 两类 agent、外部原生客户端及各模态矩阵逐项有证据；用独立测试库临时 schema、附件目录和 cookie，退出清理    |
| 8. Embedding 端口与适配器       | 新增 `packages/agent-protocol/src/embeddings.ts`、`packages/model-adapters/src/providers/embeddings.ts`、`packages/model-gateway/src/embedding-dispatch.ts`；对应包入口；新增 `tests/model-embeddings.test.ts`                                                          | 批量 index、数值、维度、编码通过校验；专用类型不进入 language generate                                    |
| 9. Embedding 接线与验收         | 目录/路由/共同治理；两类网关；现有检索与索引端口调用方；新增 `tests/api-gateway-embeddings.test.ts`                                                                                                                                                                     | 仅 embedding 模型可调、两类 agent 共用端口、主对话选择不受影响；向量空间变化不能静默复用                  |
| 10. Document 理解契约与结构投影 | `packages/document/src/{types,version-reader}.ts`；`packages/office/src/{plugin,attachment-text}.ts`；新增 `packages/office/src/attachment-understanding.ts`、`tests/office/attachment-understanding.test.ts`                                                           | 结构及来源不扁平化丢失；部分范围准确表达；新派生实体 UUID v7，缓存与权限/版本绑定                         |
| 11. 页面视觉与按需读取          | 既有 Office 格式引擎、worker 及新页面渲染/OCR 端口；附件读取工具；新增 `tests/office/attachment-visual-reading.test.ts`                                                                                                                                                 | 扫描页、图表、混合文档产生实际可读视觉；渲染缺项与 OCR 失败可追踪，预算内读取                             |
| 12. 会话策略与完整体验          | `session-run-port.ts`、`session-document-context.ts`、附件 API/界面；新增 `tests/session-attachment-understanding.test.ts`；新增隔离验收入口 `scripts/acceptance/attachment-understanding.ts`                                                                           | 原生/结构/视觉组合正确；能定位来源、读取余下范围；先无企业个人闭环，再企业授权与退出行为                  |

阶段门槛依次为 7、9、12。实现期间如果新增已接入模型支持的原生模态，在能力矩阵中明确补项，不能通过修改展示声明掩盖缺口。数据迁移采用新结构写入、旧结构兼容读取，保留历史 ID、引用、会话与解密能力。

## 7. 设计阶段的验证记录与执行约束

下述内容记录实施前的状态。本次实施结果、测试库事件及本地服务恢复另见[实施验收记录](../reviews/2026-10-09-model-gateway-media-implementation.md)。

设计阶段仅完善文档，未修改业务代码、服务配置或启动/切换本地服务。工作区同时存在其他改动，实施时需重新读取相关文件并在其基础上扩展，尤其是模型用量和 Harness 恢复逻辑。

已通过的安全内存验证命令：

```sh
node node_modules/vitest/vitest.mjs run tests/office/attachment-text.test.ts tests/document-authority.test.ts tests/session-attachment-authority.test.ts -t '^(?!.*PostgreSQL)'
```

结果：3 个文件通过，18 项通过，10 个 PostgreSQL 分支跳过。覆盖真实 DOCX 解析、解析缓存绑定、附件所有权、不可变版本和部分提取状态；这不是新增功能验收。

首次未过滤运行触发旧 `document-authority.test.ts` 的 PostgreSQL 分支。该入口使用 `.local/test-database.yaml` 固定 schema，未符合临时 schema 要求；10 项在 `0204_community_model_asset_reference.sql` 的既有迁移校验处失败。检查执行顺序确认尚未到达 TRUNCATE 或业务 fixture 写入，迁移事务走 ROLLBACK。后续不再使用这一旧数据库分支，且未修复、重置或改写其迁移记录。

实施验证先用纯内存/本地 mock，数据库、冒烟和浏览器入口遵守[隔离验收约定](/Users/zhpeng/workspace/projects/code/company/KeeCo/scripts/acceptance/README.md)。每个新增入口拥有 schema、附件、cookie、mock 服务的成功/失败/信号清理生命周期。数据库差异不通过更改日常库迁移校验绕过。

本地运行继续使用当前工作区和 `scripts/dev.ts`。若修改运行配置，核验进程工作目录、8080 页面源码和实际 API；不能以编译通过替代服务更新验证。真实供应商验证只通过受治理的既有配置与明确测试模型绑定，不能覆写用户日常模型设置。
