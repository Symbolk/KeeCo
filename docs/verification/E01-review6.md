# E01 第六轮：技能字节归属与工具调用上下文

2026-09-19 11:36 源码审查；第五轮 authority/dispatch/bound-client 共 68 项
已在 Codex 本轮组合验证中通过。以下是未覆盖的架构与授权要求，
不把源码判断写成已完成端到端复现。

## 1. 技能字节必须经过领域资源授权

`apps/api/src/execution-binding.ts` 的 v2 路径只依据 manifest 的 digest
计算全局 blob key 并直接 `blobs.openRead`。`SkillService.publishRevision`
只验证 manifest，`putAssetMeta` 是声明记录。上述代码没有核实该技能租户
对实际 Artifact 记录/字节的使用权。全局内容摘要不能替代资源授权。

请提供技能领域的窄字节读取端口，由可信资源记录关联到实际 Artifact。
入口必须核实 tenant、revision、entry digest/size 及资源状态，再读取内容；
保留同内容跨租户物理去重，但每个逻辑引用独立授权。不要通过补写未经验证的
asset metadata 或让调用方传任意 blobKey 来充当授权。
缺少资源证明时明确拒绝；需要实际上传/资产关联路径和正反行为测试，
不能只有 fixture 人工灌入的权限标记。不要读取真实用户字节。

目前读取 stream 时先把所有 chunk 留在 parts，结束后才核对 size。
应在读取过程中对 manifest size 与 MAX_SKILL_ENTRY_BYTES 同时限额，
超限立即结束流并释放读取资源；取消与失败传播到领域消费者。
验证正确字节成功、声明与实际不符拒绝、超过限制不会继续消费后续块、
其他租户的逻辑引用不授权、不可用/撤销资源拒绝。

## 2. 业务执行目标归属与受信上下文

`apps/api/src/plugin-execution.ts` 定义业务执行 target；handler 只有模型
input，没有受信 InvocationContext、attempt、signal。Office 的实际 actor、
installation、取消与幂等不能从模型 JSON 恢复。

将可被独立 worker 复用的目标/字节消费逻辑放进合适领域包，API 仅适配。
沿用现有 ExecutionTarget/InvocationContext，不造第二 runtime 或注册框架。
执行 handler 必须得到由核心封存/复验的可信上下文、attempt 和 signal，
并在调用前核对安装/操作绑定；拒绝模型覆盖 actor、tenant、安装或代际。
当前生产空 registry 可以继续如实拒绝，后续 Office 注册是明确集成项，
不要用测试 handler 宣称生产插件已可执行。

## 写入窗口与验证

原 E01 会话接续，**identity 已移交 P01b，禁止修改 identity/**。
其他可写范围沿用 E01 原卡；新增技能/artifacts 薄端口如有必要须维护现有
Artifact API，不改 Office、A2A 或模型 legacy-import（Cursor 所有）。
同步依赖需求写报告，根 metadata 由 Codex 集成。禁止 PG、全仓 check、
真实配置秘密、提交或发布。保留原第五轮全部通过用例，新增行为覆盖，
定向类型/lint/格式检查。源代码证据、测试证据与生产接线状态分开报告。

## 11:54 在途反例：取消没有中断正在等待的读取

新领域读取实现已经出现。root 用真实 SkillService/InMemorySkillStore 发布
合法 v2 revision，授权端口返回本租户测试制品；stream 的 next 由手动 gate
延迟，等 next 开始后 abort，30ms 后读仍未结束且 iterator.return 未被调用。
只有手动释放 next，才返回 skill_read_canceled 并释放 iterator。

```text
after_abort_while_read_pending { settled: false, returns: 0 }
after_manual_release { result: 'skill_read_canceled', returns: 1 }
```

`/tmp/keeco-e01-skill-cancel-probe.mjs` 与同名 `.log`，纯内存 fixture，
没有读取真实数据。原先空 operations 的无效探针已修正为 fixture.read，以上
来自合法 manifest 的重跑。当前 while 顶部检查 signal，无法唤醒阻塞的 next；
ArtifactAccess 也没有把取消传入实际流所有者。请补真实可取消/有界读取与
资源关闭端口；不要只 Promise.race 后遗留未结束流，也不要把异步生成器
return 等价为它能中断正在 await 的内部 IO。保持真实清理确认与失败可见。
同时沿调用链核实 runtime/authority 传递取消和截止时间，API 适配器目前
getInstruction 调用 readInstruction 时没有 signal，不能只证明直接调用支持。
