# 桌面测试包构建与验收

用户已授权补齐打包、生成 EXE/DMG、隔离验收并发布 Gitee 测试 Release。

沿用 Electron 宿主 + 官方 Node 24 + personal-local/SQLite，不连接云端业务数据库，不打入开发配置、个人数据、设备凭据或密钥。不切换日常工作区或服务。

构建入口使用锁定的 npm 依赖和按平台固定 SHA-256 的 Node 官方压缩包。在 `.local/desktop-release` 中安装生产依赖、保留后端物理目录与技能资源、生成摘要清单，再交给现有 staging 校验器及 electron-builder。Windows 安装器不依赖符号链接，工作区模块使用指向随包物理模块的相对 ESM 转发入口，保持模块 URL、单例和工作线程定位。

测试版使用独立预发布版本号。macOS 首先生成 Apple Silicon DMG，再验证 Intel 包；Windows 生成 x64 NSIS EXE。按实际验收结果决定可上传资产，未通过不得标为通过。证书缺失时明确记录 ad-hoc/未签名及未公证；不冒充签名认证，不配置自动更新。

隔离验收使用临时 SQLite、附件、浏览器 user-data 与独立 cookie，验证随包 Node/SQLite、首次启动与账号、设置、持久化重启、安装内容和退出清理；macOS 从 DMG 安装副本运行，Windows 安装运行需要 Windows 测试宿主。安装指南、已知问题、SHA-256、构建与验收报告随 Release 保存。
