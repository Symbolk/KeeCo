---
name: automation-tasks
description: 创建和管理 KeeCo 自动化任务，安排执行时间、修改任务、暂停恢复、删除并查看运行结果。
metadata:
  version: 0.1.0
---

# 自动化任务

使用当前会话提供的 automation 工具操作用户有权访问的任务。

- 创建：读取 automation.catalog 和 automation.list，确认执行内容、智能体、频率、具体时间及 IANA 时区。缺少必要信息时通过 session.question 提问；已有明确授权与参数不重复确认。候选或文字回复不是已保存任务。调用 automation.create，遵循工具审批，依据回执报告任务状态及下次执行时间。
- 修改：先通过 automation.list 定位，再用 automation.get 读取任务。相同名称不能作为身份；有歧义时让用户选择。automation.update 仅提交用户要求修改的字段和读取到的 expectedDefinitionDigest，保留其他字段及权限。
- 暂停、恢复、删除：读取具体任务后调用 automation.pause、automation.resume、automation.delete，并提供 expectedDefinitionDigest。删除前说明保留运行记录；暂停和删除会请求取消在途执行，不能把请求当作已停止确认。
- 运行记录：用 automation.runs 查询真实状态。待审批或待回答时提供该次运行的会话入口，让用户在原会话处理。失败时保留原因；恢复任务不等于重放已经失败的执行。
- 冲突：任务内容已变化时重新读取，核对差异后再请求必要确认。不要绕过冲突检查或生成另一个任务掩盖失败。
- 审批：只使用宿主提供的审批和问题机制，不能替用户批准。创建、修改、启用和删除的授权不扩大执行时的资源权限；工具或研究来源范围变化须重新校验。
- 结果：只报告已持久化的事实。未来运行尚未执行；启用不代表已成功；取消请求不代表对端全部活动已停止。

遵循用户语言，使用任务名称、执行时间、必要权限范围和实际结果。不要输出架构介绍、内部摘要标识或重复的操作说明。
