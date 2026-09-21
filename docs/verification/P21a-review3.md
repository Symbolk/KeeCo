# P21a 第三轮审查：真实标签 SQL 行为

继续同一任务和 review2 的全部交付，不重写已完成部分。
Codex 用全新临时 PostgreSQL 17.10 集群直接调用当前 store，只有 Unix socket，
没有接共享数据库；日志 `/tmp/keeco-p21a-review2-pg-probes.log`。

已验证 review2 两项修复生效：中文/换行/引号/反斜杠的 loginStoryLines 更新
并读取成功，首次资产 revision=1，再次替换 revision=2。候选 SQL 初始化成功。

## 仍阻止 PG 验收的两项实际失败

1. **没有 agent_catalog 时标签列表直接报错。** 只创建真实 models 所需投影与
   一条 global_tags，未建 agent_catalog；`PgTagStore.list` 得到 SQLSTATE
   **42P01: missing FROM-clause entry for table "a"**。`usage` 恒引用
   COALESCE(a.n,0)，而 agentSource=false 不添加 a 的 JOIN。
   当前生产 schema 恰好没有该表，这不是可忽略的特殊环境。请真实返回可用
   models 计数 + usageUnavailable:['agents']，而不是 503 或伪 0。
2. **一个模型被重复计数三次。** 建空 agent_catalog 使查询可执行；同一模型
   model_types=['alpha','alpha']、model_features=['alpha']，标签 alpha 的
   usageCount 得到 **3**，旧实现为 **1**。旧 `tags/repository/postgres/repository.go`
   usage fragment 使用 `count(*) FROM models ... (label=ANY(types) OR
label=ANY(features))`，计数对象是引用它的模型，不是数组元素。
   单次聚合优化必须按模型行身份去重；同理 agent tags 重复不应重复算同一个
   agent。请核对标签大小写/空白匹配的旧语义，勿在优化时偷偷改变。

请补到正在写的 PG integration suites，覆盖缺/有 agents 来源、同一模型
多个字段与重复元素、多个模型各一次、deleted 模型排除、同一 agent 重复标签。
这些测试由 Codex 串行执行，你继续只跑不连 PG 的定向测试。

继续 review2 的真实 dispose 等待、审计原子性、并发标签唯一性和重新建池读取。
保留限定写入范围，不改 app/identity/model-gateway/其他迁移，不占迁移编号。
报告不要把合格的模型投影 fixture 描述成实际 agent_catalog 生产接线。
