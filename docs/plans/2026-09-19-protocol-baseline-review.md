# 2026-09-19 协议版本与实施前置审查

本次重新核对官方规范、固定发布源码和 npm 元数据。以下是可用版本候选，不表示本仓已安装、已调用或已互操作。生产依赖须经定向验证后由集成人精确锁定。

| 标准          | 规范与 SDK 候选                                  | 实施边界                                                                                                                                                                                                                                                               |
| ------------- | ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A2A           | 规范 1.0.0，wire 1.0；`@a2a-js/sdk@1.2.0`        | v0.3 仅显式兼容档案；[规范](https://a2a-protocol.org/latest/specification/)、[固定 SDK](https://github.com/a2aproject/a2a-js/tree/v1.2.0)                                                                                                                              |
| Agent Plugins | 1.0.0 Published                                  | 格式验证、平台准入和执行授权分别验收；[规范](https://agent-plugins.org/specification)                                                                                                                                                                                  |
| ACP           | stable v1；`@agentclientprotocol/sdk@1.4.0`      | v2 为 Draft，experimental/v2 不默认生产；[v1](https://agentclientprotocol.com/protocol/v1/overview)、[v2 公告](https://agentclientprotocol.com/announcements/acp-v2-draft)、[固定 SDK](https://github.com/agentclientprotocol/typescript-sdk/blob/v1.4.0/package.json) |
| MCP           | 2026-07-28；拆分的 client/core/server/node 2.0.0 | 新基线；旧 2025-11-25 独立 profile；[规范](https://modelcontextprotocol.io/specification/2026-07-28)、[SDK 发布](https://github.com/modelcontextprotocol/typescript-sdk/releases)                                                                                      |

旧 `@modelcontextprotocol/sdk@1.30.0` 的 [LATEST_PROTOCOL_VERSION](https://github.com/modelcontextprotocol/typescript-sdk/blob/1.30.0/src/types.ts) 仍为 2025-11-25，不能因包名 latest 就当作新版支持。新 client@2.0.0 默认仍使用 legacy initialize，需显式设置版本 pin 或受控 auto；stdio auto 可启动额外短命探测进程，该进程也必须由隔离宿主管理。[固定版本协议选择](https://github.com/modelcontextprotocol/typescript-sdk/blob/%40modelcontextprotocol%2Fclient%402.0.0/docs/protocol-versions.md)、[迁移指南](https://github.com/modelcontextprotocol/typescript-sdk/blob/%40modelcontextprotocol%2Fclient%402.0.0/docs/migration/support-2026-07-28.md)

## MCP 对领域接线的影响

新版以每请求版本/能力及 `server/discover` 替代连接初始化；持久关联不能要求每次调用一定有 session。HTTP 不沿用旧 `Mcp-Session-Id`、独立 GET SSE、DELETE 会话或 Last-Event-ID 恢复，须验证请求头与消息的版本/method/name 一致性。[发现](https://modelcontextprotocol.io/specification/2026-07-28/server/discover)、[HTTP transport](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http)

新版 HTTP 请求流关闭触发该请求取消，stdio 仍使用取消通知。KeeCo 的原 Web 观察端断线不取消 Run 规则保持；协议请求与本地 Run 分别收敛。新请求 ID 不等于业务幂等，可能已发生外部副作用时仍按账本保持 unknown/查证，不直接重执行。[取消规范](https://modelcontextprotocol.io/specification/2026-07-28/basic/patterns/cancellation)

多轮请求使用 `input_required`、`inputRequests` 和 `inputResponses`，不能让 SDK 自动交互代替平台批准；关联主体、原 call/attempt 和轮次并限制轮数。新订阅、Tasks 扩展、弃用能力、任意 JSON structuredContent 及私有缓存作用域须逐项进入矩阵。[MRTR](https://modelcontextprotocol.io/specification/2026-07-28/basic/patterns/mrtr)、[变更说明](https://modelcontextprotocol.io/specification/2026-07-28/changelog)

OAuth 凭据按 issuer 隔离，授权响应的 issuer 校验不能随意规范化后比较；连接授权不等于工具操作授权。平台账号/安装/操作复验仍由领域服务负责，协议适配只处理标准映射。[授权规范](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization)

## 下一批有界任务 P25a

编码工具只拥有 `docs/migration/protocol-standards.md`、`protocol-support-matrix.md`、`docs/verification/P25a.md` 与 `tests/fixtures/protocols/` 新样本目录；不改 E01 执行链、根 manifests/lock、apps、业务包或迁移。主计划增量交集成人。

交付固定来源 URL/tag/commit、schema 摘要、SDK integrity、规范许可、角色/transport/feature 支持状态与正负样本。MCP modern/legacy 分档，ACP v2 单列 Draft。解析、SDK 回环、独立对端互操作分别记录；支持默认未实现，不因下载 schema 就标记完成。

允许隔离临时目录中的官方 SDK 无密钥解析/回环探针，不访问 PG、不调用模型、不启动导入包脚本或任意第三方 Agent。P25d/e 后续必须覆盖版本固定与禁止错误降级、header/body 冲突、断流取消及 unknown 副作用、MRTR 上限与篡改、issuer 变化、缓存隔离和新旧对端重启。适配最终作为受信 Cordis 插件，业务授权与执行账本继续复用 E01；不建第二协议运行框架。
