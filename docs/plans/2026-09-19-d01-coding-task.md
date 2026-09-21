# D01 编码任务：干净容器交付

上一批 WS 已由 Codex 复核并通过完整门禁，不再修改。请实际实现本任务，不停在计划。先读 AGENTS、README、architecture、2026-09-19-migration-dispatch 和 P20。你仅可改 deploy/Dockerfile、.dockerignore、专用 scripts/check-container*.mjs、tests/container*.test.ts、docs/verification/P20.md。Claude 正改执行链，Cursor 正改契约/守卫，不碰他们的文件。不改根 manifests/锁文件/tsconfig、前端、compose、真实配置或历史迁移。仓库无 HEAD，不 reset/clean/commit，不全仓格式化。

当前 Dockerfile 在 npm ci 前只复制四个 packages manifest，遗漏大量 workspace。修复干净上下文安装，覆盖所有 workspace/vendor、锁定依赖、现有客户端及 Node 后端构建，以非 root 单端口运行。考虑生产依赖 prune、workspace symlink 在最终镜像可解析、运行期资产/迁移和初始化顺序。不要逐包硬编码一个下次又遗漏的清单。不要复制 local.yaml、.env、密钥、数据库/上传数据、node_modules。使用已有官方 Node 镜像，不加 Go。

检查 Docker 可用性。可用时独立临时 tag 干净 build，并用不含生产配置的方式验证启动/健康或诚实 fail-closed；不运行 compose、不接共享 PG，不 prune/delete 用户镜像/容器。不可用则准确登记未运行与可复现命令。可增加临时 fixture 检查覆盖新增 workspace、缺失 manifest、敏感上下文排除和最终 symlink；不能将静态检查等同镜像实机验收。脚本无需接根 scripts，报告直接命令。

Node24 路径 /Users/zhpeng/.nvm/versions/node/v24.18.0/bin。只跑明确内存/临时测试，不跑默认全量 Vitest/npm check/共享 PG，不读真实密钥。完成 P20 报告：文件清单、命令/结果、残留和集成人步骤。不声称 P20 整项完成。

## 已解除的环境问题（Codex 02:15 复核）

默认 `desktop-linux` context 的 socket 不存在，但 `colima-super-entry` profile 已运行，`docker --context colima-super-entry version --format '{{.Server.Version}}'` 返回 **29.5.2**。后续命令显式带该 context；不要改变全局 context，不启停现有 VM/容器，也不操作已有数据卷。可用独占名称/label 的测试镜像和容器，只清理本任务创建的测试资源。

先审查构建上下文排除/白名单再 build，不能把真实 config 或本地卷发送给 daemon。业务代码其他任务仍在写入，若全量 TS 构建被在途改动阻塞，保留精确失败证据交集成人，自己继续完成 D01 目录内的检查/测试，不越界修业务源码。
