# 自动化任务

支持手动及会话内创建、查询、修改、暂停、恢复和删除任务，按时间或已接入的资源变化触发执行。运行记录提供真实状态及对应会话入口。

包入口：核心服务 `@keeco/automation`，Creator `/creator`，HTTP `/server`，前端 `/client`，浏览器契约 `/contracts`。配套指令见 [automation-tasks](skills/automation-tasks/SKILL.md)。

执行复用 KeeCo Session、资源授权及执行账本。SQLite 与 PostgreSQL 为存储适配。停用保留任务和历史，正在执行任务的取消结果以执行记录为准。

会话工具包含 guide、catalog、list、get、create、update、pause、resume、delete 和 runs。只读查询沿用会话策略；写操作要求确认具体参数，账号已授权使用能力不代表批准每次修改。Creator 不提供自行批准工具。

任务按后端身份隔离，ID 由后端生成。创建使用幂等回执；修改和删除核验用户读到的定义摘要，冲突时需重新读取。单次任务只能安排未来时间，重复任务按保存的 IANA 时区计算。任务停用与删除不会删除已有运行记录。

Skill 随包交付，通过已有技能服务发布不可变修订；更新不会改变旧修订引用，也不会覆盖已撤销状态。参数、默认值及宿主装配见 [配置](configuration.md)。
