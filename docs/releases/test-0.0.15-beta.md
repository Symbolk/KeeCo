# KeeCo 0.0.15-beta 测试环境部署

部署完成：2026-10-27 13:03:55 北京时间。运行提交 `28ca9e8f944bd125e9526094c4f8d78248f77d71`，发布标识 `independent-execution-93892cb3972b`。

## 内容与部署

整合自动化审批、连接模型创建器、移动审批传输、计划展示及 Android 图标，继承文件夹项目修复。具体范围、测试与既有失败见[专项审查](../reviews/2026-10-27-remaining-release.md)。构建期间新增的点击无响应任务未纳入。

测试服务器从固定提交归档构建前后端、文档及镜像 `keeco:test-0-0-15-beta-28ca9e8f`；源码归档 SHA-256 为 `25502cb8c6a56476df7f7cfb86536027651b6f06a46ffe1c971c4f90adb074a2`。API/Worker 同时切换，Compose 项目保持 `keeco-companion-test`。未部署生产或操作 Gitee Release。

## 验收

- 镜像 9444 项发布产物哈希通过，固定源码 server/client 构建通过。
- 独立 PostgreSQL 全量迁移、账号注册 UUID v7、认证后登录方式、API 就绪和实际 Session/Harness 工具发现/项目搜索/任务完成通过；这里使用确定性协议模型，真实模型自动化证据单独记录。
- 旧数据的隔离副本升级和恢复演练通过；账号、会话及各业务实体 ID 保持，临时容器、网络、数据库和凭据已清理。
- 切换前停止 API/Worker 并备份数据库、附件、插件配置及项目工作区；迁移 `applied: []`。新版 API ready，Worker 心跳晚于容器启动。
- 公网健康返回目标发布标识，JS/CSS 与镜像一致；未认证账号、会话、登录方式接口均返回 401。
- 三种桌面包与两种移动包公开说明、验收记录、校验和随版本发布。服务器与真实 HTTPS 全文件哈希一致，安装包 HEAD/Range 206 正常，缺失文件 404；beta 目录及移动索引更新。全文件 HTTPS 从服务器走真实 TLS/Caddy，客户端与公网页面另验目录链接。
- 下载页 1440/768/390 像素，无脚本异常、5xx 或横向溢出；桌面三链接指向 0.0.15-beta。实际安装后的客户端通过真实目录与 CSP/CORS 检查。

## 安装与恢复边界

[安装包说明](installers-0.0.15-beta.md)记录实际平台验收。Windows 真机、原生 Intel、手机真机和覆盖升级未完成；iOS 导航键盘用例仍失败，全仓检查并非全绿。保留旧版公开下载及私有备份。

- 新发布目录：`/mnt/user/zhoupeng/keeco-test/releases/test-0-0-15-beta-28ca9e8f`。
- 私有环境及备份：`/mnt/user/zhoupeng/keeco-test/shared/deployments/test-0-0-15-beta-28ca9e8f`。
- 配置继续引用既有 `shared/deployments/companion-cloud-20261025`，不导出凭据。
- 上一版 `test-0-0-14-beta-2c6b0b9c` 的镜像、源码、环境和公开下载保留，可沿原 Compose 项目回退 API/Worker。
- 本地继续使用原开发工作区和 SQLite，未切换到发布副本。
- 本地证据 `.local/release-0.0.15-beta/`，服务器验证位于发布目录 `validation/`、`upgrade-validation/`。
