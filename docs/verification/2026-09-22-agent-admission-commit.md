# Agent 批准与修订一致性验证

个人和组织共用的 Agent 发布链路现以原子存储操作提交准入决定与修订。迁移 0097 保留历史内容与来源，允许同一候选的不同批准各有自己的修订。该变更修复持久一致性和撤销语义，不代表实际构建、平台验证或可信准入已经交付。

## 行为变化

- 批准和修订同一事务提交；PostgreSQL 使用候选行锁串行化并发决定，内存实现完整验证后同步发布两个记录。
- 相同决定重放返回原决定及其精确修订，不通过最近 200 条修订列表或内容摘要猜测来源。
- 历史上仅保存了批准的半成品可在重试时补齐修订；作者、决定 ID、时间及候选内容取自持久记录。来源或摘要不一致时拒绝修复。
- 撤销 A 后批准 B，B 得到绑定 B 的新修订，内容摘要仍与候选相同。旧修订不能重新发布或安装，旧安装也不会因发布 B 而自动转向 B。
- 发布、安装、已发布配置和执行都检查所引用的具体批准是否存续，不用候选总体 approved 状态替代。
- 同一候选的新决定按提交顺序获得递增时间；相同调用时钟或并发写入不会留下排序歧义。历史时间不回写。

实现：[原子准备与校验](../../packages/agent-platform/src/admission-commit.ts)、[存储契约](../../packages/agent-platform/src/store.ts)、[PostgreSQL](../../packages/agent-platform/src/pg.ts)、[内存存储](../../packages/agent-platform/src/memory.ts)、[生命周期](../../packages/agent-platform/src/lifecycle-service.ts)。

## 迁移与部署边界

[0097](../../migrations/0097_agent_admission_revisions.sql)把原来的全体修订内容唯一约束拆为：没有准入决定的作者修订仍按空间、Agent、内容唯一；准入修订按空间、决定唯一。旧修订 ID、摘要、作者、时间和已有发布/安装引用均保持不变。历史存在重复决定来源时迁移失败，不自动删除或合并行。

升级测试先应用至 0096，插入历史批准及修订，再运行新迁移，逐列比较历史数据并验证新批准可生成独立修订。只在测试数据库应用，未部署到生产。

部署时须停止旧版准入写入进程，完成迁移后启动新版本。旧版本仍有先写决定后写修订、按摘要复用的逻辑，不能与新版本混跑来证明一致性。低层 `insertDecision/insertRevision` 继续用于受信导入和测试夹具；正常服务已改走原子提交。

## 验证结果

- 新增测试在旧实现上 14 项失败，故障与重新批准问题得到复现：`/tmp/keeco-admission-commit-red.log`。
- 初版修复后的六个文件共 118 项通过：新增测试、Agent 生命周期、生命周期 API、执行绑定授权、模型发布、Skill 发布。日志：`/tmp/keeco-admission-commit-focused.log`。
- 补充并发撤销/再批准及损坏历史来源的检查后，新增测试最终 18 项全部通过，内存与真实 PostgreSQL 各执行同一行为契约；另有数据库 INSERT 故障触发器及升级保留测试。日志：`/tmp/keeco-admission-commit-final-focused.log`。18 项包含前述 118 项中的 14 项，不能相加视为 136 项独立测试。
- 数据库触发器在修订 INSERT 时抛出异常；确认决定和修订均未留下，再去除故障并重试成功。并发同一决定 12 次只产生一个决定及修订，重试不覆盖原作者。
- 原前端只读检查通过，3 个契约文件未改动。

全库门槛按实际执行记录如下，没有把分项复验当作一次全量命令通过：

- 前两次 `npm run check` 在协作新测试的严格可选字段类型检查处停止：模型请求快照把 `signal` 设为 `undefined`。改为复制后省略字段，保留原来的快照意图，没有放宽断言。日志：`/tmp/keeco-admission-commit-check.log`、`/tmp/keeco-admission-commit-check-final.log`。
- 第三次 `npm run check`：lint、类型检查通过；后端 269 个文件通过、3 个失败、2 个跳过，3,015 项通过、5 项失败、26 项跳过，在后端阶段退出 1。日志：`/tmp/keeco-admission-commit-check-verified.log`。
- 其中四项失败来自 F3/O04 测试的清理表列表遗漏新协作上下文表，已补齐 `collaboration_context_projections`，未修改业务断言。另一项是并行研发中的协作并发消息序号冲突，当前协作实现已增加相应锁；该实现不是本轮准入修复。使用当前构建复验三个失败文件，28 项全部通过：`/tmp/keeco-admission-commit-regression-recheck.log`。
- 单独补跑前端：390 个文件、2,984 项通过，退出 0；完整服务端/客户端构建通过。日志：`/tmp/keeco-admission-commit-client.log`、`/tmp/keeco-admission-commit-build.log`。
- 全库格式检查最初指出协作服务及其新测试的格式问题，按 Prettier 修正后全库格式通过；最终工具/测试类型检查通过。日志：`/tmp/keeco-admission-commit-format-final.log`、`/tmp/keeco-admission-commit-types-final.log`。
- API 覆盖静态检查通过，仍有 440 条 partial 和 95 条 implemented-unverified；其通过不代表完整业务迁移。日志：`/tmp/keeco-admission-commit-coverage.log`。`git diff --check` 通过。

## 下一段仍需完成

HTTP decision 入口仍允许请求提供批准、证据摘要和 attestation；本轮没有把这些字符串变成可信证明。下一段须由服务端执行所需套件，验证精确依赖和真实制品字节，以不可由客户端冒用的证据身份生成准入决定。实际构建适配器、原生声明式 Agent 的制品语义，以及 Agent 依赖的执行委派仍在完整自助发布目标内。

决定提交原子性不等于发布/安装与并发撤销构成一个跨领域事务。检查之后发生的撤销仍由读取和执行时的实时复验拒绝；本轮不宣称撤销可以回滚已经发生的外部副作用。
