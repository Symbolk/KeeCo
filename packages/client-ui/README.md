# KeeCo Client UI

浏览器插件公开契约与 React 绑定。依赖 React 19；宿主与插件必须共享 React 和 `@keeco/client-ui` 实例。这个包不包含宿主页面、业务存储或授权状态。

原生插件导出 `uiApiVersion = CLIENT_UI_API_VERSION`、`inject = ['slots']` 和 `apply(ctx: { slots: Slots })`。调用 `ctx.slots.register(options, async () => Component)` 注册视图。可运行的最小源码见 [project-panel.ts](examples/project-panel.ts)。构建时将 `react`、`react/jsx-runtime`（若使用 JSX）和 `@keeco/client-ui` 标记为 external，并在批准的客户端声明中列出使用的 external。

当前公开宿主位置：

| 名称              | 类型  | 输入                                                                                 |
| ----------------- | ----- | ------------------------------------------------------------------------------------ |
| `project.panel`   | list  | `project.id`、`active`、可选浏览回调                                                 |
| `resource.viewer` | keyed | 会话资源 ID、固定版本、描述、只读读取能力与通用预览 fallback；宿主以文件类型作为 key |

`priority` 数值较小的候选优先，`order` 决定显示顺序，同序按胜出候选的注册顺序。两个安装占据同一位置时，宿主必须选定 `installationId`，否则显示配置冲突。内置绑定使用 `bundledPluginKey` 选择，不生成或冒用安装实体 ID。同安装、同位置、同优先级拒绝重复注册。

`ctx.slots.inject(name, effect)` 等待声明，声明撤销时释放 effect，重新声明时再运行。返回值及注册都由调用方的 Cordis Fiber 释放。新注册在插件激活成功后一起发布；任一注册冲突会撤销该次注册集合。插件 apply 内自行产生的网络、DOM 或其他副作用仍必须通过自己的 effect 清理。

组件可调用 `useSlotSignal()`。宿主在视图卸载、资源/项目身份变化或插件卸载时取消该信号；异步读取应使用该信号并忽略取消后的结果。资源权限仍由宿主接口校验。

运行 `npm run build -w @keeco/client-ui` 生成 JavaScript 和声明。分发同时包含浏览器源码与 dist；不要求私有 workspace 路径。`clientUIPackage.test.tsx` 将发布文件与公开 peer 复制到独立临时目录，验证类型、构建、真实 factory 协议、交互与释放。

这不是完整 DSH SDK。旧 `keeco-dsh-client/1` 装饰契约保持原有行为；DSH Session hooks、完整 props、Factory、chain/hoc 和完整应用外壳尚未开放。原生组件错误目前按渲染位置隔离和重试，不宣称具有 DSH 的全局候选退役行为。
