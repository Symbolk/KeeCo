# KeeCo 原生 Cordis 插件接入

## 交付格式

后台「已安装插件 → 导入 Cordis 插件包」读取 JSON，包含 `package` 注册信息和 `files`。每个文件使用相对 `path` 和标准 Base64 的 `contentBase64`。服务端校验目录边界、内容摘要和安装时的依赖锁；导入不执行代码。

```json
{
  "package": {
    "sourceNamespace": "keeco",
    "packageKey": "data-tools",
    "version": "1.0.0",
    "digest": "sha256:<归档身份的64位十六进制摘要>",
    "kind": "tool",
    "manifest": {
      "entries": [{ "id": "keeco-data-tools", "name": "@keeco/data-tools" }]
    },
    "dependencies": []
  },
  "files": [
    { "path": "package.json", "contentBase64": "<文件内容>" },
    { "path": "index.js", "contentBase64": "<文件内容>" }
  ]
}
```

`keeco` 命名空间将 packageKey 解析为 `@keeco/<packageKey>`；其他命名空间的 packageKey 使用完整模块名，例如 `@acme/data-tools`。package.json 的 name 和 entries 的 name 必须与该模块名一致。目录下的 data-tools 示例没有任何 DSH 应用模块依赖。

## 生命周期

管理员审查源码后显式确认信任。受信且内容齐全的包进入可安装目录。安装创建租户实例，之后配置、启用。未受信代码不进入 API 进程。一个租户的同一个包同时只保留一个未卸载安装（沿用平台约束）；不同插件可以注册相同工具名，执行按安装和代次隔离。

配置编辑完整 Profile patch，例如：

```yaml
- id: keeco-data-tools
  config:
    indent: 4
```

`[]` 恢复包默认配置。验证仅进行闭包和 Profile 编译，不挂载或执行插件；配置自身的运行时校验在候选挂载时完成。配置保存失败保留原代次；保存返回 pending 或 restart-required 时，界面明确展示未生效。变更需要 Idempotency-Key 和当前 controlVersion；冲突后必须刷新。先停用并确认释放，再卸载；历史配置和执行记录保留。

## 工具契约

插件通过 `ctx.tools.register` 注册真实工具，使用 `name`、`description`、`parameters`、`output`、`execute`。示例见 `examples/cordis/data-tools/index.js`。原生插件无需在 API 中新增专用 executor。

- 参数为 JSON Schema Draft 7 对象（含标准 format 校验）；各工具分别校验，禁止参数携带额外字段（建议 additionalProperties:false）。业务输入是 `{operation, arguments}`，不把身份字段混进参数。
- `sideEffect` 为 none、idempotent 或 external-unknown，省略按 external-unknown。声明必须与真实行为一致；幂等工具用 exec.authority.idempotencyKey 做外部幂等。未确认的外部结果进入 unknown，不能自动当成成功。
- `output.schema` 使用 Harness 支持的 JSON Schema 子集，`output.render` 生成内容。对象返回保持对象；标量/数组经业务执行端口以 `{value, content}` 返回。
- `exec.signal` 传播任务取消和代次排空。插件必须等待自己的异步工作停止后返回；同进程代码不能被强制终止。
- `exec.authority` 来自已封存业务调用，包括 tenantId、workspaceId、subjectId、runId、callId、installationId、publicationId、idempotencyKey；不是模型参数。独立 Harness 内部调用可能不带该字段，需要身份的插件应拒绝缺失值。

## 发现、绑定和权限

市场、会话、Agent/Workflow 编辑器从同一 Cordis 目录读取。工具能力由当前代次实际注册生成，以 `native-<installationId>` 标识；既有 text-tools 绑定保留兼容。租户、信任、控制版本、模块内容和 publication 在准入/派发重新核验；调用期间持有真实 lease。

目录可见不增加智能体权限。新插件需要选入智能体/工作流配置并发布；既有运行保留封存授权，更新后重新绑定并启动新运行。系统基础组件由组合维护，不作为租户工具安装。模型/渠道等外部业务服务仍需在相应管理入口配置凭据。

配置属于租户而非个人；会话中的配置入口明确标注管理员权限和共享影响。当前部署继续单 API owner，服务本地、数据库资源远程 tlaic-dev。Worker/ACP 的试运行限制保持原部署契约。

## 安装服务、会话绑定、事件与版本契约

支持的安装贡献为工具、工具内受控模型消费、租户运行事件观察。工具注册到 `ctx.tools`；观察者在 manifest.contributions 中声明 `events`，通过 `ctx.on('keeco/run-observed', listener)` 注册。单纯监听事件的插件不需要注册假工具：管理目录显示安装，会话工具选择器不把它列为可调用操作。

运行观察通知包含 eventId、tenantId、runId、name、status、signal；没有用户提示词、模型凭据或写入业务状态的权限。它是尽力通知，不承诺持久重放或恰好一次。监听器必须响应 signal 并释放异步工作。通知在同租户已启用代次上持有 lease，故停用、升级及回收遵循相同生命周期。监听器失败不改变原业务运行结果。

安装代次默认注入治理模型路由 `keeco`。工具可用 `ctx.llm.stream({provider: exec.authority.modelProvider, model: exec.authority.modelIdentifier, messages})` 调用当前业务运行已经授权的模型。身份来自服务端异步调用作用域，模型标识必须完全匹配运行绑定；插件参数不能选择其他身份或其他模型。调用继承取消信号。启用时、脱离工具调用的后台事件中和运行结束后，不授予模型调用权限。模型凭据由现有治理客户端持有，不复制到插件配置或工具目录。

默认助手在发送前选择安装与操作子集。服务端解析控制版本、实际工具、租户和内容，然后把完整执行绑定保存到 assistant_inputs.execution_binding。排队、恢复、继续和问题回答继承保存的绑定；每次派发重新核验。选中的插件升级或停用后，旧绑定拒绝继续调用，不会自动扩大操作或跳转到新代码。选择器提示用户重新选择，新选择仅用于新受理输入。

统一 Session 的新入口 `/api/v1/session-inputs` 也接收同样的 `plugins: [{installationId, controlVersion, operations}]`，可选 `modelId`。受理前解析并校验，完整绑定保存在 `session_inputs.authority_ceiling.executionBinding`，属于服务端写入的可信字段，客户端不能直接提交。队列和服务重建后恢复都读取该输入原有绑定；同 submissionToken、同内容重放返回原回执，不重新授权，改变插件选择或模型则发生幂等冲突。停用后新输入不能使用旧选择；已成功受理输入的查询/重放不因停用而丢失历史回执。

steer 使用目标运行原有绑定，不能通过追加插件、增加操作或更换模型扩大权限。真正的 steer 交付由持有运行租约的 SessionScheduler 完成，HTTP 受理不伪造运行已采用的证据。该入口与旧助手、发布 Agent、Workflow 共用现有的解析和派发检查，不建立第二套插件注册表。

同一包升级或回滚保留 installationId，使用 `POST /api/v1/plugin-market/native/version`，必填 installationHandle、expectedControlVersion、action 和 Idempotency-Key。upgrade 传 targetPackageId；rollback 传 `GET /api/v1/plugin-market/native/versions` 返回的 rollbackVersionId。目标必须是同命名空间同包的可信可用版本。旧包、依赖锁和生效 Profile 保存在 plugin_installation_versions。候选先编译、挂载，通过后原子提交包指向、依赖锁、配置和代次关联，随后排空旧代次。提交前失败保留旧配置和旧包；提交后清理失败进入清理任务。停用安装升级后仍停用。含原生 addon 的包版本替换明确拒绝热切换，需要离线部署。

升级默认沿用现有生效 Profile，回滚恢复该历史版本的 Profile；可通过 values.configurationAsset 显式提供兼容配置。没有自动猜测或生成配置迁移脚本。历史包内容必须保留，回滚仍会重新检查依赖可用性与信任；历史记录不绕过撤销。

模型提供者、存储后端、入站渠道等系统级服务仍由宿主组合和各自业务管理面维护，不承诺任意第三方模块导入后自动获得凭据或接管基础设施。新增贡献类型必须同时定义注册接口、业务消费者、授权、状态和回收合同。当前上线范围是单 API owner；多进程竞争与不可信原生代码隔离仍延期。

运行事件监听示例（manifest 中声明 contributions: ["events"]）：

```js
export default {
  name: 'run-observer',
  apply(ctx) {
    ctx.on('keeco/run-observed', async (event) => {
      event.signal.throwIfAborted();
      // 在此记录租户内运行状态；任何外部请求都传递 event.signal。
    });
  }
};
```
