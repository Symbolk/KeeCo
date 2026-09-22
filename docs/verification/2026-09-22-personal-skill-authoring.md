# 个人 Skill 创作及私有草稿验证

本段承接个人使用与组织参与的同一条产品主线。修复真实注册会话已复现的两个断点：个人创作依赖管理角色，以及团队成员能读取、覆盖另一作者的私有 Skill 草稿。

## 实现边界

- `AccountParticipationService.ownsPersonalSpace` 验证空间、用户、成员、账户和单用户归属事实。个人没有任何目录角色也能通过同一 Skill API 创建、发布修订、捕获发布引用、登记素材元数据、撤销和归档。通用目录授权不改变，团队共享目录管理继续要求对应权限。
- Skill API 和候选 Skill 依赖解析共用所有权/目录权限判定。所有权不授予模型共享目录或企业治理能力。历史多用户个人范围不猜测所有者；账户/用户/关系失效不提供所有权授权。
- Skill 草稿的存储、服务和调用者均强制携带作者。认证 API 忽略客户端伪造的作者和空间；新增规范删除接口只删除本人草稿，既有 self GET/POST 仍为薄别名。
- 迁移 0094 仅替换主键，原始字节、摘要、作者与时间不变。已经被旧逻辑覆盖的数据不能由本次迁移恢复；旧进程的双列 upsert 不兼容新键，部署时须停旧 Skill 写入进程，迁移后启动新版本，不混用两版写入器。
- 转化任务核对作用域和任务作者，不能引用其他作者的草稿，也不会在本人草稿缺失时退回另一个人的内容。

## 行为证据

`tests/personal-skill-authoring.pg.test.ts` 使用真实应用、注册 Cookie 和独立 PostgreSQL schema，结束时清理所属 schema：

1. 移除个人全部目录角色后完成 Skill 创建、修订、发布引用、素材元数据读取、撤销及归档；个人之间读写隔离，匿名访问拒绝，模型共享管理仍返回 403。
2. 独立团队中的两位作者并发保存同一 Skill 的草稿，数据库恰有两行；管理员不能通过私有草稿 API 读取成员的草稿，成员也不能读取管理员的草稿。伪造 owner/tenant 不扩大范围。实际关闭并重新构造应用后数据保持，删除只影响本人；退出团队后原上下文读写删除均拒绝，个人无角色创作继续可用。
3. 个人空间出现另一历史用户时不推断所有者；账户停用、用户停用和成员退出均失去所有权事实。
4. 从 0093 升级，比较原草稿整行数据，验证原作者读取与新作者独立写入，重复迁移不产生变动。

`tests/skills.test.ts` 增加内存作者隔离、作者缺失及跨作者删除；`tests/conversion-e2e.test.ts` 验证真实转化任务只绑定自己的草稿。`tests/model-publication.pg.test.ts` 在 Skill 创建前移除全部目录角色，随后使用真实持久 Skill 引用完成候选解析和恢复执行。本测试中的 Agent 构建/批准仍是已有夹具，不代表完整自助发布。

首轮相关测试：四个文件 28 项全部通过；服务端构建和工具/测试 TypeScript 检查通过。进一步将发布执行测试改为无任何角色，并补管理员伪造草稿作者的断言后，两个集成文件 6 项复验通过；它们是前述测试的子集，不合计为新增 34 项。日志：`/tmp/keeco-personal-skills-focused.log`、`/tmp/keeco-personal-skills-types.log`、`/tmp/keeco-personal-skills-no-roles.log`。

## 全库门槛与共享工作区限制

- `npm run check` 的 lint、类型检查通过；后端 2,976 通过、6 失败、26 跳过，失败位于 collaboration、collaboration-native-approvals、collaboration-ws-p06 三个文件，命令在后端测试退出 1。运行期间共享工作区新增迁移 0095 和原生审批实现；本段不修改或宣称交付该部分。
- 按最新源码重新构建后，三个失败文件完整复验，86 项通过。保留首跑失败，不将此结果表述为一次全库命令全绿。日志：`/tmp/keeco-personal-skills-check.log`、`/tmp/keeco-personal-skills-collaboration-recheck.log`。
- 独立补跑完整前端测试：390 文件、2,984 项断言通过，但 `KeyValueEditor.test.tsx` 对应的 rc-component 延迟定时器在环境退出后触发两次 `window is not defined`，命令退出 1。该文件单独复跑 10 项通过、退出 0，未修改前端或删除断言；测试退出时序仍是完整门槛的限制。日志：`/tmp/keeco-personal-skills-client.log`、`/tmp/keeco-personal-skills-client-recheck.log`。
- 全量服务端/前端构建通过，日志 `/tmp/keeco-personal-skills-build.log`。原前端三个契约摘要只读检查通过，日志 `/tmp/keeco-personal-skills-frontend.log`；这不是完整业务兼容证明。
- 最终工具/测试 TypeScript 检查、全库格式检查及 `git diff --check` 通过，日志 `/tmp/keeco-personal-skills-types-final.log`、`/tmp/keeco-personal-skills-format-final.log`。
- API 账本已同步并只读复核通过：536 个旧条目仍为 95 implemented-unverified、440 partial、1 explicitly-unsupported，新增草稿删除计入 141 个 node-only 路由。两个未解析调用点和 125 个待审核标记仍保留。日志 `/tmp/keeco-personal-skills-coverage-final.log`。

升级须停旧 Skill 写入进程、应用 0094 后启动新版本，不能混用旧双列 upsert 与新三列主键。这里验证的是测试数据库升级，未执行生产切换。

## 仍待完成

实际 Agent 构建、StartValidation、准入、自助发布及 Agent 依赖委派仍按总计划推进；原前端新增参与入口、企业认证接续、团队企业归属与费用切换没有由本段实现。素材登记仍只是已有元数据接口，不能把它描述为新增的制品上传能力。
