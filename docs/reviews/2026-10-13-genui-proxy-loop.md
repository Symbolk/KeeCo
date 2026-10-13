# 开发代理与 GenUI 闭环验收

日期：2026-10-13。全部业务验收使用专用 TEST 数据库中的临时 schema、附件目录和 Cookie，本地确定性模型只输出工具协议，不调用外部模型。没有向日常库写入测试实体。

## 开发代理修复

原实现的取消处理从响应体 pipeline 才开始。浏览器在 Vite 返回响应头之前离开时，上游请求仍悬挂；此前现场还出现过 fetch/Readable 转换链上的 `UND_ERR_SOCKET` 未处理异常。

`apps/api/src/devUi.ts` 现在使用原生 HTTP/HTTPS 请求和 Node 流，浏览器提前取消、响应中断与应用关闭均终止所属上游请求。响应流保留错误监听，pipeline 收敛后移除生命周期监听；故障在未发送响应头时返回 502，已开始的响应关闭连接。保持压缩字节、Content-Encoding、多条 Set-Cookie 和原始二进制请求体。

旧实现运行新增“响应头之前取消”测试稳定在 15 秒超时；修复后的同一测试通过。代理共 6 项回归通过，包含上游断流、两阶段浏览器取消、关闭期间取消、压缩与 Cookie，以及 5 批共 40 次并发取消。未将这项确定复现的取消缺陷宣称为对历史每一次进程退出的完整归因。

## 完整执行链路

自动入口：`node scripts/acceptance/genui-loop.mjs`。最新结果 `.local/genui-loop.json`。

| 场景 | 验证证据 |
| --- | --- |
| 生成百度卡片 | 正式 Session 输入 → 模型网关 → genui.publish 工具账本 → 数据库存储 → Session 消息投影 |
| 信息收集 | user.prompt/A2UI 卡片 → surface action → 新输入 → 新运行；实际模型请求含用户回答 |
| 动作重放 | 同一 token 和参数重复提交复用 inputRef，只产生一条回答输入 |
| 持久问题 | session.question → 新 GenUI 回答 API → 持久回答 → 自动续行 |
| 授权批准 | 真实 memory.write 待批准，错误摘要被拒绝，正确批准后写入合成个人记忆 |
| 授权拒绝 | 真实待批准调用被拒绝，工具以 tool_approval_rejected 失败，拒绝样本没有写入 |

共 7 个运行成功收敛。信息卡本身及回答没有自动写入记忆；记忆写入只发生在单独的授权场景。

浏览器入口：`node scripts/acceptance/genui-loop.mjs --browser`。从商店点击“在会话中使用”并实际发送，生成百度卡片；输入“GenUI 中文 & Cordis”并点击搜索。随后从商店生成信息卡，选择“先给结论”，页面出现回答消息和后续回复。实际点击一次批准、一次拒绝，刷新后保留已回应和已拒绝记录。浏览器操作产生的 5 个运行均已完成，数据库回读确认批准的写入存在、拒绝的写入不存在。关闭标签后 `/health/live` 仍为 200，进程未退出。

浏览器证据：`.local/genui-browser-verification.json`、`.local/genui-loop-browser.json`；截图 `.local/genui-evidence/loop-baidu.jpg`、`loop-answer.jpg`、`loop-permission.jpg`、`loop-rejected.jpg`。IAB 未返回百度外部结果标签，因此只断言搜索编辑、点击及固定 `https://www.baidu.com/s?wd=…` 表单契约，不声称百度结果页加载已验收。

定向检查：后端 3 个文件 12 项测试通过，前端 3 个文件 11 项通过；API TypeScript 构建及本轮文件 ESLint 通过。所有本轮隔离 schema、附件目录和模拟服务均已清理。

## 日常 8080 的独立启动阻塞

现有 `scripts/dev.ts` 仍管理当前工作区，未切换发布快照。API 启动校验发现日常库缺少 `0243_intent_suggestions.sql` 和 `0244_resource_budget_reservations.sql`，已有迁移校验值一致。正规 CLI 迁移返回 `runtime_owner_present`：另一个实例（数据库连接地址 `172.18.0.6`）持有共享运行锁，因此迁移未执行，8080 当前返回 502。

需要由部署所有者协调停止该实例、取得独占迁移许可、应用两份新增表/索引迁移后，再让现有工作区 watcher 启动 API。没有绕过运行锁、终止数据库连接或停止其他实例。本次代理与 GenUI 隔离验收结果不等于日常 8080 已恢复。
