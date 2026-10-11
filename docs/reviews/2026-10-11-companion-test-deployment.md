# 交心更新：测试环境部署

- 入口：https://testplatform.tlaic.ac.cn
- 镜像：`keeco:companion-20261011-v1`
- 发布标识：`independent-execution-9d7d8330cf54`
- 源码快照：`/mnt/user/zhoupeng/keeco-test/releases/companion-20261011-v1`，包含当时工作区未提交改动，不对应独立 Git 提交。
- 备份：`/var/tmp/keeco-companion-20261011-v1-backup`，保留旧部署配置、镜像身份、数据库归档及附件。数据库归档通过列表和完整解码检查，未进行恢复演练。

工作区服务端及客户端完整构建通过。依赖、锁文件、vendor、全部迁移与项目沙箱构建输入均与前一镜像一致，因此复用其 Linux 依赖，替换当前构建产物；无需迁移数据库或停止本地开发服务。镜像内全部 4538 个产物摘要和 Runtime 模块导入检查通过。

切换前远端执行 authority 无活动任务。新容器健康，公网 readiness 返回上述发布标识；SPA 入口及 SessionPage 的 JS/CSS 摘要与发布清单一致。匿名账号和交心 API 均返回 401。未向日常共享数据库写验收实体。

本地 8080 仍正常，继续运行当前工作区的 Vite/API；未切换为发布快照。真实模型和隔离数据库的业务验收见 [交心真实模型验收](2026-10-11-companion-real-model.md)，本次上线检查为只读部署核验，没有在共享数据上重跑合成对话。
