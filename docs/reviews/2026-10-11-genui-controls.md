# GenUI 共享按钮样式验收

## 范围与改动

排查了所有 `SurfaceRenderer` / `A2uiSurface` 入口、标准 A2UI v0.9 目录与 KeeCo 图表扩展。标准目录有四类自行渲染的按钮：Button（default / primary / borderless）、ChoicePicker 的 chips、Tabs、Modal 关闭按钮。KeeCo 图表不创建额外按钮；音视频保留浏览器原生控件。

统一在共享层处理，普通会话、交心、嵌套卡片、历史卡片共用：透明背景、无描边、轻量文字或图标、最小 44px 点击高度、禁用淡化、轻微悬停反馈、明确键盘焦点。主操作使用主题色文字；选择项和标签用主题色与下划线表达选中，不再用实色块或胶囊。按钮长文案可换行，动作行与标签行可折行；弹窗窄屏限制宽度，关闭按钮为 44×44。

传统 GenUI 表单动作改用同一会话控件样式，问答和审批卡片也移除胶囊、描边和黑色主操作底块。待处理提示栏一并收敛。交心只保留自己的布局与标题样式，不再另写按钮规则。不修改动作授权、提交参数、幂等或模型判断。

## 验证

- `A2uiSurface`、`SurfaceRenderer`、`InteractionDock`、`PendingInteractionBar` 四组现有测试全部通过：37 项。覆盖数据绑定、实际回调参数、草稿、禁用、重复提交、待确认及审批状态。
- 最终 `npm run build:client` 通过；已有打包体积/eval 提示，无构建失败。
- `scripts/acceptance/genui-controls-browser.mjs` 在专用测试库临时 schema、独立附件与 cookie 中发布真实协议卡片，通过实际客户端渲染；不使用日常库，不调用真实模型。
- 浏览器检查 1280×900、390×844、320×740。检查主/次/文字按钮、禁用、复选、多标签、嵌套卡片、表单、审批及问答分页；选择后数据绑定和问答提交可用状态正确。
- 16 个当前渲染按钮的实际计算样式为透明背景、0px 边框、44px 高；手机长选项在 320px 下自动增高至 56px，无页面横向溢出。
- 手机弹窗宽 232px，位于 320px 视口内；关闭按钮 44×44，弹窗主操作 Tab 焦点为 2px 轮廓。问答按钮的 Tab 焦点、空草稿禁用与选择后启用均正常。
- 弹窗样例的触发按钮同时具有协议动作；本验收未配置模型执行，点击时正常显示“操作结果尚待确认”。这不作为业务执行成功证据；样式检查后刷新恢复，动作逻辑由上述现有测试验证。
- 临时 schema `genui_browser_8b5ea0872529b6fe` 与附件目录已清理，浏览器视口恢复。

![电脑](assets/2026-10-11-genui-controls-desktop.png)

![手机](assets/2026-10-11-genui-controls-mobile.png)

![手机表单与审批](assets/2026-10-11-genui-form-approval-mobile.png)

![手机弹窗](assets/2026-10-11-genui-modal-mobile.png)

## 测试环境发布

发布 `keeco:companion-20261011-v7` / `independent-execution-3c81914a279f`。首次检查发现测试环境有正在运行的模型任务，保持 v6 不切换；待任务自然结束后重新备份并发布，无强制终止执行。最终备份在远端 `/var/tmp/keeco-companion-20261011-v7-backup-final`。

新镜像 4542 项构建产物摘要通过，后端产物、依赖和迁移与 v6 一致；容器 healthy、公网 ready，68 项入口、会话页、GenUI 渲染模块及 CSS 的公网摘要与发布清单一致，匿名账号和交心接口仍为 401。核对记录 `.local/genui-controls-public-verification.json`。本地服务继续运行当前工作区代码。
