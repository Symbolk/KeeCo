# P01/P06 — 协作 WebSocket 存续期会话撤销

日期：2026-09-19。ZCode 实现，Codex 审查、修正及集成验收。复用 `IdentityService.resolveSession`，补齐 P06 历史报告中两个协作 WebSocket 仅在 upgrade 校验的缺口；不把这一批等同于 P01/P06 整项完成。

## 行为与边界

- identity 激活时，两个协作端点每 5 秒后台复验；单次校验预算 5 秒。正常事件循环调度下，空闲连接在最多 10 秒内停止业务发送并发起关闭。WebSocket 关闭握手和 TCP 释放另受 `ws` 的关闭超时约束，不宣称物理连接在 10 秒内必然释放。
- 注销、其他会话改密导致的撤销、到期或账号停用：`1008 session revoked`。校验异常或挂起：`1011 session check failed`。身份已激活但接线丢失 token：`1011 session token missing`，不回退为 trusted-local。
- runtime 命令执行前独立复验。命令不能复用其到达前已启动的后台检查；若旧检查在途，先等待结束再发起新检查。每连接最多一个身份查询在途。
- 最多 32 条等待执行的命令；溢出以 `1013 command backlog` 关闭，关闭后排队项不执行。复验返回后再次检查连接状态。
- WebSocket 实际 close/error 时清理心跳、复验计时器和订阅；停止复验还会把待决 gate 结算为 false。晚到的成功或失败不再放行命令或产生诊断。`tailEvents` 在异步查询后检查取消状态，避免迟到订阅残留。
- Monitor 只记录固定错误信息；会话关闭先于诊断上报，诊断异常不能阻止撤销。token 和身份仓储原始错误不进入诊断。
- trusted-local 没有会话复验；原有心跳、命令语义和协议帧保持不变，命令积压限制同样适用。

## 实现范围

| 文件                                     | 改动                                                          |
| ---------------------------------------- | ------------------------------------------------------------- |
| `apps/api/src/collaboration-ws.ts`       | 连接会话复验、命令前门禁、有界队列、订阅和计时器清理          |
| `apps/api/src/session-auth.ts`           | upgrade 返回已验证的原始 token，仅用于连接存续期复验          |
| `apps/api/src/app.ts`                    | 保存 upgrade token；identity 激活时注入现有服务的复验方法     |
| `tests/collaboration-ws-session.test.ts` | 20 项内存身份 + 真实回环 WebSocket 测试                       |
| `tests/api-authz.test.ts`                | Codex 补真实 buildApp + HTTP 登录/注销 + 两端点的应用接线测试 |

无数据库迁移、依赖或配置 schema 变更。使用既有官方 Cordis bootstrap，未新增运行时抽象；前端和协议帧未修改。

## 审查与验证

ZCode 首次交付的 17 项测试通过；Codex 进一步修正测试类型检查、加强竞态证明，并补齐同步抛错与诊断故障边界。最终保留 20 项行为测试，移除仅镜像常量/私有类实现的测试与私有类导出。

关键证据：

- 旧后台检查被显式挂起；服务器确认收到命令并排空该轮微任务后才释放旧成功结果。断言检查不重叠、重新查询发现撤销、运行零创建。
- 40 条命令在复验挂起时触发积压关闭；关闭后再放行旧检查，断言运行仍为零，而非仅断言少于 40。
- 关闭连接后等待超过原校验预算，再让身份查询成功/失败，断言没有新查询和迟到诊断。
- 注销、他端改密、TTL、停用分别验证；同步抛错、异步拒绝、永不返回、缺失 token 均关闭。
- 在 getCollaboration/head 查询未完成时关闭连接，等异步操作结束后检查真实仓储订阅数为零。
- `buildApp` 测试经过真实 upgrade 仲裁器；`api-authz` 通过 HTTP 注销后，运行通道下一条命令立即拒绝且运行零创建，只读通道在默认轮询窗口内关闭。

实际命令：

```sh
node node_modules/vitest/vitest.mjs run tests/collaboration-ws-session.test.ts
# 20/20，通过
node node_modules/typescript/bin/tsc -p tsconfig.tools.json --noEmit
# 通过，包含测试代码的严格类型检查
```

ZCode 另跑既有 WS/dev-ui 等内存回归；Codex 的全量门禁和原前端快照检查结果统一见 [接手记录](2026-09-19-takeover.md)。全量共享 PG 库只由 Codex 串行使用。

## 仍未覆盖的范围

- 撤销与已经通过检查的业务操作之间不是原子事务；本批不撤回已经提交的运行。即时撤权、资源成员变更后的持续权限检查仍需领域事件/授权边界增强，不承诺所谓“毫秒级”窗口。
- 校验超时停止等待并关闭连接，不等于取消底层数据库查询；IdentityService 当前没有查询取消端口。
- ASR WebSocket、SSE 等其他长连接不属于本批，不能从两个协作端点推导全部长连接已支持存续期撤销。
- 默认窗口为代码常量；本轮未扩展 YAML，也未做 Windows、多副本容量或真实 PG 故障注入测试。
- P01 组织/SSO、每次运行主体与发布修订的授权绑定，以及 P06 剩余业务协议面继续按总计划验收。
