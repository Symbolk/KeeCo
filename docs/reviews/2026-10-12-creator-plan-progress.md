# 创建进度读取被计划检查误拦截

日期：2026-10-12（Asia/Shanghai）。目标会话：`01a12e05-a560-74c5-9017-f086a848dc95`。

## 线上证据

通过生产数据库只读事务检查原会话，未写入、恢复或重试任何线上任务。

- 11:00:27 的 `agent_creator_read` 在分发前被拒绝，错误码为 `plan_progress_required`，与截图一致。
- 11:00:36 的 `agent.plan` 更新成功，11:00:41 的进度读取成功。
- 读取又被计为新工作，11:01:13 的 `agent_creator_test` 再次被同一检查拒绝。
- 模型再次更新计划后，11:01:27 发起的测试工具已返回成功回执。工具成功仅表示执行并保存测试结果，不表示候选通过验收。
- 检查时 continuation 运行仍为 `running`；创建任务 `01a12e05-a574-7670-bc48-6d4283db51c5` 为 `test_failed`。技能三例中两例未通过：一例输出了评价规则不允许的额外营养信息，一例在信息不足时直接生成完整清单。自动优化记录还包含 `model provider timed out after 120000ms`。这些结果不能归因于计划检查或宣称已由本修复解决。

## 修复

`isPlanWorkTool()` 原先只豁免通用证据读取和执行控制工具，漏掉了创建器、优化器的已保存进度读取。因此发生两个问题：读取更新计划所需的证据被拒绝；即使更新后读取成功，读取本身又要求一次计划更新。

将 `agent_creator_read`、`skill_creator_read`、`agent_optimize_read`、`skill_optimize_read` 明确归为证据读取。它们可以在计划待更新时读取，也不会新增或清除计划检查要求。创建、修订、测试、发布准备、优化配置及其他工作仍受原检查约束。授权、参数验证和任务归属检查保留在原分发链中。

共享分类同时用于 AgentRunService 和原生 Harness 分发，不采用任意 `_read` 后缀匹配，也不把所有无副作用工具都豁免。

## 验证与生效范围

- 修复前回归测试复现 5 项失败；修复后相关 3 个测试文件共 46 项通过，覆盖计划状态、原生持久回执重放、读取后仍拒绝未更新计划的写操作，以及合法更新后继续工作。
- `tsc -b apps/api`、变更文件 ESLint 和 Prettier 检查通过。
- 测试使用内存存储，无共享业务库写入或真实供应商调用。
- 本地 `scripts/dev.ts` 自动编译及重启仍在当前工作区运行；8080 页面保留 Vite 开发入口，8080 `/health/ready` 返回 ready。
- 首轮仅修复当前工作区；下述发布在用户明确要求后执行。线上历史错误回执保持原样。

## 用户授权后的生产发布

用户要求“把修复部署到线上，再继续排查这个会话里技能测试失败和优化超时的问题”后，以正在运行的 `independent-execution-1e750eab5d07` 为基线，只覆盖 `packages/agent-runtime/src/domain/plan-progress.ts`。精确源文件清单验证为 1 个变更，无数据库迁移。

- 镜像：`keeco:plan-progress-20261012`；版本：`independent-execution-ac7c24ef7ec5`。
- 最终镜像额外验证 24 个计划读取/状态断言；独立 Docker 网络、TEST PostgreSQL 中运行创建自动优化/问答续行/自动压缩、暂停取消和 Agent/Skill 优化器三组验收，全部通过。schema、附件、数据库容器、网络与临时凭据已清理，cleanup exitCode 为 0。
- 原会话于 11:17:52 自然结束后才进入维护窗口；排空运行、供应商请求、预留及尝试后切换服务。内网、公网 `/health/ready` 均返回新版本，生产容器 running/healthy，镜像身份核对通过。没有中断或自动恢复原业务测试。
- 发布脚本：`scripts/maintenance/2026-10-12-deploy-plan-progress.sh`，保留旧镜像、原 systemd unit 和边缘路由配置供回滚。
- 远端证据：`/mnt/deploy/keeco-plan-progress-20261012/`；本地回执：`.local/plan-progress-20261012/`。

技能评测及优化超时的进一步诊断见 [点餐智能体评测](2026-10-12-meal-creator-evaluation.md)。该文所述超时归因补丁仅在本地，本次生产镜像不包含它。
