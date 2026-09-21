# P14/P15 批五评估：Office 内核策略与五渠道插件迁移策略

**Office 结论已被 2026-09-19 复核修正：** 本文第 2 节遗漏了 `runtime/mcpserver/server.go → runtime/service.go → 各格式 Go engine + PPTX TS kernel` 生产路径。TS 收编只能覆盖 PPTX 计算切片，不能据此宣称全部 16 工具或 DOCX/XLSX/PDF 已覆盖。当前任务边界及后续顺序见 [Office 生产基线复核](2026-09-19-office-baseline-review.md)。本文其余历史事实仍须领取时对照源代码复验。

日期：2026-09-18。依据：P14 分批计划 §2 批五（Office 内核：16 工具契约盘点 + 内核策略决策）、P15 分批计划 §2 批五（五渠道 Go 插件迁移策略，与 P10/P22 协调）。本评估只读盘点旧仓 `TongminLAIC-AI-Platform`，不改动任何运行代码；结论给出建议子批次，供后续任务卡领取。

## 1. 五渠道插件（P15 批五）

### 1.1 现状盘点（旧仓 `plugins/builtin/channel/`，只读）

| 插件     | Go 文件/行数       | 对外面                                                                       | 验签/加密机制                                                | 外部依赖                                                          |
| -------- | ------------------ | ---------------------------------------------------------------------------- | ------------------------------------------------------------ | ----------------------------------------------------------------- |
| feishu   | 13 文件 / 2,199 行 | decode/verify/send + activate/deactivate 安装生命周期 + **SDK 长连接流模式** | 平台事件签名+信封在 `protocol/protocol.go`（324 行）         | `github.com/larksuite/oapi-sdk-go/v3 v3.11.0`（WS 长连接+IM API） |
| wecom    | 5 文件 / 479 行    | verify/decode/send                                                           | `crypto.go`：WXBizMsgCrypt 风格 AES-CBC + SHA1 签名（93 行） | 无（标准库）                                                      |
| wechat   | 5 文件 / 412 行    | verify/decode/send                                                           | `crypto.go`：AES key 派生 + 签名（65 行）                    | 无（标准库）                                                      |
| telegram | 4 文件 / 344 行    | decode/send                                                                  | Bot token 即凭据，`/bot<token>/sendMessage`                  | 无（标准库）                                                      |
| dingtalk | 4 文件 / 253 行    | send 为主（oauth2 accessToken 换取 + webhook 投递）                          | accessToken 机制                                             | 无（标准库）                                                      |

共同形态：五插件均为**独立进程**（`cmd/plugin/main.go`），对平台暴露 `POST /cordis/v1/channel/{decode,verify,send,activate,deactivate}`，Host 侧 Bearer host token 常量时间比对。平台侧（`backend/internal/modules/messaging/module.go`）通过 Harness `harness.channel.v1` 契约消费——bootstrap 把已编译适配器绑定为 `PluginChannel{Provider, Decoder, Sender}` 注入 messaging 模块；后台来源（provider stream/polling）由 `runSources` 驱动。

### 1.2 新仓现状（批一至批四已落地）

- 入站/webhook/Host 回调/outbox 全部平台面已迁移（`packages/channels` + `apps/api/src/channels.ts`/`channel-host.ts`），**provider 缝隙是 `ChannelRegistry`（`buildApp options.channelAdapters`）——适配器实现 `ChannelEventDecoder`/`OutboundSender` 接口即可插入，HTTP 面零改动**。
- 缺的就是五个 provider 的 Decoder（含验签）/Sender 本体。

### 1.3 策略对比

| 维度          | A. TS 重写为受信一方适配器                                | B. 保留 Go 插件进程，经插件运行时派发            |
| ------------- | --------------------------------------------------------- | ------------------------------------------------ |
| 平台规则      | 符合 AGENTS.md「不加 Go 代码/二进制/SDK/构建依赖」        | **违反**——需保留 Go 工具链与 23 cmd 资产         |
| 验签/加密移植 | Node `crypto` 全覆盖（HMAC-SHA1/SHA256、AES-CBC），体量小 | 零移植                                           |
| 进程/运维     | 无额外线程；注册即生效                                    | 需 P07 隔离宿主 + P10 批三派发链（当前 unwired） |
| feishu 流模式 | 需 TS 重写 Lark WS 长连接客户端（唯一重头）               | 直接可用                                         |
| 测试          | 既有 vitest 契约模式直接复用                              | 需跨进程集成测试                                 |

### 1.4 结论与建议子批次

**建议选 A（TS 重写为受信一方适配器）**，理由：① AGENTS.md 明确禁止引入 Go 构建依赖，B 与平台规则直接冲突；② 五插件的协议逻辑总计约 3,700 行 Go，其中验签/加密集中小型且 Node 标准库全覆盖；③ 批三 ChannelRegistry 缝隙已为此设计，接入成本最低；④ 一方适配器是**受信代码**，不触碰「不在 API 进程执行未信任插件」红线。P10/P22 协调点：五插件作为渠道适配器落地后，旧 Go 插件资产由 P22 建条目销账，不再进入 P07/P10 执行面。

建议子批次（按在用优先级）：

1. **P15-5a feishu**：`protocol/protocol.go` 签名/信封 + send + verify 移植（webhook 路径先行）；SDK 长连接流模式（`sdk_stream.go`/`stream.go`/install 生命周期，约 700 行）单列后续——webhook 已覆盖接收路径，流模式仅服务私网部署场景。
2. **P15-5b wecom + wechat**：WXBizMsgCrypt 风格 AES/SHA1 移植（两插件 crypto.go 同源，可共享实现）。
3. **P15-5c telegram + dingtalk**：机制简单（bot token / oauth2+webhook），合批。

## 2. Office 内核（P14 批五）

### 2.1 16 工具契约盘点（旧仓 `plugins/builtin/tool/keeco-office/package/plugin.json`）

契约 `harness.tool.v1`，协议 **MCP**（endpoint `./mcp/keeco-office.json`），`defaultApproval: on_risk`；16 个 operation 及其审批规则：

| 操作                                            | 审批      | 操作                                              | 审批    |
| ----------------------------------------------- | --------- | ------------------------------------------------- | ------- |
| capabilities / inspect / listproposals / render | never_ask | compose / confirm / create / export               | on_risk |
| generatepage / open / propose / reject          | on_risk   | startgeneration / transact / undo / updateoutline | on_risk |

语义分组：只读（capabilities/inspect/listproposals/render）4 个；文档会话（open/create/compose/transact）4 个；提案流（propose/confirm/reject）3 个——直接对应 P14 批一已迁移的 Proposal/CommitBatch CAS；大纲与分页生成（updateoutline/startgeneration/generatepage）3 个；导出/撤销（export/undo）2 个。

### 2.2 内核现状（只读盘点）

- **Node 内核 `kernel/`**：约 8,000 行 TS——`zip.ts`/`xml.ts`（OOXML 解包/解析，带 zip 炸弹防护：MAX_ZIP_ENTRIES 10000、压缩比 100、XML 深度 64）、`compose/create/document/layout/model/style-ops/templates/package-ops/session/service/protocol/validate-command`、渲染族 `render-*.ts`（chart/font/metafile/svg/tree）、`native.ts`（原生绑定）、`cli.ts`、自带 `office-contract.mjs` 与 sql/。
- **Python 引擎 `src/keeco_office/`**：约 1,300 行——engines（docx/markdown/ooxml_xml/ooxml_zip/pdf/pptx/pptx_kernel/registry/xlsx）+ application（draft/office/store）+ service/ + skills/，自带 `.venv`。
- **自带 UI**（`ui/`）与 preview 前端（`frontend/app/artifacts/office-review`）。
- KernelHost 端口极简：`sha256`/`inflate`/`asset`——内核与宿主的资源面很窄。

### 2.3 内核策略对比

| 维度     | A. 收编 Node 内核为一方包（`packages/office-kernel`）      | B. 包装现有内核为受管 sidecar 进程                    | C. 全量重写（含 Python 引擎） |
| -------- | ---------------------------------------------------------- | ----------------------------------------------------- | ----------------------------- |
| 平台规则 | 符合「一方后端与维护工具全部 Node/TS」                     | 需保留 Python 运行时+构建链（uv/.venv），**偏离规则** | 工作量最大，行为回归风险最高  |
| 依赖     | zip/xml 已自带防护实现；`native.ts`/render-font 依赖需审计 | Python 引擎（pptx_kernel 等）继续可用                 | 全部重造                      |
| 工具面   | 16 操作经 P14 批三 `PluginToolInvoker` 端口派发            | 同左                                                  | 同左                          |
| 体量     | 内核本体已 TS，零语言迁移；16 操作适配层需新写             | 需进程生命周期/流式协议适配                           | 8k+1.3k 行全重写              |

### 2.4 结论与建议子批次

**建议选 A**：收编既有 Node 内核为一方受信包（内核本就是 TS，符合平台规则），Python 引擎降为**行为对齐参考**（golden-file 对拍），不作为运行依赖；16 操作经 P14 批三已建的 `PluginToolInvoker` 端口接入，审批矩阵（never_ask/on_risk）原样保留。P07 不参与（一方受信代码无需隔离执行）；P10 批三负责安装/激活装配；P05 侧按 collaboration-baseline 第 7 节核对接线回执提取；P22 将旧插件整体（Go/Python/UI/cmd）建资产条目销账。

建议子批次：

1. **P14-5a 内核收编**：`kernel/` 拷贝为 `packages/office-kernel`（去除其 node_modules/构建产物，`native.ts` 与 render-font/metafile 依赖审计后决定保留或裁剪）；KernelHost 端口适配平台 secrets/artifacts。
2. **P14-5b 工具面接入**：16 操作逐个映射到 PluginToolInvoker + 审批规则；propose/confirm/reject 与 P14 批一 Proposal/CAS 链路对拍；Python 引擎 golden 测试抽样对拍（docx/pptx/xlsx 各一）。
3. **P14-5c 编辑器/UI 面**：旧 UI 与 preview 前端的静态资产服务策略（保持现有前端不变原则下的挂载方式）单列评估。

## 3. 相互协调点汇总

- **P07**：两个批五均不要求隔离执行（渠道适配器与 Office 内核都是一方受信代码）；P07 面不变。
- **P10**：批三（Cordis 受信装配）落地后，渠道适配器走 `channelAdapters` 缝隙、Office 走 PluginToolInvoker，均不需 P10 新增能力；若未来引入三方渠道插件再回到 P07/P10 不受信路径。
- **P22**：五渠道 Go 插件与 keeco-office 旧资产（含 Python 引擎、自带 UI、Dockerfile/cmd）全部建资产清单条目，按「重写后销账」处理；23 个 cmd 中的渠道/Office cmd 随子批次逐个销账。
- **P05**：Office 提案/回执联动按 P14 计划 §1.4 由 P05 侧核对。
