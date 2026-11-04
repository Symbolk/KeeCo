# 主要操作被统一文字按钮弱化的复查

本轮只梳理，不修改产品代码、不部署。以线上源码 `43f0fc77` 为当前版本，以统一控件前的 `3a1aa17d^` 为外观对照。未将工作区正在进行的 Office 等改动作为线上现状。

## 共性原因

`src/client/components/basic/Controls.tsx:9` 的 Button 将所有非 link 的 type 转为 text，variant 默认为 text。原来 Ant Design 的默认描边按钮、primary 实心按钮迁移后都改变了默认外观。调用方保留 type="primary" 并不保留原来的实心按钮，仅改变文字颜色。

同时，清理页面 CSS 时删除了社交登录、审批和信息补充按钮原来的边框、底色、间距等专用外观，迁入共享层的规则只保留部分布局。用户的“次要操作优先文字/图标按钮、保存使用主题色文字”被扩大成对主操作的一般规则。

另一个问题是 `basic/Overlays.tsx:33` 的 overlayButtonProps 最后强制覆盖 type 和 variant 为 text，连调用者显式选择 solid 的能力也被覆盖了。修复时应允许语义明确的主要操作选择外观，不宜把全部弹窗确认改成实心按钮。

## 有历史依据的外观变化，建议优先调整

| 场景 | 位置（当前文件行号） | 旧外观证据 / 当前状态 | 建议 |
|---|---|---|---|
| 飞书、企业微信、钉钉登录 | shared/auth/LoginPage.tsx:626；LoginPage.css:410 | 共用 SocialLoginButton；旧 CSS 有 1px 边框、8px 圆角、浅底色和专用 hover；当前仅普通 ControlButton，原外观规则已删除 | 恢复有边界和浅底色的品牌登录按钮；并非三种入口全部涂成主题色实心 |
| 邮箱验证码的发送、重发、倒计时 | shared/auth/LoginPage.tsx:503 | 原默认按钮与输入框组成有边界的组合，按钮最小高度 52px；当前 type=default 也被转成文字按钮 | 恢复组合输入与按钮的明确边界，保留禁用和倒计时状态 |
| 首次使用的“开始使用 KeeCo”“登录并继续” | app/onboarding/PersonalWelcomeFlow.tsx:69、79 | 旧版直接用 Ant Button primary；当前没有显式 solid | 恢复首次使用流程的主按钮层级 |
| 模型初始化的“测试并开始使用”“开始使用” | app/onboarding/ModelConnectionForm.tsx:385、185 | 提交原来是 primary，当前改成 SaveButton；完成后的主入口也成为文字按钮 | 将“开始使用”与嵌入设置页的“测试并保存连接”分开判断；后者继续遵守保存文字按钮约定 |
| Agent 授权“批准本轮规划”“仅允许本次操作” | app/pages/AgentApprovalCard.tsx:148 | 原批准按钮为主题底白字，拒绝为中性描边；现两个普通文字按钮，批准按钮甚至没有 primary 色声明 | 恢复明确的操作区域和主次层级，保留授权范围说明；不改授权逻辑 |
| 信息补充“下一步”“确认继续”“提交并继续” | app/pages/AgentInputRequestCard.tsx:168；shared/agent/AskHumanHelpCard.tsx:602 | 旧 CSS 明确主按钮主题底白字，现只保留 primary 文字 | 恢复推进任务的主要提交外观；上一步、暂不清楚保持次要 |
| 登录失败、过期后的唯一返回入口 | shared/auth/AuthProcessingPage.tsx:264；LoginTransitionPage.tsx:333 | 旧版为 Ant primary；现共享按钮变成文字 | 与正常登录流程的主入口保持一致 |
| 连接器“连接账号” | shared/authoring/agentWorkflow/components/ConnectorConfigRow.tsx:247 | 旧版 Ant primary；当前只是文字强调 | 按账号连接主操作处理，不与取消/管理入口同级 |
| 管理台模型创建向导“下一步”“创建” | admin/pages/tenant/ModelCatalogCreatePage.tsx:408、412 | 旧版 Ant primary；当前被共享默认值改变 | 恢复步骤推进的主次层级，保留“上一步”为文字 |

这些项目的旧实现能证明外观发生了变化，但本轮是代码与历史差异复查，没有将全部页面的浏览器交互计为验收通过。

## 同一规则影响到的其他主操作，需逐项决定而非全部恢复实心

- 飞书异常绑定流程“验证并关联已有账号”（shared/auth/AuthProcessingPage.tsx:233）：该表单在后续功能中新增，不能称为已有按钮被改掉，但它沿用了同一个文字默认值，与登录主操作语义不一致。
- 修改密码“保存并进入”（shared/auth/LoginTransitionPage.tsx:314）：原来是 primary；属于认证流程推进，又含“保存”语义，需单独决定，不能顺手改变所有 SaveButton。
- 工作流“在会话中运行”“提交回答”“发送事件并继续”：WorkflowReleaseRun.tsx:281、WorkflowPendingActions.tsx:280/292/304。主操作确实被转成文字，但侧栏、步骤表单、紧凑工具栏不能一套尺寸和底色。
- 发布向导“确认发布”“校验并发布”：PublishAgentModal.tsx:99、WorkflowReleaseDrawer.tsx:236、管理台 ReleaseDrawer.tsx:246。需要保留向导主次层级，不能把列表里的所有发布、编辑入口都放大。
- 应用商店“确认安装”“使用智能体”：SkillsHubPage.tsx:928、MarketAgentDetailPage.tsx:68。详情页主要行动可以强调，列表导航、重复的查看详情不应恢复。
- 管理台“邀请成员”“创建授权”“开始导入”等：UserManagementPage.tsx:360、AgentGrantCreatePanel.tsx:118、AgentImportStudioPage.tsx:136。应区分页面工具栏入口和最终提交按钮。
- 弹窗的默认确认：共享 overlayButtonProps 强制文字变体；需要提供显式主要操作选项。删除、退出登录等继续 danger 和确认弹窗，不因本轮调整去掉确认。

## 保持现状的部分

- 密码与验证码的最终“登录”提交共用 LoginPage.tsx:545，已显式 variant="solid"，不属于此次遗漏。
- 普通保存、复制、导出、返回、更多等次要操作，维持用户已经要求的文字/图标按钮。SaveButton 不整体恢复底色。
- Agent 输入框发送按钮由高级组件专用样式管理，仍有圆形主题底色；不把它列为“已经变成纯文字”的问题。
- 本次已恢复的消息、文件和创作卡片，不再跟随全局按钮风格调整。

## 扫描范围与清单

线上源码 app、admin、shared 的非测试 TSX 中，AST 扫描识别到 94 个以 Button 标签显式声明 type="primary" 的调用点，只有 1 个显式声明 solid（登录提交）。这是默认变体影响范围，不是 93 个确定错误，也不代表全部按钮数量；不包含动态属性、其他标签别名、color=primary 或原生按钮。本轮另外人工核对了 SocialLoginButton、AgentApprovalCard、AgentInputRequestCard、AskHumanHelpCard、SaveButton 与弹窗确认包装器。

完整调用点清单：[primary-inventory.json](evidence/2026-10-14-action-affordance-audit/primary-inventory.json)。清单中的 TEXT 语义指无显式 solid、按共享组件默认处理；不能据此替代对其他 CSS 以及实际可达页面的视觉验收。

后续建议：先对上表中的登录、初始化、授权、信息补充进行最小范围恢复。外观放在对应的共享组件中，调用方按用途选择；只恢复有依据的边界、底色和操作层级，不改变布局和功能。逐项验收明暗主题、移动端、loading/disabled/focus 后再发布。
