# 个人与组织工作中的 Document 执行链

继续落实同一个人的完整使用过程：注册、配置个人模型、实际执行 Agent/工具、生成并继续编辑 Document，加入企业后使用获授资源，退出后保留个人能力。原前端不修改，所有新增路由遵循 `/api/v1`。

## 当前检查发现

1. API 已装配 Office 执行器，但独立 worker 的插件目标为空，不能继续相同的 Document 工作。
2. Office 插件没有声明操作参数，目标默认封闭 schema 只允许 operation；传给 Office 的正文又包含 operation，而 Office 的严格解析器拒绝此字段。因此 HTTP Office 可用不能证明 Agent 调用 Office 可用。
3. Office 幂等键包含 attemptId，恢复的新 attempt 会得到不同的键，存在重复文档变更风险。应绑定逻辑 run/call，并保留 Document 的请求摘要冲突检查。

4. 旧运行时键 `keeco/office` 不满足 Agent 配置闭包的规范化插件标识约束，无法形成有效的发布 pin。生产执行键改用 `keeco-office`；HTTP 的既有安装标识保持不变，不改写历史发布闭包或静默接管旧包。

## 本批实现

- 把 Office 执行适配、Document 到制品的适配移动至共享 execution-plane；API 保留 HTTP 协议映射，两种进程复用同一领域服务及适配。
- 工具输入为 operation + arguments，Office 的参数解析继续按操作严格验证；身份、安装和权限只来自已验证的执行上下文。能力版本升至 1.1.0，旧封存版本遇变化须拒绝重解释。
- 按 runId/callId 生成稳定幂等键，恢复重放返回同一文档回执。模型不能自行确认需要人工审阅的 proposal。
- worker 按配置组装持久 Document、制品和 Office compute，关闭等待执行收敛，并记录资源实际释放失败。无制品依赖仍拒绝 Office，不假成功。

## 验证与后续

使用真实 Document 内核、PostgreSQL、生产 API/worker 组装，验证文档创建、检查、编辑、导出和恢复幂等，以及不同工作上下文、退出撤权。协议级模型夹具只证明集成；真实厂商模型调用另行留下证据。

本批不以预置的发布配置夹具替代用户自助发布验收。当前 candidate configuration 的生产解析端口仍缺失，完整 Agent 配置/发布旅程也必须继续补齐。Office 目前支持原生 PPTX，不能据此声称全部 Document 格式可用。
