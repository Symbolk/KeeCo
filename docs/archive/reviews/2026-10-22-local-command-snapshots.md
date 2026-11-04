# 本机项目命令的目录适配

## 问题与改动

日常本机项目命令把经过授权的源码快照写入个人数据目录，再将该目录绑定到 Docker。当前开发机的 Docker 仅共享工作区的专用运行目录，因此专用目录中的验收通过不能证明用户数据目录中的日常执行可用。没有通过移动用户数据或扩大 Docker 全局共享范围修复。

本机 `createLocalCodeSandbox` 现在把快照通过 Docker 标准输入传入容器内的 `/workspace` 临时文件系统。目录和文件采用有界记录传输，保留文件字节、执行权限及空目录；接收端要求完整结束标记后才启动请求中的 argv。取消、传输异常、超限、符号链接和越界路径不会退回宿主命令执行。工作目录按项目相对路径解析，参数不经拼接 shell 执行。

仍使用既有镜像 ID 固定、容器标签与清理路径。容器无宿主目录挂载，网络关闭，根文件系统只读，移除 capabilities，启用 no-new-privileges，以 UID/GID 1000 运行；保留进程、CPU 和 1 GiB 内存限制。工作区 tmpfs 为 512 MiB，允许执行构建产物并禁用 suid／设备；临时目录为 256 MiB。源码传输沿用 2000 文件、单文件 1 MiB、总计 32 MiB、10000 条目的现有快照限制。仍要求已安装 Docker 和包含 Node／timeout 的项目运行时镜像，随附 Dockerfile 满足该契约。

命令生成的文件仍只在执行快照中存在，不自动回写用户项目；源文件条件写入继续由原文件服务负责。持久执行记录、源版本判定、调用幂等及授权检查沿用原所有者。服务器需要同步回写的工作区仍采用原有绑定目录路径，本轮没有改写服务器同步语义。

## 验证

`KEECO_TEST_PROJECT_RUNTIME=1 vitest run tests/local-snapshot-sandbox.test.ts tests/local-project-folders.test.ts tests/coding-real-model-acceptance.test.ts` 的首轮最终 20 项通过，追加的接收端异常测试连同独立容器文件共 5 项再次通过。使用系统临时目录中的独立 SQLite、附件、cookie、密钥和临时仓库，不依赖 Docker 共享目录。验证中文路径、二进制字节、可执行脚本、空目录、原文件不变、无宿主路径／Docker socket、只读根目录、真实容器配置、超时、运行中取消、恢复清理、未完成／越界传输不执行，以及版本化编辑和执行结果记录。编译、工具类型检查和定向 lint 通过。

早期运行实际发现了 bootstrap 的转义错误与 tmpfs 默认不可执行，修正后重跑通过，未将早期失败计为验收成功。所有专用测试容器与临时目录已清理。当前实测平台为 macOS 与其 Linux Docker 引擎；没有声称 Windows 客户端或安装版验收通过。

企业 GLM-5.2 真实复跑通过：宿主与项目都在系统临时目录，本轮归档报告 `.local/coding-real-model-acceptance/glm-portable-snapshot-pass/report.json` 的 `passed=true`、`cleaned=true`、`goalStatus=complete`，10 项检查及 81 个独立边界检查全部通过。报告仍保留中途请求失败与重试，没有将这些调用记为成功。上一轮使用专用共享目录的通过记录保留在 `glm-shared-snapshot-pass/`，便于区分运行条件。

本轮还发现 `project.process.review` 的持久回执查询被当成新工作拦截；将它与其他证据读取统一归类，不替代工作执行或自动完成计划。修改后，原生／旧执行路径的 38 项回归及已完成计划下的回执读取用例通过。该分类修正在真实复跑启动后完成，因此其证据为随后定向测试，不冒充已进入该次真实模型运行。

日常 4310 进程工作目录核对为当前工作区，8080 返回 HTTP 200 和 `/@vite/client`，没有切换到发布快照。未在日常库创建验收数据。本轮只解决本机源码快照对宿主目录共享的依赖，不代表复杂仓库构建、包依赖安装、联网运行或整体 Coding 目标已经完成。

后续原生任务收尾与最终答复的真实复跑见 [任务收尾记录](2026-10-22-native-task-finalization.md)。
