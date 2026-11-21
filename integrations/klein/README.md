# Klein 2

Klein 把已授权网站的源码和业务任务编译为可安装的 KeeCo 插件。插件在用户选定的网站标签里执行任务图。缺少业务字段时，用户可在原表单补齐或保存，交还后继续。编译、页面适配和执行使用同一份 [MCPWorkflow 上游](https://github.com/TongmingLAIC/MCPWorkflow)。

## 在会话中制作和使用

1. 在关联源码的桌面会话选中 Klein，说明业务目标。比如「创建一条记录，缺少标题时让我在网页填写，保存后核对记录」。
2. Klein 用 `klein.inspect` 提取源码接口，逐项核对输入、依赖和官方回读接口。在已登录的目标标签用 `klein.observe` 读取页面结构，可同时采集指定同源 GET 接口的响应形状。
3. `klein.compile` 接收已审查的任务图、工具目录和证据。已有绑定提案时按上游证据规则重放校验，缺少提案时通过 KeeCo 当前会话的模型网关生成。成功返回 `compiledPluginId`、`artifactDigest`、节点列表和插件目录。构建报告将现场验收标记为待执行。
4. 请求安装后，`klein.install` 使用同一回执。若需绑定当前网站，传 `bindCurrentWebsite=true`，多个标签时指定 `resourceId`。在新会话选中已安装的业务插件，调用 `run_workflow`，传 `action=start` 和结构化输入。
5. 出现 `waiting_user` 后，在原标签接管、填写并按需保存，再交还。执行期间也可主动接管，任务图会在下一次安全提交前让出控制权。交还后插件用 `action=resume` 核对保存结果并处理剩余节点。任务中断且写入状态待核实时，先核对网站记录。

## 项目输入与分发

已有上游项目可将 `workflowDirectory` 指向当前授权项目内的目录。读取的文件为 `workflow.json`、`catalog.json`、`evidence/evidence.json` 和可选的 `evidence/proposal.json`。也可在会话工具参数中直接传入对应文档。上游仓库的 Docmost、Gitea 和 Plane 示例均使用此布局。[锁定提交](https://github.com/TongmingLAIC/MCPWorkflow/tree/6be276225febe482a996a973d06e0bf0dcaf1fe0/examples)

首次制作需要该私有仓库的 Git 读取权限、Node.js 24 和 npm 11。源码提取还需要 Python 3.11 或更高版本。Klein 按提交缓存工具链，校验工作区和编译、运行文件的摘要。分发时复制完整的插件目录，接收端用自己的账号安装、绑定网站并登录。[工具链锁](../../packages/plugins/src/modules/klein/compiler/upstream.lock.json)

## 验证

在 KeeCo 的开发目录运行以下用例。将环境变量指向锁定提交的干净 MCPWorkflow 检出。测试使用临时 SQLite、Cookie、本地网站和 Chromium，覆盖正式会话的观察、编译、安装、人工保存、交还和读回。

```sh
KLEIN_WORKFLOW_ROOT=/path/to/MCPWorkflow npm exec -- vitest run tests/klein-installation.test.ts
```

升级前的候选回执使用不同格式，需要按任务重新编译。安装身份、历史回执及用户数据按原宿主的持久化规则保留。[产物格式](../../docs/integration/klein-artifacts.md)
