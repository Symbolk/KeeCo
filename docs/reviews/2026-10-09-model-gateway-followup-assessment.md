# 真实供应商、WebSocket、Files 与独立 OCR 核查

日期：2026-10-09。承接[模型网关实施记录](2026-10-09-model-gateway-media-implementation.md)。本轮新增可复跑诊断脚本，执行真实供应商请求与本机 OCR 实验；没有将 WebSocket、Files 生命周期或 OCR 宣布为产品功能已交付。

发布范围确认：用户随后要求暂缓 WebSocket，并提交当前工作区全部产品代码到 `test`、部署测试环境。WebSocket 不作为本次发布阻塞项，能力声明仍保持未支持；Files 生命周期及独立 OCR 的产品接入状态不因发布而改变。

## 实测结论

| 项目                | 实际路径                                                    | 结果                                                                                                      | 结论边界                                                                                                   |
| ------------------- | ----------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Chat 图片理解       | KeeCo 原生 Key 路由 → SophNet `qwen3.5-flash`               | HTTP 200，正确识别合成绿色图片；供应商用量 92 + 129 = 221 tokens                                          | 验证此路由的图片输入，不代表音频、视频或图片输出                                                           |
| Responses 图片理解  | KeeCo 原生 Key 路由 → SophNet `gpt-5.3-codex`               | HTTP 200，SSE 收到 `response.completed`，正确识别；42 + 5 = 47 tokens                                     | 尚未运行真实 Codex 客户端的完整工具循环                                                                    |
| Messages 图片理解   | KeeCo 原生 Key 路由 → SophNet `claude-sonnet-4-6`           | HTTP 200，正确识别；102 + 4 = 106 tokens                                                                  | 是配置中的转发供应商，并非 Anthropic 官方端点实测                                                          |
| DeepSeek 图片理解   | KeeCo 原生 Key 路由 → `deepseek/deepseek-flash`             | HTTP 200，正确识别；230 + 20 = 250 tokens                                                                 | 目录类型标签不应覆盖已验证的路由能力                                                                       |
| Responses WebSocket | 直连配置中的 SophNet `/responses`                           | 101 握手后以 1002 关闭，未完成第一轮；标准消息与 Codex 消息格式均如此                                     | 没有验证推理、续轮或工具循环；不能只凭 101 标记支持，也不能断言供应商所有端点都不支持                      |
| SophNet Files       | 直连配置端点 `/files?limit=1`                               | HTTP 404，未上传文件                                                                                      | 此配置端点未通过 Files 探测；不自动尝试猜测其他路径                                                        |
| DeepSeek Files      | 直连上传/元数据/删除；`file_id` 图片理解经过 KeeCo 原生路由 | 上传、读取、推理、删除均 200；推理识别正确；删除回执 `deleted:true`；删除后读取为 400，错误表示文件不存在 | 远端 CRUD 与引用通过；配置 1 小时有效期且收到 `expires_at`，没有等待实际到期；KeeCo 持久化生命周期尚未接入 |
| 独立 OCR            | 本机 Tesseract 5.5.3 + 固定版本 `eng` / `chi_sim`           | 英文样例正确；中文将“模型网关 附件理解 2026”识别成“模型网天 附件理解 2026”（忽略空格）                    | 进程、文本、坐标、置信度输出可用；中文样例未通过精确匹配，不能据两张合成图评价整体识别率                   |

前三种协议及 DeepSeek 图片调用经过当前工作区编译产物的 `registerGatewayRoutes`、`createNativeModelCall`、目录授权与凭据解析。使用进程内 Fastify 注入，Key 身份和结算回执保存在内存；没有经过 8080/Nginx、真实浏览器 Cookie、生产计量落库或完整内部 Harness 循环。先前的隔离 API/mock 测试仍是这些治理链路的证据，不能与本次上游兼容性测试互相替代。

当前读取的目录没有可直接验收的 embedding、Gemini 原生和专用音视频模型路由，本轮没有进行这些能力的真实供应商调用，也未改写用户模型配置。

## 1. WebSocket：需要单独接入受治理的 Responses 传输

KeeCo 当前 `apps/api/src/app.ts` 的 upgrade 分发面向 ASR 和 Vite HMR；服务路径还要求 ASR 子协议。HTTP Responses 路由不会自动成为 WebSocket 路由。目录能力在 `packages/model-gateway/src/catalog/service.ts` 中仍明确返回 `websocket:false`。

Codex 本地检出在 `codex-rs/codex-api/src/endpoint/responses_websocket.rs` 的 `probe_handshake` 中，会在 101 后等待短时间以识别立即关闭。本次同样遇到了这一差异：初始报告只记录握手成功，后续实际发送 `response.create` 才确认推理未通过。标准格式省略 `stream`；另测 Codex 当前检出序列化出的 `stream:true` 格式，均未得到完成事件。1002 属于协议错误，现有证据不足以确定是哪一层拒绝。

协议不能只实现一个固定假设：[Open Responses 规范](https://www.openresponses.org/specification#websocket-transport) 描述同一连接顺序执行，并排除 HTTP 专用的 `stream` 等字段；[OpenAI 当前 WebSocket 文档](https://developers.openai.com/api/docs/guides/websocket-mode) 另支持 `stream_id` 并发通道。需要按供应商协议版本声明能力；不要把某个上游的并发扩展要求强加给所有兼容服务。

接入要求：

1. Key 与 Cookie 入口分别完成鉴权；Cookie 入口校验 Origin。网关 upgrade 必须在 ASR/Vite 分发前明确识别。
2. 每个 `response.create` 重新校验模型、授权、凭据版本与配额；不能只在连接建立时检查。每轮独立记录用量，并确保取消、断线和完成事件只结算一次。
3. `previous_response_id` 绑定调用者、供应商、凭据范围与连接/通道状态；切换模型和路由不能静默复用上游状态。缓存丢失时由客户端提供完整上下文，不在网关臆造历史。
4. 处理消息体与队列上限、背压、取消、停用/撤权、断线、关闭超时。只有尚未发送推理请求时，才能安全自动选择 HTTP/SSE；发出后断线不能盲目重试而重复计费或执行工具。
5. 验收至少包括首轮图片、工具输出续轮、取消、断线恢复、撤权与逐轮计量。Realtime 音频是另一种协议，现有 ASR WebSocket 不构成它的支持证据。

## 2. Files：供应商能力已验证，KeeCo 缺少所有权和生命周期记录

当前 `ModelContentPart.provider-file` 主要约束供应商及协议，不能据此证明外部 file ID 属于当前调用者。原生 HTTP 对 file ID 的透传也不能取代用户所有权检查。共享供应商凭据下，这是一项接入前必须补齐的授权边界。Claude 官方也明确要求应用维护用户与文件的映射，而非直接信任用户提供的 file ID。[Claude Files](https://platform.claude.com/docs/en/build-with-claude/files)

建议以 Document 附件为源，新增 KeeCo 自有的供应商文件绑定。实体 ID 使用后端 UUID v7；远端 file ID 只是外部属性。绑定至少包含所有者与授权范围、原附件 ID/摘要、派生版本、供应商/端点/凭据版本、协议、purpose、远端 ID、状态和到期时间。缓存命中前仍授权原附件；不同个人、企业资源范围或凭据版本不能仅凭相同内容摘要共享绑定。

生命周期应覆盖：并发上传合并、最后一个等待者取消、即将到期时重传、远端文件失效后重新绑定、原附件删除后的远端清理、删除失败后的可重试记录及进程崩溃恢复。清理仅处理自身绑定明确记录的远端 ID，不遍历供应商账户后按文件名批量删除。参考 DeepSeek Harness 的 `packages/llm/llm-deepseek/src/file-store.ts`，但不照搬摘要作为 KeeCo 实体 ID。

供应商差异必须由驱动处理：

| 供应商    | 需要保留的具体差异                                                                                                                                                                                                                                               |
| --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| DeepSeek  | 当前 Files 面向图片，`purpose=user_data`，可设置到期时间；本次 Chat 引用使用扁平 `{type:'file', file_id}`。Anthropic 兼容 Files 仍要求其 beta header。删除后本次观测为 400 文件不存在，不能仅认 404。[官方说明](https://api-docs.deepseek.com/guides/files_api/) |
| OpenAI    | `expires_after` 为显式策略，非 batch 文件默认保留到手动删除，不能假设所有远端文件都会自行到期。[Files 创建接口](https://developers.openai.com/api/reference/resources/files/methods/create)                                                                      |
| Anthropic | 当前正式 Files 不要求 beta header；保留旧 header 会改变响应格式。过期后元数据可能继续可读，不能仅以 metadata GET 200 判断内容仍可用。[Files 生命周期](https://platform.claude.com/docs/en/build-with-claude/files)                                               |
| Gemini    | 上传协议、资源名称与 URI 独立；文件 48 小时自动删除，用户上传文件不可下载，生成文件下载另有路径。它不替代 KeeCo 原附件存储。[Files 文档](https://ai.google.dev/gemini-api/docs/files)                                                                            |

本次 DeepSeek 引用实测走的是原生 HTTP。内部中立 `openai.chat` 文件投影与 DeepSeek 的扁平文件块仍需单独适配/验证；不能把外部原生入口通过写成常规 Agent 的 Files 已通过。目录继续返回 `providerFileLifecycle:false`。

## 3. 独立 OCR：放在 Document 理解链，保持来源和覆盖范围

当前 Office 已有文本/结构提取与 PDF 指定页转 PNG，但 `attachment-text.ts` 对没有可提取文本的文件仍提示需要 OCR，尚无 OCR 执行端口。模型看图与独立 OCR 是两种不同能力。

本机已有 Tesseract，但默认语言只有 `eng`、`osd`。本轮将官方 `tessdata_fast` 的固定版本中英文模型下载到独立临时目录，校验 SHA-256 后测试，结束全部清理；没有安装系统语言包或改变产品运行配置。版本为 `65727574dfcd264acbb0c3e07860e4e9e9b22185`（4.1.0）。TSV 输出包含词、置信度与边界框，格式依据 [Tesseract 官方用法](https://tesseract-ocr.github.io/tessdoc/Command-Line-Usage.html)。

初次中文图因 `PingFang SC` 未加载，两个字渲染成缺字方框，该结果已作废。随后显式注册系统中文字体并目视确认样例，仍将“关”识别成“天”，且错误词置信度约 94.4。不能仅靠一个置信度阈值保证正确，也不能改成容易识别的样例后宣称中文质量通过。脚本对不匹配返回退出码 1，保留失败证据。

建议独立 `DocumentOcrPort` 接收已授权的图片或 PDF 页面及取消信号，返回文本、页码、坐标、语言、置信度、引擎/语言包版本、原附件摘要和覆盖范围。PDF 原生文字优先使用已有提取；OCR 只对请求范围运行，结果作为派生理解记录，不能覆盖原文。图片原生输入仍可直接进入有能力的模型，不以 OCR 成功作为前置条件。

进程边界需要限制解码像素、页数、并发、执行时间及输出大小；采用参数数组与二进制 stdin，不拼接 shell 路径。索引及两类 Agent 共用此端口，返回来源链接和局部读取结果。引擎保留可替换能力；正式启用前用中英文扫描 PDF、表格、小字、旋转和截图样本做质量验收，而非只验证进程退出码。

## 4. 可复跑证据与下一步验收

新增脚本：

- `scripts/acceptance/model-provider-capabilities.mjs`：默认只打印帮助；显式 `--execute` 才进行会产生供应商费用的调用。通过单连接 `BEGIN READ ONLY` 读取指定目录，拒绝有 spend cap 的供应商；临时身份、Key、回执均在进程内。`--files` 才允许上传，并在 finally 删除本轮获得的 ID；清理失败的 ID 写入受限权限报告。
- `scripts/acceptance/ocr-local.mjs`：默认只打印帮助；`--execute` 才下载固定版本语言包。显式中文字体，英文/中文精确匹配、模型与字体摘要、词坐标和置信度；退出时清理临时目录。

本地脱敏 JSON 证据：

- `.local/model-provider-capabilities-2026-10-09.json`：三个协议的图片输入；其 WebSocket 字段只表示早期握手探测。
- `.local/model-provider-deepseek-files-2026-10-09.json`：DeepSeek inline 图片和首次文件引用。
- `.local/model-provider-deepseek-files-confirmed-2026-10-09.json`：包含删除回执及删除后不存在的完整结果。
- `.local/model-provider-websocket-standard-2026-10-09.json`、`.local/model-provider-websocket-codex-wire-2026-10-09.json`：两种 WebSocket 格式均未完成首轮。
- `.local/ocr-local-2026-10-09.json`：显式中文字体后的结果；中文精确匹配失败。

建议下一步按“Files 所有权与清理 → Responses WebSocket 逐轮治理 → Document OCR 端口与质量集”实施。每项先完成无企业个人使用闭环，再加入企业资源与撤权验收。生产入口接入后的测试仍必须使用独立测试库临时 schema、独立附件目录和 Cookie；真实供应商联调作为独立且显式付费的补充，不写入日常业务库。

本轮两个诊断脚本的 ESLint、格式与语法检查通过；供应商结果如上，OCR 中文检查明确未通过。没有新跑全仓测试或将先前 402 项测试视为新增生产功能的验收。
