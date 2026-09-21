# M01a 中途审查

继续原任务，保留所有已有成果及文件所有权。Codex 负责审查，不代写实现。以下是本轮检查发现，交付前修复并补有意义的行为测试。

1. 新增 `tests/migration/fixtures/legacy-mini/**/*.go` 和 `go.mod` 与仓库 Go 排除规则冲突。保留 fixture 内容为 TypeScript 字符串或明确的非 Go fixture 文本，在独占临时目录生成扫描用源树；不要为此降低 C01 架构守卫，也不要引入 Go 构建依赖。
2. `assertSafeSourceRoot` / `assertSafeOutRoot` 只做 `path.resolve`，路径别名可以绕过源/输出隔离。Codex 用纯临时 fixture 复现：source 内有 output、alias 是 source 的符号链接；`assertSafeSourceRoot(alias, source/output)` 和 `assertSafeOutRoot(alias/output, source)` 均放行。应比较真实路径，处理路径祖先符号链接及不存在输出路径的语义。`readTargetedFile` 同样不得跟随越出源根的符号链接读取外部文件。不要实际访问任何真实配置或秘密来测试。
3. 账本校验接收 unknown，应把畸形输入返回为可解释的 violation，不能在 `sourceSummary` 缺失、ledger 为 null、openQuestions 非数组或 evidence 非字符串数组时抛 TypeError。证据路径应限制在声明的 checkout 内，不能用 `repo:../../...` 或越界符号链接使外部文件冒充仓库证据。
4. 保持源扫描只读、零数据库访问；必要时声明启发式扫描限制，人工 override 与机器发现分别保留来源。不能把 fixture 通过升级为真实数据迁移验收。

请继续完成任务卡、定向测试与报告。不改主计划、根 manifests/锁文件、C01 或 E01 文件，不运行共享 PG/全量门禁。

## 后续复验：不存在输出目录仍绕过（待修）

更新后，已有 source/output 的 alias 反例和 targeted 外部 symlink 读取均已拒绝，Go fixture 已改成 TS 内容；Codex 全仓 `node scripts/check-boundaries.mjs` 通过（1,330 个文件，contracts closure 2，browser closure 839）。

但 `realpathish` 使用 `stat !== null`；Node 的 `statSync(path, {throwIfNoEntry:false})` 对不存在路径返回 **undefined**，仍进入该分支，realpathSync 抛错后直接返回词法绝对路径，未向父级寻找已存在路径。因此临时 fixture 中 `alias -> source`，`assertSafeOutRoot(alias/not-created/child, source)` 仍被放行。请补齐这一行为测试及缺失路径/断链的失败语义，再验收源输出隔离。
