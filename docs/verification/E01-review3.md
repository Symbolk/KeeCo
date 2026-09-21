# E01 第三轮审查：真实工具元数据与凭据故障关闭

继续完整 E01，不重置已有代码。上一轮新建 execution-binding 10 项、model-bound-client 3 项已由 Codex 独立复跑通过，但两个更深反例仍成立。修正这些问题后继续生产 resolver/plugin/API 接线与原任务全部验收。

## 1. 执行目标正确，工具元数据却仍取错目标

`dispatchAll` 的 execute 现在按 claim target 选择，模型目标反例已修复。但 step 的 sideEffectOf、capabilityVersionOf、toolSpecs，以及 admissionRefusal 的 describeCapability 仍遍历 targets 并取第一份声明，与实际 target 不一致。代码注释称 version/sideEffect/authorization 都对应同一目标，当前事实不支持。

Codex 纯内存复现：同能力 tool.review，两目标均支持；local 排在前，声明 version=1.0.0、sideEffect=none、宽松 object schema；sandbox 排后，声明 version=2.0.0、sideEffect=external-unknown、必须 approved=true 且禁止其他字段。Run pin 到 sandbox-review，模型发出 `{"unsafe":true}`。实际 sandbox.execute 被调用，工具 call 却记为 version=1.0.0、sideEffect=none、status=succeeded。

必须使工具描述、输入准入、版本和副作用在意图/领取/执行/恢复过程中保持同一份受权且固定的能力语义。目标约束下无可用能力就拒绝；有同名但不同版本/schema/副作用的另一目标不能代为授权，也不能将 external-unknown 降为 none 导致盲重试。不要仅更新注释或只给模型目标加测试。补工具版本冲突、schema 不同、未知副作用租约恢复、目标变化/缺失的行为测试，并验证内存/PG 契约所需增量。

## 2. 新 currentProvider 路径把撤销/故障降级为旧凭据

`createBoundModelClient` 当前 `.catch(() => null)` 后用 `current ?? binding.provider` 解密。已配置的权威查询失败或 provider 被删除时，不能继续使用旧快照密钥；这直接违反 fail closed。

Codex 用纯回环模型服务器测试两种 currentProvider：抛错、返回 null。两种均成功 generate 且各产生 1 次 HTTP 请求。请在查询已配置时，失败/缺失/非 active/凭据撤销均拒绝、零外部请求；异常不泄露密钥或数据库内容。纯凭据轮换仍允许，但当前行若跨 tenant/id 或 baseUrl/协议绑定语义已变化，不得把新凭据发往旧地址。不要用无声 fallback 隐藏授权存储故障。

验收须分别保留：同一次授权解析、轮换成功、lookup 故障拒绝、删除/禁用拒绝、语义漂移拒绝、零请求计数。provider 上游仍只使用本地回环 fixture，勿调用真实模型或访问真实配置。文件所有权和 PG/全量测试协调规则不变。
