# KeeCo 共享组件

应用与管理台通过以下入口组合界面。实现、状态样式与适配规则都属于此目录，业务 API、身份和领域 hooks 使用 `@keeco/shared`。

| 入口                         | 职责                                                                                                                                                      |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@keeco/components/basic`    | Ant Design 基础组件统一出口；Button、IconButton、CopyButton、SaveButton、SearchInput、TextArea、ConfirmActionButton；表单、状态、标签、头像和目录筛选     |
| `@keeco/components/advanced` | AgentInputComposer、AgentComposer、DesktopDock、ApplicationWindow、ApplicationTitlebar、WindowControls、WindowToolbar、表格、资源文档、设置及其他组合界面 |
| `@keeco/components/mobile`   | 移动端窗口布局、安全区域与触摸适配样式入口                                                                                                                |

```tsx
import {
  ComponentsProvider,
  Input,
  SearchInput,
  SaveButton,
  ConfirmActionButton
} from '@keeco/components/basic';
import { AgentInputComposer, DesktopDock, ApplicationWindow } from '@keeco/components/advanced';
import '@keeco/components/mobile';
```

普通 `Button` 默认无边框文字样式；`type="primary"` 或 Ant Design 的 `color` / `variant` 支持主题色主要操作。`SaveButton` 默认主要操作，可使用 `primary={false}`。图标按钮必须提供可访问名称。删除、危险操作及退出登录使用 `ConfirmActionButton`，只有确认成功才执行回调，异步失败保留弹窗且允许重试。

`ComponentsProvider` 集中基础默认值，仍支持现有 ConfigProvider 的全部主题 token。应用不得通过 `.ant-*`、搜索框或 Composer 内部选择器覆盖状态。需要的新外观在组件库内增加属性、插槽、token 或明确的场景样式，不在业务页复制组件实现。

Dock 的 `items` 提供标识、名称、图标、状态与激活回调；窗口提供标题栏、尺寸、可见性和内容插槽。路由、授权、保存数据、窗口生命周期由宿主管理，组件不导入应用页面。Agent 输入通过既有属性回调保持任务提交与附件等功能。

`advanced/styles/presets` 收纳迁移前分布在宿主页面的作用域样式，并由原入口按原加载顺序引用。这里是兼容现有场景的样式归属，不是允许新增全局覆盖的入口；新增组件优先自身类名和主题 token。部分已有组合组件仍使用 `@keeco/shared` 的领域服务，尚不作为完全独立的 npm 包发布。

验证：`components-boundaries.test.mjs` 防止旧命名、反向依赖、应用直接引入 Ant Design 和页面覆盖组件内部选择器；组件交互测试与桌面窗口测试验证行为。验收入口见 `scripts/acceptance/ui-controls-browser.mjs`。
