# P25b 接续目标：生产 A2A 适配与持久连接配置

目标：在已实现 A2A 双向协议上完成能被现有 Node API 真实组装的领域/HTTP
适配、批准peer目录和凭据授权接点，直至原 P25b 的生产行为有可运行正反证据。
先修本轮root已定位的PG测试，再自行完成接线实现、测试与修复，不每一步等待。

## 当前证据

review4正常终态后，root独立探针确认四项旧反例消失：同messageId两主体不
互见、超过1000条仍拒绝非owner、close等待stream归还、drain超时真实socket
destroy。日志 `/tmp/keeco-a2a-review4-root-probe.log` 与
`/tmp/keeco-a2a-review4-root-sse.log`。

root独占PG集群五文件 **86通过/1失败**（总87），日志
`/tmp/keeco-a2a-review4-root-tests.log`；集群已停止并清理。唯一失败：
`tests/a2a-pg.integration.test.ts:469` 的anchor复用默认ctx-1，前面9个用例
也在同schema用ctx-1，等值查询正确返回它们，测试错误期望只有anchor。
请用本测试独立context，保留完整无LIMIT查找的断言，不削弱测试或改正确SQL。

## 唯一窗口

保留 protocol-a2a/src、现有五个A2A测试、P25b报告/候选SQL；新增授权
`apps/api/src/a2a.ts` 薄适配和 `tests/a2a-api.test.ts`。
不改app.ts/runtime.ts/index.ts、identity、agent-runtime、agent-platform、
model-gateway、secrets、其他协议/Office/imports、前端、根metadata/历史SQL。
公共装配由root协调E01后接；跨域缺口精确报告，不能偷偷改别人的文件。

## 完成条件

- 读取当前 `apps/api/src/{app,execution-binding,runs}.ts`、身份/发布/安装
  服务真实端口，用窄的生产工厂提供published agent卡源、真实Run提交映射及
  HTTP handler。卡源不能静态硬编码fixture，只有当前主体获准的已发布修订
  可见和可执行，绑定安装/release/能力及当前授权与E01一致。
- 新API薄适配支持真实用户会话认证与原tenant/workspace边界、Origin/可信
  网络上下文；不能把request body或代理头当可信主体。协议认证每次操作
  复验，包括重放、读取、取消和出站观察。保留subjectKind区别。
- 服务账号接入遵循 [P01c方案](2026-09-19-service-principal-integration.md)：
  不伪造http-session/trusted-local来源，不另建key库。P01c/E01接口未落地
  时给准确待接点并继续用户主体真实链，不能宣称服务主体已经生产可用。
- 批准出站peer配置是持久授权事实，独立于可变card缓存。实现scope归属、
  revision/启用状态、origin及credentialRef约束、实时撤销与更新验证，候选
  SQL遵循现有database.schema。凭据resolver须收到可信scope/peer/origin，
  不能全局只按ref解密；缓存或远端卡片不能扩大权限，redirect不携密钥。
- 使用官方Cordis插件且维持借用依赖所有权。薄适配不新建Context/业务状态机，
  不默认InMemory、不在无身份/数据库时悄悄变为成功演示。
- 新HTTP集成测试使用真实identity/发布/执行领域服务与确定性模型fixture，
  证明已发布Agent→认证A2A提交→真实Run/工具状态→任务读取/取消及撤权；
  fixture模型不当真实供应商验收。原官方SDK真实HTTP回归保持。
- PG测试新增peer持久/撤销/scope隔离及重开行为，由root运行；作者仍禁止PG。
  定向包级类型/lint/format/纯内存回环自主完成，保留所有旧反例。
- 更新P25b.md准确列生产适配、root尚需的具体装配行与所有缺失端口；各组件
  完成后仍须整体auth/服务主体/独立对端及根check验收，不能只给接口停工。

禁止真实配置秘密、全仓check、生产数据操作、提交发布。Node24固定PATH。
完整总目标不缩减；独立实现互操作、真实对端和最终生产注册继续明确待办。
