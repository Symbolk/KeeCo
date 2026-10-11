# Agent 网页研究与 HTML 交付验收

2026-10-11 完成隔离验收并部署至 https://testplatform.tlaic.ac.cn。
发布版本：`independent-execution-f7307cd3aa84`，镜像：`keeco:research-20261011-f7307cd3aa84`。

## 实现与修复

- Agent Creator 显式配置允许读取的单页/目录及 HTML 交付能力。每次重定向重新检查范围；关键词不扩大来源。候选测试和已发布 Agent 使用同一读取服务。
- 读取返回真实状态、正文、元数据及获取限制。修复代理连接提前关闭导致公开页面读取失败的问题。
- HTML 通过宿主静态模板保存为真实文件，提供认证后的预览与下载；引用必须对应本次实际读取的来源。修复报告路由遗漏会话守卫而返回 500 的问题。
- 核心判断放在首屏，较长的范围/摘要可展开；证据、限制随判断呈现，不填空栏目。390px 下无横向溢出，折叠区域可用键盘操作。
- 定时任务结果弹窗渲染正文，依据实际成功保存回执提供打开/下载入口；会话工具行也显示报告链接，不从模型文字猜测文件。
- Agent 更新复用原实体并校验版本；Skill 更新复用原技能，生成新修订。发布卡展示来源、HTML 开关和关联修订。
- Creator 修改操作仅返回所需状态、版本和证据，完整草稿可通过 read 获取，原始记录保留。历史回执使用相同边界，解决重复内部快照引起的请求膨胀；本次历史工具回执从约 1.21 MB 降至 0.53 MB。
- 定时创建沿用 Cordis 工具与审批机制，不引入评价/优化流程。“限定来源研究”只允许确认的来源读取及站内 HTML 保存；后续扩大来源或工具时拒绝无人值守执行。
- 技能加载行复用其他工具行组件：保留纵向排列，左侧阅读图标，统一字体、行距，右侧细线箭头在悬停/聚焦时显示。仅表示载入上下文，不冒充逐项执行。

## 真实流程与证据

采用独立测试数据库的临时 schema、独立附件目录和 cookie。实际推理模型为 `sophnet/GLM-5.2`；测试目录显示别名 creator-fixture，不表示使用预编回答。

1. 建立「智能体创建」项目，从需求创建「Agent 行业发展报告」。
2. 逐项创建资料抓取与整理、文献阅读与价值筛选、重点文献精读、行业研判报告生成，关联原 Agent。
3. 配置五个具体页面，执行首次小范围真实研究，再反馈产品判断优先，正文发生可观察的变化。
4. 创建并关联「行业报告 HTML 呈现」，生成首份 HTML；更新同一技能并重新发布原 Agent，绑定新修订。
5. 实际写入个人记忆，在记忆页面查看正文与编辑入口。
6. 新建 Agent 会话：模型请求有个人记忆的真实正文、修订号和当前会话范围，并生成新的 HTML。证据不是仅凭模型声称“记住了”。
7. 临时请求五条简讯：界面显示五条正文，没有外部发送，记忆正文与修订未变。
8. 对话创建每周一 09:00、Asia/Shanghai 的周报，显示已开启、下次运行 2026-10-12 09:00。回看发现描述夹带 Agent 的“不限发布日期”默认值，已在产品编辑界面改为严格覆盖过去七天，并在创建工具指引中明确本任务周期优先。
9. 独立的一次性调度验证于 2026-10-11 20:22:46 开始，20:23:50 完成。真实 research.fetch、report.html 均成功，预览与下载均返回 HTML，已从结果弹窗点击打开。

一次性验证不代表未来周报已经执行。Agent 的四次发布保持同一实体；HTML Skill 更新保持同一实体、不同修订，均有真实发布回执。技能作者测试含明确标注的合成样例，不能当作真实论文精读证据。

## 来源与限制

本次允许五个具体页面，不含外链：

- https://www.anthropic.com/engineering/building-effective-agents
- https://www.anthropic.com/engineering/advanced-tool-use
- https://www.anthropic.com/engineering/effective-harnesses-for-long-running-agents
- https://huggingface.co/blog/smolagents
- https://arxiv.org/html/2210.03629v3

读取服务预检五页均 HTTP 200，部分长页面达到上限后截断并明确标注。端到端报告按小范围要求仅研究第一篇工程博客，发布时间 2024-12-19，不能当作本周新闻或全行业调查。未验证真实论文全文精读质量。

目前读取公开网页文本，不绕过登录、付费墙或访问限制，不解析 PDF。跨期历史报告自动比对和增量去重尚未接通，不宣称已实现自动订阅。旧 Agent 需要通过 Creator 显式配置研究来源并重新发布，描述文字本身不会获得读取权限。

## 测试、清理与部署

- 完整构建通过。主回归：11 个后端文件、135 项通过；4 个前端文件、48 项通过。
- 报告入口修复后补测：2 个后端文件、8 项通过；2 个前端文件、37 项通过。与主回归有重叠，不相加计算。
- 最终镜像中 3,073 个源码文件、4,611 个构建文件与清单哈希一致；公网入口 JS 的实际响应哈希也匹配。
- 停止测试 API 后备份数据库并完整解码验证，备份附件和配置，完成当前工作区所需的 0237—0241 迁移，再启用新镜像。公网 ready=true，版本与清单一致。
- 备份：远端 `/var/tmp/keeco-research-20261011-f7307cd3aa84-backup`；原镜像保留。
- 本地恢复 scripts/dev.ts。API 工作目录为当前 KeeCo 工作区；8080 页面含 Vite 客户端与 /app/main.tsx，8080 API ready=true。未切换本地服务至发布快照。
- 临时 schema `creators_53eabe1eb4c0e30e`、隔离附件目录、秘密恢复检查点均已删除。周报与一次性任务随隔离数据清理，不遗留到日常库。失败/中断的调试记录未计作成功演示。

## 成果

- [实际 HTML 报告](assets/2026-10-11-agent-research/agent-report.html)
- [技能样式](assets/2026-10-11-agent-research/skill-loading.jpg)
- [首版 HTML](assets/2026-10-11-agent-research/html-first.jpg) / [改进版](assets/2026-10-11-agent-research/html-refined.jpg) / [手机效果](assets/2026-10-11-agent-research/html-mobile.jpg)
- [长期记忆](assets/2026-10-11-agent-research/memory.jpg)
- [周报配置](assets/2026-10-11-agent-research/schedule.jpg) / [调度记录](assets/2026-10-11-agent-research/scheduled-run.jpg) / [报告打开入口](assets/2026-10-11-agent-research/scheduled-result-links.jpg)
