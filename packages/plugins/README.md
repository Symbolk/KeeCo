# Cordis 能力插件与组合

KeeCo 直接使用锁定的 `cordis@4.0.0-rc.10` 和 `@cordisjs/plugin-loader@1.0.0-rc.7`。本包提供受信模块登记、组合数据和普通 Cordis preset 的装配辅助。Context、Service、依赖激活、Fiber 和 effect 均由官方实现负责，根 Context 与组合选择由应用启动入口拥有。

## Bundle 与版本门禁

`platformBundle`、`apiBundle`、`workerBundle` 和 `officeScopeBundle` 是有序、带版本的配置层。API 与 CLI Worker 启动时通过 `resolveProfile` 解析各自的 bundle，先将其声明的 Cordis/Loader peer 版本与实际安装版本逐一比对，再装配官方 Loader。市场包声明的 `peerDependencies` 也在安装和激活前与宿主版本核对。重复 bundle、重复实例 ID、非法补丁及版本漂移在插件执行前拒绝。解析结果的 SHA-256 ID 由排序后的完整配置生成，并在 `/api/v1/system` 中暴露；相同配置可在不同进程核对。

此 ID **只固定配置**。`lockProfile` 另以完整配置、每个启用模块的精确版本、摘要和制品引用生成发布 ID，`PgCompositionPublicationStore` 持久保存发布记录、制品引用及 CAS 指针。`ArtifactService` 中已引用的制品元数据不能被删除或改成不可用；发布调用必须验证实际字节摘要。API/Worker 的新 Run 准入已按指针封存发布 ID 和代际，执行恢复与领取按该 ID 选择本地 Run。`preparePublishedComposition` 在候选作用域创建前复核本进程 Cordis/Loader 实际版本，再对已编译的受信模块逐一核对本地包字节、保留的制品字节和固定版本，并等待原生 Fiber 激活；生产启动入口尚未连接发布候选的自动准备和跨进程 owner 回执，不能据此宣称跨部署回滚。租户授权、市场安装和 Run 的发布绑定仍使用持久领域数据，不能由 bundle 名称推断。Skill 与 MCP 使用各自资源所有者；不受信代码不能进入 API 的 Cordis Context。

市场安装状态的真实激活路径现在经过 `activating → active`，资源释放经过 `releasing → installed_disabled/tombstoned`。中断时留下可见的过渡状态，不能将它当作成功。当前还缺少跨进程的组合发布选择、历史代码归档和过渡状态的自动恢复；因此不能宣称生产级热切换/热回滚已经完成。

## 六个概念的对应关系

| 概念   | 实现与边界                                                                                            |
| ------ | ----------------------------------------------------------------------------------------------------- |
| Cordis | 官方 Context / Service / inject / Config / Fiber / effect                                             |
| 能力   | 插件提供的服务与现有执行目标能力；模型可调用权限仍由原执行绑定和授权决定                              |
| 插件   | 普通 Cordis 函数、构造器或对象，可声明 Config、inject、provide；插件名仅为元数据                      |
| 组合   | profile 指定实例 id、受信模块 name、config、disabled 和官方 isolate 配置；preset 本身也是 Cordis 插件 |
| 可插拔 | 挂载/处置原生 Fiber；Cordis 管理依赖可用性。组合中移除能力通过下一修订表达                            |
| 可回滚 | 保留历史组合值及其受信实现，在新作用域验证并重新选择；不改写在途调用，也不撤销已发生的业务副作用      |

Skill 是指令资源，MCP 是工具协议；它们的适配器可以成为 Cordis 插件提供的能力。这里不创建同名的第二套插件运行时或能力授权目录。

## 能力提供者与消费者

插件按 Cordis 公共 API 实现。能力提供者用 Service 暴露接口；消费者通过 `inject` 声明依赖，配置用插件自己的 `Config` 校验，资源在 `ctx.effect` 中登记释放。普通领域算法不需要为拆插件而拆插件。

`PluginRegistration.name` 是受信模块引用，`CompositionEntry.id` 是组合里的实例 ID，两者都不需要等于 `plugin.name`。例如 `primary-search` 和 `backup-search` 可使用同一个模块，但应通过官方服务隔离避免冲突。声明为匿名的普通 Cordis 插件也可接入。

`openComposition(ctx, profile)` 适用于 bootstrap：

- `mount(registration)` 挂一个实例；模块有多个实例时必须给 registration.id。
- `mountAll(registrations)` 先创建所选实例，再等待 Cordis 激活依赖，注册/创建顺序不再替代依赖声明。
- 依赖仍缺失的 Fiber 不算成功激活。批次失败会处置本批次 Fiber，再移除 Loader entry；此前已经成功挂载的实例保留。
- 同一组合内一个模块名不能悄悄换成另一个插件对象；替换实现应使用新模块引用与新组合修订。
- `dispose()` 关闭新的装配请求，等待已接受操作结束，再处置 Loader。插件的启动、排空和释放仍须由实际资源所有者正确实现。

未知模块不做网络或文件导入。应用明确提供已经信任的插件对象，Loader 的公开 `import` 方法仅解析这些对象；不伪造 Node 内部 ModuleLoader，不自动信任任意 npm 包。

## 修订、替换与回滚示例

以下代码属于应用 bootstrap。它使用真实 Monitor 服务演示组合选择；生产业务应在自身的接单边界选择新组合，并由资源所有者排空旧组合。

```ts
import { Context } from 'cordis';
import { monitorPlugin } from '@keeco/monitor';
import { createCompositionPlugin, createCompositionRevision } from '@keeco/plugins';

const root = new Context();
const modules = [{ name: '@keeco/monitor', plugin: monitorPlugin }];
const revision1 = createCompositionRevision('diagnostics-v1', [
  { id: 'diagnostics', name: '@keeco/monitor', config: { capacity: 32 } }
]);
const revision2 = createCompositionRevision('diagnostics-v2', revision1.entries, [
  { id: 'diagnostics', config: { capacity: 128 } }
]);

const originalScope = root.isolate('monitor');
const original = originalScope.plugin(createCompositionPlugin(revision1, modules));
await original;
let selected = originalScope.monitor;

const candidateScope = root.isolate('monitor');
const candidate = candidateScope.plugin(createCompositionPlugin(revision2, modules));
try {
  await candidate; // Config 与依赖激活成功后，才选择给新调用。
  selected = candidateScope.monitor;
} catch (cause) {
  await candidate.dispose();
  // selected 仍指向原作用域；由应用记录/处理候选失败。
  throw cause;
}

// 回滚新调用的选择；已有调用继续持有其原服务实例。
selected = originalScope.monitor;
await candidate.dispose();
// 原组合排空后，应用才处置它。真实资源释放应核对各 owner 的结果。
await original.dispose();
void selected;
```

`createCompositionRevision` 克隆并冻结纯数据，禁止循环对象、Map、Date、函数等运行资源。operator config 必须在修订 entries 中声明，preset 不使用修订之外的 registration.config 作为隐式回滚配置；插件自身 Config 的缺省值取决于所固定的实现版本。`composeProfile` 的 config 补丁是整份替换，不把权限数组自动合并。

当替换能力实现时，下一修订把对应 entry.name 指向另一个已登记模块；当去掉能力时设置 disabled。消费者所需能力被去掉后会拒绝激活，不假装组合仍可用。组合可作为普通插件嵌入更大的受信组合。

同模块多实例可使用 `isolate: { monitor: true }`，在各 entry 的本地服务作用域内独立提供 Monitor。字符串标签遵从官方 Loader 的共享 realm 语义，会刻意共享同名服务作用域；它不能被当成不同修订之间自动隔离的保证。

## 本轮实现范围

- API 基础插件已通过 mountAll 装配，foundation 明确 inject monitor；现有服务和关闭入口保持兼容。
- 同组能力的并存、替换、旧实例继续调用和历史修订重新挂载已有行为测试。
- 实际 AgentRunHost/AgentDriver 通过不同 preset 选择策略，再恢复原策略，继续使用原 Run 存储；这是组合与领域链路验证，不是真实模型效果评测。
- 实际监听端口的失败清理、Monitor 订阅关闭、AgentRunHost quiesce 有资源所有者证据。通用 Fiber 被处置不证明所有第三方资源都正确释放。

现有持久化发布库已经能引用并保留 `ArtifactService` 中的制品，受信候选可先核验本地代码包与制品摘要并独立挂载；还没有把该候选准备接入 API/Worker 启动、跨进程 owner、自动流量切换或部署管理 API。仅保存 name 字符串不能保证跨重启取回相同代码。编译后的插件对象与其本地代码包的对应关系由第一方部署注册表负责，摘要核验本身不证明任意对象是从该字节流编译而来。

预热两份组合要求所提供服务显式隔离，且插件支持独立准备。监听同一端口、独占设备或全局定时任务的插件不能仅凭 Context/isolate 获得并存能力，需要自身的资源交接方式。Context 也不是不受信代码或租户的安全边界。

## 验证入口

- `tests/cordis-composition-revisions.test.ts`：不可变组合、替换/回滚、依赖激活与失活、多实例、候选失败、批次清理、关闭竞态、原生 Agent 服务接入。
- `tests/plugin-composition.test.ts`：受信模块、配置补丁、Loader 和实例选择。
- `tests/foundation.test.ts`：实际 API bootstrap、启动失败、幂等关闭。
- `tests/agent-run-plugin.test.ts`、`tests/cli-worker.test.ts`、`tests/office/office-cordis-plugin.test.ts`：既有 Agent/Worker/Office 接线与资源所有者回归。

## 已接入的核心能力

Document、Office、渠道 registry/provider/core、Budget、Agent Loop 和 Orchestration 已由普通 Cordis 插件提供，API profile 包含相应受信模块入口。Worker 共用 Document/Budget/Loop 工厂。详见[能力矩阵、依赖与验证](../../docs/plans/2026-09-25-core-capability-plugins.md)。领域账本与授权不搬进 Loader，回滚组合不回滚业务数据；金额预算和在线入口自动切换仍是后续工作。
