# DSH 插件生产准入验证（2026-09-16）

## 结论

在 `tlaic-prod` 对三个固定源码版本的 DSH 社区插件进行了平台安装前的包准入验证。
**三个原包均被拒绝，成功安装 0 个，未进入插件运行阶段。**
这是包格式与宿主接口不兼容的实测结果，不代表插件在原生 DSH 中不能运行，也不代表
所有 DSH 生态项目均不可适配。没有通过修改清单、伪造安装记录或重写插件来把适配实现
算作原包安装成功。

目标租户为 `KeeCo`（`7Qx4mN9pL2aZ`），状态 active。验证前后该租户的
`plugin_runtime_installations` 记录数均为 2；本次没有创建安装操作、激活插件或调用插件工具。

## 插件来源和固定版本

从 [DeepSeek 官方社区展示帖](https://github.com/deepseek-ai/deepseek-harness/discussions/1045)
找到 [Wanbinyu DSH 社区插件目录](https://github.com/Wanbinyu/dsh-plugins)。这是社区项目，
并非 DeepSeek 官方认证插件库。另核查了
[Awesome DSH Plugin](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin)。

| 插件 | package.json 版本 | 核验源码提交 | 原包准入 |
| --- | --- | --- | --- |
| [dsh-plugin-git-inspect](https://github.com/Wanbinyu/dsh-plugin-git-inspect/tree/3e7de5648dd3a8e804da7258991c7ddc47b2a01b) | 0.3.6 | `3e7de5648dd3a8e804da7258991c7ddc47b2a01b` | 拒绝，退出码 1 |
| [dsh-concurrency-meter](https://github.com/Wanbinyu/dsh-concurrency-meter/tree/69ab0381edaec75f56331dbd5d89c626526304c2) | 0.1.6 | `69ab0381edaec75f56331dbd5d89c626526304c2` | 拒绝，退出码 1 |
| [dsh-error-lens](https://github.com/Wanbinyu/dsh-error-lens/tree/90c0e51795255bc441f1608e043e4e2d401c5c81) | 0.1.7 | `90c0e51795255bc441f1608e043e4e2d401c5c81` | 拒绝，退出码 1 |

核验对象为上述完整仓库源码快照，不是 npm 发布 tarball。未执行这些仓库的 npm 生命周期
脚本，也未安装其依赖。三个 package.json 均声明 Node.js >=22.19.0、ES module 入口，
通过 `dsh.bundle.patch` 指向 `cordis.patch.yml`。

## 生产实测方法和结果

- API 提交：`09b711c4bd7623416500839d1a05ff559062210b`，与核验时本地 HEAD 一致。
- API 镜像：`sha256:d1e1932c7d8ed8e2d9654b270fce9cbda2595fa52d86a317bc509455efa41c1b`。
- 线上 API 镜像没有随附 `tlaic-plugin`，因此从同提交交叉编译 Linux/amd64 CLI，挂载进
  使用上述镜像的临时验证容器。CLI 使用与安装流程相同的严格包 codec 和文件系统 authority。
- 验证容器非 root、禁网、只读文件系统、移除 capabilities，限制 0.5 CPU、128 MiB 内存、
  32 PID。只运行本平台校验器，不运行第三方插件代码；每个容器执行结束即删除。
- 初次验证容器因核验目录的访问权限失败（退出码 126），不计为插件结果。修正核验目录
  可读权限后重跑，以下均为最终结果。

```text
git-inspect exit=1
tlaic-plugin: read plugin.json: open /evaluation/candidates-clean/git-inspect/plugin.json: no such file or directory

concurrency-meter exit=1
tlaic-plugin: read plugin.json: open /evaluation/candidates-clean/concurrency-meter/plugin.json: no such file or directory

error-lens exit=1
tlaic-plugin: read plugin.json: open /evaluation/candidates-clean/error-lens/plugin.json: no such file or directory

control exit=0
valid tlaic.bocha-search@0.0.0+sha256.f42451d11490e0e11cab60ef06fe5a15e651feec793f97b90e51c1dcc59675ee
```

对照使用同提交的 `plugins/tool/bocha-search/package`，用于验证校验器及文件挂载正常，
不是本次新安装或调用了博查。API 验证后仍 healthy；没有重启 API、修改生产配置或数据库。

## 不能直接接入的原因

共同的第一处阻断是缺少本平台 `plugin.json`、合同 descriptor、请求/响应 schema 和
权限声明。DSH 的 `package.json` / `cordis.patch.yml` 不是本平台包格式。

即便人工补齐 manifest，也存在以下运行时接口差异，不能仅靠改文件名解决：

| 插件 | 从源码确认的宿主依赖 | 可考虑的接入方式（尚未实现、未验证） |
| --- | --- | --- |
| Git Inspect | `inject = ['tools', 'subprocess', 'systemPrompt']`；通过 `ctx.tools.register` 注册工具，使用 DSH 的调用上下文和子进程接口执行 Git | 独立 Node/DSH 宿主运行原插件，增加平台 `harness.tool.v1` HTTP 或 MCP Streamable HTTP 桥接；必须映射工作区、租户身份、取消和权限。也可移植到 Go，但移植版应单独标识，不能称为原包兼容。 |
| Concurrency Meter | 注入 `llm`；拦截 `llm/stream`，通过 Typert 提供快照，依赖 DSH Web 设置页扩展 | 需要将本平台真实模型调用事件映射到统计逻辑，并适配展示页。只启动 DSH sidecar 无法看到本平台的模型请求。 |
| Error Lens | 注入 `sessionProjections`；消费 DSH 会话事件和 LLM failure，依赖 DSH 会话 UI | 需要适配会话事件、错误结构、脱敏规则和展示组件。仅套 HTTP/MCP 外壳不会自动获得本平台会话数据。 |

依据分别是各固定提交的 `src/index.ts`，以及 Error Lens 的 `src/projection.ts` 和各插件
`package.json` 的 peerDependencies / dsh.client 声明。

## 与 Go 运行时编译的关系

生产 `platform.yaml` 未配置 `plugins.runtime_build_file`，当前运行时编译未启用。
API 容器中也未发现 Node 或 Go 可执行文件。

上一轮实现的能力用于符合本平台 ABI 和信封约定的 **Go** 插件：编译后通过本地进程管道
或受信任动态库调用。它没有包含 DSH npm bundle loader、JavaScript 引擎或 DSH Context
兼容层。启用 Go 构建、安装 Node 或增加 `.so` 开关，都不能独立解决上述接口差异。

若继续做兼容性试点，Git Inspect 是这三个样本中边界最清楚的候选：先在独立容器中
接通原插件与工具桥接，再在 KeeCo 中安装平台封装包，并用专用测试仓库验证
`git_status` / `git_log`。另外两个样本应作为事件与界面适配项目评估。

## 证据位置

生产主机：`/mnt/deploy/plugin-evaluations/20260916-dsh-Z3LFm9/`。

- `candidates-clean/`：固定提交源码快照（未执行）。
- `*.admission-final.log`、`results-final.tsv`：最终校验结果。
- `environment.txt`、`SHA256SUMS-final`：环境身份与制品摘要。
- `control-clean/package/`：同提交的正常插件对照。

CLI SHA-256：`ca5be8c46f96fb425365ac6a05d62d427620c7a3246baed11c9aa183bc9dd7be`。
证据目录不是插件安装目录，没有被生产加载器注册。
