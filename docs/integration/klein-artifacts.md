# Klein 任务图插件产物

Klein 2 通过上游 `compiler/build-runtime.mjs` 构建 `mcp.runtime/2` 任务图。可分发目录包含以下文件。

| 文件                                            | 用途                                                         |
| ----------------------------------------------- | ------------------------------------------------------------ |
| `keeco.yaml`、`contracts/operations.json`       | KeeCo v1alpha1 插件与 Skill 声明、浏览器权限和工作流操作输入 |
| `package.json`、`cordis.patch.yml`、`index.mjs` | KeeCo 插件发行身份、Cordis 装配和安装入口                    |
| `contracts/bundle.json`                         | 内容摘要、任务图、所用工具及页面绑定                         |
| `contracts/build.json`                          | 上游编译器摘要、构建版本、节点列表与现场验收状态             |
| `runtime/`                                      | 锁定的通用图执行器、状态库、浏览器驱动与 KeeCo 会话适配器    |
| `skills/use-compiled-plugin/SKILL.md`           | 运行、接管和交还指引                                         |
| `provenance.json`                               | 上游提交、任务图修订和生成插件身份                           |

制作端校验原始提案、证据哈希、各节点的页面及读回绑定，再对可安装文件计算 `artifactDigest`。安装时核对该摘要、宿主提供的模板、锁定的可执行文件以及任务图与构建报告的一致性。运行端再次检查包内代码和上游图契约。首次现场运行才能验证具体网站、账号和部署版本的业务结果。

新包由工具链锁中当前的上游提交构建。已有包依据 `provenance.json` 中的提交匹配该版本的编译器、运行时和 KeeCo 适配文件摘要。工具链锁保留已支持旧版本的完整摘要，宿主据此校验已安装的包和已有编译回执。

生成的宿主实体使用 KeeCo 分配的 UUID v7；上游工作流 ID、节点 ID 和图修订用作业务引用。每次工作流运行另有宿主分配的执行 ID 和独立的 Runtime 证据目录。安装版本使用原项目及回执完成授权，转交插件文件不会转交浏览器登录态。适配时只选取可以分发的任务定义和页面绑定，登录凭据与个人业务参数留在接收端。[工具链来源](../../packages/plugins/src/modules/klein/compiler/upstream.lock.json)
