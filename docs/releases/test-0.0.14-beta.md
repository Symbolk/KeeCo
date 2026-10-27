# KeeCo 0.0.14-beta 测试环境部署

部署完成时间：2026-10-27 12:19:28（北京时间）。[测试站](https://testplatform.tlaic.ac.cn)运行提交 `2c6b0b9cb4df83256ae8aade8dfa6febd7d8e012`，发布标识为 `independent-execution-cee0dfb0089d`。

## 部署内容

- API 与 Worker 使用 `keeco:test-0-0-14-beta-2c6b0b9c`，前端及文档在测试服务器由同一固定源码构建。
- 本版修复文件夹项目的上下文、目录发现和原文件资料接入；受信本地宿主读取文件夹，云端 Web 不因此获得本机文件访问权。功能说明和真实模型证据见[专项审查](../reviews/2026-10-27-folder-project-data.md)。
- 三种桌面安装包同步发布；Android/iOS 仍沿用 0.0.13-beta。桌面验收边界见[安装包记录](installers-0.0.14-beta.md)。
- 其他任务的未提交修改保留在日常工作区，没有纳入本次固定发布。

## 实际验收

- 服务器镜像内 9,440 项发布产物哈希校验通过，前后端及文档构建通过。
- 独立 PostgreSQL 完整迁移、API 就绪、账号注册和 UUID v7、认证后登录方式读取通过；真实 Session/Harness 完成工具发现、项目搜索和任务完成。云端此项使用确定性协议模型，不冒充真实供应商验收。
- 现有数据库的隔离副本升级和恢复演练通过，账号、会话、智能体、工作流、模型及技能等 ID 保持一致。测试容器、网络、数据库副本和临时凭据已清理。
- 本地真实连接 `sophnet/qwen3.7-max`，合成 PPTX 的目录发现、原文件接入和引用总结通过；相关 63 项不同用例复核后通过，初次超时记录保留。
- 切换前停止测试 API/Worker，备份数据库、附件、插件配置和项目工作区。迁移报告 `applied: []`；新版 API 就绪，Worker 心跳晚于新容器启动。
- 公网健康检查返回目标发布标识，首页引用的 JS/CSS 哈希与最终镜像一致；未认证账号、会话和登录方式接口均返回 401。
- 公网下载页在 1440/768/390 像素下检查通过，无页面脚本异常、5xx 或横向溢出；展开平台后，三个链接均指向 0.0.14-beta。安装后的客户端也通过真实 HTTPS 目录与 CSP/CORS 检查。
- 三种安装包和安装说明、验收记录、校验和完成服务器文件与 HTTPS 全文件哈希核对，EXE/DMG 下载头和 Range 206 正常，缺失文件返回 404；beta 下载目录已原子更新。全文件 HTTPS 检查从服务器经真实 TLS/Caddy 路由完成，客户端和公网页面另行检查了目录与链接。

## 恢复及边界

- 发布目录：`/mnt/user/zhoupeng/keeco-test/releases/test-0-0-14-beta-2c6b0b9c`。
- 私有切换备份与环境文件：`/mnt/user/zhoupeng/keeco-test/shared/deployments/test-0-0-14-beta-2c6b0b9c`；数据库归档、资源和配置备份不公开下载。
- 沿用 `shared/deployments/companion-cloud-20261025` 中既有 API/Worker 配置及密文推送密钥。上一版 `test-0-0-13-beta-11a57177` 镜像、发布目录及环境文件保留；需要回退时使用原 Compose 项目同时切换 API 和 Worker。
- 全仓检查、Windows 真机和原生 Intel 安装尚未全部通过；旧版桌面登录方式 404 未在本次专项修复中解决或重新验收。保留旧版公开下载，不把构建通过当作真机安装通过。
- 本地继续运行当前开发工作区及 SQLite；本次未部署生产环境或修改 Gitee Release。
- 本地证据：`.local/release-0.0.14-beta/`；服务器隔离验收：发布目录中的 `validation/` 和 `upgrade-validation/`。
