# 数字分身云端执行：实施与验收记录

2026-10-25 已部署公共测试云 https://testplatform.tlaic.ac.cn 。健康接口报告 `independent-execution-ae01a3e1f1e5`，API 与独立 Worker 使用镜像 `keeco:companion-cloud-ae01a3e1f1e5`，镜像 ID 为 `sha256:eb4fd2635b622641a83969b0b27a61b10c0ef3106a846b6ea8084203052507bc`。本记录区分代码、隔离业务验收和公共部署事实，不代表生产环境发布。

## 已交付的链路

云端设置保存接收授权，已认证设备只能迁入同一权威账号的指定目标。迁移保留目标 UUID、剩余预算、原截止时间与必要文本上下文，重新校验云端模型及授权。云端预备成功后，本地以真实 SQLite CAS 事务封存目标并保存待确认记录；云端幂等激活。激活回复丢失后自动重试，同一目标不会重复创建，本地旧目标不能继续推进。

云端 API 不领取指定给常驻 Worker 的分身目标。Worker 使用稳定独立 authority，五秒扫描一次，迁移前要求近期执行心跳；容器退出按 `unless-stopped` 恢复。运行中崩溃后使用持久执行账本恢复，目标不会依赖用户电脑或 API 的定时器。

浏览器通知超时根因已复现：PushManager 在旧的 20 秒超时后才完成订阅，重试又删除晚到订阅，导致反复注册。现改为 60 秒等待，同账号、同 VAPID 公钥的重试复用晚到订阅；切换账号或密钥仍重新登记，服务端校验提交账号与当前认证一致。待登记记录不存订阅秘密。公共云 VAPID 私钥以 AES-256-GCM 密文保存，主密钥继续由既有系统凭据服务提供。

## 验收证据

- 真实 SQLite 源端与独立 PostgreSQL 云端联合验证：Worker 离线、排队输入、源设置并发变化均在封存前拒绝；历史 context 不误阻塞；激活时云端设置变化重新校验；丢失激活回复后可恢复且不重复。
- 在服务器上使用最终发布镜像、独立容器与数据库运行同一业务验收：关闭源端 SQLite 和 API 后 Worker 连续推进；模型响应中 SIGKILL 后重启恢复，最终两次成功执行、恰好两个目标输入。模型响应由受控 fixture 提供，不能据此声称真实外部模型或所有工具已验收。日志：服务器 `/tmp/keeco-publish-image-execution.log`。
- 真实 Chrome、真实推送提供方完成订阅、刷新恢复、390px 键盘停用及重新启用；关闭应用页面后 Service Worker 收到推送，`showNotification` 成功且通知可查询。未伪造 PushManager 或推送提供方。报告：`.local/companion-cloud-settings/report.json`，`passed: true`、`controlled: false`、`cleaned: true`。这证明浏览器系统通知链路，不代表所有移动设备或人工观察系统横幅。
- 服务端构建、客户端类型检查、改动文件 lint、目标迁移/通知/设置针对性测试通过。全仓 tools 类型检查仍有既有无关错误，不能宣称全仓全部检查通过。
- 公网健康、设置页面、实际 JS 资源、通知 Service Worker 和既有桌面下载目录均返回 200。设置页面需要正常浏览器的 `Accept: text/html`。API/Worker/edge 无异常重启，Worker 心跳在五秒左右更新。
- 日常本地 8080 健康与 Vite 页面正常；4310 进程工作目录仍是当前 KeeCo 工作区，`scripts/dev.ts` 持续运行。

验收使用隔离数据库、附件及浏览器 profile，均已清理；公开业务库未写入测试目标或 fixture。关机条件通过关闭源端与 API 验证，没有实际关闭用户电脑电源。

## 公共部署与恢复

服务器 `tlaic-dev`，Compose 项目 `keeco-companion-test`，运行目录：

`/mnt/user/zhoupeng/keeco-test/releases/companion-cloud-ae01a3e1f1e5/deploy/test`

私有部署与备份目录（0700）：

`/mnt/user/zhoupeng/keeco-test/shared/deployments/companion-cloud-20261025`

其中 `compose.env`、`config-next.yaml`、`worker-next.yaml`、密文推送密钥和部署记录由服务器保管，不导出秘密。`preflight.dump` 已完整恢复到独立数据库并验证新迁移；临时恢复数据库已删除。切换前停止旧 API 后另存 `final.dump`，同时保留附件及插件配置备份。当前数据库迁移已完成。

旧 `keeco-test-api-1`、`keeco-test-edge-1` 容器停止并设为 `restart=no`，旧镜像、配置和备份保留。回滚前必须停止新 API、Worker 和 edge，核验数据库兼容性；不得直接让旧二进制写入不兼容 schema，也不得未经数据评估覆盖上线后的业务写入。具体运行命令见 `deploy/test/README.md`。原下载产物未删除。

## 明确的适用边界

- 用户应先在云端配置分身模型、持续运行及接收授权，再将本地与云端认领为同一账号，在目标处选择迁至云端。只有显示“已迁至云端”才完成关机准备；“本地已停止，等待云端确认”仍须保持本机在线完成提交。
- 当前迁移接受无本地附件、无额外执行资源选择的文本持续目标；缺少依赖、未结算调用、剩余预算或时限不足会拒绝，不静默丢弃依赖。暂停目标迁入后仍暂停。
- 没有静默合并本地与云端不同账号，没有上传用户全部历史目标，也没有把未完成迁移的目标伪装为断电后可恢复。设备连接本身不证明账号归属。
- 公共数据中两个旧插件仍不可恢复：`text-tools` 的固定内容摘要与磁盘字节不符，即使排除 macOS 附加文件也不匹配；`keeco-office` 缺少有效配置。未替换固定摘要、伪造批准或停用用户插件来隐藏告警。Worker 原生分身路径独立验收通过；依赖这两个插件的任务不在可用性承诺内。
