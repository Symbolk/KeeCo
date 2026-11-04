# 可选工作流增量创作：首轮验收

日期：2026-10-23。范围：智能体在共享会话中按需创建、读取、增量编辑和静态编译工作流草稿。工作流仍是可选组件；本轮没有把草稿能力宣称为 Agent 工作流执行能力。

## 实现

- `workflow-editing.ts` 定义十类有界增量操作（最多 64 项／序列化 JSON 最多 256,000 个字符），包括节点、输入、控制边、入口、schema 和说明；最终严格解析后才保存。节点删除清除关联控制边，数据引用须显式修复。未知字段／表达式、节点 ID 改名及不适用的旧格式拒绝。图内符号与资源实体 UUID 分开。
- `WorkflowAuthoringService.patchDraft` 要求实际读取的 expectedVersion，领域层重读与存储 CAS 防止并发覆盖。保持 workflow／draft 权威 ID 及编辑器文档；不存在新数据库迁移。
- `workflow-authoring` 新增 catalog、snapshot、patch、check，保留原有五项操作；新增草稿默认使用有类型的 Graph Start → End。旧领域服务默认格式保持原样。
- 本地装配复用现有 SQLite 资源存储、原生工具注册、能力授权、封存 Run 绑定和调用账本。执行主体来自受信 Run／会话，要求当前账号可创作、本人会话且没有其他活跃人类成员；每个草稿操作核验 createdBy，列表按所有者过滤。读取前后复核会话权限。
- 工具结果中的日期统一转为 ISO JSON，避免已保存后因非 lossless JSON 回执报错。check 返回 draft version／digest、编译诊断或 plan digest，并明确 `executionStatus: not_run`、`publicationStatus: not_checked`。
- 创建／优化的共享资源指引强调按实际收益选择工作流；`supported.workflow: false` 时禁止把草稿 ID 当作 Agent 依赖，也不能用草稿编辑工具冒充工作流执行。

## 隔离验收

最终一次执行 9 个测试文件、173 项用例全部通过：

```sh
node node_modules/vitest/vitest.mjs run \
  tests/local-workflow-authoring.test.ts \
  tests/workflow-incremental-authoring.test.ts \
  tests/plugins-builtin-modules.test.ts \
  tests/agent-platform-workflow.test.ts \
  tests/creator-agent-domain.test.ts \
  tests/creator-skill-domain.test.ts \
  tests/conversational-creators.test.ts \
  tests/conversational-optimizers.test.ts \
  tests/sqlite-optimization-store.test.ts
```

- 实际启动 personal-local 后端，通过 HTTP 会话输入和确定性模型协议夹具发现、调用 create → patch → check，验证持久原生调用 intent／receipt，未生成发布 revision。模型仅为协议替身，不代表真实模型规划质量验收。
- 工具已经发现后撤销 patch 能力，后续调用失败，草稿内容与版本不变。此次走现有能力设置授权，不宣称触发了逐次人工审批卡。
- 关闭并重启完整宿主，读取同一 SQLite 草稿，ID、版本、内容和摘要一致。独立临时数据根、附件目录、cookie 和随机宿主密钥，结束关闭服务并删除目录；未向日常 SQLite 写入测试实体。
- 原子失败不留下部分修改；并发仅一个成功；跨所有者／租户、旧版本与重启后的旧版本拒绝。新增／删除处理节点及数据引用经真实 GraphDriver 得到预期输出，这是确定性图执行内核验收，不代表本地工作流产品运行链路已装配。
- 旧 PostgreSQL 创作测试原先使用固定 schema；首次回归在迁移 checksum 校验处失败并回滚，未执行其后 TRUNCATE 和 fixture 写入。已将该测试改为每例独立随机临时 schema，去掉固定表 TRUNCATE，finally 清理；修复后 15 项 PostgreSQL／内存契约测试全部通过，包含在上述 173 项中。
- Agent／Skill 创建领域、会话创建／优化及 SQLite 优化存储回归通过，未强制生成或绑定工作流。

`tsc -b --pretty false` 通过；新增编辑领域、工具与相关测试的定向 ESLint 通过。全局 `tsc -p tsconfig.tools.json --noEmit` 仍有 13 个非本轮文件错误：10 个前端图标模块声明、2 个 local-project-folders 联合类型字段、1 个 native-agent-expansion 协议夹具类型；未将其计为通过。

日常运行核验：scripts/dev.ts、桌面宿主后端进程 cwd 均为当前 KeeCo 工作区；Vite cwd 为当前 src/client。后端启动时间晚于本轮生产代码编译时间，8080 页面含 `/@vite/client`，8080 与 4310 `/health/ready` 返回 ready=true、database=sqlite。未改本地配置、切换检出目录或连接云端业务库。就绪检查本身不代替隔离功能验收。

## 尚未交付

- 本地完整 Workflow 运行装配、版本 authority、Question／HumanApproval 等待与重启恢复。
- Creator 选择／绑定 Workflow 后的构建、隔离评测、发布和普通会话消费；`supported.workflow` 继续为 false。
- 工作流组合的供应链交付清单与来源、精确依赖版本和撤销传播；不能用本轮草稿 digest 代替这些事实。
- 自动优化添加／调整／移除工作流及其真实收益对照；本轮没有运行真实模型评测。
- 新工作流编辑 UI、通过浏览器或安装版验收，以及工作流整体沙箱执行；本轮也未重新验收上一轮 Browser／Computer Use／Coding／MCP 沙箱成果。

下一步按实施计划补齐本地真实执行，再开放 Creator 可选工作流绑定与发布，最后进入结构优化。
