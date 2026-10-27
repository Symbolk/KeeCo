# KeeCo 0.0.16-beta 测试环境部署

部署完成：2026-10-27T13:28:57+08:00。运行提交 `8d1f53ed`，发布标识 `independent-execution-15ab74059e0f`。

## 内容

合并点击无响应修复与应用商店技能页面改动；来源、专项测试、既有失败和范围见[发布审查](../reviews/2026-10-27-click-catalog-release.md)。桌面 0.0.16-beta，Android versionCode 16，iOS 0.0.16/build 16。

服务器由固定提交源码构建 `keeco:test-0-0-16-beta-8d1f53ed`，源码归档 SHA-256 为 `108cbda8ae0c62a7b45c72a1388bfeeef2fc052d3ff965d84a58e37115875e64`。API/Worker 沿用同一 Compose 项目 `keeco-companion-test`，日常本地继续运行原工作区 SQLite。

## 验收

- 镜像 9446 项发布产物哈希通过。独立 PostgreSQL 全量迁移、账号 UUID v7 与认证、云端登录方式接口、API 就绪及实际 Session/Harness 的工具发现、项目搜索和任务完成通过。此处使用确定性模型协议模拟，无真实模型调用。
- 旧库副本升级和恢复演练通过，账号及业务实体 ID 保持。临时数据库、容器、网络及凭据清理。
- 切换前停止 API/Worker，完成数据库、附件、插件配置与项目工作区备份；迁移 `applied: []`，新 Worker 心跳晚于容器启动。
- 公网健康返回目标发布标识；首页 JS/CSS 哈希与镜像一致；未认证账号、会话、登录方式接口均返回 401。在线登录方式管理保留，只有本地宿主声明此能力不可用。
- 三种桌面包及两种移动包经服务器文件哈希与完整 HTTPS 校验；安装包 HEAD 和 Range 206 正常，缺失文件 404。完整文件 HTTPS 经服务器真实 TLS/Caddy 路由，客户端目录与外部页面另行验证。
- 下载页 1440/768/390px，无脚本异常、5xx 或横向溢出，三个桌面链接均指向 0.0.16-beta；实际安装的客户端通过 HTTPS 目录、CSP/CORS 检查。移动索引更新至本版。

## 恢复与边界

- 发布目录：`/mnt/user/zhoupeng/keeco-test/releases/test-0-0-16-beta-8d1f53ed`。
- 私有配置及备份：`/mnt/user/zhoupeng/keeco-test/shared/deployments/test-0-0-16-beta-8d1f53ed`。继续使用既有 companion-cloud-20261025 运行配置，未导出或重置密钥。
- 上一版 `test-0-0-15-beta-28ca9e8f` 镜像、环境与源码保留；回退沿原 Compose 项目同时切换 API/Worker。旧版公开下载保留，未部署生产或修改 Gitee Release。
- 全仓检查、6 项既有移动账号 VM 测试、iOS 导航测试尚未全通过。Windows/原生 Intel/手机真机和覆盖升级尚未完成；详见[安装说明](installers-0.0.16-beta.md)，不能把构建等同于安装验收。
- 本地证据 `.local/release-0.0.16-beta/`；服务器发布目录的 `validation/`、`upgrade-validation/` 保存隔离验收结果。
