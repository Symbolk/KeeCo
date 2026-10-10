# 个人项目基础与统一入口验收

日期：2026-10-09。范围：个人项目组织能力；不是完整 Coding Agent 验收。

## 已实现

- 个人空间内创建项目、保存名称/说明、编辑、归档与恢复。后端统一生成 UUID v7。
- 项目列表、项目概览、所属会话、项目内开始新会话。复用原 Session 输入与执行入口。
- 现有个人会话可归入、移出项目；CAS 版本冲突返回 409。运行、排队、未决问题、活跃/暂停目标与委派会阻止移动。
- 项目创建按请求键与内容摘要去重。首次会话提交的项目关联与 Session/Input 在同一事务内提交；拒绝时草稿仍可使用。
- 项目之间及全局新会话的本地草稿、提交重试键隔离；前端只消费后端实体 ID。
- 归档限制创建新的项目会话，保留已有会话，也不取消或中断已开始的任务。
- 项目限个人账号所有者访问；不是企业角色名推断，不依赖管理员。注销个人账号通过现有租户/FK 清理流程移除项目及关联，不影响其他账号。
- 不改变 Session 的中性身份，没有新增 chat/work/coding 三种会话引擎，没有要求安装 Coding 插件。

实现入口：[领域与事务](../../packages/session/src/projects-pg.ts)、[API](../../apps/api/src/projects.ts)、[项目 UI](../../src/client/app/session/ProjectViews.tsx)、[迁移](../../migrations/0219_personal_projects.sql)。

## 已验证

1. 后端真实 API 隔离测试：projects-isolated.pg.test.ts，1 个完整场景通过，包含并发创建、并发首次发送、幂等冲突、非法字段、跨账号拒绝、归档/恢复、草稿回滚、关联读回、移动 CAS、待执行输入阻止移动、账号注销清理及另一账号保留。
2. Session 准入回归：unified-session-admission.pg.test.ts，10 项通过；均使用独立临时 schema。
3. 前端 ProjectViews、SessionLayout、useSessionView 共 28 项通过，包含新增 4 项项目交互/草稿/请求路由检查。
4. API TypeScript 构建、前端 TypeScript 检查及本轮相关文件 ESLint 通过，git diff --check 通过。
5. 浏览器在 4321 隔离入口使用临时个人账号：跳过模型初始化、创建第二个项目、归档后输入不可用、恢复、移动已有会话、在目标项目回读该会话。截图见下方。
6. 临时浏览器服务已退出，schema 与附件目录按生命周期清理；回查该 schema 剩余 0。未向日常数据库写入任何测试账号、项目或会话。
7. 日常库原迁移头为 0218，确认唯一待执行项为 0219 后应用新增表迁移；未重写历史数据。8080 页面含 Vite 客户端脚本，API 进程 cwd 为本工作区，/health/ready 返回 ready:true、database:ready。

验证命令使用 Node 24。后端测试：node node_modules/vitest/vitest.mjs run tests/projects-isolated.pg.test.ts tests/unified-session-admission.pg.test.ts；前端在 src/client 执行 node node_modules/vitest/vitest.mjs run app/session/ProjectViews.test.tsx app/session/SessionLayout.test.tsx app/session/useSessionView.test.tsx。

全仓 scripts/check-boundaries.mjs 未通过：packages/websearch/src/proxy-policy.ts 的 yaml-config 检查报告直接读取环境变量；不是本轮项目改动。另有既有 cordis-plugin-loader 基线项。未修改无关模块或将新失败加入忽略清单，不声称全仓检查通过。

![隔离环境中的个人项目与移动后的会话](assets/2026-10-09-projects/personal-project.jpg)

## 明确未交付

- 项目说明目前只保存并展示，未自动加入模型上下文。（2026-10-09 追加：说明与资料索引已随[资料首片](2026-10-09-project-materials.md)进入上下文，属主会话生效。）
- 项目资料引用、版本固定、跨会话按需检索、原始来源与受众权限复核，按已确定方案继续实施。（2026-10-09 追加：首片已实现并静态交接，见[资料验收](2026-10-09-project-materials.md)。）
- 编码目录与环境绑定、文件检索/可靠修改、受控进程树、Git、文件/Diff/命令面板与真实模型编码验收。（2026-10-09 追加：文件检索与可靠修改首片已静态交接，见[文件验收](2026-10-09-project-files.md)；受控进程树、Git、AGENTS/分支上下文与文件/Diff 面板已随工作区片静态交接，见[工作区验收](2026-10-09-project-workspace.md)；命令面板完整形态与真实模型编码验收仍未交付。）
- 企业项目协作、项目成员与分享；当前项目归属不授予其他人任何资源权限。
- 项目列表和项目内会话首版各最多返回最近 200 项；没有实现分页。跨浏览器项目元数据变更需刷新，不能声称已经实时同步。
- 未测真实模型读代码→修改→运行测试的完整任务，本轮不据此计算 Coding 完成率。

总体设计与开源对照见 [统一入口设计](../plans/2026-10-09-project-unified-entry-design.md)；六个编码工作包与源码证据见 [Coding 差距评估](../research/2026-10-09-coding-agent-gap-analysis.md)。
