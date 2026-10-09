# 经验的真实任务状态证据与账号 API

后续已接入个人管理页面和分页任务选择器，见[经验管理入口验证](./2026-10-08-memory-experience-ui.md)。下文保留 API 首次交付时的范围。

接续[经验核心](./2026-10-08-memory-experience-core.md)，本轮接通 PostgreSQL 执行账本的任务状态证据，以及独立账号的候选管理 API。尚未交付页面、自动事件抽取或 Context 自动召回。

## 证据范围

`RunOutcomeExperienceEvidence` 只证明 terminal Run 状态，明确返回 `coverage: run-status-only`。succeeded/failed 分别记录任务成功/失败，canceled 记录 unknown，不能从任务完成推断所有工具效果都成功，更不能据此证明经验步骤正确。工具/文件内容的引用暂不支持，必须接各自资源所有者的证据适配器。

读取只使用 `getWorkingIdentity`，没有传输 prompt、历史、工具参数或完整结果。版本由代次/driverVersion 标识，digest 覆盖按固定顺序排列的身份、作用域、状态和 Session 封存字段；数据库 JSONB 键重排不改变摘要。返回前重新读取身份并复核所有者，来源变化不沿用旧证明。

真实 PG 权限检查要求：活跃独立账号、个人空间唯一所有者、浏览器用户主体、输入与封存主体一致、无委派/旧 Collaboration；Session 来源还要求当前 owner 成员、开放 Session、无其他活跃成员，且源输入在当前历史可见范围内。企业空间、其他账号、多人 Session、历史下界收窄和失效身份均拒绝。暂停新派发本身不撤销已授权历史读取。

这里的权限仅允许查看任务状态元数据，不授予读取或复制任务中使用的企业资源、文件正文或工具回执的权限。当前候选正文由用户主动提交；系统不自动读取这些材料用于抽取。

## 账号 API

API 根路径为 `/api/v1/account/experiences`，所有请求使用 account authentication，`tenantId` 等客户端选择器不改变 owner。响应为 private/no-store。

| 方法/路径                      | 行为                                                                      |
| ------------------------------ | ------------------------------------------------------------------------- |
| GET `/sources/:runId`          | 返回当前可读的任务状态证明及覆盖范围                                      |
| POST `/from-run`               | 接收 runId 与结构化候选正文；服务端生成来源、事件与策略版本，幂等创建候选 |
| GET 根路径、`/:id`             | 分页和单条管理读取，来源失权返回无正文视图                                |
| POST `/:id/accept`             | 当前证据复核、CAS 审核、显式复用许可；默认 manual                         |
| POST `/:id/correct`            | CAS 更正，并重置为待审核                                                  |
| GET `/:id/versions`、`/export` | 版本解释与导出，逐项检查来源权限                                          |
| POST `/:id/forget`             | 来源失权后仍可遗忘全部版本                                                |

客户端不能自报 owner、来源结果、active 状态或来源 digest。提供的 Run 不存在、未结算或不可读均返回相同 404；非法输入 400，版本冲突 409，已知记录的来源撤销拒绝审核为 403。不存在面向用户的“强制采用”接口。

服务由 API 装配创建，停机关闭写入入口并等待已开始的调用完成。没有在 Harness 注册第二套 Memory Store。

## 验证与修复

联合回归 **6 文件、25 项通过**：`experience-evidence`、`personal-memory-experiences.pg`、`memory-experiences`、`personal-memory-routes.pg`、`account-closure.pg`、`production-execution-wiring`。后端构建、工具/测试 TypeScript、涉及文件 ESLint、架构检查通过，保留既有 plugin-loader YAML/env 基线项。

- 真实账号注册、独立个人空间、Session 和 PG 账本记录覆盖两条执行路径的结算状态读取；测试账本记录由夹具写入，没有声称执行了真实模型任务。
- 同一个候选重复提交保持 ID；伪造 owner/结果拒绝；更正后过期 revision 审核失败。
- 失败任务经审核仍标记失败；来源读取不返回夹具中的原始 prompt/history 正文。
- 企业范围、其他账号、多人 Session 和历史可见下界变化均拒绝；暂停派发后仍能读已授权状态。
- 来源失权后，单条、列表、历史、导出均不包含派生正文，仍能遗忘。
- API 联调修复版本 disposition 混入 record 导致严格响应校验失败的问题；disposition 现在只位于版本视图外层。

本轮没有新增数据库迁移或修改本地运行配置。共享数据库仍需维护窗口应用 0204/0205，运行页面验收尚未完成。下一步继续完成审核页面、经过资源授权的工具证据，以及将已审核经验接入共同 Context 端口；自动巩固和重建索引仍属后续工作。
