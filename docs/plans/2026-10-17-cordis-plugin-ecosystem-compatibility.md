# KeeCo 与 DeepSeek Harness 插件生态兼容审查及方案

日期：2026-10-17（Asia/Shanghai）。状态：**审查完成；方案 Proposed，尚未实施**。

范围仅为插件生态：发布包、依赖、模块解析、插件入口、服务契约、配置、生命周期及互通验收。不讨论企业产品定位或多智能体架构。本轮只新增本文与隔离复现证据，没有修改运行实现、数据库或本地服务配置。

## 1. 决策建议

目标是：**在公开且已验证的兼容范围内，同一个已发布插件包、不改源码或 manifest、不重新构建，可以分别在 KeeCo 与 DeepSeek Harness 上使用。** 两边的安装锁文件、宿主提供者和用户配置可以不同；插件归档字节及完整性摘要必须相同。

推荐在 KeeCo 宿主侧建立上游公共契约兼容面，先收敛包加载和可避免的公开接口分叉，再逐类验证服务。通用插件继续使用生态已有的包名和公共接口；KeeCo 专属能力显式声明额外依赖。不要求插件作者同时支持两套 SDK，也不以把插件包统一重打包为“原包兼容”。

当前结论：**同源，但不能宣称同生态原包兼容。** 已有可复用的 Cordis 装配与工具执行机制；真正的障碍集中于模块身份/解析、公共服务 API 和宿主提供能力。不能仅添加几个 npm alias 就宣布完成。

## 2. 审查基线与证据强度

| 对象         | 本轮基线                                                                                                                                   |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------ |
| KeeCo        | 当前工作区，HEAD `be623cfd7c2236cd5097035f4591b29a49d86811`；审查包含未提交的 `packages/harness/src/runtime/tools.ts` 修改，不回退或覆盖它 |
| 本地历史采纳 | `runtime/upstream-lock.json` 指向 DSH `477b4f420553e8a52c2fbccc464d7561b239c443`，tag `dsh-v0.1.7-rc.2`                                    |
| 本轮上游对照 | 只读临时检出 `1517a4dbca0a2789ff1d41ba439600f8547d23fa`，2026-10-16 发布 `0.2.1-alpha.5` 的提交；没有更新用户已有参考仓库                  |
| 实际发布制品 | npm `@deepseek-ai/dsh-tool-todo@0.2.1-alpha.5`，下载后验证 registry 的 SHA-512 integrity，读取归档内 manifest 与 JS，没有执行该包          |
| 本地复现     | Node `v24.19.0`，8 项输出：6 项问题探针、2 项正常对照；临时目录自动清理，无数据库、共享附件、cookie 或服务写入                             |

证据：[版本/源码哈希/发布包记录](../reviews/evidence/2026-10-17-cordis-plugin-compatibility/manifest.json)、[复现程序](../reviews/evidence/2026-10-17-cordis-plugin-compatibility/probe.mjs)、[结果](../reviews/evidence/2026-10-17-cordis-plugin-compatibility/results.json)。探针直接读取当前 TS 实现；其 Cordis 等 workspace 依赖使用现有构建产物，本轮未重建这些依赖。它们验证局部机制，不等于完整安装链路或双宿主端到端测试。

本轮未运行上游完整宿主、未执行真实模型请求、未完成 npm 插件双宿主原包验收；下文明确区分“实测”“源码确认”“待验证”。上游持续变化，结论限于上述提交与制品，不概括为所有版本。

## 3. 具体不兼容与分叉判断

### F01：只有本地宿主包身份，没有上游公共入口兼容面（P0，源码确认）

`packages/harness/src/packages.ts:55` 默认宿主 peer 只有 `@keeco/cordis`、loader、include，精确版本为 `0.1.0`。本地 Agent/Tools/Session 等通过 `@keeco/harness/runtime/*` 导出；上游插件引用 `@deepseek-ai/cordis`、`@deepseek-ai/dsh-tools`、`dsh-scope`、`dsh-session-projection` 等根入口及子路径。

真实 todo 发布包运行时导入 schemastery、zod、dsh-tools；peer 则包括 cordis、agent、session、session-projection、tools。它不会因为本地类的逻辑相似而自动解析到对应实现。

**判断：** 内部包改名可以保留，但把改名强加给第三方插件没有必要。应在宿主解析环境提供受支持的上游公共入口。不得把所有 `@deepseek-ai/*` 无差别映射成本地包，更不能虚报本地 `0.1.0` 就是上游某个完整版本。

### F02：依赖图完整不等于实际 JavaScript 可以导入（P0，已复现）

`buildClosure()` 找到了根包和依赖包，`ModuleResolver.add()` 也注册了二者；但 `import()` 只执行根包文件 URL，没有建立 Node 可以沿裸包名查找到的安装树。隔离探针中 `@audit/root` 的闭包含 `@audit/leaf`，执行 `import '@audit/leaf'` 仍报 `ERR_MODULE_NOT_FOUND`。无依赖的 leaf 正常加载。

源码：`packages/harness/src/packages.ts:635`、`:711`。依赖恰好捆绑在包内、或被宿主祖先 node_modules 偶然满足的情况不能证明通用加载正确。

**判断：** 这是实现缺口，不是应保留的产品差异。先让锁定图与实际加载图一致，否则生态兼容层也无法可靠工作。

### F03：真实 manifest 与外部描述符存在两个依赖来源（P0，源码确认及局部复现）

`PackageStore.install()` 将调用方提供的 descriptor 写成 `keeco-package.json`；`contentManifest()` 读取的是该文件，不是归档内 `package.json`。`installPackageContent()` 当前传入 `dependencies: {}`（`packages/plugin-platform/src/harness-port.ts:201`），而 `buildClosure()` 遍历 descriptor 的 dependencies。

局部探针进一步确认：归档中声明缺失的 `@deepseek-ai/dsh-tools@^99.0.0` peer，单独的 PackageStore/buildClosure 路径仍接受。平台其他入口存在 `assertCompatiblePeers()`；本结论是**内容链路未建立与真实 manifest 一致的完整校验**，不是“全站没有 peer 检查”。

**判断：** 原始 manifest 应作为包作者依赖声明的来源；外部记录负责来源、批准、精确解析与内容校验。宿主锁文件保存实际版本和提供者，不能要求发布者将所有范围改成精确版本，更不能遗漏归档中声明的依赖。

### F04：嵌套宿主依赖绕过单实例检查（P0，已复现）

`hasNestedDependency()` 只确认嵌套 package.json 存在；闭包遍历遇到它就跳过。探针把 `@keeco/cordis@99.0.0` 放入根包 `node_modules`，闭包仍被接受，图中只有根包。它没有证明加载后会正确共享宿主内核。

`dsh-scope`/本地 scope 中有模块级 Symbol、WeakMap，Tools 有调度 Symbol；两份实现即使长得相同，也不共享这些身份。仅把 Symbol 的说明字符串改成一样无效，改成 `Symbol.for` 也不能合并 WeakMap 或服务状态。

**判断：** 对 Cordis、scope 和宿主所有的有状态服务实施单一权威实现；同时校验嵌套及图级依赖。普通第三方库可以按正常 Node 规则多版本共存，不能把所有依赖一律强制单版本。

### F05：手写入口解析不是完整 Node package exports 语义（P0，已复现）

`resolvePackageEntry()` 只查看 `exports['.']` 的有限形状，然后回退 module/main/index.js。合法的 `"exports": "./actual.js"` 被忽略，探针错误地寻找不存在的 index.js。条件根对象、嵌套条件、导出封闭、子路径等也应建立测试；本轮只实际复现字符串简写。

**判断：** 这是无必要分叉。采用 Node 24 的真实解析语义和明确的 import/require 条件，不自创插件入口规则。相关依据：[Node 24 包文档](https://nodejs.org/docs/latest-v24.x/api/packages.html)。

### F06：会话投影校验器从 Zod 对象改成函数（P0，已复现）

上游 todo 传入 Zod `stateSchema` 和 `wire.viewSchema`；本地 `ProjectionSchema` 定义为函数，`SessionProjectionRegistry.register()` 在 `runtime/session.ts:4639`、`:4646` 直接调用对象。探针注册真实 Zod schema 后恢复投影报 `TypeError: wire.viewSchema is not a function`；对照组包装 `.parse()` 后正常。

**判断：** 这是直接影响插件的、可以避免的公开接口分叉。内部可以用函数，但公共边界应接受所承诺上游版本的 Zod 契约并归一化。不能吞掉校验错误、跳过转换，或以兼容为由启用异步投影。保留本地已有函数调用者的迁移通道。

### F07：提示词公共位置名称被裁减或改名（P1，源码确认及已复现）

上游 `SystemPrompt.getSectionOrder()` 有 `HARNESS_IDENTITY`、`TOOL_BASH`、`TOOL_READ` 等；本地只保留部分位置，身份项改为 `KEECO_IDENTITY`。探针读取 `TOOL_BASH` 返回 undefined；上游同项为 1000。它可能导致后续校验失败或排序不符合插件预期，不能一概写成所有相关插件立即崩溃。

**判断：** 为“不安装对应内置工具”而删除纯公共位置常量没有必要。恢复兼容名称和数值，本地名称可保留为别名；产品身份文本仍可以是 KeeCo。占位常量不代表启用了对应能力。

### F08：有些上游依赖服务确实没有提供（P1/P2，源码确认，按类别评估）

本地默认宿主装配 llm、systemPrompt、tools、sessions、sessionProjections、agents、agentLoop，可追加 hostServices；当前原生安装的额外服务主要接模型适配。上游 `dsh-tool-working-directory` 必须有 `workingDirectory`；其他类别可能需要 userQuestions、approval、sandbox、PTC、typert 等。

本地 Tools 明确只接受 native 模式，PTC API/语义被裁减；模型和会话没有保留完整 typert 远程面。由此不能承诺相关插件已兼容。但 workingDirectory 等服务可以由普通兼容插件提供，**缺服务不自动意味着必须修改内核**。

**判断：** 这些是能力覆盖范围，不全是无必要分叉。按目标插件补服务或映射到现有实现；未提供时在启用前列出缺项。PTC、应用前端、私有传输等另列可选 profile，不作为第一阶段通用插件门槛，也不做假实现。

### F09：安装和目录入口依赖 KeeCo 自有 entries 元数据（P1，源码确认）

`apps/api/src/cordis-native-management.ts:39` 的安装查询和 `installable()` 要求非空 `manifest.entries`。目录也读取这些声明。普通发布的 DSH todo 包没有这个字段。

较底层 `loadClosure()` 已能读取 `dsh.bundle.patch`，也能给没有 entries 的包推导根入口，因此并非整个加载器完全不支持。这是入口间的识别不一致：需要在宿主端正规化安装元数据，不能要求作者修改原包以出现在目录中。

### F10：类型声明与子路径同样属于生态契约（P1，源码确认）

本地合并了多个上游模块，部分 interface augmentation 迁移到本地模块。上游插件 `.d.ts` 对 `@deepseek-ai/cordis`、SessionProjectionMap 等的增强，不会自动变成本地声明。运行 JS 恰好成功也不等于 TypeScript 开发与打包兼容。

**判断：** 文件合并和代码组织本身不必撤销；须恢复承诺的公共导出、类型增强目标和子路径，通过原插件未改动 `.d.ts` 做编译测试。仅 `export *` 或 tsconfig paths 不足以证明解决了运行时与类型身份问题。

### F11：Bundle/Profile 与通用插件不能混为一个兼容承诺（P2，源码确认）

本地复用了 Include patch、Loader 和 `dsh.bundle.patch`，这是应保留的共同基础。`DshPackageMetadata` 虽声明 profile.bundles，但当前定向阅读的 profile 编译和 installation loadClosure 没有消费该字段；完整应用 profile 又可能安装自己的核心服务、UI 与存储。

**判断：** 第一阶段兼容功能插件和插件依赖组合；不要要求整个 DSH 默认应用 bundle 原样叠到已存在的 KeeCo 核心上。后续独立验证 profile 引用解析、group/isolate、表达式批准与持久化。不可将支持读取 patch 说成支持全部应用 profile。

## 4. 哪些分叉应收敛，哪些可以保留

| 类别                                       | 建议                                                     |
| ------------------------------------------ | -------------------------------------------------------- |
| 强制外部插件改 `@keeco/*` import           | 收敛：提供经过验证的生态公共入口                         |
| Zod 投影对象改函数的公共面                 | 收敛：恢复上游调用契约，内部归一化                       |
| 删除工具提示词位置、改公共名称             | 收敛：保留公开名称；品牌文字与实现独立                   |
| npm exports/依赖/peer 的自定义残缺规则     | 修复：标准声明 + 精确宿主锁 + 真实 Node 解析             |
| 要求第三方包新增 entries                   | 收敛：宿主生成安装投影，不篡改原包                       |
| 源码文件合并、内部包名、目录布局           | 可保留，只要公共契约不变；减少纯格式重排有助后续合并上游 |
| 数据 ID、凭据代理、存储实现、持久化权威    | 保留 KeeCo 约束；在公共契约边界适配，不重写历史数据      |
| 内容摘要、版本锁、信任准入、禁执行安装脚本 | 保留；兼容不是自动授权，也不是允许任意代码无限制运行     |
| 未提供的 PTC/typert/应用前端服务           | 明确支持范围，按需求补齐；不假装已兼容                   |
| 本地生命周期和清理修复                     | 按复现证据保留；不能为了接近上游而回退正确性修复         |

上游和本地 Loader 都支持命名导出与 default 的正规化，本轮没有证据把“使用命名导出”本身列为不兼容。普通插件不应被强制改成某一种 KeeCo 专属对象形状。

## 5. 推荐架构：不改插件包，由宿主提供兼容环境

```mermaid
flowchart TD
  A[同一个发布 tgz / 相同 integrity] --> D[DeepSeek Harness 原有安装与宿主]
  A --> K[KeeCo 标准 manifest 解析与依赖锁]
  K --> G[可重建的 Node 安装图]
  G --> F[声明范围内的生态 API 兼容入口]
  F --> S[单一 Cordis / Scope / 服务权威实现]
  S --> R[KeeCo 现有存储与执行端口]
```

### 5.1 版本和支持契约

新增宿主内部兼容清单（拟定名称 `runtime/dsh-plugin-compatibility.json`），记录上游提交/发布包版本、公共入口及子路径、接口指纹、所提供服务、测试证据、本地实现版本和明确拒绝项。

首个评估目标为本轮 `0.2.1-alpha.5` 插件公共面；不是立即宣布支持整个 DSH 0.2.1。兼容范围先按实际通过的精确版本列出，取得跨版本证据后才扩为 semver 范围。包版本范围描述需求，安装锁描述最终结果，两者分开。

普通依赖用已发布 manifest 中的 dependencies/optionalDependencies/peerDependencies/peerDependenciesMeta 解析；不能把仓库 `workspace:*` 当成发布包事实。本轮真实 todo 包已经将它们转换成正常版本；schemastery 仍有 `~` 范围，这是合法输入。

### 5.2 安装图与 Node 解析

1. 从未执行的归档读取并校验 package.json，核对 name/version 与选定制品、完整性；保留原始字节。
2. 安装阶段解析版本范围并生成按依赖边记录的精确锁，保留嵌套多版本；支持的宿主 peer 由兼容清单提供，不下载安装到插件私有树中形成第二份。
3. 在独立、可重建的运行目录物化标准 Node 安装图。推荐先采用普通文件复制/reflink 的包目录及受控依赖链接；避免仅把包 symlink 到彼此不相邻的内容存储目录，Node realpath 后仍可能找不到依赖。不得把运行期链接写回已封存原始制品。
4. 用 Node 的真实包解析进入根导出/子路径，测试 import/require 条件、exports 封闭和普通资源读取。拒绝越出已批准图的解析，不偶然继承工作区 node_modules。
5. 运行图关联插件包 integrity、精确锁、兼容实现及宿主构建摘要；重启重建同一图。无需给插件源码添加路径替换或运行时代码转换。

若普通安装图无法满足既有宿主路径，阶段 1 再评估 Node 24 公共 loader hooks；不得修改 Node 私有 ModuleLoader。默认方案不引入全进程全包名拦截。

### 5.3 公共入口与模块身份

在宿主受控运行图中提供兼容门面（拟建 `packages/dsh-plugin-compat/`），第一批包括：cordis、cosmokit、schemastery、dsh-scope、dsh-tools、dsh-system-prompt、dsh-session、dsh-session-projection，以及目标插件必需的 agent/llm 类型与有限公共方法。

门面按清单逐个声明导出，不使用通配包名替换。只对等价 API 直接转发；差异 API 使用明确适配函数。`Context`、`Service`、scope 状态、工具调度 Symbol、关键错误类必须使用同一权威实例；不能复制上游代码到门面里再生成另一组 WeakMap/Symbol。

上游包名只是兼容解析入口；清单必须记录它实际由 KeeCo 哪个版本提供。不得向公共 npm 发布冒充 DeepSeek 官方版本的包，也不能仅伪造 package.json 版本骗过 peer 检查。对会读取自身 package.json 或依赖具体构建细节的包，要单独测试和明确限制。

直接 import 已打包进插件内部的另一份 Cordis/Scope 不能靠外部别名修复；这类制品不进入原包兼容保证。先检测能观察到的嵌套依赖，再以制品测试确认；不声称静态扫描能识别所有隐藏内联副本。

### 5.4 收敛公开服务契约

- Projection：公共层接受上游 Zod `.parse` 对象，保持转换、拒绝与错误语义；内部函数形式仍可兼容。补缓存恢复、增量事件、卸载和重装，不只测注册成功。
- SystemPrompt：恢复公共 placement 名称/数值，保留 KeeCo 文本；不把常量恢复等同实际服务启用。
- Tools：以同一 `defineTool`、ToolDefinition、结果 schema、render/presentation、取消和错误契约验证。native 先行；PTC 单列 profile。
- Session：兼容投影及插件事件入口，保留当前持久化权威和 UUID v7 生成边界；不能为匹配上游而启用插件自行生成 KeeCo 实体 ID。
- 模型/附件：在公开输入输出边界转换字段、资源引用；不能将路径或摘要冒充 KeeCo 实体 ID，不能把内部凭据直接暴露给插件。
- 缺失服务：先列出依赖图的缺口，再选择加载兼容服务插件或适配现有实现。不能用空服务让 `inject` 看似满足。

### 5.5 避免兼容层变成第二套运行时

三种候选：

| 方案                                     | 评估                                                                                                 |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| 只做包名 alias                           | 不采用；无法修复投影语义、服务缺失和作用域身份                                                       |
| 独立运行一整套 DSH，再转成远程工具       | 不作为本目标方案；服务插件/上下文插件的同宿主组合语义会改变，也无法证明原包在 KeeCo 的 Cordis 中兼容 |
| 兼容入口 + 公共契约收敛 + 单一有状态实现 | 推荐；先打通基础加载，再按真实插件扩覆盖                                                             |

若某个服务的兼容适配开始复制完整状态机、长期维护双份事件转换或偷偷并行生成第二套会话，应停止继续堆适配。在该服务边界重新评估直接采用固定上游实现，并将 KeeCo 差异移入端口/提供者；必须带数据与行为迁移测试，不自动整仓切回上游。

## 6. 实施顺序与交付门槛

本节是后续实施计划，不表示本轮已做。新增路径均为拟定。

| 阶段               | 主要文件/交付                                                                                                                                                                     | 完成门槛                                                                                       |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| 0：固定兼容基线    | `runtime/dsh-plugin-compatibility.json`；`tests/compatibility/fixtures/` 制品锁；`tests/compatibility/README.md`                                                                  | 确定真实发布包与公共接口；保存原包 integrity；拒绝项明确，当前失败可重复                       |
| 1：修复包安装/解析 | `packages/harness/src/packages.ts`、`packages/plugin-platform/src/harness-port.ts`；拟建 `packages/harness/src/package-install-graph.ts`；`tests/harness-package-closure.test.ts` | 真实 manifest 不丢依赖；锁图等于加载图；exports 合法形式通过；嵌套宿主副本拒绝；普通多版本可用 |
| 2：模块身份与类型  | 拟建 `packages/dsh-plugin-compat/`；`packages/harness/src/host.ts`；拟建 `tests/compatibility/module-identity.test.ts`                                                            | 上游入口与本地入口解析到同一权威；未改动插件 JS/.d.ts 可加载/编译；跨 scope 注册和释放正确     |
| 3：公共服务收敛    | `runtime/session.ts`、`context.ts`、`tools.ts`、必要 `models.ts`；兼容门面；拟建 `tests/compatibility/service-contracts.test.ts`                                                  | Zod 投影恢复、prompt 顺序、工具入参/结果/取消一致；不引入平行会话与工具注册表                  |
| 4：安装入口一致    | `apps/api/src/cordis-native-management.ts`、`cordis-plugin-catalog.ts`、`packages/harness/src/profile.ts`                                                                         | 不增 entries 的普通插件可识别和配置；包库/依赖库不误当插件自动执行；所有已启用入口一致         |
| 5：双宿主原包测试  | 拟建 `scripts/acceptance/plugin-cross-host.mjs`；`tests/compatibility/`；支持矩阵                                                                                                 | 同一个 tgz 在两边运行；除宿主配置外不改包；输出、事件、取消、卸载和升级行为对照通过            |

各阶段先把本轮探针改成失败测试再修复；现有用例只能作为局部回归，不能替代双宿主验收。数据库相关验收遵守 `scripts/acceptance/README.md`，使用独立测试库临时 schema、附件目录和 cookie，并清理。不运行历史共享库脚本。

## 7. 双宿主验收样本和判定

| 样本                                                   | 需要验证                                                                             |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------ |
| 无运行时 import 的最小 Cordis 服务插件                 | 配置校验、provide/inject、事件、异步 dispose；证实基础调用共同面                     |
| 使用外部 `@deepseek-ai/cordis` 与 dsh-scope 的服务插件 | 相同构造器/作用域身份、分组实例不串用、释放后不可见                                  |
| 独立工具插件，调用 `defineTool`                        | 未修改包的导入、工具 schema、正常结果/错误/取消/超时；工具可调用不是只在目录展示     |
| 实际 `dsh-tool-todo@0.2.1-alpha.5`                     | 原包完整性一致；Zod 投影、todo/write 事件、读取/恢复/卸载；不只给一个伪 ctx 跑 apply |
| `dsh-tool-working-directory` 与其必需服务闭包          | 原有服务插件能提供则优先直接装配；配置、工作目录读取与切换在临时目录进行             |
| 提示词贡献插件、模型提供者样本                         | 公共顺序常量、上下文作用域、模型注册和流式取消；离线确定性模型可先行，真实模型另列   |
| KeeCo 作者编写但只依赖公共面的插件                     | 同一个构建制品反向安装到 DSH，禁止改 import/重打包                                   |

每项记录：插件 tgz SHA-512、双方宿主构建/契约版本、各自锁文件、依赖与配置摘要、实际输出和事件、运行/取消/卸载结果。一个宿主缺必要服务时结果是“不满足依赖”，不能记为插件成功或平台全部不兼容。

还必须包含：不满足 peer 的提前拒绝、嵌套第二份内核、不同普通库版本、exports 条件差异、同插件两个配置实例、共享依赖卸载、旧版本在新兼容宿主继续运行、新插件不满足旧宿主时的清晰诊断。原生 addon 可要求重启，不能把“可插拔”误当“所有包都能热换”。

模型输出不要求逐字一致；确定性插件结果和契约行为需要一致。调用权限仍按宿主实际资源校验。跨宿主用户配置、凭据和存储迁移不属于“同一个插件包”定义。

## 8. 兼容分级与第一阶段承诺

- **C0：制品可识别。** 读取 manifest、校验来源/完整性、生成依赖锁。
- **C1：可加载与装配。** 模块身份、Config、inject/provide、作用域与释放通过。
- **C2：功能契约通过。** 工具/上下文/投影等实际运行及重启恢复通过。
- **C3：双宿主同制品通过。** 两边原包验收有可复现证据。

这些是方案中的验证分级，不是现有产品功能。仅 C0/C1 不能标记为“兼容 DSH 插件”。第一阶段只承诺通过 C3 的通用功能插件及明确服务集合；完整 DSH 应用 profile、Web/Typert 客户端、PTC 和宿主特有扩展逐项追加。

本轮建议优先执行阶段 0–3，拿真实 todo 插件完成第一个 C3 闭环，再扩工作目录、提示词和模型插件。它能同时检验包名、依赖、类型、工具、会话投影及卸载，覆盖面比只用零依赖自造插件更有代表性。

## 9. 参考与复现

- [本轮上游固定提交](https://github.com/deepseek-ai/deepseek-harness/tree/1517a4dbca0a2789ff1d41ba439600f8547d23fa)
- [todo 插件源码](https://github.com/deepseek-ai/deepseek-harness/blob/1517a4dbca0a2789ff1d41ba439600f8547d23fa/packages/todo/tool-todo/src/index.ts)
- [上游工具 API](https://github.com/deepseek-ai/deepseek-harness/blob/1517a4dbca0a2789ff1d41ba439600f8547d23fa/packages/core/tools/src/index.ts)
- [上游提示词位置](https://github.com/deepseek-ai/deepseek-harness/blob/1517a4dbca0a2789ff1d41ba439600f8547d23fa/packages/core/system-prompt/src/index.ts)
- [npm 发布 manifest](https://registry.npmjs.org/@deepseek-ai%2Fdsh-tool-todo/0.2.1-alpha.5)
- [原社区插件提案](2026-10-12-community-cordis-composition-architecture.md)、[原实现采纳记录](../../runtime/ADOPTION-MAP.md)

在项目根目录、Node 24 与已有依赖可用时，复现命令：

```sh
node --import ./node_modules/tsx/dist/loader.mjs \
  docs/reviews/evidence/2026-10-17-cordis-plugin-compatibility/probe.mjs \
  "$PWD"
```

程序只运行本地源码局部探针，不安装/执行下载的上游包，不访问数据库；临时内容存储在 finally 中清理。当前记录显示缺口是预期观察结果，不应把命令退出 0 写成“兼容测试通过”。
