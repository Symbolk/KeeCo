# 旧 business-web 链路退役记录

2026-11-13 按产品决定移除旧网页编译执行链，后续由灵玑•Klein App 提供引擎。删除专用工具、Creator 命令、服务路由、页面面板与验收脚本；保留通用浏览器和技能创建机制。

## 历史数据

不删除、不修改现有数据库的 `business_web_workflows` 表或 `keeco_schema_versions` 记录。新版宿主不再创建该表，也不执行其旧任务恢复。迁移历史保留如下，供识别备份版本使用，不在新版启动时重放：

- `business-web-workflows` v1：创建 `id, account_id, session_id, creation_key, version, body`，主键为 id，唯一约束为 `(account_id, session_id, creation_key)`。
- `migrateLocalOwnerTables(..., 'business_workflows', ...)`：按共享身份迁移把 `account_id` 迁移到 `owner_id`，映射遵循原本地所有者记录。
- `business-workflow-owner-body` v1：`UPDATE business_web_workflows SET body=json_set(json_remove(body,'$.accountId'),'$.ownerId',owner_id)`。
- `business-web-workflows-isolated` v1：只在旧隔离验收数据库中使用，owner 固定为测试主体；不能与个人库迁移混用。

原始 body 包含目标、分析、编译修订、验证条件、执行游标与回执引用；`owner_id`、`session_id` 和实体 ID 仍有原来的含义。既有 Session、Creator 草稿、已保存 Skill 和审计不做自动删除。历史 Creator 工具回执的脱敏投影继续识别旧前缀，避免回放时泄露宿主归档；它不注册任何旧执行能力。

## 恢复方式

对所需数据库制作离线备份，在只读副本上识别迁移版本、原所有者和目标会话。需要旧展示或导出时使用退役前版本的解析逻辑读取副本，禁止启动旧执行任务、连接业务浏览器或修改身份映射。旧包可能存在于已有不可变产物中，保留其摘要和引用；不将本轮开发机的临时文件路径作为恢复依赖。

旧 API 路由已撤下。旧资源标签由通用工作区显示提供者不可用；旧技能调用已删除工具时报告不可用。需要转为 Klein 时，保留业务意图并走新的源码编译、现场绑定和验收，不能把旧 `keeco.business-web/v1` JSON 视为 Klein 可执行产物。

历史 ID 不改分配给新能力。新能力由可信宿主分配 UUID v7，并通过来源引用关联旧记录。对生产历史数据不执行 DROP、清空或自动改写。
