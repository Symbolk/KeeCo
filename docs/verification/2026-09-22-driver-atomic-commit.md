# 运行决策原子提交与回退隔离

本阶段补齐既有 AgentRunService 的持久提交边界，为后续图驱动复用 Run／Call／Checkpoint 做准备。个人与组织工作使用同一运行服务；该变更不增加空间类型、不替代当前授权复验，也不代表图执行或完整个人自助旅程已经交付。

## 问题与实现

原运行状态更新、初始检查点和调用意图分别写入。上下文组装期间发生回退时，旧代际的输入可能通过 createCall 被记入数据库当前代际；多工具轮次逐个创建，在预算不足时可能留下部分意图。回执已经结算、但尚未推进 driver 时，另一 worker 也可能已回退或推进到新轮次。

- RunStore 新增 commitDriver：在同一写锁／事务内比较 driverVersion 与 leaseGeneration，提交状态、整批调用、预算消耗、工具审批、outbox、可选检查点及事件。
- PostgreSQL 复用既有表和调用插入逻辑，不增加第二套执行账本或迁移。内存适配在修改映射之前完成整批准备，避免后一个审批构造失败时留下前面的调用。
- AgentRunService 的初始状态和检查点原子写入；模型意图和一轮待补齐的工具意图使用新提交口。恢复仍可接续历史的部分工具轮次；新批次预算不足则整批拒绝。
- 重复意图查找先于新增预算判断。达到调用上限后恢复已有调用，仍按幂等重放处理，不把等待中的任务错误标记为预算失败。
- 回执推进检查当前代际及模型轮次；失败写入同样绑定生成该决定的版本和代际，旧上下文错误不能使回退后的运行失败。
- 同一模型响应内重复的工具调用 ID 明确失败，不静默合并成一次工具副作用。

原 createCall／advanceDriver／saveCheckpoint 保持兼容；本阶段没有将所有领域操作合成一个跨系统事务。真实外部副作用仍由既有 attempt、receipt、撤权复验和未知副作用规则处理。图节点状态、路径身份、节点模型封存、新版原生制品及图准入尚未接通；v1 历史构建与摘要不改写。

## 行为验证

新增 tests/driver-commit.test.ts 对内存和独立 PostgreSQL schema 运行同一契约。PostgreSQL 用第二连接读取提交结果、竞争同一版本及领取 outbox，不依赖进程内状态。

覆盖整批持久化、审批前不可派发、并发唯一提交、批量预算、达到预算后的重放、版本／代际／屏障／截止时间／重复身份拒绝；在调用与审批事件插入之后制造检查点主键冲突，验证事务回滚；在后一调用准备时制造循环数据错误，验证前一调用不遗留。

服务层通过显式异步闸门覆盖：旧上下文在回退后成功或失败；已结算回执在回退后接续；另一 worker 恢复并推进到下一模型轮次后，旧回执才返回；两个恢复 worker 同时初始化；预算不足或重复工具 ID 时不留下部分调用；最后一个预算内模型调用可恢复并完成。Echo／Scripted 仅作为确定性协议夹具，不代表真实供应商验收。

历史恢复另以旧 advanceDriver／createCall 生成只写入一半的工具轮次，其中第一个工具已结算。新服务恢复后只创建缺失调用，两个工具均只尝试一次并完成该运行。最终新增契约测试 **46 项通过**（内存和 PostgreSQL 各 23 项），包括同代际旧轮次竞态与历史部分批次恢复。报告：`/tmp/keeco-driver-commit-tests-final.json`。

首轮相关回归 5 个文件、161 项通过，包含运行服务、存储契约、审批与未知副作用：`/tmp/keeco-driver-commit-focused.log`。该轮尚未包含随后增加的同代际旧轮次竞态用例。

本阶段初次服务端构建、工具／测试类型检查及改动范围 ESLint 通过。新增测试补齐后再次单独通过类型检查；agent-runtime 包最终单独构建通过。原前端只读契约基线 3 个文件未变化，未修改前端。

## 完整检查的实际结果与限制

- `npm run check` 的 lint、类型检查通过；后端 287 文件通过、1 文件失败、2 文件跳过，3,317 项通过、1 项失败、26 项跳过。唯一失败是 channel-binding-redis 的夹具连接未就绪，尚未进入锁定语义断言。日志：`/tmp/keeco-driver-commit-check.log`。该次执行不包含最后追加的 2 项历史部分批次用例；它们在上述最终 46 项独立运行中通过。
- 修正测试夹具等待真实 Redis AUTH 握手就绪，并在子进程已退出时避免清理挂起，未修改生产 Redis 的首次错误快速失败语义。修复后该文件及 redis.integration 合计 **11 项通过**，相关 ESLint 通过。日志：`/tmp/keeco-driver-commit-redis.log`。
- 单独补跑全量前端：389 文件通过、1 文件失败，2,983 项通过、1 项失败。WorkflowCanvas.render 的意图分支删除断言仍读到 escalation；与前一阶段相同的失败位置，不能因其他测试通过而忽略。日志：`/tmp/keeco-driver-commit-client.log`。
- 该画布文件随后单独复验 **50 项通过**，前端单独构建也通过。这说明结果受执行环境／时序影响，尚未定位根因；不把单文件复验改写为全量前端通过。日志：`/tmp/keeco-driver-commit-canvas-recheck.log`、`/tmp/keeco-driver-commit-client-build.log`。
- 后续 `npm run build` 与测试类型检查因共享工作区的协作模块增量而失败：collaboration-legacy.ts 第 521、578、617 行向当时仍接受 1 个参数的 toLegacyRunView 传入了 2 个参数。本阶段没有修改这些协作文件，不能把先前类型检查通过当作最后源码可构建。日志：`/tmp/keeco-driver-commit-full-build.log`、`/tmp/keeco-driver-commit-types-final.log`。
- 全量 format:check 在 5 个协作增量文件报告格式问题：API 的 collaboration-legacy／collaboration-observations、collaboration 包的 observations／service、execution-plane 的 collaboration-observations。本阶段改动范围单独格式检查及 diff 空白检查通过。日志：`/tmp/keeco-driver-commit-format-all.log`。

这次没有取得单次完整检查全绿。分段通过证明相应边界，不能代替完整迁移、生产图运行或个人／组织产品旅程验收。
