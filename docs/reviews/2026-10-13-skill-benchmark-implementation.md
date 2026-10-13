# Skill 开放基准闭环：首版实现与验收

日期：2026-10-13。范围：共享评价服务、BenchmarkRegistry、SkillsBench Cordis 贡献，以及现有 Skill Creator / Optimizer 的内嵌评价。Agent 与其他 bench 尚未接入。

## 实现

- `packages/evaluation`：中立契约、Cordis 注册表和共享服务、PostgreSQL / 内存存储、固定计划、父任务预算、任务环境一致性、开发反馈、最终用途隔离及证据校验。实体 ID 由 `@keeco/ids` 生成；外部 task key 和内容摘要不是实体 ID。
- `packages/bench-skillsbench`：独立 `inject: ['benchmarkRegistry']` 插件。固定 SkillsBench / BenchFlow commit，检查源码和任务闭包摘要，通过原生 `TaskRuntime` 创建 Docker 环境、执行终端动作、运行上游 verifier 并收集原始证据。
- KeeCo 的模型执行策略在共享 `skill-runner.ts`，不在 benchmark 贡献中。模型回调来自父任务的现有受治理模型网关。记录实际宿主名称 `keeco.skill-bench-shell/v1`；这是一条受限终端执行路径，不冒充所有正式 Agent runtime 的评测结果。
- Creator：由目录返回的 `benchmarkPlanId` 绑定计划；需求样例保持独立，无 Skill 对照、开发评价、自动修复、复测、最终对照和候选评价均在同一父任务。最终失败停止，不把最终任务或诊断送进修复。确认摘要包含基准证据。
- Optimizer：目录中选择开放基准计划；保留无 Skill 开发对照，比较原版与候选，开发择优后进行配对最终评价。沿用原有增益置信下界和至少 8 个开发 / 最终独立任务的采用要求；小样本跑通不意味着可以采用或对外宣称显著提升。
- API 和 worker 复用 `createSkillEvaluationComposition`；已有会话卡片展示基准阶段、分数和证据标识。旧任务未选基准计划时维持原行为。

## 证据、恢复与边界

每个 trial 在外部 IO 前入库，固定父任务、候选、计划、任务、重复编号和版本。完成记录可复用；运行中断或结果未知时禁止自动重跑。模型调用先记录预算占用；失败或未知调用不返还调用额度。时间预算属于父任务与计划，不能靠下一候选刷新。停用插件会通过取消信号停止后续执行。

开发暴露与最终使用按账号和任务内容记录，跨会话、改名资产和重新生成计划仍有效。最终 gate 固定原版 / 选定候选，不能增补新候选。公开题目不声称“未污染隐藏集”。

原始文件保存在部署配置指定的独立 evidenceDirectory：原生 result、reward、verifier 日志、CTRF、KeeCo 轨迹、候选 SKILL.md、任务工作目录归档；数据库保存引用与 SHA-256。Docker 临时配置不纳入证据，容器正常结束与取消后清理。归档有容量上限，省略工具缓存目录；超限或无法收集不会出具成功证据。宿主记录实际镜像 ID，同一父任务同一题的执行环境或模型漂移拒绝比较。

首版只支持内联指令及冻结引用文本、单容器终端任务、原生 test-script verifier。带脚本资产、外部插件依赖、交互用户模拟、LLM reviewer、多服务任务不属于本轮支持范围。并未开放 Agent 评价。

注册表支持恢复回调，但尚未接入 benchmark 旧代码与 Python 依赖的长期归档恢复。当前部署丢失旧执行版本时明确拒绝继续，不能换新版重跑。Dockerfile 的可变基础标签和联网依赖意味着镜像可复现性仍有限；这是证据中明确记录的限制，不能当作封闭可复现实验发布。

## 配置与使用

在宿主 YAML 中配置 `evaluation.skillsbench`，配置由插件 schema 校验。字段见 `packages/bench-skillsbench/src/config.ts`：

```yaml
evaluation:
  skillsbench:
    sourceDirectory: /absolute/path/to/skillsbench
    sourceCommit: <40位已审核提交>
    benchflowDirectory: /absolute/path/to/benchflow
    benchflowCommit: <40位已审核提交>
    python: /absolute/path/to/python3.12
    evidenceDirectory: /absolute/path/to/isolated-evidence
    profiles:
      - name: 与技能用途匹配的现成任务子集
        development: [<上游任务目录名>]
        final: [<不重叠的上游任务目录名>]
        repeats: 1
        minimumScore: 1
        budget:
          maxTrials: 12
          maxModelCalls: 80
          maxCallsPerTrial: 10
          maxWallTimeMs: 1200000
```

不要复制上述占位任务或让开发 / 最终集合重叠。目录中的计划 ID 由后端分配，不手工生成 UUID。配置只安装可选计划，不自动让所有 Skill 跑某个不适用题目。本轮没有修改日常 YAML 为所有用户开启额外计费。

普通用户沿用创建 / 优化命令，在现有目录中选择适用基准；不需要导出 Skill、执行外部 CLI 再导回。下列 CLI 仅用于工程校准：

```sh
node scripts/acceptance/skillsbench-calibration.mjs /absolute/path/to/calibration.yaml
```

BenchFlow 使用 Python 3.12+。生产应在固定提交上使用上游 `uv.lock` 安装固定依赖；校准环境是独立虚拟环境，不替换 KeeCo 日常运行环境。脚本使用独立临时目录，结束清理容器和临时证据，仅保留 `.local/skillsbench-calibration-result.json` 摘要。

## 实际验收

- 后端定向测试 88 项通过（6 文件）：注册 / Cordis 生命周期、版本与停用、证据复用、未知结果不重放、预算、取消、数据库并发、开发与最终隔离、Creator 修复与 Optimizer 择优、原有会话创建行为。
- 现有创建 / 优化卡片测试 24 项通过；API 构建与前端类型检查通过。
- 真实 Docker / SkillsBench 原生 verifier 校准：`offer-letter-generator`，空产物 reward=0，官方 oracle reward=1。保存工作目录归档与原生 verifier 文件摘要；校准临时目录和容器已清理。
- SkillsBench：`f860ecf02ef53412a030f8661c83d644b739ff01`；BenchFlow：`f704b1dbc2e994e5673b2d5fc7fcb4d6ec9c0e0d`。它们是本次验证的固定来源，不自动跟随 main。
- 校准没有调用付费模型，不是 KeeCo / Skill 能力成绩。尚未运行真实模型的完整双分区创建、修复、最终评价实验，不能据此宣称提升或优于其他系统。
- `conversational-creators.mjs --creator-auto-optimize` 在后续团队权限场景 `/api/v1/skill` 返回 403；脚本清理成功。该完整脚本不能计为通过。
- 全库 tools 类型检查和边界检查存在本轮未改动文件的错误；新评价模块没有新增边界违规。边界错误位于 `config/plugin-configuration.ts`、`execution-plane/project-workspace.ts`、`websearch/proxy-policy.ts`，未放宽规则来掩盖。

这是一条已接通并经过协议 / 原生评分器校准的首版实现。进入能力对外发布前，仍需固定适用任务子集，运行真实模型配对实验，完善旧执行版本归档与完全可复现的镜像依赖。

## 本地运行

核验发现日常库仍停留在 0249，当前工作区 API 的启动校验因此返回 503。已使用现有事务迁移器应用当前工作区 0250、0251、0252（0251 为本轮评价表；其余是工作区已有身份模块变更），没有写入验收实体或修改品牌、登录参数和模型配置。通过现有 `com.keeco.api` 启动项重启 `scripts/dev.ts`，让自动编译重新发现新增 package 源文件；未切换发布快照或其他检出目录。

迁移期间，另一个工作区编辑在已执行的 0252 中加入了 `SET CONSTRAINTS ALL IMMEDIATE/DEFERRED`。已严格验证去除这两条事务局部控制及其注释后，文件 SHA-256 与已执行版本完全一致，再在事务中执行新增控制并核对更新该条账本摘要；没有重跑 DDL、重写账号或放宽迁移检查。核对记录位于 `.local/benchmark-migration-reconciliation.json`。

最终补充：已修复 BenchFlow 默认清理镜像造成的配对环境变化。按任务与上游版本保存镜像锁，用独立缓存标签保留基准镜像，后续 trial 使用确切 image ID 的临时标签；原生清理仍删除容器与网络，校准脚本还会清理本次镜像缓存。固定镜像后的两次真实原生校准再次得到 0 / 1，且 image ID 相同。

迁移协调与最终状态（2026-10-13 17:06 CST）：用户授权联系账号改造会话后，由该会话恢复 0252 到已应用的 `880a443d6594538c832444cdf188b5a94b2bd0efec34000ebc3447667f1a2f90`，将账号 INSERT 约束及登录宿主外键的实质差异拆入 `0253_identity_legacy_update_and_flow_owner.sql`，再通过现有迁移器同步日常开发库。0251 与 0252 账本保持不变，八类身份数据的迁移前后数量与内容摘要一致，重复执行无待应用迁移。没有归并账号或改写账号 ID；线上账号迁移继续冻结。账号侧隔离回归 4 文件、12 项通过，审计见 `.local/identity-p1-migration-reconciliation.json`。

本会话独立复核：完整数据库迁移校验为 ready；8080 和 4310 的 `/health/ready`、`/api/public/v1/login-config`、首页均返回 200，首页含 `/@vite/client` 与 `/app/main.tsx`；API 和 Vite 进程 cwd 分别为当前工作区根目录与 `src/client`。现有开发宿主自动重试后恢复，未切换运行目录。完整迁移链上的 `benchmark-store-isolated.pg.test.ts` 再次通过（1 项），临时 TEST schema 已清理。运行证据见 `.local/benchmark-runtime-verification.json`。本地服务阻塞已解除；这不替代前述尚未完成的真实模型双分区能力实验。
