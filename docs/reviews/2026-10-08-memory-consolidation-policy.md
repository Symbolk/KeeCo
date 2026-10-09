# 个人巩固策略持久化与接口验证

日期：2026-10-08。范围：独立账号配置、不可复用的旧版本授权、旧作业取消和账号生命周期。

## 实现

`ConsolidationPolicyStore` 定义独立存储端口，`PgConsolidationPolicyStore` 保存当前策略、不可变历史版本与幂等命令指纹。未配置时没有记录，运行解析默认拒绝。配置支持 off、manual、after-run，显式选择模型、单次输入/输出 token 预算，以及作业尝试次数、候选数量和时间预算。没有自动审核或自动采用字段。

每次有效更新以 expectedRevision 做 CAS，产生新的 `consolidation-policy-v1:<revision>`。重试相同命令返回原版本，不重新执行更新；同一命令改变内容则冲突。版本按账号解释，不依赖企业成员身份。

策略更新与取消该账号旧策略的 queued/running/failed 作业在同一事务提交。对应运行代次被标记取消；现有执行器的租约轮询和提交围栏阻止后续候选入库，晚到用量仍可记录。已经完成的候选继续遵守原有人工审核与遗忘流程，不因策略修改自动删除或采用。其他账号和其他策略命名空间的作业不受影响。

`PgPersonalConsolidationPolicy` 默认从持久化策略读取当前版本；停用或版本不一致返回不可用。宿主仍校验个人身份与统一目录模型使用权。`PersonalConsolidationAuthority` 另校验作业预算等于该策略版本的预算，调用者不能另造更宽的尝试次数或时间额度。

账号接口：

- `GET /api/v1/account/experiences/consolidation-policy` 返回当前配置与处理就绪状态。
- `POST /api/v1/account/experiences/consolidation-policy` 接收 commandId、expectedRevision、settings；账号归属来自认证，不接受 ownerId。
- 启用配置前验证个人身份能够使用所选模型；停用不依赖模型仍可用。
- 返回 private/no-store；未登录拒绝，版本冲突返回 409，无模型权限返回 403。

API 装配已接线。当前 `processing=unavailable`：配置可保存，但后台消费者与计数器尚未装配。没有把“配置启用”当作“任务正在自动处理”，也没有新增未完成的前端开关。

迁移 `0208_memory_consolidation_policies.sql` 增加三张表。账号注销在同一清理流程删除策略及其历史、命令记录。

## 验证

后端编译、工具 TypeScript、改动文件 ESLint、格式与架构边界检查通过。已有 plugin-loader 配置基线告警保持不变。

分批覆盖 5 文件 48 项：consolidation-policy.pg、consolidation-authority、memory-consolidation.pg、personal-memory-experiences.pg、account-closure.pg。原 5 文件 47 项通过后，新增预算匹配用例，相关 3 文件 21 项通过；加强取消失败回滚断言后，策略 PG 文件 6 项再次通过。

实际使用隔离 PG schema，覆盖：

- 默认不启用、账号隔离、版本解析、停用及重试不复活旧授权；
- 并发 CAS、同命令意图冲突；
- 更新取消运行与排队作业，拒绝旧租约提交但保留晚到用量；
- 在取消代次记录写入时注入故障，确认策略版本、作业和代次状态整体回滚；
- 独立账号真实认证、目录模型授权、API 配置及历史版本失效；
- 账号注销后当前策略、历史和命令均被清除。

没有调用外部模型。0208 只在隔离 schema 验证，未绕过共享环境的迁移锁。

## 后续边界

策略配置页面、经过验证的本地计数器、事件消费水位与后台生命周期装配仍需实现。未来事件入队需要与当前策略校验协调，避免停用后又把过期事件入队；即使旧作业意外入队，当前版本解析仍会拒绝其模型派发。

本轮实现的是单次 token 和作业次数/时间预算，并未提供跨作业总费用预留或并发硬费用上限。真实抽取质量与总成本仍需模型任务集验证。
