# 灵玑•Klein

Klein 是 KeeCo 桌面内的源码编译应用。目标流程是：在会话中 `@Klein`，选取已授权的项目或源码目录，整理与编译，生成独立的业务 App，在 KeeCo 安装后通过 `@业务 App` 使用当前会话的网站标签。

## 产物与运行边界

- Klein 的产物是独立的 KeeCo App 包，根清单只有 `app.yaml`，通过共享 `parseAppPackage` 校验。包包含工具契约、Skill、引擎适配和版本证据。
- 源网站需要实际运行。编译 App 不等于重新构建或部署该网站，也不复制网站 UI。Plane 的验证实例从其真实源码启动，使用隔离的 PostgreSQL、Valkey、附件和浏览器 Cookie。
- KeeCo 负责源码授权、安装、会话调度、模型网关及资源归属。应用提供编译和运行逻辑，宿主只提供通用资源接口。
- 模型不能提交浏览器调试地址、Cookie 或脚本。运行时只借用同一会话已有标签；原始调用、安装修订、资源归属和租约失效都会关闭执行。
- 当前发布范围为源码绑定的读取能力。未解析候选不会变为工具；没有原生绑定、效果读回和恢复验证的写入能力不会发布。

## 已实现

`compile-app.mjs` 调用锁定的 GitHub 编译器，使用明确的源码范围、构建变量和模块入口绑定，保留覆盖率与源码摘要，输出全新的 App 目录。已有输出不覆盖，空工具集或不确定的导出会拒绝打包。

`engine/host-adapter.mjs` 直接使用 GitHub Runtime 的 `HandoffRuntime` 与 Compiler 的 `CapabilityRuntime`、`BrowserSession.__call__`。没有复制编译器或运行时核心；不调用浏览器启动、导航和 `BrowserSession.__enter__`。首个适配复用页面登录态执行 GET 契约。

宿主 `ApplicationEngineBridge` 为已登记且摘要一致的 App 模块提供单次调用桥。MCP 进程只收到临时凭据；宿主保留原始工具名、参数和资源选择，拒绝重放和参数替换。桌面自动装配产品提供的 Klein 引擎，并逐文件核对生成包的运行适配摘要后登记。安装外部包不会自动允许其中的任意代码执行。

## KeeCo 内的交互

1. 通过桌面目录选择器将源码添加为项目，在该项目会话选择 `@Klein`。仅输入绝对路径不能绕过授权；远程源码先获取为有版本的本地项目。
2. Klein 整理入口、业务服务、类型与依赖，展示可编译范围和无法解析的原因。
3. 编译生成独立 App 的版本草稿，提供能力清单、源码版本、验证状态和安装入口。
4. 使用共享应用安装流程与连接配置；不创建另一套应用清单、权限或安装状态。
5. 会话中 `@Plane` 并选择已有 Plane 标签，使用该标签登录态执行。源码、契约或网站身份变化时重新核对，不沿用失效绑定。

`app/app.yaml` 已接入桌面预置包构建。`klein.inspect` 使用当前项目授权；`klein.compile` 返回不可变包摘要及 `compiledAppId`；`klein.install` 使用该回执和当前会话的 `resourceId`，通过共享安装与 MCP 连接绑定流程生成独立 Plane 安装。安装和能力权限仍由现有应用管理界面处理。

源码编译与网站服务启动是两个步骤。当前工具整理和编译已选项目，不自动执行任意项目的启动脚本；Plane 验证网站使用隔离的本地源码服务。以下命令用于开发复现，用户在 KeeCo 内使用上述三个工具，无需配置 MCP 可执行文件路径。

## 开发复现

使用 Node 24、npm 11、Python 3.11+。源码位置和运行配置放在忽略目录，应用包不包含凭据、实例地址、Cookie 或安装状态。

```sh
# 在 upstream.lock.json 指定的 compiler checkout 应用兼容补丁
# git -C <compiler> apply <absolute-path>/patches/compiler-service-classes.patch
node integrations/klein/compile-app.mjs \
  --source <project-root> --compiler <compiler-checkout> \
  --runtime <runtime-checkout> --python <python-executable> \
  --profile integrations/klein/profiles/plane.json --out <new-output-directory>
```

`profiles/plane.json` 是编译参数，不是另一份 App 清单。它显式绑定 Plane 构建使用的源码入口和同源 API 配置。兼容补丁修复抽象值递归、服务类继承、具名 Axios create、默认参数与显式构建定义；无法证明的派生字段初始化顺序继续拒绝生成工具。

## 验证记录

2026-11-13，以锁定的 compiler/main、runtime/master 和 Plane v1.4.3 为输入：

- Plane 服务源码提取得到 217 个可调用工具契约；首批独立包只选择工作区、项目列表、项目详情三个 GET 能力。完整覆盖率随每次编译记录，不能理解为支持整个 Plane。
- 标准包解析通过。真实源码启动的 Plane 返回三个能力的实际数据；运行前后同一浏览器上下文均只有一个标签。
- 真实配置的模型经现有网关，在同一 KeeCo Session 中依次调用 Klein 检查与编译、正式安装独立 Plane App，再通过该 App 完成三个 GET 读取。三个原始 Run 工具回执均成功；返回实际项目 ID、名称和 identifier，运行前后复用同一资源和唯一标签。
- 参数投影、操作授权、历史回执及 MCP 失败语义的定向回归共 73 项通过；上游前端、接口及运行契约回归 43 项通过。确定性测试只证明协议和授权边界。
- 验收脚本为 `scripts/acceptance/klein-plane-real.ts`，显式接收源码、服务实例状态及已配置模型来源，使用隔离存储与 Cookie。用户侧通过正式控制接口保持原标签租约；App 不自行续租。产物、模型账单回执、Session 回执和截图保存在忽略目录。
- 当前只验证 Plane 上述三个读取能力，未验证原生写入、人工接管或任意网站自动适配。完整仓库检查仍有 API 索引及现有 MCP 选项断言等失败，不能把定向验收视为全量检查通过。

编译证据是不可变包的一部分，现场验证收据独立保存，不把 `compiled_not_live_verified` 原地改成执行授权。详见 [产物规范](../../docs/integration/klein-artifacts.md)。
