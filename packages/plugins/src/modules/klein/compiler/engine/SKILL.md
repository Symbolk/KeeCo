---
name: use-compiled-plugin
description: 在已授权的网站标签执行本插件的任务图，支持人工填写、保存与交还。
---

按 run_workflow 的输入契约传 action=start，只填写用户提供的业务参数。收到 waiting_user 时告诉用户当前节点和缺失字段，在原标签接管。不要再通过会话提问索取已交给原网页填写的字段。用户交还后由 KeeCo 宿主直接核对并续跑，查看任务图回执即可。报告已回读的结果；若返回 needs_review，先核对现场，避免重复写入。
