# 历史协作读取范围

> 本文记录 0203 迁移之前的兼容期行为。自 `0203_retire_collaboration_tables.sql` 起，旧协作业务表以及聚合 REST、SSE、WebSocket 入口已移除；历史会话由 Session 读取。原始记录保存在无产品接口的只读 `retired_product_records` 中。参见[数据库退役说明](collaboration-retirement.md)。

协作兼容接口继续提供历史记录，但所有 HTTP、SSE 和 WebSocket 读取都必须具有已经验证的 Session 身份。缺少 `sessionPrincipal` 时，HTTP 返回 401，WebSocket 关闭连接（1008）；无身份配置也不会自动采用 owner 或本地默认用户。

已经绑定 Session 的句柄按 Session 当前成员、audience 和历史授权范围读取。未绑定 Session 的 readonly 历史句柄要求当前历史参与者记录为 active，并按旧事件 `payload.audience` 过滤：`members` 对 active 成员可见，`editors` 对 contributor、coordinator 和 owner 可见，`owner` 对当前 owner 可见。

缺失或未知 audience 的旧内容仅原始 owner 可见。原始 owner 以第一条不可变的 `collaboration.created` 事件中的有效字符串 `payload.ownerId` 为准，不按当前成员角色或加入顺序推断。缺失、无效创建证据时，未标注内容对所有人关闭；原始 owner 被移除或不再 active 后同样不能读取。后来晋升 owner 不会获得未标注历史。

旧消息继承对应 `message.posted` 事件的 audience；有多条来源时必须全部允许。没有来源事件的消息按未标注内容处理。过滤发生在分页之前，隐藏内容不会阻断后续可见内容。WebSocket 回放和订阅使用相同过滤，非原始 owner 不会获得额外附带的历史 run 快照；这些快照缺乏独立 audience 证据。

文档协作批注、协作记忆、默认设置、资源历史和观察接口也要求 Session 身份，不接受调用方未验证的默认 actor。历史数据保留，以上规则只收紧读取范围。
