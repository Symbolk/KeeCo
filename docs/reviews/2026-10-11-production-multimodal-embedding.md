# 生产多模态与 Embedding 核验

2026-10-11，Asia/Shanghai。生产版本 master `a5f2f45d`，镜像 `keeco:master-a5f2f45d`。结论：**图片输入部分通过；Embedding 接口实现通过隔离测试，但生产没有可用模型配置，不能标记已上线可用。**

## 生产目录

原生产 `public.models` 没有名称/类型为 embedding 或向量的模型；迁入后的 `keeco.model_routes` 也没有 `openai.embeddings`。36 条路由为 Chat 27、Anthropic Messages 6、Responses 3（含停用路由）。不存在可供本轮真实 Embedding 请求使用的已配置向量模型。

公开 `GET /api/gateway/v1/embeddings` 返回 405，符合 POST 接口的预期；这只证明路由存在，不证明模型可用。

## 真实图片输入

使用生产镜像、生产只读目录及凭据，发送脚本生成的 128×128 PNG 色块。首轮经过进程内隔离的实际 `registerGatewayRoutes` 和 `createNativeModelCall`；Key 身份、回执只在内存，数据库连接在 `BEGIN READ ONLY` 中，没有创建生产测试实体或写入用户账本。供应商可能计费。随后直接访问同一已授权上游作故障定位，不将直接上游结果误作完整生产治理验收。

| 模型 | 协议 | 实际结果 | 判定 |
|---|---|---|---|
| `sophnet/qwen3.5-flash` | OpenAI Chat | HTTP 200，正确识别绿色，返回 177 token 用量 | 图片输入样例通过 |
| `sophnet/gpt-5.3-codex` | OpenAI Responses | HTTP 200，正确识别绿色，流式完成，返回 47 token 用量 | 图片输入与流式样例通过 |
| `sophnet/claude-sonnet-4-6` | Anthropic Messages | HTTP 200，有用量；`#00b050` 绿色误答 Magenta。直接上游复现；纯绿 `#00ff00` 和纯红 `#ff0000` 分别答 Green / Red | 通道可用，但本轮样例未全部通过 |
| `sophnet/GLM-5.2` | OpenAI Chat | 图片 HTTP 400；直接上游明确返回 `model GLM-5.2 do not support image params`。同一路由纯文本 HTTP 200 | 当前上游不支持图片；生产 Vision/多模态标签不准确 |

没有因失败而修改生产模型标签、路由或默认模型。GLM 的拒绝与 Claude 的误识别均可在直接上游复现，不能归因为 KeeCo 迁移丢失图片。上述为少量色块样例，不代表复杂图片、扫描文档或整体识别质量已验收。

诊断脚本附带的 Responses WebSocket 探测仍为握手后 1002 关闭；不属于已通过的 HTTP/SSE 图片链路。未做远端 Files 上传、音视频推理或真实 OCR 质量验收；生产镜像内本轮 Tesseract 探测为 ENOENT。

## Embedding 实现与计费

本地应用、包和迁移源码与生产 master 无差异。执行现有四个专项文件，**22 项全部通过**：

- `tests/model-native-api-isolated.pg.test.ts`：专用测试数据库随机 schema、独立附件与 cookie，实际 API 装配和模拟上游；向量返回、内部入口、图片透传、附件、用量落库、月度预占与结算、超限 429 且不调用上游。验证 2 token、0.02 CNY 的精确结算，结束清理。
- `tests/model-native-gateway.test.ts`：应用 Key/内部 Embedding 入口、授权及协议选择、输入与返回向量校验，包括维度/索引/非法数值和 base64 格式。
- `tests/model-multimodal.test.ts`、`tests/model-native-transport.test.ts`：多模态内容转换、媒体边界及原生协议传输回归。

以上使用模拟 Embedding 供应商，不能替代真实供应商、真实维度、批量输入、价格和额度的生产配置验收。下一步须选择实际向量模型，配置 `openai.embeddings` 路由、精确价格和授权，再在隔离账本完成真实调用、向量维度及扣费核验。不能将聊天模型临时当作 Embedding 模型。

## 证据

- 生产私有目录 `/mnt/deploy/keeco-production-20261011/multimodal-live-20261011.json`、`media-diagnosis-20261011.json`；本地聚合副本在 `.local/prod-rehearsal-20261011/`。
- 诊断容器使用 `--rm`，结束退出；未创建新的数据库、附件或 cookie，读取生产目录的事务已回滚关闭。
- 本轮没有修改或重启生产服务，没有改变用户 Key、模型配置或用户费用。
