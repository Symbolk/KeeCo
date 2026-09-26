# 运行时会话适配器与 AaaS 请求面、遗留数据迁移脚本

本批接通三块:原生产 runtime-session 的 launch/手动触发适配、AaaS agent requests 自服务面、遗留 runtime_sessions / agent_requests 数据迁移脚本。不代表 P17、原页面旅程或全系统迁移已经验收;Document/Office 由并行智能体负责,不在本批范围。

## 行为

### 生产 runtime-session 适配器

- `agent_runtime_sessions` 表(0116):会话在 launch 时冻结安装发布(installation/release/revision 三档 digest)、conversation/trigger 身份,30 分钟 TTL;owner 隔离索引。
- `POST /api/self/v1/agent-center/agents/launch?id=`(residual.ts):`AgentLifecycleService.resolveInstalledConfig` 解析后建会话,返回冻结契约 `AgentLaunchResult`(internal_route → /agent-runtime);空 id 400,发布解析拒绝 409。
- `POST /api/v1/agent-executions`(及 `/api/runtime/v1` 薄别名,native-agent-executions.ts):授权会话 → 幂等键 `agent-execution:{sessionId}:{requestKey}` 经原生 Run ledger 去重 → `runs.submit` + 提交解析器走与自动化宿主相同的准入路径。失败映射:会话过期 410、发布漂移 409 `runtime_session_stale`、refused 503/409;成功后落 `agent_executions` 行并回读校验,201 返回 execution wire。
- 执行面未齐备时两路由保持原 501/503,不伪造。装配位于 app.ts 执行装配区,与 `NativeAutomationExecution` 同参数来源。

### AaaS agent requests

- `aaas_agent_requests` 表(0117):tenant/owner 隔离,status 固定词表(pending/triaged/closed),默认 pending。
- `POST /api/self/v1/aaas/requests`(residual.ts):zod 严格校验(title 1–200、description 1–10000、可选 category/source/contactEmail),按会话主体落库,201 返回 `AaasAgentRequestView`。行即请求记录,不冒充执行。消费方为 PlatformFeedback / ModuleFeedbackRail。

### Agent center 收藏(0119 批次;原 0118 与并行 Document 批次的 document_resource_projection 冲突,已重编号)

- `agent_center_favorites` 表(0119):(tenant, user, agent) 主键,纯展示态,不授予任何访问或执行权。
- `POST /api/self/v1/agent-center/agents/favorite/update?id=`(agent-center.ts,自 residual 存根迁入):boolean 严格校验,upsert/delete 落库,返回 `{id, favorite}`;未知 agent id 也接受(市场行空间大于可执行安装集)。
- 列表投影:`agents`/`mine`/`discover` 三读面按当前用户联表填充 `favorite` 布尔(market 页心形态依赖此字段)。

### 遗留数据迁移脚本(scripts/migrate-data/)

- `import-runtime-sessions.mjs`:legacy `runtime_sessions` → `agent_runtime_sessions`。默认只读报告;`--apply` 显式生效,ON CONFLICT DO NOTHING 绝不覆盖。导入行一律 `status='closed'`、`expires_at=created_at`——纯 ID 连续性,绝不复活执行权;缺 installation_id/agent_id/created_at 的行跳过,不虚构回填;未知 status 拒绝。列映射运行期内省(Go 迁移文件已不在仓库,不能盲写列名)。
- `import-aaas-agent-requests.mjs`:legacy `agent_requests`(旧链 aaas_agent_requests 改名,两候选都探测)→ `aaas_agent_requests`。同样只读默认 + 显式 apply;`created_by → user_id` 映射;未知旧 status 拒绝导入而非改名。
- `rehearse-legacy-imports.mjs`:一次性本地演练。自建 `mig_src_/mig_tgt_` scratch schema,跑只读/apply/幂等/拒绝路径,10/10 通过,finally 无条件 DROP。已对本地库实跑通过。

## 验证

- `npx tsc -b --pretty false` 全仓通过(全部本批改动后)。
- 迁移脚本 `node --check` 通过;Prettier 格式化通过。
- 演练实跑:`node scripts/migrate-data/rehearse-legacy-imports.mjs --config config/local.yaml` → 10/10 PASS。演练抓出并修复两个真实缺陷:∅ 映射字段 NULL 插入撞 NOT NULL DEFAULT '' 约束(两个脚本各一),已改 `?? ''`;created_at/user_id 纳入必填保护(缺则跳过行,不中止整批)。
- 部分唯一索引修复:`agent_executions_native_run` 是 0091 的部分索引(`WHERE native_run_id IS NOT NULL`),record() 的裸 `ON CONFLICT (native_run_id)` 会触发 `no unique or exclusion constraint matching`;已按 execution-plane 既有范式补 WHERE 谓词。
- 触发载荷契约修复:冻结前端实际发送 `payload: { question: ... }`(PlatformAgentRuntime、nativeAgentRuntime),promptFromPayload 原键表缺 `question`,Run 输入会退化为 JSON 串;已补。action 型载荷(open_workspace)无语义消息键,按原样 JSON 渲染,忠实不编造。
- 引导冒烟:真实 `buildApp` 对本地库启动(0116/0117/0119 迁移随引导应用),launch/trigger(两路径)/AaaS/detail 五探针全部 401(已注册且认证门控,非 404),分阶段关闭全部资源 owner 释放。dist 产物与源码同刻复核。
- 收藏面引导冒烟:favorite/update 与三个列表读面全部 401,无路由冲突(迁入 agent-center.ts 后旧存根已移除)。
- 迁移号冲突修正:双 0118 撞号(Duplicate migration version,storage/src/index.ts:84 拒绝启动),本批收藏面迁移重编号 0119;两份文档引用同步更新。
- 既有断言更新(因我改真实路由而陈旧,非新增测试设计):`tests/api-batch30-residual-contracts.test.ts` 的 aaas 条目按新真实行为改为 400 `invalid_request`(冻结前端契约:create 需 title+description);`tests/api-agent-center-residual.test.ts` 注册 agent-center 路由并将 favorite 断言改为 200 + 查库验证行存在 + toggle off,补 `sessionPrincipal` 装饰桩(裸 Fastify 无 session 插件,与 api-agent-center-list 同范式)。两文件 `npx vitest run` 实跑均通过(2026-09-24)。
- 未写任何 test 文件(按任务要求,统一测试阶段进行);前端源码未改;前端契约基线未动。

## 仍须完成

### residual 存根分类结论(2026-09-24 复审)

剩余存根逐项核实,均维持诚实边界,无一属于可安全补真的简单持久化缺口:

| 端点                                                       | 结论                                                  |
| ---------------------------------------------------------- | ----------------------------------------------------- |
| settings/default-initial-password、email-domains upsert    | 无任何下游消费方;初始密码项有凭据语义风险 → 保持存根  |
| observability alerts/actions、notification-channels/upsert | 无告警引擎(Monitor 按设计非执行权威)→ 保持            |
| usage exports、recalculations                              | 后台作业子系统,超出切片范围 → 保持                    |
| agent-center releases/grants                               | 无 grant 域存储;诚实空列表是刻意设计 → 保持           |
| matter-relations、matter-message-assignments               | matter 域自身路线图后续项(6/7c、6/7d)→ 归 matter 轨道 |
| collaboration-runs/delete                                  | 协作域深语义 → 归协作轨道                             |
| human-tasks/decisions                                      | workflow 执行面前端零消费 → 归 graph kernel 轨道      |
| skill-imports/search                                       | 需市场检索源 → 归 skills 域                           |

1. 统一测试阶段:对真实遗留库跑两脚本只读模式核对列映射;API 层 launch/trigger/AaaS 的端到端验收。
2. ~~运行中动态修订插件目录(PlatformAgentRuntime 的 revisePlugins)~~ **已决策(2026-09-24,用户拍板)**:Go 原有插件体系除 Document 部分(并行智能体所有)外不做行为迁移,改为 Node 原生重新实现;"绑定代际过渡"架构立项随之取消,不再必要。冻结前端消费的 revisePlugins 不再背负 Go 在途修订语义——重新实现时按 Node 执行模型自定义修订语义(修订只作用于新运行、在途执行跑完旧闭包),无需引入代际迁移概念。在此之前 409 `execution_configuration_immutable` 保持为诚实边界。
3. workflow executions 的 effects/signals/question-answer:该 runtime 面在冻结前端零消费(workflowExecutionsApi 仅被自身测试引用),由 graph execution kernel 治理轨道承接。
4. 旧 AaaS 安装 ID/可见性(agent_catalog/agent_grants → Node 安装域):台账 disposition 仍 unresolved,需与安装域(P12)对齐后立项。
5. 旧自动化数据及执行关联迁移、逐操作风险策略:执行平面(P17)既有开放项,不在本批。
6. 全量 `npm run check` 与 S0—S4 生产切换门禁:统一测试阶段执行。

无提交、无发布、无生产数据切换。
