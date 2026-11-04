# 会话共创第一阶段与插件文档验收

日期：2026-10-11。对应用户同意的 [共创机制](../plans/2026-10-11-conversational-authoring-collaboration-design.md)。

## 本次实现

- `authoring-guidance` 提供需求、资源、评测、交付四项共享指导 Skill；只追问会实质改变产物、评测、费用或授权的信息，复用已知需求，尊重明确拒答。
- Creator 与 Optimizer 持久保存本任务需求摘要、约束、待澄清项、拒答主题和假设。需求变化使旧确认和相关评测失效；需求记录不授予发布权限，不进入优化候选提案上下文。
- Creator 评审卡支持发布到个人库、继续优化、保留草稿。后两者幂等记录真人意愿并使旧确认失效；同一代草稿不允许模型立刻重新索要发布确认。继续优化保留资源身份，等待用户在会话中说明修改目标；不会自行追加付费轮次。
- 四个 Cordis 插件均提供 `plugin.json`、`README.md`、`skills/<name>/SKILL.md` 及技能内的 `references/workflow.md`、`references/limits.md`。实际运行指令从 SKILL.md 加载，声明的文档资产随代码归档，历史任务恢复固定版本。
- 应用商店插件详情显示真实随包文档、中英文名称、文件导航和相对链接；无文档的其他插件仍保留原有说明。后端只暴露明确列出的公开文件，前端不执行原始 HTML、不发起任意本地路径请求。
- 本地 `scripts/dev.ts` 监测指导 Skill 文件变化并重启当前工作区 API，继续使用既有 8080 → 4310 → 5173 链路。

## 验证

- 后端 9 文件 111 项测试通过，含 Creator/Optimizer 生命周期、确认、自动优化、代码绑定、归档恢复与文档解析。
- 前端 4 文件 28 项测试通过，覆盖插件详情、文件导航/路径边界、创建及优化卡片。
- 四个包均通过仓库 Agent Plugins 解析器，识别到对应 Skill 且清单 schema 合规；这不代表 KeeCo 宿主工具可直接在所有外部宿主运行。
- 服务端和前端构建通过；本次修改文件 ESLint、Prettier 检查通过。
- `node scripts/acceptance/conversational-creators.mjs --collaboration` 在独立 TEST 数据库的临时 schema、附件目录和 cookie 下运行，23 次确定性模型协议请求，验证需求记录、保留草稿/继续优化、再次真人确认、发布和原会话使用，以及企业成员关系边界。结束清理临时数据。
- 浏览器隔离验收实际查看了带需求摘要的评审卡、继续优化后的提示、README、Skill 指令及相对参考链接。截图见下。

以上确定性流程验收不等同于真实 DeepResearch 质量提升实验。

## 尚未完成及全仓检查限制

跨任务偏好记忆、可撤销的提前发布授权，以及独立优化器“继续调整目标”的完整交互仍是后续阶段。

全仓边界检查存在 `execution-plane/project-workspace.ts` 与 `websearch/proxy-policy.ts` 对 `yaml-config` 的既有违规。全仓工具/测试类型检查也仍有既有失败（如 Cordis 重复类型声明、Agent 测试类型不匹配），不能宣称全仓检查全部通过。本次新增文档解析测试的类型缺项已修复。

## 浏览器证据

![插件 README 与文件导航](assets/2026-10-11-plugin-readme.png)

![任务需求与发布意愿](assets/2026-10-11-authoring-review.png)

![继续优化保留草稿](assets/2026-10-11-authoring-refine.png)

## 测试环境部署

- 代码提交：`35c0ea74`，已推送 `origin/test`。
- 镜像：`keeco:test-35c0ea74`；发布标识：`independent-execution-e5a57174cbfa`。
- 备份：远端 `backups/test-35c0ea74`，数据库归档已校验；本次无迁移。切换前没有 pending/running/canceling 执行。
- `/health/live`、`/health/ready` 正常；未登录会话和项目 API 返回 401。线上前端文件与镜像发布清单的 SHA-256 一致。
- 在已登录的测试环境实际打开 Skill Creator 详情，验证 README → SKILL.md → 相对链接工作流程 → 返回 README，全程留在同一插件详情。
- 本地 API 工作目录仍是当前 KeeCo 工作区；8080 返回 Vite 开发页面及就绪 API。修改 Skill 文件后进程重载验证通过。
- 部署传输附带的 macOS 元数据曾触发源码校验拦截；清理传输附属文件后源码校验、镜像构建均通过，未跳过任何发布校验。

![测试环境插件文档](assets/2026-10-11-plugin-readme-test.png)
