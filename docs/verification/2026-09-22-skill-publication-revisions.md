# Skill 精确发布版本验证

## 实现

个人与团队/企业成员共用 Skill 发布引用和执行路径。新增 `POST /api/v1/skill/revisions/:id/publication-revisions`，请求体为空对象，使用当前空间读取权限，不要求模型管理或空间内容管理权限。返回 Skill/修订 ID 和发布摘要，不复制指令内容。

迁移 0093 新建 `skill_publication_revisions`，以租户和摘要为键，保留空间、Skill ID、修订 ID、来源摘要、清单摘要、入口内容摘要。摘要包含身份，同内容的不同修订不能相互替换。读取时重算摘要验证索引完整性，捕获和解析均通过 SkillService 重新读取实际入口内容；v2 继续要求当前空间的真实制品权威。个人注销自动纳入现有按 tenant_id 的事务清理，新表有已清理空间的写入屏障。

生产候选解析器按当前空间权限解析精确 Skill 引用；运行时适配从真实修订派生发布摘要，接纳任务时与声明比对，随后沿用现有来源/清单/入口内容及撤销检查。历史 Run binding 不重写。已有发布闭包如果同时封存精确修订 ID 和清单摘要，可以在真实清单/入口重新验证成功后继续执行；没有精确 ID 或摘要不符的配置拒绝，不能用任意旧摘要绕过验证。新候选的解析使用新的身份摘要，不按清单内容搜索首个匹配修订。

Agent 依赖仍没有可兑现的调用/委派语义，本批同时修正运行时静默忽略此类依赖的缺口：候选解析返回权威不可用，已存在的发布配置在任务接纳时明确拒绝，而非运行通用循环并报告成功。

## 已取得的证据

- `tests/skill-publication.test.ts` 使用真实 Skill 领域服务：相同内容但不同修订产生不同引用，撤销选定修订后不能回退，另一修订仍可使用；跨空间和无当前读取权拒绝，目录权威故障单独报 unavailable；有 ready 元数据但无 v2 字节权威时不生成引用。
- `tests/model-publication.pg.test.ts` 使用真实注册 Cookie、独立 PostgreSQL schema 和生产 API/worker 组装。移除管理角色后可以捕获已有个人 Skill，候选解析生成真实持久依赖，关闭提交 worker 后由新 worker 恢复；实际本地 HTTP 模型请求包含 Skill 指令。提交后、派发前撤销 Skill，任务失败且模型零新增请求；再次解析也拒绝。篡改持久引用触发完整性失败，账户注销清理引用行。
- 同一集成文件的团队路径证明：拥有 workspace.access 的成员读取同一团队版本，个人上下文无法读取，退出成员原上下文返回 403，剩余成员仍可捕获。
- `tests/execution-binding-authority.test.ts` 拒绝缺失/不匹配的 Skill 发布摘要，也拒绝声明 Agent 依赖但无法执行的发布。
- `tests/production-execution-wiring.test.ts` 同时覆盖历史“精确修订 ID + 清单摘要”的发布闭包和新 Skill 发布引用，使用实际 API 与 worker 验证指令加载。

首组 3 文件 81 项通过；补充反例后 4 文件 84 项通过（`/tmp/keeco-skill-publication-focused2.log`）。团队与 Skill 领域/字节/旧 API 合约回归 4 文件 36 项通过（`/tmp/keeco-skill-publication-domain.log`）。这些集合有重叠，不合并计数。

完整 `npm run check` 已结束，日志 `/tmp/keeco-skill-publication-check.log`：lint、类型检查、后端 2,958 项（26 项跳过）、前端 2,984 项及完整构建通过；最后因 `apps/api/src/skill.ts` 和接口覆盖账本的格式问题退出 1，不能报告为单次命令全绿。两文件纯格式整理后同步账本；格式复验又发现并行修改的个人设备设计文档未格式化，随后只做格式整理，不将其设计内容归入本批成果。

历史闭包兼容核对后，补充服务端构建通过；运行时权威和生产 API/worker 两个文件 79 项复验通过（`/tmp/keeco-skill-publication-compat.log`）。原前端三个契约基线只读核对通过（`/tmp/keeco-skill-publication-frontend.log`），未修改前端。最终账本只读校验通过：536 条原接口（95 implemented-unverified、440 partial、1 explicitly-unsupported），140 条 Node 新增路由、2 条未解析调用点、125 条标记项（`/tmp/keeco-skill-publication-coverage-final.log`）。不以这些静态计数声称迁移完成。

最终全库 `npm run format:check` 退出 0（`/tmp/keeco-skill-publication-format-final2.log`），`git diff --check` 通过。全量命令与补充复验的区别保留如上，未重复运行已经通过的全量测试。

## 尚未完成

- 集成中的构建产物与批准决定仍是明确夹具；模型为本地 HTTP 服务，并非真实厂商。不能据此声称完整自助构建、验证、准入、发布已完成。
- Skill 创建/修订仍使用旧的空间内容管理权限；本次证明的是普通个人捕获并执行已有版本，未证明其可无管理权限完成所有创作操作。
- 现有私有草稿只有 `(tenant_id, skill_id)` 持久键，读取未按作者隔离。这是下一段需修复的问题，不以版本引用功能掩盖。
- Skill 当前共享目录权限沿用 workspace.access；未引入逐 Skill 私有/grant 模型。Agent 依赖的实际委派尚未实现。
- 原前端不变，新增后端入口不等于界面已经提供对应操作。
