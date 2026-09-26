# 统一测试验收清单(runtime-session / AaaS / 收藏 / 数据迁移批次)

对应交付文档:[runtime-session-aaas-data-migration](2026-09-24-runtime-session-aaas-data-migration.md)。本清单按端点列出预期行为与验证方式,供统一测试阶段逐条执行。前置:本地 PG 已应用全部迁移(引导 API 自动应用至 0119)。

## 一、引导与编译

| #   | 检查     | 命令/方式                           | 预期                                                      |
| --- | -------- | ----------------------------------- | --------------------------------------------------------- |
| 1   | 全仓编译 | `npx tsc -b --pretty false`         | 退出 0                                                    |
| 2   | 格式     | `npx prettier --check` 本批改动文件 | 通过                                                      |
| 3   | API 引导 | 启动 apps/api                       | 无路由冲突、0116–0119 迁移应用、关闭时全部资源 owner 释放 |

## 二、runtime-session 适配器

前置:一个已安装且发布可解析的 agent;有效登录会话(Cookie)。

| #   | 端点                                             | 场景                                              | 预期                                                                                                                                                   |
| --- | ------------------------------------------------ | ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 4   | POST /api/self/v1/agent-center/agents/launch?id= | 未认证                                            | 401                                                                                                                                                    |
| 5   | 同上                                             | 有效 id                                           | 200,返回 AgentLaunchResult:targetKind='installation'、launchMode='internal_route'、routePath='/agent-runtime'、status='ready',context 三档 digest 齐全 |
| 6   | 同上                                             | 空/超长 id                                        | 400                                                                                                                                                    |
| 7   | 同上                                             | 发布不可解析的 agent                              | 409(AgentPlatformError code)                                                                                                                           |
| 8   | POST /api/v1/agent-executions                    | 有效会话 body(requestKey 唯一,payload={question}) | 201,返回 execution wire;agent_executions 落行且 native_run_id 非空                                                                                     |
| 9   | 同上                                             | 重复 requestKey                                   | 201,返回同一执行(幂等 replay,零副作用)                                                                                                                 |
| 10  | 同上                                             | 会话过期(或导入的 closed 行)                      | 410 runtime_session_expired                                                                                                                            |
| 11  | 同上                                             | 伪造他人 sessionId                                | 404 runtime_session_not_found                                                                                                                          |
| 12  | 同上                                             | 发布后漂移(会话冻结 digest ≠ 当前解析)            | 409 runtime_session_stale                                                                                                                              |
| 13  | 同上                                             | 无适配器装配的环境                                | 501 runtime_session_not_migrated                                                                                                                       |
| 14  | 同上(payload 形状)                               | payload={question:"..."}                          | Run 输入 prompt 为原始问题文本,非 JSON 串                                                                                                              |
| 15  | 同上(payload 形状)                               | payload={action:'open_workspace',...}             | prompt 为原样 JSON(忠实渲染,不编造)                                                                                                                    |
| 16  | POST /api/runtime/v1/agent-executions            | 同 8–15                                           | 与 /api/v1 完全一致(薄别名)                                                                                                                            |
| 17  | 读面(detail/observation/result/cancel/plugins)   | 本批回归                                          | 既有行为不回归(见 tests/api-runtime-executions.test.ts)                                                                                                |

## 三、AaaS agent requests

| #   | 端点                            | 场景                                     | 预期                                                                |
| --- | ------------------------------- | ---------------------------------------- | ------------------------------------------------------------------- |
| 18  | POST /api/self/v1/aaas/requests | 未认证                                   | 401                                                                 |
| 19  | 同上                            | 合法 body(title/description)             | 201,返回 AaasAgentRequestView,status='pending',tenant/user 取自会话 |
| 20  | 同上                            | 缺 title / 超长 description / 非法 email | 400                                                                 |
| 21  | 读回                            | 直接查 aaas_agent_requests 表            | 行与响应一致;body 不可伪造 owner                                    |

## 四、Agent center 收藏

| #   | 端点                                                      | 场景                    | 预期                                                  |
| --- | --------------------------------------------------------- | ----------------------- | ----------------------------------------------------- |
| 22  | POST /api/self/v1/agent-center/agents/favorite/update?id= | 未认证                  | 401                                                   |
| 23  | 同上                                                      | {favorite:true}         | 200 {id, favorite:true};agent_center_favorites 落行   |
| 24  | 同上                                                      | 重复 true               | 200,无重复行(主键幂等)                                |
| 25  | 同上                                                      | {favorite:false}        | 200,行删除                                            |
| 26  | 同上                                                      | 非 boolean body / 空 id | 400                                                   |
| 27  | GET agents/mine/discover                                  | 收藏后                  | 被收藏 agent 的 favorite=true,其余 false;跨用户不可见 |

## 五、数据迁移脚本

前置:可用数据库;真实遗留库跑只读模式,演练用一次性库。

| #   | 检查       | 命令                                                                                                                 | 预期                                                                                   |
| --- | ---------- | -------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| 28  | 演练       | `node scripts/migrate-data/rehearse-legacy-imports.mjs --config config/local.yaml`                                   | 10/10 PASS;scratch schema 被清理                                                       |
| 29  | 只读       | `node scripts/migrate-data/import-runtime-sessions.mjs --config config/local.yaml --source <legacy> --target <node>` | 打印映射与计数,目标零写入                                                              |
| 30  | 应用       | 同上 + `--apply`                                                                                                     | 导入行 status='closed' 且 expires_at=created_at;重复执行 alreadyPresent 递增、零重复行 |
| 31  | 必填拒绝   | 遗留行缺 installation_id/agent_id                                                                                    | 该行 missingRequiredField 跳过,不中止                                                  |
| 32  | AaaS 请求  | import-aaas-agent-requests 两模式                                                                                    | 同 29–31;未知旧 status 计入 unknownStatus 拒绝                                         |
| 33  | 列映射不齐 | 源表缺必需列 + --apply                                                                                               | 拒绝应用并给出 unresolved 清单                                                         |

## 六、已知边界(非缺陷,测试勿报)

- revisePlugins(运行中插件动态修订):409 execution_configuration_immutable,刻意保留。**已决策(2026-09-24)**:Go 插件行为不迁移、Node 原生重实现,绑定代际立项取消;Cordis 原生重设计(修订=派生下一发布)见 [plugin-revision-cordis-design](../../plans/2026-09-24-plugin-revision-cordis-design.md),编码待立项。
- workflow effects/signals/question-answer:503,前端零消费,归 graph kernel 轨道。
- residual 其余存根:见交付文档分类表,均为诚实边界。
- 前端 fromAutomationRunWire 的 conversationId 导航缺口:冻结前端问题,后端不单独修。
