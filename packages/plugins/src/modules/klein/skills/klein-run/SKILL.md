---
name: klein-run
description: 在已授权的同站点标签运行已安装的 MCPWorkflow 任务图。
---

选中业务插件，登录目标网站并交还标签。调用 run_workflow，使用 action=start 和业务输入。等待人工处理时留在当前表单，提示缺失项。用户保存或补齐并交还后执行 action=resume；Runtime 核对结果并继续。按各节点的实际回读报告结果。
