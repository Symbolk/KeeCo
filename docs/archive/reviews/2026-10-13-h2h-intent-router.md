# 交心与意图路由实现及隔离验收

日期：2026-10-13。实现与隔离验收完成；后续已核实旧实例停止、应用迁移并恢复当前工作区的 8080 服务，页面与 API 核验通过。

## 实现

- 新增 `@keeco/h2h` / `ctx.h2h`、`@keeco/intent-router` / `ctx.intentRouter`，API 与 worker 均装配。两者提供 Cordis session 作用域能力入口；Session 继续拥有消息、成员和执行持久化。保留原交心数据与别名。
- 交心上下文仅负责相互了解、偏好和个人长期记忆。执行入口、原生工具调用和旧执行绑定恢复均实施能力上限；具体任务改为建议去向，不调用复杂任务／技能／工作流。`memory.write` 仅允许个人范围。
- `intent.suggest` 共用于交心、桌面发起的普通会话、项目会话。模型负责理解自然语言并形成结构化请求，插件负责查找当前账号有权访问的真实项目／会话、保留歧义候选和管理建议。没有匹配项时不偷偷创建替代目标。旧 `session.continuation` 执行入口转为同一建议协议，新默认工具列表不再提供旧入口。
- 新增迁移 `0243_intent_suggestions.sql`，保存源会话／输入、原调用、候选、选择及回执。服务端生成标准 UUID v7；重试和并发选择复用原业务 owner 的幂等命令。
- GenUI 展示项目名称、说明、可编辑摘要和明确点击按钮。GET、刷新和模型工具只读取／生成建议；只有人的 resolve 请求可以创建项目或取得去向。新对话点击后进入草稿，发送时才创建实际会话，不自动发送／启动任务。
- 项目内的新对话默认留在该项目，可明确另开独立对话。共享会话不带私人摘要；点击重新检查源历史权限、当前成员身份和目标可用性。已选择参数冻结，不确定结果重试相同请求。
- 浏览器发现并修复摘要预填覆盖已有草稿的问题：同一 effect flush 中同步更新草稿引用，再追加摘要；新增三个作用域的回归测试。创建项目后立即通知侧栏刷新。

## 验证与证据

1. `tsc -b apps/api apps/cli`、客户端 `typecheck` 通过。
2. `IntentSuggestion.test.tsx`：5 项通过。草稿新回归：3 项通过；验证已有草稿追加且不自动提交。
3. `personal-companion-isolated.pg.test.ts`、`genui-native-tools.test.ts`：2 个文件／2 项通过。
4. `scripts/acceptance/intent-router.mjs`：9 个场景、20 次本地确定性模型协议请求通过。走真实 API、模型网关、Cordis 工具与 GenUI 持久化；覆盖三个会话入口、新建项目、已有会话、项目内／项目外新草稿、同名候选、无匹配、过期、归档拒绝、跨账号拒绝、并发幂等、改参数重放拒绝、源历史授权撤销、交心旧广权限绑定拒绝。每个建议都核对点击前目标无副作用。
5. 浏览器实际登录隔离服务，编辑名称创建项目、从项目会话点击进入项目草稿且保留原稿、从交心点击进入普通新草稿。未发送目标消息。截图位于 `assets/2026-10-13-intent-router/`。
6. 独立 TEST 数据库端点校验、随机临时 schema、独立附件目录／cookie／测试模型配置。自动及浏览器环境均结束清理；数据库回查相关 schema 均不存在。未向日常业务库写入测试实体。

机器证据：`evidence/2026-10-13-intent-router/acceptance.json`、`cleanup.json`、`draft-tests.txt`、`suggestion-tests.txt`、`backend-tests.txt`。

## 尚未通过的检查及限制

- 扩展运行整个 `SessionComposerAdapter.test.tsx` 时，4 个旧办公场景用例因缺少预期场景按钮失败，并出现 `SessionRecommendations` 测试数据缺少 `cards` 的异常；本次三个新增用例独立运行通过。没有把整文件测试宣称为通过。
- 全仓边界检查报告 3 处 YAML 配置边界问题，分别为 `packages/config/src/plugin-configuration.ts`、`packages/execution-plane/src/project-workspace.ts`、`packages/websearch/src/proxy-policy.ts`；均非本次修改。原输出保留在 `boundary-check.txt`，没有增加豁免。
- 确定性模型服务验证工具协议与业务行为，不代表真实供应商模型对各种自然语言表达的识别质量已评估。
- 日常 `db migrate --through 0243` 被 `runtime_owner_present` 拒绝；只读检查发现另一个数据库运行准入连接持有 ShareLock，来源 `172.18.0.6`。未绕过锁或强行终止该连接，已询问用户该实例的管理位置与可否暂停。
- `scripts/dev.ts`、API watch 的 cwd 为当前工作区，Vite cwd 为当前工作区 `src/client`，未切换发布快照。实际 `8080/` 与 `8080/health/live` 均为 502，API 因迁移门禁无法启动；不能以编译通过替代运行核验。工作区另有并行新增的 `0244_resource_budget_reservations.sql`，恢复服务时需核对完整迁移头。

## 后续恢复结果（2026-10-13）

上述迁移阻塞和 502 为首次验收时的历史状态，现已解除。

- 定位到 `tlaic-dev` 的旧容器 `keeco-test-api-1`，镜像 `keeco:test-devices-20261012-r6`，Compose 目录 `/mnt/user/zhoupeng/keeco-test/releases/test-devices-20261012-r6/deploy/test`。其配置使用同一 `tongminglaic/keeco` 数据库／schema。此次检查时已被停止，状态为 exited、退出码 0；未重复停机，也未强杀数据库连接。
- 确认旧准入锁释放后，经现有 CLI 独占迁移入口成功应用 0243、0244、0245。数据库迁移清单校验为 ready。
- 现有 `scripts/dev.ts` 的 API watch 重启当前工作区代码；API PID 17751、开发监督 PID 76710、Vite PID 76744，工作目录分别为当前仓库／仓库内 src/client。
- 8080 首页、health/live、health/ready 均为 200，ready=true、database=ready；未认证意图建议接口返回 401。页面含 /@vite/client 和 /app/main.tsx，8080 返回的 IntentSuggestion.tsx 与 5173 源码摘要一致，证实 Nginx → 当前 API → 当前 Vite 链路。
- 恢复核验仅执行只读页面、API 和数据库查询，未创建日常业务测试实体。当前持锁来源为本机 100.88.137.67，旧容器保持停止。
- 机器证据：`evidence/2026-10-13-intent-router/service-recovery.json`。
