# P21b 独立安全与故障审查

2026-09-19，独立审查初始快照；后续 root 授权同一审查者在 WebSearch 域内修复，
不改 usage 包、WebSearch usage.ts/index.ts、API 或根 metadata。MCP 保持冻结。

## 修前实证

只运行 memory 与自有 127.0.0.1 HTTP fixture，无 PG、公网、真实密钥。
复现脚本 `/tmp/p21b-independent.mjs`；不可覆盖的修前结果
`/tmp/p21b-independent.log`；初始源码 SHA-256 `/tmp/p21b-independent-before.sha256`。
运行：`PATH=/Users/zhpeng/.nvm/versions/node/v24.18.0/bin:$PATH node --import tsx /tmp/p21b-independent.mjs`。

1. **P1：JSON 转义绕过本次 provider key 脱敏。** 修前 `service.ts:412-420` 在 JSON.parse
   前替换原始 secret 字符串；恶意 Serp 对端把每个字符写成合法 `\uXXXX`，wire body 不含
   secret，解析后返回 title/snippet 却包含完整 key。实证 resultLeaksSecret=true、wire=1；
   auditLeaks=false。本次仅使用 synthetic fixture secret，没有读取或泄露真实凭据。
   必须对已解码的结果字段（包括 URL）递归处理，不能只处理原始 JSON 字节。
2. **P1：同一次 provider 授权已读到新策略却返回旧 ACL。** 修前 `service.ts:386-398`
   先 current() 读旧 ACL，再 read() 得到新 revision，只检查新 provider 字段，最后 return
   旧 ACL。探针在第二次读取前通过真实 service.putACL 提交撤销，并返回实际 memory store
   最新事实：revision=2、whitelist=[]；仍观测真实 provider wire=1、search 成功。这不是
   任意外部适配器伪造过期值，也不是最后一次读取后不可避免的纳秒级竞态。
3. **P2：计量等待期间撤销 provider 后仍发布结果。** 在真实 usage.record 等待阶段通过
   service.putPolicy 提交 providerEnabled=false，最终 search 仍成功。最终检查只有主体权限，
   未重新检查 provider/凭据/ACL 当前策略。此前网络执行本身已发生，计量成功事实不应被抹掉；
   但撤销后结果发布应拒绝，与动态撤权约束一致。
4. **计量事实缺口（与 usage owner 协作确认）。** 修前 execute 仅 work 成功返回后赋 bytes，
   非 2xx、解析失败、已读取部分 body 后取消/超时会计为 bytes=0；没有真实 requestCount、
   status、errorCode。补充事实应在实际 HTTP request.end/decoded chunk 累计，不能把
   admission 或 transport.request 调用次数伪装成已发送请求。

## 已成立的边界，不误报为缺陷

- BoundCredentialCodec 对 tenant/provider/origin 三种换绑均拒绝，实测 [true,true,true]。
- 自有 `/hang` 的真实 socket 在 deadline 后关闭，API 返回 deadline_exceeded，openSockets=0，
  usage.success=false。标准 owned 网络取消路径可用。
- 故意构造永不响应 signal 的 borrowed authority，close 确会等待该读取；release 后 cancelled，
  wire=0。原报告已明确该外部端口必须使用有界身份/数据库连接，此处列为接线契约，不把一个
  故意违反契约的 adapter 说成现有实际身份服务必然挂死。事务/审计/计量不能 race 后遗弃提交。
- DNS resolver 使用可取消 Resolver；实际 socket 固定已检查地址并校验 remoteAddress；每次
  redirect 重做 DNS 与 ACL。没有采用随机公网请求“验证” SSRF，也未对 TLS/真实 provider
  可用性作无实证声明。

## 修复与复验

root 已批准并由本审查者修复以上可复现问题及中性计量事实；以下为最终复验结果。
新 UsagePort 必需字段已与 usage owner 对齐：status 为 succeeded/failed/cancelled/truncated/
refused，errorCode 为 string|null，requestCount/bytes 为实际非负累计，success 仅
succeeded/truncated 为 true。sentBytes 未测，由 usage adapter 显式存 null。

### 已完成修复（13:08 快照）

- `providers.ts` 在 JSON 解析后处理所有会发布的结果 title/URL/snippet；嵌套结果入口最终
  使用同一处理器，URL 含原文或百分号解码后的当前密钥则不发布该链接。provider error
  只产生固定 upstream_error，不返回远端错误文本。修前原始字节替换已删除。
- `service.ts` providerPolicy 只使用一次经当前主体授权读取的 PolicyRecord，把 provider
  条件与 ACL 放在同一个 revision；不再先取 ACL 后读取另一个 revision 并丢弃其 ACL。
- `network.ts` 保留本次实际观察到的地址/host/origin，不以第二次 DNS 答案替换既有目标。
  每个 redirect 的目标均可重新授权，非标准端口 exception 在 DNS 后再核验；响应携带
  内部 revalidate 闭包，service 在计量之前及最终发布之前重新验证当前 provider/凭据/ACL。
  计量等待期间发生撤销会拒绝发布，已实际执行网络的计量事实保留，不伪造成未执行。
- 每次实际 request.end 返回后累计 requestCount；每个已解码 stream data chunk 累计 bytes，
  包括超出保留 limit 的最后一个 chunk。redirect 未消费的响应正文不编造字节。取消、
  非 2xx provider、JSON 解析拒绝、超长输出等由 catch 使用同一累计器，均不重置为零。
- `UsagePort` 新增必需 status/errorCode/requestCount，success 为 succeeded/truncated 时 true；
  实际读取后被拒绝为 failed，发送前策略/WAF/限流拒绝为 refused，取消或超时为 cancelled，
  超时 errorCode 仍是 deadline_exceeded。截断返回为 truncated，bytes 不是最终输出长度。
  HTTP fetch 原合同允许返回非 2xx statusCode；其 succeeded 表示 fetch 完成，未改写旧合同。
  sentBytes 未测；对应 usage owner adapter 以 null 表示未知。

### 复验结果

- `/tmp/p21b-independent-after.log`：resultLeaksSecret=false；策略混读反例和计量阶段撤销
  均变为 policy_denied；credential 三种换绑仍拒绝；deadline 后 socket=0。
- 原脚本中的 `observedLatestBeforeWire` 是修前命名，修复后读取次数减少，该第 3 次读取已
  移到响应后的重新授权。不能用该字段名声称“仍在撤销后发送”。新增源码回归直接在真实
  server 收到请求时读取当前 store：每个到达的请求均有 fixture.test 白名单；撤销后的
  结果发布被拒绝。修前则请求到达时白名单已清空，且最终仍成功。
- 作者定向 memory/HTTP 测试 **45/45**，包括原 32 项和新增 13 项：JSON unicode 转义
  title/URL/snippet/错误、策略混读、provider/ACL 发布期撤销、非 2xx/坏 JSON/超大 body
  已接收字节、redirect 次数、截断完整 chunk 字节、收到头前取消、deadline 部分 body、
  WAF 零 wire，以及 DNS 期间撤销非标端口例外。
- 未执行 PG、未访问公网、未改 API/根 metadata/usage 包/其他协议。现有 5 项 WebSearch PG
  测试需 root 在 usage 接点合入后串行重跑。新计量表/usage adapter 的验证由 usage owner
  和 root 负责，本报告不替他们声称通过。

命令与日志：

```sh
PATH=/Users/zhpeng/.nvm/versions/node/v24.18.0/bin:$PATH npx tsc -p packages/websearch/tsconfig.json
PATH=/Users/zhpeng/.nvm/versions/node/v24.18.0/bin:$PATH npx vitest run tests/websearch.test.ts tests/websearch-http.test.ts
```

构建 `/tmp/p21b-independent-tsc.log`，测试 `/tmp/p21b-independent-tests.log`；
定向测试严格类型检查 `/tmp/p21b-independent-types.log`，lint
`/tmp/p21b-independent-lint.log`，format `/tmp/p21b-independent-format.log`。

当前保留的接线约束：没有用 race 遗弃借用身份/store/audit/usage 的提交；其适配器必须提供
真实数据库/Redis/身份读取的 deadline。最终重新授权是最新快照检查，不宣称多个外部权威
之间已有分布式原子事务。查询结果的 DLP 为已知模式和本次已知密钥处理，不宣称能识别
恶意对端任意自定义编码或任意隐写。生产认证、非模型usage装配、根启动、原页面和真正
第三方 provider 可用性依旧属于整体验收，不能由这组回环测试替代。

交付冻结：2026-09-19 13:08。包级 tsc、本域测试严格类型检查、定向 ESLint、Prettier
均通过；最终 memory/HTTP 45/45。修后源码 SHA-256：`/tmp/p21b-independent-after.sha256`。
本写窗释放给 root；usage.ts/index.ts 始终由 usage owner 持有，未改其文件。
