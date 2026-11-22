# 客户端目录职责

按代码承担的职责确定所有者，不按“被几个页面使用”或文件名确定。Web、桌面和移动宿主共用这一套客户端；目录迁移不改变业务身份、授权、稳定标识和持久化引用。

| 所有者                                         | 内容                                                                                     | 不应包含                                        |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------- | ----------------------------------------------- |
| `app`                                          | 用户路由、导航、窗口、宿主能力装配、共用 Session 界面及跨插件组合                        | 插件的编辑器、领域查询、业务操作与业务模型      |
| `app/plugins`                                  | 插件运行时装配；`catalog` 内的插件目录、安装配置、文档与会话组合                         | 飞书授权、日历同步等具体服务实现                |
| `admin`                                        | 管理后台路由、管理视图与权限入口                                                         | 复制的插件业务实现                              |
| `components`                                   | 通用控件、认证界面、设置面板、插件视图容器、差异视图及第三方 UI 适配                     | 领域 API 调用、技能导入、插件配置状态管理       |
| `shared`                                       | API 传输与协议类型、身份认证、模型网关、宿主桥接、主题、语言、平台查询基础与插件 UI 契约 | 可见 UI、插件业务调用、应用页面以及它们的转出口 |
| `packages/plugins/src/modules/<domain>/client` | 该业务的界面、模型、编辑规则、查询、操作与测试                                           | 对 `app`、`admin` 或旧 `features` 的反向依赖    |

`features` 已退役。插件管理是应用平台职责，统一在 `app/plugins`；具体插件的实现归所属业务目录。

## 为什么保留 shared

`components` 统一承载通用 UI，`shared` 保留无可见界面的公共基础设施。请求传输、认证状态、宿主桥接、主题与语言、跨模块协议和注入接口不属于组件，也不属于单个插件。`shared` 不再转出组件或插件业务 API。

认证状态和权限判断留在 `shared/auth`，认证页面与边界提示位于 `components/advanced/auth`；插件注册与生命周期契约留在 `shared/pluginUI`，`PluginSurface` 的加载、错误与重试界面位于 `components/advanced`。业务请求函数进入插件的 `client/api`，中立数据契约留在 `shared/api/types`。

## 业务所有者

以下目录均相对于 `packages/plugins/src/modules`：

| 目录                     | 职责                                                                |
| ------------------------ | ------------------------------------------------------------------- |
| `office/client`          | Office 新建、编辑、预览、快照渲染、批注、草稿、版本、模板及生成进度 |
| `sessions/client`        | 消息展示、附件卡片、执行查询、协作状态与运行控制                    |
| `agents/client`          | 智能体生命周期模型、目录与授权查询                                  |
| `authoring/client`       | 智能体及工作流创作、配置、调试与创作生命周期 Hooks                  |
| `workflows/client`       | 工作流安装、发布及执行接口与查询                                    |
| `skills/client`          | 技能查询、档案编辑、导入、社区发布与经验草稿                        |
| `knowledge/client`       | 知识库列表、文档、检索与领域查询                                    |
| `personal-todos/client`  | 待办列表、编辑、共享、关联和冲突合并                                |
| `directory/client`       | 通讯录查询与联系人编辑                                              |
| `work-management/client` | 事项列表及事项领域查询，与既有工作管理服务对应                      |
| `connections/client`     | 服务与设备连接、授权、配对、扫码、凭据引用与飞书授权配置            |
| `projects/client`        | 项目文件、编辑器、Git 操作、仓库比较、参考资料与执行恢复            |
| `meeting/client`         | 会议交互与记录查询                                                  |
| `meeting-agenda/client`  | 日程及日历操作、系统日历访问配置                                    |
| `user-terminal/client`   | 终端创建、会话连接、读写租约、关闭和终端视图                        |
| `data/client`            | 数据插件模型设置与已接入资料管理                                    |
| `external-agents/client` | 本地智能体发现、开发工具接入说明                                    |
| `automation/client`      | 自动化目录、编辑、预览、查询与确认创建                              |
| `conversion/client`      | 转化任务接口与领域查询                                              |
| `websearch/client`       | 搜索插件策略、概况与审计查询                                        |
| `speech/client`          | 语音识别设置、识别通道与注入通用控件的服务适配                      |

白板、记忆、模型路由等既有插件继续使用各自的 `client`。独立的服务端 workspace 可以保留原包身份和编译边界；它们不承载应用页面。

## 保留在应用层的装配

- `app/desktop/TodoHomeSection` 组合首页日历与待办，不实现待办编辑。
- 知识库路由传入应用布局；领域列表与操作由知识库模块提供。
- `app/session/ResourceViewer` 负责 Session 固定版本校验与读取；Office 通过 `resource.viewer` 注册查看器。
- `app/session/ProjectPanels` 按 `project.panel` 列表渲染，不指定具体产品贡献 ID。公开输入及取消信号来自 `@keeco/client-ui`。
- 白板路由处理窗口关闭、页面离开保护、返回地址和 Session 交接；白板插件处理内容编辑。
- 项目标签页、导航与关闭保护由应用装配；项目编辑和 Git 操作由项目插件实现。
- 终端标签页适配器传入可见性、主题和打开回调；插件拥有终端协议及视图。
- 插件市场决定安装流程和页面组合；连接、日历等服务模块实现自己的授权与操作。

通用 `PluginVisual` 只展示传入的信息，属于组件；技能档案编辑会调用技能业务接口，属于技能模块。`WorkflowFields` 是通过属性工作的 Flowgram 控件适配，保留在组件层。

## 依赖与检查

应用通过 `@keeco/plugins/catalog/<domain>/client` 的显式浏览器入口使用业务界面。领域调用直接导入所属模块，不通过 `shared` 或旧页面转发。插件复用认证、请求、资源权限、审计和共用 Session 链路，不另建运行时。

TypeScript、ESLint、Vitest、Vite 及界面/API 清单自动发现所有内置模块的 `client`。服务端编译排除浏览器实现。架构检查禁止插件反向导入应用、公共组件依赖业务实现，以及 `shared` 导入或转出插件实现。

`scripts/client-ownership.json` 记录已迁移实现的归属，阻止在旧位置恢复实现或兼容转出口。新增业务按以上原则落位，不因共用而移入 `shared`。样式迁移只能改基线路径，不能提高违规额度。

`shared` 不得依赖 `components`，`components` 不得依赖应用页面或插件实现。语音输入由宿主注入语音服务，文件导出中的 Office 操作由 Office 插件承担。架构检查同时检查这些依赖和已退役路径。
