# KeeCo 0.0.14-beta 测试安装包

发布日期：2026-10-27。运行代码：2c6b0b9cb4df83256ae8aade8dfa6febd7d8e012。

## 更新内容

- 修复文件夹项目会话缺少项目上下文，无法发现已有文件的问题。
- 资料分析支持按项目相对路径读取 PPTX、PDF、DOCX、XLSX；无需再次上传为聊天附件。
- 保留文件访问授权、项目隔离、文件版本与解析完整性校验。云端 Web 不因此获得用户电脑文件访问权。

## 安装

提供完整 Windows x64 EXE、macOS Apple 芯片和 Intel DMG。核对 SHA256SUMS.txt 后退出 KeeCo；Windows 运行安装向导，macOS 将 KeeCo.app 拷贝到应用程序目录。保留个人数据及系统钥匙串。

macOS 为 ad-hoc 签名、未公证；Windows 无发行签名。本轮采用完整包手动更新，不宣称原生自动更新已验收。

## 实际验收及限制

真实连接 sophnet/qwen3.7-max，使用独立 SQLite、独立附件和合成的 5 页 PPTX，以“首开的PPT主要内容有哪些”提问，模型自行列举目录、定位子目录文件、接入并引用正文完成总结。固定发布源码测试通过，临时数据已清理；没有读取用户截图中的原始 PPT。

Apple 芯片和 Rosetta 下的 Intel 包完成隔离安装、启动、默认账号、系统钥匙串、设置持久化、退出与重启。Windows 完成 EXE 和内部压缩载荷完整性及包内文件核对；Windows 和原生 Intel 真机安装仍待验收。三种包各核对 1,184 个前端文件、1,927 个后端文件和 28 个宿主文件，宿主 ASAR 一致。

本次相关 63 项用例在复核后通过；初次并行构建期间出现一项会话等待超时，原始结果和复核均保留。全仓检查没有全部通过，旧版桌面登录方式接口 404 未在本次专项修复中解决或重新验收；详见 ACCEPTANCE.json 和仓库审查记录。

本轮同时更新测试云端服务和三种桌面安装包，移动包仍沿用 0.0.13-beta。保留旧版公开下载，以便尚未完成真机验收的平台恢复。本次未更新生产环境或 Gitee Release。

## 下载

- [客户端下载](https://testplatform.tlaic.ac.cn/download)
- [校验和](https://testplatform.tlaic.ac.cn/downloads/desktop/v0.0.14-beta/SHA256SUMS.txt)
- [验收记录](https://testplatform.tlaic.ac.cn/downloads/desktop/v0.0.14-beta/ACCEPTANCE.json)

## 发布后核验

- 三个完整安装包及四个公开说明／校验文件的服务器 SHA-256 与 HTTPS 全文件哈希一致；EXE/DMG 下载头与 Range 206 正常，缺失文件返回 404。全文件 HTTPS 检查从服务器经真实 TLS/Caddy 路由完成。
- beta 目录已更新；公网下载页在 1440/768/390 像素下展开平台后均显示三个新版链接，无页面脚本异常、5xx 或横向溢出。
- 实际安装的 Apple 芯片版客户端读取真实 HTTPS 下载目录通过，三个链接指向 0.0.14-beta，无相关 CSP/CORS 拦截；这不代表原生自动安装升级通过。临时用户数据和验收钥匙串已清理。
- 测试云端 API 与 Worker 同步运行固定代码，部署和恢复记录见[测试环境记录](test-0.0.14-beta.md)。
