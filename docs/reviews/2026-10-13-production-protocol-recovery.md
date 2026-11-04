# 停用协议路由恢复与 Kimi 复验

2026-10-13，Asia/Shanghai。**5 条 Claude Chat 路由已修复、重新验收并恢复生产；Qwen3-Coder-Plus 仍未修复。** 当前生产启用 **31 个模型、79 条协议路由**。

生产于 **2026-10-13T16:39:54+08:00** 部署 `keeco:protocol-recovery-20261013`，镜像 `sha256:f6ec9e89ff0ed6af3eaa45846239b39ead57e77f27b367f0a2ec419c8523b02e`。等待在途请求归零后切换；公开健康检查正常，Caddy 配置完全恢复，systemd active、重启计数 0。恢复后逐行只读比较路由、模型和价格快照一致。恢复操作有审计和反向恢复所需的完整前后记录。

## 本轮结论

| 模型              | OpenAI Chat | Anthropic Messages | 处置                                  |
| ----------------- | ----------- | ------------------ | ------------------------------------- |
| Kimi-K2.7-Code    | 通过        | 通过               | 默认及显式开启思考均通过              |
| claude-fable-5    | 通过        | 通过               | Chat 已恢复；原 Messages 本轮回归通过 |
| claude-opus-4-6   | 通过        | 通过               | Chat 已恢复；原 Messages 本轮回归通过 |
| claude-opus-4-7   | 通过        | 通过               | Chat 已恢复；原 Messages 本轮回归通过 |
| claude-opus-4-8   | 通过        | 通过               | Chat 已恢复；原 Messages 本轮回归通过 |
| claude-sonnet-4-6 | 通过        | 通过               | Chat 已恢复；原 Messages 本轮回归通过 |
| qwen3-coder-plus  | 失败        | —                  | 上游无健康部署，未恢复、未计作修复    |

本轮覆盖 13 条不同路由。所有成功路由均完成“调用 step=1 → 回传结果 → 调用 step=2 → 回传随机码 → 最终可见答案消费随机码”，自动选择工具，未追加中间用户提示。5 条恢复的 Claude Chat 与 Kimi 两种协议还完成非流式三轮及重复流式验收。逐笔核验流式终止、权威输入/缓存/输出 token、价格、精确结算金额、settled 状态及用户/租户账本对账。

本轮完整网关验收累计 **84 笔成功结算**，83679 tokens，隔离账本 3.318423592200 CNY；另有 Qwen 失败的 1 笔 uncertain，未知用量没有伪造为零结算。直接供应商诊断费用不计入这组账本统计。

## Claude 修复证据

同一模型、同一供应商 Chat 接口，标准 assistant.tool_calls 与 role=tool 历史被上游丢弃；空内容、非流式、custom_tool_data 数组和对象变体均失败。将历史编码为工具调用/工具结果内容块后，随机结果可被完整消费。新增服务端兼容转换，限定到 Sophnet 两个已核实地址、openai.chat 协议及这 5 个确切模型；原生网关和 Agent 的 Chat 适配器共用。保留工具 ID、名称、参数、结果和普通文本，不用提示词伪装工具结果；不替换模型、不改价格或调用方生成参数，响应与 usage 仍按上游原样传送。

补丁仅将 3 个 JS 模块加入当前生产镜像，没有发布工作区其他改动。源代码 TypeScript、ESLint、62 项针对性测试通过，包含转换范围、空内容、并行工具 ID/乱序结果、非法参数拒绝、流式传送及前轮计费修复回归；验收解析器 3 项通过。恢复脚本已在独立数据库验证预览回滚、证据散列校验、旧快照拒绝、精确状态恢复及审计。

## Kimi：撤销“必须手动关闭思考”的验收限制

Kimi-K2.7-Code 的 Chat 与 Messages 在本轮默认参数下均通过三轮工具调用和结算；Messages 显式 thinking.type=enabled（budget_tokens=2048）的流式和非流式也通过。原失败请求原样回放到旧地址和标准地址均得到可见最终答案。**本轮观察到上游已恢复；没有定位到可复现的 KeeCo 本地缺陷，不能声称已从代码根治原先的偶发 thinking-only 响应。** 没有强制关闭思考、没有将思考内容冒充最终回答、没有为通过验收隐藏重试。此前“必须手动关闭”的结论被本轮证据取代；当前通过不构成供应商以后不再复发的保证。

## Qwen：仍然阻塞，停用不算修复

qwen3-coder-plus 仍出现在上游模型目录，但旧地址、标准地址的普通非流式、普通流式和带工具请求都返回 HTTP 503 / NO_HEALTHY_DEPLOYMENT（所有部署节点不健康或被排除）。Messages 对照返回 HTTP 400 / NO_AVAILABLE_DEPLOYMENT（模型未部署或不支持该接口）。这不是 KeeCo 协议序列化修复能恢复的健康节点；唯一供应商没有可验证的同模型替代路由，未擅自换模型。

可供供应商排查的请求标识：`5swwu1AXbA7H1tLWCtvCIN`（普通 JSON）、`6PT5JjredEimQ5pRG1syme`（标准地址流式）、`7cHGxZ9MNLQmc2i3PKQKuy`（Messages）。需供应商恢复该模型部署后重新执行三轮工具及结算验收；目前保留失败和停用状态，明确未完成这一项。

## 全目录逐模型、逐协议状态

“本轮通过”来自此次恢复验收；“前轮通过”沿用首次全量验收证据，本轮未重跑。— 表示未启用该协议。全部模型前缀为 sophnet/。

| 模型                       | OpenAI Chat  | OpenAI Responses | Anthropic Messages |
| -------------------------- | ------------ | ---------------- | ------------------ |
| DeepSeek-Flash             | 前轮通过     | 前轮通过         | 前轮通过           |
| DeepSeek-V4-Flash-0731     | 前轮通过     | 前轮通过         | 前轮通过           |
| DeepSeek-V4-Pro-0813       | 前轮通过     | 前轮通过         | 前轮通过           |
| GLM-5.1                    | 前轮通过     | —                | 前轮通过           |
| GLM-5.2                    | 前轮通过     | 前轮通过         | 前轮通过           |
| GLM-5.3                    | 前轮通过     | 前轮通过         | 前轮通过           |
| Kimi-K2.6                  | 前轮通过     | —                | 前轮通过           |
| Kimi-K2.7-Code             | 本轮通过     | —                | 本轮通过           |
| Kimi-K3                    | 前轮通过     | 前轮通过         | 前轮通过           |
| MiniMax-M2.5               | 前轮通过     | —                | 前轮通过           |
| MiniMax-M2.7               | 前轮通过     | —                | 前轮通过           |
| MiniMax-M3                 | 前轮通过     | 前轮通过         | 前轮通过           |
| claude-fable-5             | 本轮通过     | —                | 本轮通过           |
| claude-opus-4-6            | 本轮通过     | —                | 本轮通过           |
| claude-opus-4-7            | 本轮通过     | —                | 本轮通过           |
| claude-opus-4-8            | 本轮通过     | —                | 本轮通过           |
| claude-sonnet-4-6          | 本轮通过     | —                | 本轮通过           |
| doubao-seed-2-0-pro-260215 | 前轮通过     | 前轮通过         | 前轮通过           |
| doubao-seed-2-1-pro-260628 | 前轮通过     | 前轮通过         | 前轮通过           |
| gpt-5.3-codex              | —            | 前轮通过         | —                  |
| gpt-5.4                    | 前轮通过     | 前轮通过         | 前轮通过           |
| gpt-5.4-pro                | —            | 前轮通过         | —                  |
| gpt-5.5                    | 前轮通过     | 前轮通过         | 前轮通过           |
| mimo-v2.5-pro              | 前轮通过     | 前轮通过         | 前轮通过           |
| qwen3-coder-plus           | 未修复，停用 | —                | —                  |
| qwen3.5-flash              | 前轮通过     | 前轮通过         | 前轮通过           |
| qwen3.5-plus               | 前轮通过     | 前轮通过         | 前轮通过           |
| qwen3.6-flash              | 前轮通过     | 前轮通过         | 前轮通过           |
| qwen3.6-plus               | 前轮通过     | 前轮通过         | 前轮通过           |
| qwen3.7-max                | 前轮通过     | 前轮通过         | 前轮通过           |
| qwen3.7-plus               | 前轮通过     | 前轮通过         | 前轮通过           |
| qwen3.8-max                | 前轮通过     | 前轮通过         | 前轮通过           |

## 隔离与证据

全部测试写入位于生产宿主的独立 PostgreSQL tmpfs 实例，随机 schema、独立附件、Cookie、合成账号及 API Key；生产目录和供应商凭据只读获取，业务验收未写共享生产库。生产只执行已授权的 5 条路由恢复和对应审计。临时 schema 数量核验为 0，测试容器、数据库、网络、附件、重封供应商凭据及测试主密钥均已销毁。

- [完整机器可读矩阵与逐笔结算](evidence/2026-10-13-production-protocol-recovery/summary.json)
- [生产只读状态核验](evidence/2026-10-13-production-protocol-recovery/production-verified.json)
- 首轮历史报告：[全量 80 条路由验收](2026-10-13-production-protocol-e2e.md)
- 合成请求、SSE、JSON、诊断和恢复前后记录留在生产宿主 `/mnt/deploy/keeco-protocol-recovery-20261013/evidence/`（目录 0700，文件 0600，不含私有凭据文件）。
- 供应商标准接口参考：[Sophnet 官方 API 文档](https://sophnet.com/docs/component/API.html)。地址变更的对照未消除 Claude 问题，因此没有改全局供应商地址。
