---
name: create-workflow
description: 把任务转换为带输入、输出和控制边的工作流。
---

# 工作流创建

- 先明确手动或事件触发、输入输出类型、步骤与分支、失败路径，再按宿主 workflow 示例生成完整定义。只用目录里的节点种类；不要生成 n8n、Dify 或其他引擎语法。
- Graph 的 schemas 使用 ValueSchema：properties 为 [{name,schema}] 数组，enum、required 也是数组；表达式用明确的 kind 和对应对象。文本常量是 {kind:"literal",literal:{value:{kind:"string",string:"内容"}}}，数据引用是 {kind:"ref",ref:{reference:"节点.端口"}}。
- 去空白、替换、切分使用 Text 节点 config.text；条件分支使用 Condition 的 branches/defaultPort；数据变换使用 Transform 的 expression。不能把 JavaScript 字符串或 {{...}} 当作表达式。
- 每个节点有唯一图内 id、kindVersion、inputs、outputs、config 和 failurePolicy。控制边连接真实节点和控制端口；输入 expression 引用上游真实输出及字段，不能读取未执行分支的结果。
- 简单任务用最少的确定性节点，不增加模型调用、网络或脚本执行。保留示例中的触发、限制、状态、依赖和观测契约，按业务修改 schema 与引用并保持一致。
- 在 metadata.description 简洁写出输入、输出、正常示例和空值/失败示例。完整图必须能到达 End，每条分支都有结果；示例中的期望输出必须能由图实际得到。
