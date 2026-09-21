# 协议规范档案（P25a）

状态：P25a 归档与可执行校验已完成；P25b–e 生产适配与独立互操作待办。本档案是静态规范基线，不代表任何协议已在本仓库运行时实现。

- 采集日期：2026-09-19
- 归档位置：`tests/fixtures/protocols/`（official/ 为字节级官方原件，samples/ 为自著正/反样例）
- 锁定清单：`tests/fixtures/protocols/sources.lock.json`（记录每份文件的来源 URL / ref / commit、sha256、字节数、许可来源与适用范围、每条样例的校验预期）
- 校验入口：`node scripts/protocols/validate-protocol-fixtures.mjs`（本地校验）、`node scripts/protocols/collect-protocol-sources.mjs`（联网重下并比对摘要，不写入仓库、永不执行下载内容）

## 版本基线（与 docs/plans/2026-09-19-protocol-baseline-review.md 一致）

| 协议          | 归档版本                | 地位                                            | 上游来源                                                                                                                             | 锁定方式                                                                                  |
| ------------- | ----------------------- | ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------- |
| MCP           | 2026-07-28              | 正典（canonical）                               | modelcontextprotocol/modelcontextprotocol，tag `2026-07-28` → commit `5f5440bb…3b267`                                                | `official/mcp/schema-2026-07-28.json`                                                     |
| MCP           | 2025-11-25              | 兼容（compat-only，单独归档，不作为新集成目标） | 同仓库，tag `2025-11-25` → commit `38c84e9f…fcaf3`                                                                                   | `official/mcp/schema-2025-11-25.json`                                                     |
| ACP           | v1（钉在 tag `v1.4.0`） | 正典                                            | agentclientprotocol/agent-client-protocol，tag `v1.4.0` → commit `a213df52…a234`（2026-07-06）                                       | `official/acp/schema-v1.json` + `official/acp/meta-v1.json`                               |
| A2A           | 1.0.0                   | 正典                                            | a2aproject/A2A，tag `v1.0.0` → commit `17369575…7a1`（2026-03-12）                                                                   | `official/a2a/a2a-v1.0.0.proto`（a2a.json 是非规范性生成物，tag 上未提交，故不归档）      |
| Agent Plugins | 1.0.0                   | 正典                                            | agentplugins/agent-plugins-spec，仓库无 tag；钉在 schemas/1.0.0 最后触碰 commit `d92e6f44…79e2`（2026-07-19，内容与 main HEAD 一致） | `official/agent-plugins/plugin.schema-1.0.0.json` + `mcp.schema-1.0.0.json`               |
| ACP v2        | Draft                   | **未归档**                                      | 同仓库 `schema/v2`（main）                                                                                                           | 仅在此声明地位，防止与 MCP SDK 2.x 混淆：SDK 2.x 是 SDK 大版本（稳定），ACP v2 是协议草稿 |

每份官方文件的精确 sha256 / 字节数 / 下载 URL 见 sources.lock.json 的 `entries`；`referenceDigests` 记录未入库的规范文本摘要（Agent Plugins `spec/1.0.0.md`，CC-BY-4.0）。

## 许可

| 来源            | 许可                                   | 说明                                                                                                                                          |
| --------------- | -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| MCP（两个版本） | MIT OR Apache-2.0                      | 锁定 commit 的 LICENSE 声明正处于 MIT → Apache-2.0 过渡期：新规范贡献为 Apache-2.0，未获再许可授权的历史贡献仍为 MIT。再分发前按文件核对      |
| ACP             | Apache-2.0                             | 锁定 commit 的 LICENSE                                                                                                                        |
| A2A             | Apache-2.0                             | 同上；a2a.proto 为规范性产物                                                                                                                  |
| Agent Plugins   | schemas Apache-2.0；规范文本 CC-BY-4.0 | LICENSE.md 只存在于 main HEAD（`ff8ab5e3…`），在锁定的 schema commit 处不存在（后补）。本档案按 main HEAD LICENSE.md 记录，并如实记录该时间差 |

## SDK 精确版本（npm，含 integrity，采集时 tarball 摘要已联网复核）

| 包                                         | 版本   | 许可       | 默认行为要点                                                                                      |
| ------------------------------------------ | ------ | ---------- | ------------------------------------------------------------------------------------------------- |
| @a2a-js/sdk                                | 1.2.0  | Apache-2.0 | A2A 官方 SDK 组织                                                                                 |
| @agentclientprotocol/sdk                   | 1.4.0  | Apache-2.0 | 与 schema v1 对齐                                                                                 |
| @modelcontextprotocol/sdk                  | 1.30.0 | MIT        | 采集时仍为 npm latest；1.x 线面向 2026-07-28 之前的线协议时代                                     |
| @modelcontextprotocol/client               | 2.0.0  | MIT        | **默认走 legacy（2025-11-25 时代）协议**；要按 2026-07-28 现代语义工作必须显式钉住/请求现代线协议 |
| @modelcontextprotocol/core / server / node | 2.0.0  | MIT        | 2.x SDK 家族                                                                                      |

各包 integrity（sha512）与 tarball URL 见 sources.lock.json 的 `sdks`。注意命名空间混淆风险：MCP "SDK v2" 与 ACP v2（Draft）无关。

## 校验覆盖范围（如实声明）

- MCP / ACP / Agent Plugins 样例：用 ajv 2020-12 直接对官方 JSON Schema 校验。Schema 中出现的全部 `format` 关键字（byte、uri、uri-template、int32、int64、uint16、uint32、uint64、double）都注册了**类型化**校验器（数值格式为 ajv `{ type: 'number', validate }` 描述符并做整数/宽度检查——普通函数会被 ajv 当作纯字符串格式而从不校验数值，这是 review2 修复的假阳性）；另有 format gate 遍历全部官方 schema 的 `format` 关键字，未注册格式直接拒绝运行，strict:false 无法静默放过。
- A2A 样例：tag 上无官方 JSON Schema，用**自写的 proto 子集校验器**（由锁定的 a2a.proto 派生）。**wire 方法表 = 锁定 proto 的 service rpc 名，按 1.0 JSON-RPC 绑定原样 PascalCase 上线（SendMessage、GetTask、CancelTask 等，spec §9.1/§9.4）；0.3 slash 名（message/send、tasks/get…）是上一代 wire 协议，1.0 端点不做透明别名——反例直接拒绝**（官方 SDK v1.2.0 原生 handler 行为一致，见矩阵探针注）。支持范围：消息字段与 REQUIRED 标记、proto3 JSON 命名（lowerCamelCase 或原名二选一，同时出现即拒绝）、oneof 互斥、枚举符号或整数、标量宽度（32 位整数=整数数值且范围精确；64 位=数值或十进制字符串，BigInt 边界；float/double=有限数值或 NaN/Infinity 字符串；一律不做 String()/Number() 强转）、bytes-base64、repeated 必须为数组、JSON-RPC 响应信封（id ∈ string/number/null，result 与 error 互斥，error 需整数 code + 字符串 message）、出现的 well-known type（Timestamp=RFC 3339 字符串、Struct=对象、Value=任意 JSON、Empty={}），未知 `google.protobuf.*` 一律失败（fail closed）。**不支持（遇到即 fail-closed 拒绝而非跳过）**：map 字段值形状、解析器无法归类的字段类型。**不支持**：JSON-RPC 以外的绑定（gRPC、HTTP+JSON）、字段默认值发射规则。这是子集校验器，不是完整 protobuf 实现，不称为完整协议符合性检查。升级路径（引入官方 SDK/protobufjs）作为集成建议写入 P25a 报告。
- 所有文件读取经中央读守卫（`guardedReadBytes`）：安全相对路径 → 已声明（或声明目录之下）→ lstat 常规文件（symlink 不取内容）→ realpath 闭包在 fixture 根内，然后才 `readFileSync`；行为测试以 preload 包装 `fs.readFileSync` 证明逃逸目标**零读取**。
- 反例（既是锁定负样例也是篡改测试，篡改场景均先重算样例 sha256/bytes，证明拒绝来自语义而非 checksum）：
  - oneof：`samples/a2a/part-both-oneof-members.json`（Part 同时设 text+data）
  - 字段别名：`samples/a2a/message-duplicate-field-alias.json`（messageId 与 message_id 并存）
  - well-known type：`samples/a2a/tasks-get-bad-timestamp.json`（Timestamp 序列化成对象）
  - 未知字段：`samples/a2a/message-unknown-part.json`（Part 出现 "kind" 判别字段）
  - 标量宽度：`samples/a2a/message-send-bad-history-length.json`（int32 historyLength=1.5）；篡改测试另证 `[1]`（数组不被 String() 强转）拒绝
  - 数值 format：`samples/acp/client-initialize-request-int64-overflow.json`（id=1e30 越出 int64）
  - 响应信封：`samples/a2a/tasks-get-response-bad-id.json`（id 为对象）、`samples/a2a/tasks-get-response-both-result-error.json`（result 与 error 并存）
  - 方法时代（era）：`samples/a2a/message-send-legacy-method.json`（0.3 名 message/send 配 1.0 body——混合协议）、`samples/a2a/tasks-get-legacy-method.json`（0.3 名 tasks/get）
  - 枚举 / MCP 时代拆分 / 包清单与服务器边界等：见 sources.lock.json 各条目 `validations`/`checks` 与 tests/protocol-snapshots.test.ts
- 锁定清单本身先做结构校验（fail closed）：未知规则名、未知判定值（如 `expect` 非 valid/invalid）、悬空跨文件引用（未声明 / 越界路径 / 种类不符 / realpath 越出 fixture 根）都会在读取样例字节之前被拒绝。

## 采集与复核记录

- 2026-09-19：`node scripts/protocols/collect-protocol-sources.mjs` → 15/15 全部重下并摘要一致（7 份官方 schema/proto/meta + 1 份参考摘要 + 7 个 SDK tarball integrity）。官方字节此后未再变化，历轮校验均对照锁内摘要。
- 2026-09-19（首轮）：validator → 182 checks / 0 failed / 65 schema validations；review2 反例固化后 → 195 / 67；方法时代修正（PascalCase 正例 + slash 反例）后 → **201 checks / 0 failed / 67 schema validations，exit 0**；tests 16 → 26 → **28 全通过**。
- 2026-09-19（第三轮）：SDK 回环探针（独占临时目录 /tmp/p25a-sdk-probe-v1，`npm install --ignore-scripts @a2a-js/sdk@1.2.0`，安装后 integrity 与 sources.lock 逐字节一致）→ `node probe.mjs` PASS：同一原生 handler 接受 `SendMessage`、对 `message/send`/`tasks/get` 返回 `-32601`、`GetTask` 未知任务返回 `-32001`；slash 名仅存在于独立 `compat/v0_3` 模块。该探针无模型/无网络对端/无 PG/无密钥，不触碰仓库依赖。
- 下载内容仅哈希比对，从未执行；仓库 node_modules 与 lockfile 未动。
