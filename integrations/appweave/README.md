# 在 KeeCo 使用织语

在插件库打开「织语」，安装后在会话里选择它。这个插件包含一个受宿主管理的 MCP 服务和一份指导会话使用工具的 Skill。可以先说「用织语检查服务状态」，确认 `appweave_status` 返回各后端状态，再开始建模。

要查看 KeeCo 内已经打开的网站，在同一会话打开浏览器，告诉助手「用 KeeCo 浏览器读取当前页，列出可操作的查询条件」。会话通过已授权的 `browser.*` 工具观察和操作当前页面。

要把网站操作录制为建模证据，请说「用织语录制一次查询，停止后报告 evidenceId 和网络事件数」。MCP 会启动自己的浏览器，需要时在该窗口登录并完成查询。03 层消费该录制生成的 evidenceId。目前没有从 KeeCo 已打开标签直接向 MCP 提交录制证据的接口。

原生织语已退出插件目录。此前生成的独立业务插件仍通过原安装授权运行。旧任务记录保存在原安装的证据目录，MCP 使用自己的工作区。

- [织语 Skill 和六层操作说明](../../packages/plugins/src/modules/appweave-mcp/agent-plugin/skills/appweave-mcp/SKILL.md)
- [原生实现的历史说明](native-archive.md)
