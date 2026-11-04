# 项目与远端会话加载失败

- 用户原话：“直接产生两个重试，这是不被允许的”；澄清：“先修复两处加载失败”。
- 截图：`/var/folders/7_/zbsy7vr55r36w6nf9cc1k0ym0000gn/T/codex-clipboard-05e2aa56-1566-4e6c-96b0-16222b76e46c.png`。
- 验收：查明并修复项目目录与远端会话目录的实际失败；正常入口读取成功；故障仍准确反馈，保留数据、身份、授权边界。隔离环境回归，不调用模型。
- 不做：合并或隐藏错误／重试入口，不重构侧栏、不改业务数据归属、不覆盖并行工作。

## 进度

- 项目根因：原安装的准备操作在 2026-11-02 00:49 UTC 持久失败，错误为 `app_store_host_unavailable`。共享内置宿主仅恢复 ready 状态的旧实例，不恢复 failed 状态；侧栏重试只重读目录，无法改变该状态。
- 已修改 `packages/plugins/src/composition/app-store-agenda-host.ts`：后台对仍为 enabled、当前设备／当前应用、原操作因 host unavailable 失败的准备，在真实 probe 恢复后重试一次。保留原 plan、版本、安装 ID、controlRevision；仍经过原来源验证及安装事务检查。其他错误、停用和撤销不恢复；同一宿主生命周期每个操作最多自动重试一次。
- 日常宿主由 `scripts/dev.ts` 热更新后，原项目安装变为 ready/succeeded；实际 KeeCo 页面出现原“日程”项目，新建项目按钮可用，无项目错误。没有直接写日常数据库。

## 验证

- 新增 `tests/app-store-builtin-transient-recovery.test.ts`：先验证恢复用例确实失败，再修复。5 项覆盖临时失败恢复、旧版本绑定保留、停用、撤销、来源失败及持续失败的自动重试上限。
- `app-store-builtin-transient-recovery`（最初4项）、`app-store-projects-default.local`、`app-store-agenda-native` 共16项通过；追加持续失败用例后，与 `peer-session-application.local`、`peer-lan` 共26项通过。远端检查使用真实本机TLS、隔离SQLite，包含重启、地址变化后的证书校验与发现、授权拒绝和撤销，没有模型调用。
- `npm run build:server` 最终通过；首次遇到并行修改中的 registry 类型错误，后续工作区已修正并重新构建成功。本次两份 TS 文件定向 ESLint 通过。
- `npm run check` 停在其他文件 `tests/mobile-device-execution-media.test.ts:44,48` 的两处 `no-empty`；未宣称全量检查通过，未修改该文件。
- 隔离真实宿主入口 `.local/sidebar-loading-browser.ts`：准备失败后重启自动恢复，实际项目接口返回200，原项目和安装ID保留，未配对设备目录200/空数组。独立 SQLite、附件、cookie、随机密钥；退出后临时数据目录已删除。报告：`.local/sidebar-loading-evidence/report.json`，passed/cleaned/isolated=true，modelCalls=0。
- 浏览器桌面与390px、键盘展开导航已检查，项目可见，无项目/远端加载错误（隔离环境无配对）；截图 `.local/sidebar-loading-evidence/{desktop,mobile}.png`。浏览器控制台有两条 “Could not establish connection. Receiving end does not exist.”，来源未确定，不将其写作零错误。
- 日常进程工作目录仍为当前工作区；8080 返回200、页面为 Vite 当前源码。并行开发触发重启时短暂观察到502，随后恢复。

## 远端未完成项

- 用户确认对端已开启且在同一网络，不能将其认定为离线。
- 本机 en0 为192.168.31.249，受信TLS监听59465正常；原配对对端为192.168.31.218:58996，实际TCP超时，系统ping报告 Host is down；经产品mDNS驱动扫描无候选设备。原调用最终审计为 `peer_relay_unavailable`，没有可用的后备连接。
- 尚未找到对端当前地址，未修改配对记录、证书或授权，也未隐藏错误。已询问用户对端“我的设备 → 本机连接设置”的当前地址/端口及系统类型；需此信息继续区分地址变化、对端监听及网络发现问题。本次不能宣称两处均已修复。

## 用户改为移除失效配对（2026-11-03）

- 用户针对对端信息询问回复“删掉吧”，授权移除这条失效“我的电脑”配对，停止继续诊断对端连接。
- 已通过实际客户端“我的设备 → 我的电脑 → 更多操作 → 断开设备 → 确认撤销”执行原生撤销流程，没有直接删除数据库记录。
- UI 确认本机访问已撤销；对端不可达，保留“撤销待送达／对方尚未确认收到”状态及重试断开入口。未宣称已送达或永久清除审计。
- 返回会话首页后，远端设备分组和远端会话错误入口已消失；原项目、历史会话和输入草稿仍在。
