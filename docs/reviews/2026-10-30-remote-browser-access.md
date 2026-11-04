# 远程浏览器访问本机开发环境

## 用户要求与验收范围

用户先提供 `http://100.88.137.67:8080` 返回 `local_origin_required` 的浏览器截图，随后说明“我在另外一台机器上”“具体是哪里的问题，我要通过浏览器访问”，最终要求“处理一下”。截图为会话附件，无本地文件路径。

验收：这台 MacBook Pro 可直接通过浏览器访问当前工作区；8080 导向 HTTPS；本机入口保持可用；其他 NetBird 设备、伪造来源及跨站写请求不能进入本机权限；真实页面与会话引导在独立 SQLite、附件、Cookie 下验证。无模型调用。

不做：不切换到云数据库、发布快照或另一个工作区；不修改现有身份数据；不取消后端 local-default 边界；不建设通用云端远程控制或多用户产品。

## 已确认事实

- 日常服务为桌面宿主管理的 personal-local SQLite，API 4310、Vite 5173 均运行当前工作区。
- Nginx 同一 server 同时监听 loopback 与 NetBird 地址，直接转发远程 Host / X-Forwarded-For，因此后端正确拒绝远程请求。
- Nginx 日志中截图对应来源为 `100.88.30.177`；NetBird 只读状态确认其为已连接的 `macbookpro.netbird.selfhosted`，有当前 WireGuard 握手。
- 已有 HTTPS 8443 证书覆盖 `100.88.137.67`，有效至 2036 年；证书为本地开发自签证书。

## 实施方案与权限边界

在本机 Nginx 为该 MacBook Pro 配置专用开发浏览器入口。授权绑定 NetBird 设备地址 `100.88.30.177`，由 NetBird 的设备密钥认证和加密通道提供设备身份，Nginx 使用实际 socket 来源匹配，不信任客户端转发头。该设备上的浏览器取得这台开发宿主的本机所有者权限；这不是独立账号或云端身份。

入口先验证设备和外部 Host / Origin / Fetch Metadata，再通过 loopback 代理到当前 4310，清理客户端提供的转发与宿主信任头。后端现有来源、会话、资源及执行授权继续执行。原始远端 IP 留在 Nginx 访问日志中。远程写请求和 WebSocket 必须带准确 Origin。其他 NetBird 设备不自动授权。

## 进度

- [x] 根因、当前进程、NetBird 对端及证书核查。
- [x] 准备并验证独立 Nginx 配置。
- [x] 隔离实际后端与浏览器验证；来源与未授权设备拒绝测试。
- [x] 备份、部署并重新加载 Nginx，核验日常只读 API 与当前工作区。
- [x] 记录剩余限制；远端用户实际刷新待确认，不计为已验证。

## 完成与验证（2026-10-30，Asia/Shanghai）

16:46 已重载 Nginx。只修改本机 Nginx 配置与本记录，没有修改应用源码、身份、数据库、日常模型配置或其他智能体的工作。

生效文件：

- /opt/homebrew/etc/nginx/nginx.conf.keeco：本机入口，包含独立远端入口。
- /opt/homebrew/etc/nginx/keeco-remote-browser.conf：NetBird 监听、准确来源映射与代理。
- /opt/homebrew/etc/nginx/keeco-remote-browser-guard.conf：设备、Origin、方法、Fetch Metadata 与 WebSocket 检查。
- 原配置备份：/opt/homebrew/etc/nginx/nginx.conf.keeco.before-remote-browser-20261030。

实际验证结果：

- Nginx 候选配置及生效配置均通过 nginx -t，主进程成功重载。
- http://127.0.0.1:8080/ 仍返回当前 Vite 页面，/api/public/v1/auth-mode 返回 200。
- API PID 98073 工作目录仍为当前 KeeCo；Vite PID 75523 工作目录仍为其 src/client。
- tests/local-default-boundary.test.ts：8/8 通过，后端来源校验没有修改。
- 独立 SQLite、附件、cookie、端口及 Nginx 进程完成真实浏览器验证，最终 passed=true、cleaned=true；无模型调用，无模拟模型。
- 直接使用生产对端白名单验证：未授权 socket 来源被拒绝，即使伪造 X-Forwarded-For / X-Real-IP 为获准设备也不能通过。
- 隔离副本只将受信对端替换为测试 loopback：验证 HTTP→HTTPS、错误 Host/Origin、跨站 fetch、无 Origin 写入及 WebSocket 拒绝。
- 真实隔离后端会话引导和 me API 成功；Cookie 为 Secure、HttpOnly、SameSite=Strict。全新浏览器无预置 Cookie 也自动建立会话并显示共享应用。
- Vite WebSocket 实际收到 connected 帧；pageErrors、requestFailures、websocketErrors 均为空。
- 一次补充测试在 Nginx 重载时复用了已关闭的测试 HTTP socket，失败于 socket hang up；测试探针改为独立连接后上述全部验证通过，未改变生产策略。
- npm run check 在已有工作区 ESLint 阶段失败：219 errors、5 warnings，涉及既有验收脚本浏览器全局变量及其他未修改文件；后续全量类型、测试及构建未执行，不宣称全量检查通过。

## 剩余范围与维护

- 远端 MacBook Pro SSH 22 端口拒绝连接；本机访问自己的 NetBird 地址超时（修改前也如此）。所以没有宣称已在远端浏览器实际验收。服务端尚未观察到部署后的远端新请求，需用户刷新 https://100.88.137.67:8443；8080 会跳转到该地址。
- 使用现有本地自签开发证书。隔离浏览器测试忽略证书信任检查，不能证明远端系统已信任证书；首次使用须在该设备信任正确的开发证书。没有新增密钥或复制私钥。
- 隔离首页显示“执行状态读取失败”和未配置默认模型；本次仅验证访问、会话引导和热更新，未将全部业务能力或模型行为标记为通过。
- 获准的是该 NetBird 设备上的浏览器，权限等同开发宿主本机所有者，不是个人多账号 Web 服务；不应向不受信任的设备复用这一入口。NetBird 对端重新分配地址、设备转让或撤销时须同步移除白名单。
- 此配置是当前机器的开发入口配置。scripts/configure-local-nginx.sh 重新生成会覆盖本次本机配置；再次运行前应保留并重新合并这两份远端配置及主配置 include，不能退回全网段放行。原始模板和业务源代码未改。
- 回滚：以备份恢复 nginx.conf.keeco，执行 nginx -t 后 nginx -s reload；两个远端 include 文件不再被引用。未删除备份。

证据目录：docs/reviews/evidence/2026-10-30-remote-browser/。可重复验证脚本保留在 .local/remote-browser-access/verify.mjs，只有独立测试目录产生和清理业务写入。
