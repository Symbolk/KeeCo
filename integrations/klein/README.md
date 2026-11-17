# Klein

Klein 是 KeeCo 桌面上的插件制作工具。作者在获准的本地 Web 项目会话中选择 `@Klein`，从源码发现能力、编译候选插件，并在该会话的真实网页上试跑。安装产物后，用户可以在另一个会话直接选择这个业务插件。编译需要项目源码，使用产物需要目标网站正在运行、会话可以访问该网站。

## 从项目会话到业务插件

以联系人目录为例，用户可以在已经关联源码的会话中提出「@Klein 把这个项目编译为联系人查询插件，试试看能不能查到 Alice Tan」。

1. Klein 调用 `klein.inspect`，传 `mode=web` 和 `discover=true`，核对相关源码中的控件。然后用 `klein.compile` 编译网页模式，得到 `compiledPluginId`、`artifactDigest`、导出工具和 `pluginDirectory`。若返回 `no_supported_operations`，先依据覆盖范围调整源码选择。
2. 在同一会话打开联系人网站，按需登录并将标签交还给智能体。用候选包回执和该标签的 `resourceId` 调用 `klein.trial`。先用 `action=web_inspect` 核对屏幕上的名称，再用 `action=web_search`，例如传 `arguments={"field":"Name","value":"Ali","button":"Search"}` 及 `expect={"header":"Contact","rowCell":"Alice Tan"}`。
3. 查看本次动作的试跑结果。`observed` 表示已取得页面观察，`passed` 表示给定的页面条件通过。若返回 `failed` 或 `needs_input`，核对原页面和证据，修正参数或预期后重试。源码范围、适配或编译参数有变化时，重新编译并对新回执运行同一用例。
4. 用户说「安装它」时，`klein.install` 取同一个 `compiledPluginId`。候选包在唯一网站通过试跑后，安装会沿用该站点的 origin。多个网站通过时，传入目标标签的 `resourceId` 选择。已有候选包也支持直接安装。
5. 新开一个会话，选择已安装的联系人插件，使用它的网站入口并按需登录。用户可以直接说「查名字含 Ali 的联系人」，由该会话调用 `web_search`，读取此刻表格里的结果。分发给其他安装时使用完整的 `pluginDirectory`，网站绑定和登录态由接收方管理。

## 产物与 Runtime 工作流

产物是带 `package.json`、Cordis patch、`contracts/catalog.json`、运行入口、Skill 和 `provenance.json` 的标准 KeeCo 插件。网页模式随包交付 `runtime/ui-graph.mjs`，在宿主借出的会话标签上运行 `web_inspect`、`web_menu` 和 `web_search`。API 模式随包交付 `runtime/catalog-executor.mjs`，使用登录态执行源码中已解析的同源 GET 契约。编译后的包记录固定提交与摘要，现场试跑记录属于执行它的会话。制作者配置及模板见 [Klein 工具目录](../../packages/plugins/bundles/klein/contracts/catalog.json) 和 [编译打包实现](../../packages/plugins/bundles/klein/compiler/compile-plugin.mjs)。

API 与网页模式各自锁定编译器提交和兼容补丁，共用 Runtime 提交。作者环境需要 Git、Node.js 24、npm 11 和 Python 3.11+。工具链从固定的 Git 对象读取所需 Runtime 文件并验证 SHA-256。固定版本、仓库和入口见 [插件内的上游锁](../../packages/plugins/bundles/klein/compiler/upstream.lock.json)。

上游 Runtime 中的 `demo/runtime/*-workflow.mjs` 是面向具体任务的程序。开发者依据站点的原生表单与保存回执制作适配器，编写步骤、人工接管点和交还后的核对。Klein 检查 Plane CE 1.4.3 项目的源码版本和适配文件摘要。使用 `workflow=plane_handoff` 编译时，产物包含该版本的工作流、适配器及其运行依赖。[锁定版本的 Plane 工作流](https://github.com/TongmingLAIC/MCPRunTime/blob/02ee9c927e3729c912edebe3d9e585149df2e41d/demo/runtime/plane-handoff-workflow.mjs)

在项目会话中提出「@Klein 把这个项目编译为 Plane 插件，支持创建项目、任务和迭代，并绑定当前打开的网站」。安装完成后，新会话选择 `@Plane` 即可打开绑定站点。登录后将标签交还给智能体。会话显示项目、任务和迭代的执行状态。需要人工补齐时，在原标签接管并保存，点击交还，工作流会读回记录、核对所属项目并继续。

## 开发复现

下面两项验收使用独立的存储、Cookie 和浏览器。第一项以可搜索的测试网站检验正式插件链路，要求显式提供锁定的网页编译器和 Runtime 检出目录。

```sh
KLEIN_WEB_COMPILER_ROOT=/path/to/web-compiler KLEIN_RUNTIME_ROOT=/path/to/runtime \
  npm exec -- vitest run tests/klein-web-trial.test.ts
```

该用例用确定性模型夹具发起正式 Session 工具调用。首版只编译账户页，试跑发现联系人查询控件缺少绑定，网站收到零次搜索请求。发现联系人页源码后，第二次编译产生新的摘要，在同一标签上用原查询和验收条件查到 Alice Tan。新会话使用已安装的这份插件搜索 `Ali`，也查到 Alice Tan。测试通过正式接管接口在原标签切换为合作伙伴目录，交还后，同一插件用相同查询查到 Alicia Chen。用例还核对实际搜索请求和多个试跑站点的选择。[网页试跑与安装回归](../../tests/klein-web-trial.test.ts)

第二项会在指定的 Plane 实例创建项目、工作项和迭代。准备已启动、可丢弃的测试实例和私有状态文件，其中包含测试实例的端口、工作区与登录信息。Runtime 检出需匹配锁定提交并已安装其运行依赖。在仓库根目录运行以下命令。

```sh
KLEIN_PLANE_STATE=/path/to/private-test-state.json KLEIN_RUNTIME_ROOT=/path/to/runtime \
  npm exec -- tsx scripts/acceptance/klein-plane-handoff.ts
```

脚本将上游 `plane_handoff` 适配器附着到 KeeCo 的现有标签，由协议夹具给出步骤决策，并经 KeeCo 人工控制端口填写和保存迭代。交还后校验新的控制权与 Plane 已保存记录。结果保存在忽略目录的 `handoff.json` 中，`productionPlugin: false` 标明此次调用使用验收桥。[Plane 接管验收脚本](../../scripts/acceptance/klein-plane-handoff.ts)

在对话框验收正式写工作流时，先构建客户端，启动已连接默认模型的桌面，并指定可丢弃的 Plane 实例和源码。运行后在打开的 KeeCo 窗口处理授权。出现任务表单时，点「接管」，填写任务标题并保存，再点「交还给智能体」。脚本核对人工保存状态、后续迭代及两条记录所属的项目。

```sh
KLEIN_PLANE_WORKFLOW_UI=1 ACCEPTANCE_CONNECTED_DATA_ROOT=/path/to/connected-desktop \
  KLEIN_PLANE_STATE=/path/to/private-test-state.json KLEIN_PLANE_SOURCE=/path/to/plane \
  KLEIN_COMPILER_ROOT=/path/to/compiler KLEIN_RUNTIME_ROOT=/path/to/runtime \
  npm exec -- tsx scripts/acceptance/klein-plane-real.ts .local/plane-workflow-ui
```

要在同一会话和标签验证已安装插件的业务读回，在上述环境中为 `tests/klein-installation.test.ts` 另设 `KLEIN_PLANE_SOURCE`、`KLEIN_COMPILER_ROOT` 和 `KLEIN_PLANE_HANDOFF_EVIDENCE`。最后一项指定私有证据目录，并显式启用真实 Plane 写入。用例从 Plane 源码编译读取插件，导入另一个隔离宿主，在其会话中运行接管验收，再通过已安装插件查询刚创建的项目。`installed-readback.json` 中的项目、会话和标签可与 `handoff.json` 核对。[安装与交还后的读取验收](../../tests/klein-installation.test.ts)

## 2026-11-13 的 Plane GET 验证记录

以下记录使用当时锁定的 compiler/main、runtime/master 和 Plane v1.4.3。

- Plane 服务源码提取得到 217 个可调用工具契约；首批独立包只选择工作区、项目列表、项目详情三个 GET 能力。完整覆盖率随每次编译记录，不能理解为支持整个 Plane。
- 标准包解析通过。真实源码启动的 Plane 返回三个能力的实际数据；运行前后同一浏览器上下文均只有一个标签。
- 真实配置的模型经现有网关，在同一 KeeCo Session 中依次调用 Klein 检查与编译、正式安装独立 Plane App，再通过该 App 完成三个 GET 读取。三个原始 Run 工具回执均成功；返回实际项目 ID、名称和 identifier，运行前后复用同一资源和唯一标签。
- 参数投影、操作授权、历史回执及 MCP 失败语义的定向回归共 73 项通过；上游前端、接口及运行契约回归 43 项通过。确定性测试只证明协议和授权边界。
- 验收脚本为 `scripts/acceptance/klein-plane-real.ts`，显式接收源码、服务实例状态及已配置模型来源，使用隔离存储与 Cookie。用户侧通过正式控制接口保持原标签租约；App 不自行续租。产物、模型账单回执、Session 回执和截图保存在忽略目录。
- 该轮验收覆盖上述三个读取能力。当时的全仓检查另有 API 索引与 MCP 选项断言失败。

编译证据是不可变包的一部分，现场验证收据独立保存，不把 `compiled_not_live_verified` 原地改成执行授权。详见 [产物规范](../../docs/integration/klein-artifacts.md)。
