# D01 中途审查

继续原任务和原文件所有权，交付前检查以下边界。不要中断其他编码任务或修改其文件。

1. 当前 `.dockerignore` 只排除 `config/local*.yaml`、根 `.env*` 和少数密钥后缀，尚不能支撑“真实配置和本地数据不会进入上下文”的承诺。YAML 配置可以来自自定义路径，嵌套 `.env`、`.yml`、测试产物和上传目录也可能漏入。优先采用构建上下文白名单，覆盖实际构建所需源码、全部 workspace 清单、vendor、公开部署模板；不要读真实配置来识别秘密。在独立临时 fixture 中放置 marker，验证自定义配置、嵌套 env、本地数据被排除。构建前完成此检查。
2. 最终镜像复制根 node_modules，但缺少 `src/client/package.json` 时可能残留指向不存在客户端 workspace 的 symlink。请验证实际 prune 后的 symlink 和所有运行时 workspace 依赖，而非只检查 Dockerfile 字面含 packages/apps。
3. `COPY --parents` 的支持依赖实际 Dockerfile frontend 版本；不能只凭 BuildKit 存在就宣称支持。使用当前明确 context 做真实解析/构建验证。其他任务仍在写入 TS；如遇其编译错误，保留精确失败，勿越界修复或报告镜像验收成功。

Codex 已验证 `docker --context colima-super-entry` 可连接。独占测试资源，不修改全局 context，不触碰已有容器/卷。以上是架构审查意见，具体实现由 ZCode 完成。
