# 模型网关多模态、Embedding 与附件理解实施记录

日期：2026-10-09。范围：当前工作区实现、内存/本地 HTTP mock 回归、独立测试库临时 schema 下的实际 API 组装验收。此实施检查点没有调用真实模型供应商，也没有覆盖所有客户端和所有供应商扩展。同日后续已开展真实图片、Files、WebSocket 与独立 OCR 测试，结果和仍未接入的产品边界见[后续核查](2026-10-09-model-gateway-followup-assessment.md)。

依据：[实施设计](../plans/2026-10-09-model-gateway-media-embedding-document-design.md)、[Codex / ZCode / DeepSeek Harness 源码研究](../research/2026-10-09-model-gateway-multimodal-embedding-references.md)。实现采用原生协议入口、中立媒体内容块、Document 附件所有权三个边界。

## 已交付范围

| 链路                           | 实际实现                                                                                                                                     | 验证证据                                                                                           |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| 外部 coding agent / 原生客户端 | Key 与 Cookie 两入口接入 Chat、Responses、Anthropic Messages、Gemini generateContent/streamGenerateContent；保留原生内容、工具参数和扩展字段 | `model-native-gateway`、`model-native-transport`、`model-native-api-isolated.pg`                   |
| HTTP 传输                      | 原始 SSE、二进制响应、multipart 文件；取消、超时、授权再校验；安全头转发；不做跨协议重试                                                     | 本地真实 HTTP 服务验证首块及时到达、文件字节、取消结算与撤权后零请求                               |
| 专用操作                       | 图片生成/编辑/变体、语音生成/转写/翻译、rerank；Anthropic 与 Responses 输入计数                                                              | 两入口路由、同一原生执行端口；计数操作不写计费用量                                                 |
| 内部常规 Agent 与 Harness      | 有序文字/图片/音频/视频/文件内容；工具结果关联；附件发送前按所有权、摘要、MIME 重读；媒体输出持久化并可回放                                  | `model-multimodal`、`native-model-input`、`native-history-context`、`dsh-f04-stream-result-replay` |
| 输出模态配置                   | 目录参数配置支持 OpenAI `modalities` / `audio.format` / `audio.voice` 和 Gemini 输出模态、语音、图片配置；UI 选择仍为标量，协议映射可为数组  | 配置映射、音频 JSON/SSE 的实际字节和 MP3 MIME 回归；数组不能写入 header/query                      |
| Embedding                      | 独立客户端与路由；字符串/批量/token 输入；dimensions、float/base64、index、维度和有限数值校验；不混入普通对话选择                            | `model-native-gateway`、实际 API Key/Cookie 调用与计量                                             |
| Agent 专用工具                 | `session.model.embed`、`session.model.media`、`session.attachment.read`，API 与 worker 共用受治理端口                                        | embedding 不替换对话模型；媒体工具重读有权附件，返回持久化媒体引用                                 |
| 附件理解                       | 图片/音频/视频不依赖文本解析成功；PDF 原生文件；Office 结构、单元格/公式、来源摘要和覆盖状态；按需读取                                       | `attachment-understanding`、`office/attachment-text`、`session-attachment-authority`               |
| PDF 页面视觉                   | bounded worker 将指定 PDF 页渲染 PNG，每次 1–4 页、最长边 2048；返回原文件摘要、页码、尺寸和下一页                                           | `office/office-pdf-format` 使用真实 PDF 验证 PNG 与范围限制                                        |
| 个人使用                       | 无企业、无管理员介入：注册个人账号→个人供应商/模型→Key→多模态请求/embedding→附件上传→追踪及用量                                              | `model-native-api-isolated.pg.test.ts` 使用实际 `buildApp`，上游为本地 mock                        |

原生入口只替换被授权路由的上游模型标识与鉴权；凭据不从调用方传给上游。语言调用、原生操作和 embedding 使用共同目录授权、配额、用量和追踪设施。上游没有报告用量时记录 `usage_unavailable`，未知成本为 null，不能把零 token 占位当成免费证据。

图片工具结果按协议处理：Responses 保留 function_call_output 内容数组，Anthropic 使用 tool_result 内的媒体块；Chat 保留相邻工具结果及 call ID，再投影带关联说明的 user 媒体。Gemini 当前采用兼容的 functionResponse 与相邻媒体 parts。

媒体请求曾被 API 全局 64 KiB 限制提前拒绝。本次为推理路由设置独立 64 MiB 解析上限；网关安全策略仍生效，其默认请求体限额为 1 MiB，可按现有策略配置调整。隔离 API 回归包含超过 64 KiB 的内联图片请求。

新增附件及派生媒体实体由后端 `newEntityId()` 生成 UUID v7。会话保留附件引用、摘要和 MIME，二进制不写入会话日志。历史附件 ID 与 `parsed_<digest>` 缓存兼容读取；不再创建该摘要命名的解析实体。新文本提取缓存为有界内存缓存，每次命中前仍读取并授权原附件。

## 入口与关键实现

- Key：`/api/gateway/v1/{chat/completions,responses,embeddings,images/*,audio/*,rerank}`；Anthropic 为 `/api/gateway/anthropic/v1/messages`；Gemini 为 `/api/gateway/v1/models/{model}:generateContent` 或 `:streamGenerateContent`。
- Cookie：`/api/self/v1/gateway/` 下对应路径；Anthropic 为 `anthropic/messages`。
- 计数：Responses 的 `responses/input_tokens`，Anthropic 的 `messages/count_tokens`。
- 授权能力查询：`GET /api/v1/models/capabilities?id=<catalog-id>` 及 self 对应入口；列表 `operation=embedding|all` 可发现专用模型，普通 execution 列表默认为 language。
- 能力结果区分 configured route、modelDeclaration 与 gateway transport；未知模型声明为 null，模型实测为 `not-probed`，不能据协议注册表宣称具体模型已验证。
- 主要新实现：`apps/api/src/gateway-native.ts`、`packages/model-gateway/src/operations.ts`、`packages/model-adapters/src/providers/{native-transport,content,output-content,embeddings}.ts`、`packages/execution-plane/src/{model-operation-governance,model-media,attachment-understanding,session-attachment-reader,session-model-operations}.ts`、`packages/office/src/attachment-understanding.ts`。

## 验证结果

- API 与 CLI：`tsc -b apps/api apps/cli` 通过。
- 前端：`tsc -p src/client/tsconfig.json --noEmit` 通过。
- 本次相关 TypeScript 文件 ESLint 通过；`git diff --check` 通过。
- 31 个针对性回归文件、402 项测试通过，包含媒体协议、embedding、参数配置、目录授权、上下文、工具回放、用量与 Office。
- 新 PostgreSQL API 验收使用 `gateway_media_<随机后缀>` 临时 schema、系统临时附件目录、独立 cookie 和随机测试主密钥，成功与失败均在 finally 清理。模型目录旧测试已改为 `model_catalog_<随机后缀>` 临时 schema；结束后只读查询确认这两类 schema 无残留。
- 全局 tools 类型检查仍有其他测试中的既有错误：`session-question-fixture` 的 exact optional 参数、`native-executor-swap` 的能力返回类型及递归推断、`scoped-memory-lineage-port` 的类型导出。未把全仓 typecheck 宣称为通过。
- 全局架构边界检查发现 `packages/websearch/src/proxy-policy.ts` 的环境变量读取违规；未借本次改动扩大允许清单。

核心新增/扩展测试可单独运行：

```sh
node node_modules/vitest/vitest.mjs run \
  tests/model-native-api-isolated.pg.test.ts \
  tests/model-native-gateway.test.ts tests/model-native-transport.test.ts \
  tests/model-multimodal.test.ts tests/attachment-understanding.test.ts \
  tests/office/office-pdf-format.test.ts tests/office/attachment-text.test.ts \
  tests/model-catalog.test.ts tests/model-parameters.test.ts
```

数据库测试仅使用 `.local/test-database.yaml` 指向的独立测试库；不要改成日常库。运行环境需要 Node 24 与当前工作区依赖。此检查点未开展真实供应商验证；[后续核查](2026-10-09-model-gateway-followup-assessment.md) 已补部分真实路由证据，不能用本地 mock 的通过代替供应商兼容性验收。

## 本地运行状态

检查时发现 4310 未监听，原因是当前工作区已有 `0218_file_catalog_trash.sql` 尚未应用。只读比对确认既有迁移无 checksum 差异，缺失的只有该迁移。检查 SQL 确认为新增文件目录回收记录表及既有租户清理保护触发器后，通过现有 migrate 应用；未修改历史迁移及数据。

之后由原有 `scripts/dev.ts` 的编译与 watch 链自动恢复服务，未切换 checkout、发布快照或运行配置。核验 API 进程 cwd 为当前 KeeCo 工作区；8080 页面源码含 `/@vite/client`；8080 实际品牌 API 成功，8080 与 4310 的 `/health/ready` 均为 HTTP 200、database ready。

## 尚未覆盖的边界

1. WebSocket / Realtime 与供应商 Files 上传、删除、过期和重用管理尚未实现。能力查询明确返回 `websocket:false`、`providerFileLifecycle:false`。已知 provider-file 引用只允许绑定相同供应商及协议；不把引用支持视为生命周期已实现。
2. 原生 HTTP 能保留供应商扩展，但内部中立内容并非所有供应商字段的无损存储。Gemini thought signature、最新 functionResponse 多模态扩展与所有助手媒体的供应商特有续轮语义仍需单独适配和实测。
3. 原生外部请求保留图片 URL；内部生成结果目前持久化 inline/binary 输出，不自动下载供应商 URL。无法持久化的媒体显式失败，不将其悄悄变成“已看见”的文本。媒体专用工具需完整结果，不接受 `stream:true`；外部 HTTP 流式入口已实现。
4. PDF 已具备实际页面栅格化；独立 OCR、DOCX/PPTX 全页视觉、超大文件异步导入尚未实现。DOCX/PPTX 当前以结构检查为主，PDF 与 XLSX 可按已有引擎范围读取；部分覆盖必须继续显式保留。
5. 本轮没有新建向量索引或自动迁移现有检索空间。Embedding 端口可供索引调用；索引的模型/版本、维度、预处理与距离度量绑定仍由索引所有者负责，禁止自动跨模型 fallback 混写。
6. 既有会话中途 steering 附件拒绝边界仍保留；新轮输入和历史附件链路已接线。企业退出/撤权的完整 UI 场景和真实 coding 客户端端到端调用尚未作为本轮验收结论。

## 测试库事件与整改

实施中误跑 `tests/model-catalog.test.ts` 的旧 PostgreSQL 分支。该旧分支先在固定 schema 执行 TRUNCATE，再 migrate，因而在迁移 0204 校验失败前已清理模型相关表：`model_providers`、`models`、`model_routes`、`model_grants`、`provider_protocol_checks`、`model_preferences`。这违反了临时 schema 的隔离约定，已向用户说明。

核对配置确认受影响的是本机独立测试库 `keeco/keeco_us14`；日常库位于另一主机的 `tongminglaic/keeco`，没有被该测试清理。未确认测试库原行内容，也未恢复被清理记录，不能声称无数据影响。现已将该测试改为创建、迁移、使用并清理随机临时 schema，36 项目录测试通过；后续仅运行隔离数据库入口。

设计阶段另一次 `document-authority` 旧 PostgreSQL 分支在清表前因迁移校验失败并回滚，见设计文档原始记录。两次执行的清理顺序不同，不能把前一次无业务写入的结论套用于此次事件。
