# 自动化原生执行接线

本批接通自动化持久调度与真实原生 Run，不代表 P17、原页面旅程或全系统迁移已经验收。

## 行为

- 八个原自动化 HTTP 契约改为认证后的领域服务调用，包括任务创建/修改/启停/删除、写入结果查询及任务/运行读取。租户和 owner 只取自当前会话，不接受请求体伪造；分页在 owner 过滤后进行。数据库或执行装配缺失时明确拒绝，不返回空列表冒充已查询。
- 执行适配位于 `packages/execution-plane`。调度器先从安装、发布、批准及模型权威封存配置，核对读取到的系统指令与封存发布是同一版本，然后保存准备结果，再提交原生 Run。每个 occurrence 使用固定幂等键；成功、失败和取消从 Run 账本读取。
- 新增 `automation` 主体来源。持久 owner 及 scope 贯穿准备、接纳和实际派发，继续使用运行时当前账户、模型、Skill 和工具授权检查。明确的业务拒绝结算失败，基础设施不可用保持可恢复。
- `request_approval` 映射为所有工具审批，`auto_approve` 仅免除声明无副作用工具的审批，`full_access` 免交互审批但不免授权。幂等写入仍需审批。原自动化桥只传递 permission 字段，未发现它对三种策略的有效消费证据；此处是明确的 Node 执行策略，尚不能声称与旧插件逐操作风险策略完全等价。
- 模型选择不得扩大已封存发布：显式 modelId 必须匹配绑定模型的标识或目录 ID，否则拒绝。发布系统指令目前沿用协作执行的前置提示文本方式；更完整的发布 instructions/guardrails 语义仍待统一收口。
- `0091`/`0092` 保存 occurrence、原生 Run、旧 AgentExecution 的稳定对应关系。旧 ID 独立生成，未捏造 runtimeSessionId 或 conversationId。原生 Run ID 是跨账本逻辑引用；每次恢复核对 scope、owner、输入摘要、审批策略和发布闭包，丢失/冲突时不推断成功。原执行历史保留。
- API 通过官方 Cordis 插件轮询，并在 Run 接纳后唤醒原执行循环。CLI 在 bootstrap 创建根 Context，独立 worker 挂载同一插件并在自身有界 pass 中推进调度；自动化失败不阻断本次已有原生 Run 派发。关闭等待自动化事务后才关闭借用的池。
- `/api/v1/agent-executions/*` 提供真实原生状态、调用观察、终态结果和版本校验取消；旧 `/api/runtime/v1/*` 是相同 handler 的薄别名。其他租户或同租户其他 owner 不能读、取消或改插件。取消在运行锁内比较版本，并递增版本；在途调用仍按原账本规则收敛。
- 旧手动 trigger 的 runtime-session 适配尚未实现，现明确拒绝，不再只插入 tracking 行就报告执行成功。运行插件动态修订也明确拒绝，禁止只改展示 pin 却不改变执行闭包。历史终态结果可读，缺失执行权威的历史观察/取消不伪造效果。
- API 关闭改为分阶段等待各资源，某个业务 owner 清理失败后仍尝试其他 owner 和基础设施的清理，最后报告汇总失败。全平台初始化失败、超时和 OS 资源清理矩阵仍未因此完成。

## 验证

- `tests/automation-execution.pg.test.ts`：真实注册 Cookie、私有模型目录、持久发布夹具，经生产绑定权威和 HTTP 模型适配执行；检查原接口读回、系统指令、真实结果、用量和追踪。故障触发器在 Run 已提交后拒绝旧执行映射写入；关闭 API，独立 worker 恢复为同一个 Run，模型请求只发生一次。另覆盖 API 关闭后 owner 停用、跨个人租户访问、伪造 owner 和超出发布范围的模型选择。
- `tests/api-runtime-executions.test.ts`：原生调用观察、原/新路径相同投影，同租户不同 owner、跨租户访问拒绝；并发同版本取消恰好一次成功，陈旧版本不改账本；无实际原生执行时不制造成功；历史结果保留。
- `tests/run-approvals.test.ts`：内存与 PostgreSQL 增补版本取消反例；已有持久审批、撤权、恢复和预算反例继续回归。
- 调度/租约/围栏/暂停/删除/时区及 Cordis 实际锁等待沿用自动化基础测试。新增数据库用例使用独立 schema，不清空其他任务的测试数据。

模型服务为本地 HTTP 协议夹具，发布批准与配置记录由测试领域夹具建立，不冒充真实供应商或完整自助发布验收。台账不因本批接线自动提升 accepted。

## 仍须完成

后续执行边界修复：准备阶段与 `start` 原生接纳阶段遇到本执行器的 `unknown_capability` 均保留 occurrence 待恢复，不结算为业务失败。PostgreSQL 生产装配测试分别注入两阶段缺能力，验证零 Run/模型副作用，再由有能力 worker 执行成功；包含上下文协议的三文件 23 项复验通过，日志 `/tmp/keeco-context-final-focused.log`。

1. 旧协作 waiting-input/approval 到精确内层调用的映射已在后续批次接通，见 [审批桥接](2026-09-22-collaboration-native-approvals.md)；原页面操作验收仍未完成。
2. 冻结前端的 `fromAutomationRunWire` 未传递 conversationId，“查看结果”同时要求 sessionId 与 conversationId；仅在后端添加字段无法修复此适配。本批提供真实旧执行结果接口，不用 Run ID 冒充会话 ID，原页面导航仍为缺口。
3. 原生产 runtime-session、手动触发、可修订插件目录及运行配置语义，以及旧 AaaS 安装 ID/可见性的数据迁移仍需接续。当前自动化执行使用 Node 已安装 Agent 的 ID。
4. 旧自动化数据及执行关联迁移、真实工具逐操作风险策略、多副本/每个崩溃点和真实供应商/原页面联合验收。
5. API 逐端点业务效果证据、完整 S0—S4 与生产切换门禁。无提交、无发布、无生产数据切换。

## 检查记录

- 第一轮完整 `npm run check` 在后端测试结束后退出 1：2954 项通过、1 项失败、26 项跳过。失败为机器主体测试固定来源列表未包含新增 `automation`；已补新来源及其用户绑定校验，不放宽未知来源拒绝。日志 `/tmp/keeco-automation-connected-check.log`。
- 修正并补充能力不足后，相关 6 文件 / 65 项通过，覆盖自动化、原执行接口、机器主体、审批、调度及个人空间删除；日志 `/tmp/keeco-automation-final-integration.log`。
- 自动化关闭故障用例增加后，该生产装配测试文件 6 项通过；验证 owner 明确报错时 Cordis disposal 不能作为成功凭据，API 仍尝试关闭数据库池并返回聚合失败。日志 `/tmp/keeco-automation-shutdown-tests.log`。
- 原前端 3 个契约基线只读校验通过；前端源码未改。接口台账仍为 536 项（440 partial、95 implemented-unverified、1 explicitly-unsupported、0 accepted）；当前另有 140 条 Node 路由，包含共享工作区同期增量，数量不表示业务验收。
- 第二轮完整检查的 lint、类型、后端 **268 文件 / 2960 项通过**（另 2 文件 / 26 项跳过）、前端 **390 文件 / 2984 项通过**、完整构建全部通过；最后仅 `apps/cli/tsconfig.json` 格式失败，因此该命令仍记为退出 1，日志 `/tmp/keeco-automation-connected-check-final.log`。已机械修正该文件，不把失败命令改记为成功。
- 检查期间将 worker 的 Cordis 插件挂载移至 CLI bootstrap，业务包仅交付执行适配并调用资源 owner 的排空方法。该最终装配另外通过 **3 文件 / 12 项回归**（自动化生产路径、CLI worker、原生产执行接线）；日志 `/tmp/keeco-automation-bootstrap-regression.log`。工具类型及改动文件 lint 复检通过，日志 `/tmp/keeco-automation-bootstrap-tool-types.log`、`/tmp/keeco-automation-bootstrap-lint.log`。共享工作区还有其他任务同期修改，完整测试总数对应其执行快照，不全部归为本批成果。
- 最终全库格式复检通过（`/tmp/keeco-automation-final-format-check.log`），前端基线、台账只读校验及 `git diff --check` 通过。格式修正不涉及业务行为，没有再次把全量测试重跑为新的完成证据。
