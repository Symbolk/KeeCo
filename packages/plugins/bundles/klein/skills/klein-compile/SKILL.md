---
name: klein-compile
description: 将当前已授权的前端项目编译为自带 Klein Runtime 的 KeeCo 插件。
---

用户在项目会话中要求编译时，调用 klein.compile，默认使用当前项目和仓库里的公开构建设置。用户指定名称或 @ 提及时，直接将该名称作为 packageKey。保留用户选择的拼写，工具会将包名转成小写。需要按业务范围挑选操作时，先用 klein.inspect 的 discover 选项发现接口，把匹配的路径交给编译器。构建选项由工具从项目取得，只在缺少必要设置时向用户说明。

用户想在 KeeCo 中使用产物时，用编译结果的 compiledPluginId 调用 klein.install 安装到插件库。编译和安装只需要选好的本地项目。告诉用户插件名称，以及如何在新会话中选中它。分发时复制返回的完整 pluginDirectory。

用户要求操作 Web 页面、菜单、筛选或表格时，使用 mode=web 编译和安装。编译器从源码提取页面控件，生成含 MCP 页面工具与 Skill 的插件。安装后再在新会话打开并登录网站。

## 编译器和 Runtime 从哪里来

作者端需要 Git、Node.js 24、npm 11 和 Python 3.11 或更高版本。编译器是 [mcp-compiler](https://github.com/SuZipei/mcp-compiler)，Runtime 是 [MCPRunTime](https://github.com/TongmingLAIC/MCPRunTime)。本插件在 `compiler/upstream.lock.json` 记录仓库、提交、Runtime 入口和 SHA-256。API 模式使用 `compiler` 条目，网页模式使用 `webCompiler` 条目和 `webRuntime` 入口。两个模式共享锁定的 Runtime 提交。

在已关联源码的项目会话中选择 Klein，调用 `klein.inspect` 的发现操作或 `klein.compile`。首次使用时，`engine/toolchain.mjs` 通过 HTTPS 克隆所需仓库，失败时尝试当前用户已有的 Git SSH 配置。编译器按锁定提交检出，应用包内对应的兼容补丁，并在编译器的 `analyzer` 目录执行 `npm ci --ignore-scripts`。Runtime 从固定的 Git 对象读取入口，打包前校验 SHA-256。预配置的本地检出也要通过相同检查。克隆原始应用和登录目标站点属于不同步骤，登录凭据留在使用端。

排查源码抽取时，可在依赖已安装、补丁匹配的编译器检出目录运行 `python -m fcompiler.cli extract-interfaces --source <前端源码目录> --out <输出目录>`。网页模式在对应检出目录运行 `python -m fcompiler.cli ui-graph --source <前端源码目录> --out <输出目录>`，查看 `ui-graph.json` 的控件和事件。上游的原始使用说明可在两个仓库的 README 和 skills/ 目录中查阅。KeeCo 项目通过 Klein 工具完成正式打包、校验和安装。

使用端导入整个业务插件目录，打开并登录目标网站，在新会话中选择该插件。API 插件携带 catalog-executor，网页插件携带 ui-graph Runtime、编译后的控件目录和网页操作 Skill。使用端直接使用包内文件，无需安装编译环境。
