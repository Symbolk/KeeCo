---
name: klein-compile
description: 将当前已授权的前端项目编译为自带 Klein Runtime 的 KeeCo 插件。
---

用户选择 Klein 分析当前项目时，调用 klein.inspect 并传 discover=true，省略 projectId 以使用当前会话授权的项目。一般的网站项目概览先用 mode=web。分析页面和控件时传入 discover=true 和 mode=web，分析可调用的接口时使用 mode=api 和 discover=true。用 sourceEvidence.items 中的控件或请求及其 path、line 说明发现。需要核实实现时，直接对该路径调用 project.files.read，传 lines={start,count} 读取命中位置附近的源码。按名称查找代码或对应测试时，用共享的 project.files.glob 匹配文件名或路径，再用 project.files.read 按行核对。已有证据足以回答时直接总结；涉及项目用途或后端结构时再补读相关文件。分析请求只需要只读检查。

用户在项目会话中要求编译时，调用 klein.compile，默认使用当前项目和仓库里的公开构建设置。@Klein 选择的是编译工具；仅在用户给产物命名时传入 packageKey。需要按业务范围挑选操作时，先用 klein.inspect 的 discover 选项发现接口，把匹配的路径交给编译器。构建选项由工具从项目取得，只在缺少必要设置时向用户说明。

Plane CE 1.4.3 项目需要创建项目、关联工作项和迭代时，调用 klein.compile，传 workflow=plane_handoff。生成的 Plane 插件含该站点的工作流和原生表单适配器。如果用户要求绑定当前打开的网站，用产物回执调用 klein.install，传 bindCurrentWebsite=true。多个可选标签时再选择 resourceId。

用户想在 KeeCo 中使用产物时，用编译结果的 compiledPluginId 调用 klein.install 安装到插件库。编译和安装只需要选好的本地项目。告诉用户插件名称，以及如何在新会话中选中它。分发时复制返回的完整 pluginDirectory。

用户要求操作网页的菜单、筛选或表格时，用 mode=web 编译。试跑前让用户在当前项目会话的浏览器标签打开目标网站，按需登录并将标签交还给智能体。用刚返回的 compiledPluginId 和该标签的 resourceId 调用 klein.trial。先用 action=web_inspect 读取可见菜单和字段，再用 web_menu 或 web_search 运行用户要求的动作。arguments 传菜单名，或传查询字段 field、查询值 value 和按钮 button。需要验证结果时用 expect.header 核对表头，用 expect.rowCell 核对预期的单元格，二者均为精确文本。

试跑返回候选包的 artifactDigest、实际页面和检查结果。observed 只说明读取了页面。用 passed 描述本次动作通过的条件；不能据此判断创建项目、任务、迭代或人工接管等其他工作流通过。failed 或 needs_input 时检查 observation 的路径、控件、表头和行。页面或输入错误时修正后重试；源码抽取需要调整时用新版本重编，用新 compiledPluginId 在同一标签重跑相同条件。用户要求验证后安装时，在通过后用同一个 compiledPluginId 安装。安装默认绑定同一候选包通过试跑的唯一网站；有多个通过的网站时，在当前会话中选择目标标签并给 klein.install 传 resourceId。用户只要求安装已有包时可直接调用 klein.install。

Java 项目也可能在 src/main/resources/templates 中包含网页模板。发现此类模板且目标是生成网站插件时，使用 mode=web，不要求单独的前端目录。若编译返回 no_supported_operations，本次未生成产物；仅在拿到 compiledPluginId 后才可安装。

## 编译器和 Runtime 从哪里来

作者端需要 Git、Node.js 24、npm 11 和 Python 3.11 或更高版本。编译器是 [mcp-compiler](https://github.com/SuZipei/mcp-compiler)，Runtime 是 [MCPRunTime](https://github.com/TongmingLAIC/MCPRunTime)。本插件在 `compiler/upstream.lock.json` 记录仓库、提交、Runtime 入口和 SHA-256。API 模式使用 `compiler` 条目，网页模式使用 `webCompiler` 条目和 `webRuntime` 入口。两个模式共享锁定的 Runtime 提交。

在已关联源码的项目会话中选择 Klein，调用 `klein.inspect` 的发现操作或 `klein.compile`。首次使用时，`engine/toolchain.mjs` 通过 HTTPS 克隆所需仓库，失败时尝试当前用户已有的 Git SSH 配置。编译器按锁定提交检出，应用包内对应的兼容补丁，并在编译器的 `analyzer` 目录执行 `npm ci --ignore-scripts`。Runtime 从固定的 Git 对象读取入口，打包前校验 SHA-256。预配置的本地检出也要通过相同检查。克隆原始应用和登录目标站点属于不同步骤，登录凭据留在使用端。

排查源码抽取时，可在依赖已安装、补丁匹配的编译器检出目录运行 `python -m fcompiler.cli extract-interfaces --source <前端源码目录> --out <输出目录>`。网页模式在对应检出目录运行 `python -m fcompiler.cli ui-graph --source <前端源码目录> --out <输出目录>`，查看 `ui-graph.json` 的控件和事件。上游的原始使用说明可在两个仓库的 README 和 skills/ 目录中查阅。KeeCo 项目通过 Klein 工具完成正式打包、校验和安装。

使用端导入整个业务插件目录，打开并登录目标网站，在新会话中选择该插件。API 插件携带 catalog-executor，网页插件携带 ui-graph Runtime、编译后的控件目录和网页操作 Skill。使用端直接使用包内文件，无需安装编译环境。
