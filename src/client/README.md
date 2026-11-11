# 客户端目录职责

Web、桌面和移动宿主共用这一套客户端。源码目录不创建新的业务身份、授权或持久化边界。

| 目录                                               | 职责                                                       |
| -------------------------------------------------- | ---------------------------------------------------------- |
| `app`                                              | 用户应用的路由、页面、工作区和 Session 装配                |
| `admin`                                            | 管理后台页面与外壳                                         |
| `features/agent`                                   | 共用的智能体消息、执行展示和生命周期编辑模型               |
| `../../packages/plugins/src/builtin/office/client` | Office 插件拥有的编辑、预览、批注、草稿、版本与模板界面    |
| `features/authoring`                               | 智能体及工作流创作、配置和调试界面                         |
| `features/connections`                             | 服务连接、授权确认、仓库连接及扫码交互                     |
| `features/plugins`                                 | 插件目录、配置、文档及产品展示                             |
| `shared`                                           | API、认证、宿主桥接、主题、语言、通用 Hooks 与插件 UI 契约 |
| `components`                                       | 基础控件和组合组件，详见组件目录的 README                  |

Office 业务界面通过 `@keeco/plugins/builtin/office/client` 的显式浏览器入口提供，
服务端入口仍由插件自己的编译单元维护。通用 HTML/PDF/文件渲染留在组件层，
文件与 Office API 契约留在 `shared/api`。其他业务模块使用
`@keeco/features/<domain>` 或其具体子路径；公共基础使用
`@keeco/shared/<module>`。同一业务模块可以由用户应用、管理后台和多个宿主共同使用，
复用本身不是放入 `shared` 的理由。会话页面继续使用已有的 `app/session`，
`features/agent` 仅承接原有的共用展示实现，不另建会话运行时。

API 返回类型属于 `shared/api` 或 `@keeco/contracts`；插件界面输入属于
`shared/pluginUI`。`shared` 的生产代码不能直接导入 `features`，包括类型导入。
跨领域使用既有接口，不复制认证、请求、权限和持久化实现。

`components/advanced` 中已有部分组合组件仍依赖业务模块，尚不是独立发布的通用组件库；
基础控件外观继续由 `components/basic` 管理。共享 Hooks 中已有的领域查询保持原接口，
新增复杂业务交互应放入对应 feature。

新增业务目录必须纳入 TypeScript、Vitest、浏览器依赖边界、控件与弹窗检查、设计 token
检查及界面/API 清单扫描。源码迁移只能移动样式基线中的路径，不能提高原有违规额度。
已有页面和插件的稳定标识、路由、资源引用及存储数据不随源码路径迁移。
