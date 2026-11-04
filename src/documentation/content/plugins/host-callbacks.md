# Host 回调 API

- 状态：现行
- 代码：`backend/internal/bootstrap/apihttp/router.go`（挂载 `/host/v1`）、`backend/internal/modules/messaging/transport/http/host.go` + `integration/hosttoken`、`backend/internal/modules/document/transport/http/host.go` + `integration/hosttoken`
- 上位文档：[插件生态开发指南](./README.md)

Host 回调是**插件 → Host** 的反向调用，用于插件必须依赖平台权威才能完成的事：把入站事件交给平台、读写平台文档。它们不是 Provider operation，也不出现在 manifest 的 `policy.operations` 里。

## 通用规则

1. **能力凭据，不是账号。** 每个回调都用 `Authorization: Bearer <hostToken>`。token 由 Host 在调用/激活时下发（channel 通过 `activate.callback.token`，MCP 工具通过 `_meta.tlaic.hostToken`），HMAC 签名、短期有效、按受众隔离：渠道和文档 token 最长 2 分钟。两种受众互不可用，也不能用于浏览器会话或其他工具。
2. **凭据里带范围。** token claims 决定可操作的 `installation`/`account` 或文档 `Grant`（documentId、version、digest、可选的 slide/element/block/sheet）。路径参数与 claims 不一致直接 404/401，不会退化为更宽的权限。
3. **幂等。** 有副作用的回调必须带 `Idempotency-Key`；Host 以它去重并返回同一结果。
4. **不回显文案。** Host 只返回 typed `status`/`code`，插件也不应把 Host 的错误码转成用户可见文字。
5. **`Cache-Control: no-store`**，响应体只有 JSON。

## 渠道入站：`POST /host/v1/channels/{installation}/inbound`

调用方：channel 插件（如 `plugins/builtin/channel/feishu`）在解码平台事件后。

请求头：`Authorization: Bearer <token>`、`Idempotency-Key: <providerEventId>`、`Content-Type: application/json`。

请求体二选一（schema：`plugins/spec/channel-inbound.request.schema.json`）：

```json
{
  "message": {
    "accountId": "…",
    "providerTenantId": "…",
    "providerEventId": "…",
    "providerConversation": "…",
    "providerUserId": "…",
    "text": "…"
  }
}
```

```json
{
  "binding": {
    "providerUserId": "…",
    "providerTenantId": "…",
    "code": "1234",
    "providerConversation": "…",
    "acknowledgeText": "…"
  }
}
```

- `message.accountId` 必须等于 token claims 的 `accountId`；`providerEventId` 必须等于 `Idempotency-Key`。
- `binding` 用于把外部用户绑定到平台身份（带验证码），受速率限制。

响应（schema：`channel-inbound.response.schema.json`）：

| HTTP | 体                                                           | 含义                                              |
| ---- | ------------------------------------------------------------ | ------------------------------------------------- |
| 200  | `{"status":"accepted"}`                                      | 已接收                                            |
| 200  | `{"status":"duplicate"}`                                     | 幂等键已见过，视为成功，不要重投                  |
| 400  | `{"code":"invalid_request"}` / `{"code":"binding_rejected"}` | 请求无效；不要重投                                |
| 401  | `{"code":"denied"}`                                          | token 无效或过期；重新 `activate` 换 token 后重投 |
| 404  | `{"code":"not_found"}`                                       | 路径 installation 与 claims 不符                  |
| 429  | `{"code":"rate_limited"}`                                    | 退避后重投                                        |
| 503  | `{"code":"unavailable"}`                                     | Host 暂不可用；重投                               |

插件侧的正确做法：只有 200 才算投递成功；其他状态必须保留平台侧的重投能力（例如不向飞书 ack），不能静默丢弃。

## 文档存取：`/host/v1/documents/*`、`/host/v1/attachments`

调用方：需要读写平台文档的工具插件（如 `plugins/builtin/tool/linkee-office` 的 `runtime/httpstore`）。token 来自 MCP `_meta.tlaic.hostToken`，claims 里的 `grants[]` 逐文档、逐版本授权。

| 方法 | 路径                                             | 作用                                                                               |
| ---- | ------------------------------------------------ | ---------------------------------------------------------------------------------- |
| GET  | `/host/v1/documents/{documentID}`                | 读取被授权版本的文档                                                               |
| GET  | `/host/v1/documents/{documentID}/proposals`      | 读取待提交的修改提案                                                               |
| GET  | `/host/v1/documents/{documentID}/receipts/{key}` | 读取某次提交的回执                                                                 |
| POST | `/host/v1/documents/{documentID}/commit`         | 提交修改：`{expectedVersion, revision?, proposals?, receipt{key,digest,response}}` |
| POST | `/host/v1/documents/{documentID}/preview`        | 发布当前授权版本的派生预览：`{version,digest,content}`；`content` 为 Base64 字节   |
| GET  | `/host/v1/attachments`                           | 下载附件                                                                           |
| POST | `/host/v1/attachments`                           | 发布附件                                                                           |

- Grant 之外的文档、版本或 digest 一律 401/404。
- `grants[]` 为空不代表全权访问：既有文档的读取、提案、回执和更新都会被拒绝。空 Grant token 只支持创建流程提交 `expectedVersion=0`、`version=1` 的首个 revision；后续访问必须由 Host 签发对应文档 Grant。
- 提交用乐观并发：`expectedVersion` 不符返回 409 `version_conflict`。`Idempotency-Key` 必须等于 `receipt.key`：同 key 同内容重放返回 `{"receipt":…, "replayed": true}`，同 key 不同内容返回 409 `idempotency_conflict`。发布附件时该头必须等于 attachment ID。
- 插件把回执 `key` 作为结果的一部分返回，供 Host 记录为制品，而不是自己描述"已保存"。
- 预览发布仅接受 `render` / `read` 凭据，路径、版本及摘要必须与授权和持久化文档一致。内容上限 20 MiB，JSON 请求上限 40 MiB；通用事务和 MCP 响应上限不变。Host 生成不可变附件 ID、文件名和类型，插件不能指定路径、所有者或任意附件 ID。SVG 必须具有标准根命名空间且不含 DOCTYPE；PDF 必须与授权原文件字节一致。响应仅返回附件元数据，不传回大字节，也不修改工作文档。相同文档摘要与预览内容产生同一附件 ID，复用既有不可变附件存储的幂等检查。

## 与合同的关系

```text
Host ──invoke(合同方法)──▶ 插件        // 合同：manifest 声明，Descriptor 约束
Host ◀──callback(/host/v1)── 插件      // 回调：token claims 约束，不在 manifest
```

新增回调需要：在对应领域模块的 `transport/http/host*.go` 增加路由，在 `integration/hosttoken` 定义独立受众，把 schema 加进 `generate-cordis-plugin-spec` 的输出。不得复用另一受众的 token，也不得让回调接受长期账号凭据。
