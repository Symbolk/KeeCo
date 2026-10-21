# 会议插件

会议的服务端能力和浏览器界面属于此插件，当前使用随应用构建固定的 `0.1.0` 版本。插件经真实 Cordis Context/Composition 装配，React 仍负责 UI 渲染。

- `index.ts`：Node 入口，声明 SQLite / 会话服务依赖，注册 `ctx.meeting`，卸载时收尾后台任务。
- `service.ts`：授权、会议记录、转写追加、自动整理、模型回执和主动反馈。沿用现有数据表、ID 和模型网关端口。
- `client/index.tsx`：浏览器入口，向会话宿主提供插件视图；懒加载和错误边界只作用于会议视图。
- `client/registry.tsx` / `runtime.tsx`：受信 Cordis UI 贡献、版本绑定及录音生命周期登记。
- `client/useUnifiedMeeting.tsx`：同会话采集、保存和整理状态。
- `client/surfaces.tsx` / `UnifiedMeeting.css`：录音条、转写、主动反馈和会议记录侧栏，包括会议输入区的专用样式。
- `client/transcription.tsx` / `markdown.tsx`：转写控制与导出。原应用路径仅保留兼容出口。

应用宿主保留会话身份、聊天输入、草稿和附件迁移、导航及挂载位置。麦克风沿用共享输入组件的会议入口回调，宿主建立会话后挂载插件；插件不会直接重写聊天提交链。宿主 HTTP 路由按请求解析当前 Cordis 服务，不保留卸载服务作为新请求的执行目标。插件暂不可用时，普通聊天不依赖会议资料注入才能执行。

实时语音由相邻 `speech` 插件提供 `ctx.speech`，负责现有 ASR 适配的连接生命周期和个人配置；未来其他输入场景可以复用。浏览器底层采集继续使用共享 StreamingSpeechCapture，避免短听写和会议各实现一套麦克风链路。

当前浏览器入口依赖 KeeCo 前端构建提供的 React、共享组件、主题、品牌与已鉴权 API 端口；这是受信内置插件，不宣称已支持远端第三方任意 UI 代码安装或录音中的无感热迁移。Node 构建排除 `client/`，前端仅导入浏览器入口，不载入数据库或密钥实现。

WebRTC、自动音频分段接续、持久输入事件总线及 Creator 执行中消费增量尚未实现。当前保留单段音频容量保护；长时连续录音需单独推进与验收，不能把有限时长的模拟会议通过当作长时能力完成。

设计与验收：[插件边界](../../../../../docs/plans/2026-10-20-meeting-cordis-plugin-design.md)、[验收记录](../../../../../docs/reviews/2026-10-20-unified-meeting-session-acceptance.md)。
