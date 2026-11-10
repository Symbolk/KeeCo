# 记忆

记忆用于沉淀个人知识和长期上下文，让后续智能体任务可以在授权范围内复用信息。

## 功能入口

- 顶部导航：<a class="docs-product-jump" href="/memory" target="_top" rel="noopener">记忆</a>
- 路由：`/memory`
- 当前状态：Demo

## 当前功能

- 导入多种智能体导出（当前内置 OpenClaw 与通用 Markdown/JSON，后续按适配器扩展）。
- 按来源、类型、推送状态、日期和关键词浏览记忆时间轴。
- 查看记忆原文、会话附件和确定性关联图谱。
- 当前配置的记忆插件在线时，可通过目录树浏览当前用户的 OpenViking AGFS 文件并预览完整内容。
- Sessions 保留为折叠的辅助视图，也可继续检索或召回。
- 将选中的记忆条目推送到所选记忆插件；人设和运行轨迹默认不推送。未配置插件时，导入和浏览不受影响。

页面也提供精简 OpenClaw 样本，便于在没有本地导出文件时体验时间轴和图谱。

## 导入规则

- `memory/memory/*.md` 进入时间轴。
- `persona/*.md` 作为常驻记忆展示。
- 非删除状态的 session JSONL 在「会话与轨迹」中查看可见消息，不挤进时间轴。
- 单 session 的 `.trajectory.jsonl` 只生成事件类型摘要，供「会话与轨迹」浏览。
- trajectory-exports、deleted session 和 thinking 内容不会进入时间轴，也不会推送到插件。

## 状态与权限

工作台只读写当前登录用户的数据，插件使用的 `account` 和 `user` 由服务端绑定为当前 UserID，不能在页面中修改。Demo 数据保存在平台进程内，服务重启后会丢失，也不会在多个平台实例之间同步。

未配置记忆插件时，顶栏显示「暂无记忆插件」，导入、浏览和图谱仍可使用。可同时配置多个插件：`MEMORY_PLUGINS=openviking=http://127.0.0.1:8790,other=http://127.0.0.1:9000`，或用 `MEMORY_PROVIDER` / `MEMORY_BASE_URL` 增加其中一个。不会默认假定 OpenViking。插件由平台后端代理访问，浏览器不会直接连接插件。

导入前应确认文件不包含无权长期保存的敏感数据。

## 相关功能

- [开始使用智能体](./agent-catalog.md)
- [技能](./skills.md)
- [管理个人设置](./profile/overview.md)
