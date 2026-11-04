# 本地启动超时排查（2026-11-04）

- 用户原话：本地服务无法启动，排查一下。
- 截图：`/var/folders/7_/zbsy7vr55r36w6nf9cc1k0ym0000gn/T/codex-clipboard-1ca7b463-55df-4cd0-8505-411a6be097df.png`，错误码 `backend_start_timeout`。
- 范围：恢复当前工作区的开发宿主，核验后端与 8080；不删除数据库、密钥库，不切换发布快照，不修改业务配置或调用模型。

## 证据与处理

- 排查时 Vite 5173、Nginx 8080 仍监听，4310 无监听；宿主状态为 failed。开发进程和桌面宿主工作目录均为当前 KeeCo 工作区。
- `~/.keeco-dev/logs/backend.log` 最后两次失败分别为 `sqlite_request_deadline` 和 `host_control_timeout`。前者触发 SQLite owner 关闭，后者发生在宿主控制请求；开发日志记录 `backend_start_timeout ECONNREFUSED`，后台重试耗尽后错误窗口留存。
- 历史日志可用磁盘空间约 9.8 GB；恢复时约 75.9 GB。磁盘压力与超时同时出现，但现有日志不足以证明磁盘是唯一根因，也未证明数据库或密钥损坏。
- 对已失败的桌面宿主发送 SIGTERM，由原有 `scripts/dev.ts` 自动重启。未修改源码、日常配置、数据库或密钥文件。

## 核验

- 2026-11-04 08:24（Asia/Shanghai）恢复；宿主状态 ready、lastError=null，后端 PID 8008，工作目录为当前工作区。
- 4310 与 8080 的 `/health/ready` 均返回 `ready=true,database=sqlite`；8080 首页 HTTP 200，源码包含 `/@vite/client` 和 `/app/main.tsx`。
- 现有 `scripts/acceptance/desktop-recovery.mjs` 在独立数据、附件、cookie 和钥匙串身份中成功启动当前宿主并加载界面。
- 该脚本后续“强制渲染进程崩溃后自动重载”步骤超时，整体退出码为 1，不能宣称完整恢复回归通过。临时数据与独立钥匙串已清理（cleaned/keychainCleaned=true）。结果：`.local/desktop-recovery/report.json`。

## 未完成边界

- 原始超时本次未再次复现，具体底层阻塞原因尚未确定；当前结论为服务已恢复，不代表根因已永久修复。
- 渲染进程崩溃自动恢复失败为额外发现，未在本次修改该路径；未验收安装包、模型调用或其他平台。
