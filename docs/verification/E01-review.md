# E01 中途契约审查与必修反馈

请读取本反馈并继续原 E01 任务，保留现有代码与通过的里程碑一，不从零重写。Codex 对初版契约的审查不是缩减范围，以下问题需在初版交付前修正并测试。原文件所有权/测试限制仍生效；完整 E01 未验收。

1. **分开行 ID 与不透明标识。** binding.ts 的 ID 正则拒绝既有 capability `test.echo`/`test.fail`/`test.side-effects`，也拒绝合法模型名 `org/model.v1:variant`。按原领域 schema 验证每类字段；不要给所有行 ID 随便扩宽正则。增加既有工具、模型别名/legacyModelIds 的回归。
2. **attempt 在 claim 后产生。** PG/内存的 claimDispatch 才生成 attemptId。step 的 call intent 不得冻结 attempt/generation。invocation 必须在派发时从真实 claim/attempt 生成并与命令一致；重派、恢复、rewind 均重新构造，旧 attempt 不能冒充新计量。当前 invocationOf 接受 attempt 的方向正确，更新契约第 6 条的相反说明。
3. **invocation 是受信元数据。** 当前 RESERVED_TOOL_INPUT_KEYS 尚无 invocation，新增 target 又读 command.input.invocation。不要让模型参数伪造 principal/binding；在 claim 后由服务端覆盖/构造，并从 toolUserArguments 排除，或放在真正的命令上下文。测试模型伪造字段零执行、旧 call input 伪造字段重启后不能控制身份。
4. **模型 pin 不能只有 ID。** 相同 routeId 可改 upstreamModelId/protocol；相同 providerId 可改 baseUrl。绑定应含非秘密语义摘要/不可变修订，派发复验实际模型、协议和外联目标。credential/key version 不纳入该摘要，纯密钥轮换仍可用。授权/配额/adapter/计量使用同次经验证解析。测试同 ID 配置漂移拒绝与只换密钥允许。
5. **批准要针对 revision 引用的具体 decision。** 候选整体 admissionStatusOf=approved 不足以证明 revision.decisionId 有效。批准 A→撤销 A→批准 B 时，旧安装 pin 到 A 的修订不能复活。核对 decision 对应候选/Agent/摘要及针对它的撤销；不因最新批准或最新 release 放行旧失效绑定。
6. **工具与技能版本事实要充分。** 插件 installationId、capabilityVersion 不能代替包/提供方修订和安装配置代际。P12 provider revision 与 P10 实际安装分别验证。技能现有 sourceDigest/manifestDigest 含义不同；v2 入口字节摘要不等于完整资产闭包摘要。明确每个新字段来源。测试同安装升级/收缩权限、技能 manifest 变化、v2 字节缺失/摘要错误、技能不得扩权。
7. **目标要求必须执法。** targetRequirements 不能仅入库；派发仍选第一个 canExecute 会绕过 sandbox/network 约束。对相同 capability 的 local/sandbox 两个实现，绑定要求 sandbox 时只能选满足要求者；无符合目标则零调用，attempt.targetId 与真实目标一致。
8. **同主体跨传输重试语义明确。** principal.source 是审计来源，不应无理由让 HTTP 重试原 WS requestKey 改变业务身份。定义并测试实际支持的 HTTP↔WS 幂等；retry/waiting_input/恢复是复验原绑定，不是解析当前默认模型/安装生成新闭包。
9. **不可变/旧数据。** readonly TS 类型不足以保证内存仓储语义，避免输入对象别名被后续修改而改变已接受绑定；测试提交后外部修改对象不会改变账本/闭包。保持旧终态可读，旧活动缺绑定拒绝自动续执行，不伪造用户。拒绝图语义可作为当前边界，但完整图式 Agent 执行仍必须列未迁移，不把底座接通当全任务完成。

首里程碑的 11 项路由测试和 ESLint 已由 Codex 独立通过。请继续完整真实主体→安装发布→模型/工具/技能→持久 Run→复验闭环，并在 E01.md 准确区分定向内存、待串行 PG、真实供应商与剩余图语义。不要为了过测削弱授权或删原测试。无需再向用户请求本任务授权。
