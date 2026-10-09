# 共用参考资料组装端口：P2 增量验证

日期：2026-10-07。范围：授权参考资料的检索与来源封装。任务工作状态、完整 ContextPack、长期记忆版本/更正/遗忘/派生失效仍未实现。

## 已实现

`agent-runtime/context-references.ts` 定义中立 `AgentReferenceRequest`、`AgentReferenceAssembly` 和 `AgentReferenceComposer`。请求只包含服务端 Run、principal、scope、reference、Session 与取消信号。检索 Provider 不再接收或复制整个 transcript、技能或工具 schema。原 `@keeco/agent-context` 类型导出保留兼容。

结果带有 `agent-references-v1` 契约版本、请求身份和材料清单。清单包含来源 ID、来源版本、原文与 SHA-256 摘要。消费端核对请求身份、契约版本、来源唯一性及原文摘要；未知版本、跨身份返回、重复来源、内容漂移都拒绝。身份仅用于校验，不进入模型内容；它不能替代来源所有者的当前授权检查。

普通 `AgentContextService.assemble()` 与原生 `registerReferenceComposer()` 共用同一个检索端口和 `projectReferenceAssembly()` 序列化。普通路径按来源产生 user-role 消息及持久化的 `context.contributions`；原生路径在一个 user-role context 中按相同顺序连接这些 JSON 封装，由现有 Session 快照机制留存。两条路径保留来源/版本/digest，均不能将参考材料提升为 system instructions。

API 和独立 worker 将 `agentContext` 注册为原生参考资料端口，Memory Provider 只向该服务注册一次。新增来源、移除来源、同 ID 替换版本都能在两条路径的下一次组装生效，无需重复原生注册。原生 generation 的卸载只撤回适配器，不释放借用的 Composer。worker 的 trusted-local 模式继续排除参考资料读取。

默认实现并发读取独立来源，输出顺序按来源 order/ID 固定。每个 Provider 获得独立的最小身份副本。撤下任何参与来源都会使本次读取失败；普通运行即使已读完材料、仍在等待历史策略，也会被撤销信号中止。一项来源失败会取消未完成的同组读取。服务释放及调用取消能结束不响应信号的 Provider；后续读取不复用旧值。

保留原有失败策略：普通组装失败向上返回；原生注册仍按 optional 设置记录诊断并省略整个参考资料组。新增多来源场景中不发送半份成功快照。来源所有者仍负责成员、资源与派生权限；本次不承诺对已持久化的历史材料完成失效传播。

## 原文保护与替换能力

原生 `PromptContext` 新增可选 `interpolate` 标记。默认模板行为保留，参考资料适配器显式关闭插值。因此用户记忆中的 `{{secret}}`、未知变量和模板代码按原文字面进入模型，不被展开或引起组装错误。中文、emoji、指令式参考原文均保持内容与摘要一致。

通过构造参数可为 `AgentContextService` 注入另一个 `AgentReferenceComposer`。替代实现无需导入 Harness、模型 SDK 或 Memory 数据库。来源注册归所选 Composer 所有，不能一边使用替代 Composer、一边在被绕过的本地 registry 注册来源而静默丢失。契约测试用默认 registry 和一个独立实现分别驱动普通/原生消费路径。

本次只统一参考资料部分。历史消息策略、可信技能、工具清单和执行工作状态尚未全部通过同一 ContextPack；不能据此宣称完整 Composer 已统一。

## 验证

19 个定向测试文件、178 项最终通过。扩大回归发现生产接线测试仍调用工作区已移除的 `/api/v1/collaborations` 写入口；改用现有 Session drafts/inputs 后单独复跑通过。没有恢复退役接口，也没有修改产品路由。

生产测试还纠正了按 Run 个数假定模型调用数的旧断言：多智能体根 Run 可以在收到子结果后再次调用模型。现在核对真实本地模拟供应商请求数与 usage 数相等、usage/trace 请求 ID 集合相等、实际 usage 值及每条 trace 输入大小均存在。测试运行于独立 PostgreSQL schema，完成后删除该测试 schema；未请求真实模型或重放用户任务。

覆盖：

- 两个参考 Composer × 普通/原生路径，共用来源封装和身份验证。
- 动态新增/撤下/替换来源、旧 disposer 不撤下新注册、独立来源并发且输出稳定。
- Provider 最小请求、身份副本、跨 Run/Session/principal/scope 结果拒绝。
- 内容摘要漂移、重复来源、未知契约版本拒绝；原文不提升信任级别。
- 读取中撤销、策略等待中撤销、失败取消其他读取及服务释放。
- 原始工具调用/结果配对、用户修正、可信技能、普通 Run 保存的来源与实际请求一致。
- 既有 Office 回源、Context 策略、输入大小、原生生命周期、API/worker 与 Skill 接线回归。

后端构建、工具/测试 TypeScript、改动代码 ESLint、`git diff --check` 与架构边界检查通过。架构检查保留既有 Cordis loader YAML 基线例外。

本地 API 仍由现有 `scripts/dev.ts` 管理，进程工作目录为当前 KeeCo。8080 就绪接口返回 HTTP 200、development/ready，页面源码指向 Vite 客户端与工作区 `/app/main.tsx`；未切换配置或服务快照。

## 成本与后续

本次减少检索侧的无关输入复制，并建立来源接入的一致入口。原生来源封装增加少量审计元数据；没有测得或宣称新的实际 token/费用下降，也没有更改实际运行的 `full` 策略。

下一步是在这个入口之上接入有来源水位的任务工作状态，再统一历史工作集。长期记忆的个人偏好更正、撤销、导出与企业来源失效仍按既有阶段计划推进。
