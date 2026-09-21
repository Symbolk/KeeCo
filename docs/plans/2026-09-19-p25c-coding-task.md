# P25c：官方 ACP v1 双角色与会话恢复

2026-09-19 11:43 分派原 P21a Claude 会话；P21a 四轮已结束，root 真实 PG
17/17 通过。该会话现在仅领取 P25c，不能继续修改 identity/branding/tags。
本卡完整范围沿用总计划 3.9 和 P25c，不以协议接口/测试桩代替运行能力。

## 版本与归属

已核对官方 SDK 仓库、npm 元数据及 sources.lock：`@agentclientprotocol/sdk`
精确 1.4.0，integrity 相同；根入口稳定 ACP v1。v2 是 experimental draft，
不从 `experimental/v2` 导入，也不使用 experimental HTTP/WS 传输。
规范与方法快照位于 tests/fixtures/protocols/official/acp，禁止修改快照迁就代码。

来源：<https://github.com/agentclientprotocol/typescript-sdk>、
<https://agentclientprotocol.com/protocol/v1/overview>。
只用 SDK 公开 API；根集成人提供 metadata/依赖，不能自己安装/升版。

编码接续时另读 [SDK API 审查](../verification/P25c-api-review.md)：
取消通知/connection.closed 不代表任务结算或进程释放，P07 当前 fd3 宿主
不能直接当长期 stdio 连接，核心多轮可信历史仍需明确端口，不得拼入 system
prompt 冒充回放。该审查补充原卡的准确接点，不缩减双角色完整目标。

12:07 增补：[在途 review1](../verification/P25c-review1.md) 已实测完整大帧/跨块换行绕过字节上限，并记录服务继承 process.env 的边界违规。交付前连同核心历史/长期 stdio 接点一并落实；独立设计位于 `2026-09-19-acp-core-integration.md`，核心文件写入仍由 root 协调。

独占写入 `packages/protocol-acp/src/**`、`tests/acp-protocol.test.ts`、
`tests/acp-host-lifecycle.test.ts`、`tests/acp-recovery.test.ts`、
`tests/integration/acp-interop.test.ts`、测试所需第一方 ACP child fixtures
（限定 tests/fixtures/acp-host/）、`docs/verification/P25c.md` 与
`P25c-schema.sql`。不改 API、CLI 主入口、core/runtime、identity、其他协议、
Office、根 metadata 或历史迁移；核心接点要求写报告交 Codex 协调。

## 必须实现

1. 官方 Cordis 服务/插件，提供 Agent 与 Client 两个角色，资源所有者和借用
   依赖清楚。应用 bootstrap 创建 Context、进程和入口；没有第二 Cordis
   runtime、通用协议框架或 SDK 自有执行账本。SDK 类型只留协议包。
2. Agent 经官方 SDK 稳定 stdio 处理 initialize/authenticate/session/new、
   prompt、update、cancel；验证初始化次序、版本和能力，错误符合 v1。
   会话可有多轮，每一轮关联真实 AgentRunService/RunStore 与发布绑定；
   不能一个 session 永远复用一 Run、伪 Echo 或仅写内存 transcript。
3. 会话/轮次/外部连接/本地 Run-call-attempt-generation 的事实持久化，
   内存测试和 PG 实现一致。主体由可信认证端口产生，cwd/metadata/body
   不能覆盖 tenant/workspace/subject。每次 new/load/prompt/cancel/update
   及关联读取复验当前权限；跨连接恢复需明确同主体与授权，不能靠 sessionId。
   只公告已经实际实现并通过重启验证的 load/resume 等能力。
4. 多轮及并发遵循同 session 的明确顺序/冲突语义，原子领取、幂等键与摘要
   不可歧义。JSON-RPC id 不等于业务重试许可。多副本不能重复提交轮次；
   崩溃后读既有权威关联恢复，不能重发未知外部副作用。
5. Client 经批准的外部 Agent 配置与宿主连接，真正使用 SDK 完成握手、
   会话、多轮 prompt、进度、取消和权限请求。远端终态与本地请求取消分开；
   断管/进程崩溃/timeout 是未知结果时如实持久，不假报成功或自动重发。
6. request_permission 使用明确、可撤销的业务决策端口；无端口默认拒绝。
   选择必须属于本次 options，allow_once 不变长期授权，allow_always 不可
   由远端提示词扩大权限。拒绝与取消必须实际阻止对应操作，不能只展示字段。
   临时审批等待和最终决策要关联正确连接/session/轮次，迟到决策不能授权新轮。
7. 文件/终端能力按协商与工作区授权启用，在实际执行边界再次核实绝对路径、
   作用域、真实路径/符号链接和大小限制。默认未接能力不广播；不得直接把
   remote cwd 或路径交 fs/shell。若必要 P07/P24 端口尚缺，保持明确拒绝并
   精确报告接点；不能把需求从原 P25c 移除。只读旧 P07，勿私自新造弱隔离。
8. 外部未信任 Agent 必须经 P07 已证明有效的 OS 隔离宿主。清空 env、同用户
   子进程或 worker 不是安全边界。隔离能力不具备时生产连接拒绝；测试可用
   明确第一方受信 fixture 子进程验证标准 stdio，不称其为不受信隔离证明。
9. stdio 只含协议，诊断写受控 stderr，消息/行/缓冲/队列/超时有界，慢消费者
   背压不丢事件、不重复 next。close 停准入，settle active+queued+permission
   等待，abort-owned IO、关流并确认进程树退出；实际清理 Promise 交 Cordis
   等待。dispose 不代表持久 Run 被取消，不关闭借用的 store/pool。

## 实际验收

- 真实 AgentRunService+内存RunStore 接官方 SDK Client，另一方向连接第一方
  独占 child stdio fixture；明确 SDK 回环与独立实现互操作的区别。
- 成功双轮、版本/初始化错误、权限拒绝/撤销、两主体隔离、并发去重与异摘要
  冲突、取消竞态、长延迟进度与回压、断管未知结果、重启恢复、旧代次事件、
  stdout 污染、活跃+排队关闭、部分初始化失败、重复dispose都要行为测试。
- 候选 PG SQL 支持原子唯一约束与持久恢复；编写独占 schema 测试但不执行。
  表必须遵循既有 database.schema/pool 作用域约定并使用协议表前缀，不固定
  全局 acp schema；不同部署 schema 在同一个数据库中必须互不影响。
  禁止共享 PG/全仓 check/Docker/真实配置秘密/提交发布；Node 24 PATH 固定
  /Users/zhpeng/.nvm/versions/node/v24.18.0/bin:$PATH。
- 对核心未有的 service principal/source/target/unknown receipt 只列准确集成
  缺口，禁止 as/默认主体/假授权绕过。完整 P25c 包含 CLI 生产接线与真正隔离，
  不在本包测试通过后勾选整项。
- 报告逐项写实现、命令/退出码、协议/对端版本、已验证和待集成，不停在计划。
