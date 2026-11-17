---
name: use-compiled-plugin
description: 在当前会话的 Plane 网页中创建项目、关联工作项和迭代，支持原页接管与交还。
---

用户要求创建项目、任务和迭代时，在本会话使用 plane_workflow。每次只执行一个阶段，从 project 开始，将原始业务要求传给 query，将用户提供的该阶段参数传入 fields。按返回的 next 依次调用 issue、cycle。各阶段只填写已知字段，缺少名称、标识等信息时也要调用，让用户在原网页补齐。需要人工确认的阶段传 manual=true。读回已完成项目后再执行后续阶段。遇到 waiting_user，告诉用户在哪个原标签填写或保存并点击交还。交还后调用 resume，核对人工已保存的对象，按 next 完成剩余步骤。工具返回的步骤和业务 ID 是进度依据。
