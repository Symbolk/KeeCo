# 2026-09-23 真实浏览器协作闭环验证

使用现有 `dist/client`，Node API 监听 `127.0.0.1:4310`，数据库为专用 `.local/test-database.yaml`（`127.0.0.1:55432/keeco`），临时测试账号和个人模型仅在该库。模型供应商是本机 OpenAI-compatible HTTP 夹具；夹具确实收到 `/v1/chat/completions`。没有向共享 `tlaic-dev` 写入，也没有用旧 Go 服务代理。

浏览器实测：

1. 登录后 WebSocket 显示已连接；个人模型可在原前端模型选择器中选中。
2. 首页“新建协作”首条消息通过无 `collaborationId` 的 `message.send` 创建持久协作与运行；修复前返回 `collaboration scope required`。
3. 原前端提交目录 UUID，修复后的模型授权可解析到同租户、同用户的活动路由；修复前返回 `model_unavailable`。跨租户与未授权私有目录 ID 仍被拒绝。
4. 临时模型声明了 `reasoning.effort` 和 `execution.speed` 参数能力后，运行成功，模型夹具收到请求，内层与外层运行均成功；未声明能力时会按现有安全约定返回 `model_parameters_invalid`，没有静默丢弃用户选择。
5. 修复后浏览器聊天区显示“本地夹具已完成协作回复。”；刷新并从最近协作重新打开，仍从持久运行账本显示该回复。修复前只有成功状态，回复文本没有投影到旧前端的 `result`。
6. 在同一协作追加第二轮消息，再次显示回复；两个回合的历史都可见。

这证明隔离测试环境的基本协作闭环可用，不等于共享旧库的历史协作、Document、插件市场已迁完。旧 `public.collaborations` 96 行、`plugin_market_offers` 53 行仍需分别设计保真导入；共享库实际模型凭据/授权与旧用户逐一登录也未以此本机夹具测试代替。插件页在隔离测试库呈现空目录，与其中没有 offer 一致，尚不能作为插件安装、激活和不受信执行宿主的验收。
