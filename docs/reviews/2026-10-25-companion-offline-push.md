# 数字分身常驻执行与 Web Push

## 已交付代码

- 云端独立 CLI Worker 继续消费共享账本中的数字分身目标，不依赖 API 进程存活；沿用现有 Session、授权、预算与执行租约。新增 Compose Worker 叠加配置，不另建任务引擎。
- Web Push 的加密订阅、持久队列、并发领取、失联租约恢复、最多五次有界重试和失效订阅清理。API 与 Worker 共用实现，投递与目标执行的故障分开处理。
- 订阅绑定权威账号和当前登录会话。登录撤销、密码版本变化、设备禁用、账号停用、资源读取权限和分身通知设置均参与服务端校验。只允许已知浏览器推送服务地址；VAPID 私钥从受控文件加载，验证权限与公私钥匹配。
- 数字分身设置提供当前浏览器的启用、停用、加载失败重试、订阅失败反馈及密钥轮换恢复。权限申请由用户点击触发；网络超时不会显示保存成功。已保存订阅可重新打开恢复，账号变化重建相应设置组件。
- 通知 Service Worker 不缓存业务页面、凭据或任务内容；仅显示通用提醒，点击回到已授权会话。前端只消费后端分配的实体 ID。

## 验收事实

| 项目                                         | 实际结果                                                                                                                         |
| -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| 当前工作区完整服务端构建                     | 通过，`npm run build:server`                                                                                                     |
| 通知投递、撤销、传输、Worker、常驻重启等专项 | 8 文件、23 个测试通过，全部使用临时资源                                                                                          |
| 前端订阅与数字分身设置                       | 2 文件、11 个测试通过；前端类型检查通过                                                                                          |
| 新增模块及验收脚本 ESLint                    | 通过                                                                                                                             |
| 独立 CLI 常驻及强制重启                      | API 关闭后执行首轮，SIGKILL 后由同一稳定权威重启并执行下一轮；输入总数为两条，无重复                                             |
| 已配置云主机的隔离验证                       | tlaic-dev 上独立网络、PostgreSQL 容器与受控模型通过上述常驻及重启验证；容器、网络、上传文件均已清理，公共健康检查仍为 ready      |
| Chrome 设置及通知 Service Worker             | 最终受控验证通过：真实认证 API、重新打开恢复、390px 键盘停用/启用、关闭应用页后读取到通用通知；`passed=true, cleaned=true`       |
| 真实提供方订阅                               | 未通过：临时 Chrome profile 已获通知权限，但 PushManager 网络请求超时，服务端没有保存订阅；`passed=false, cleaned=true`          |
| 日常工作区                                   | 原 `scripts/dev.ts` 及 Vite 仍在 KeeCo 工作区运行；8080 页面含工作区 Vite 入口，健康接口为 200。未切换数据库、日常配置或发布快照 |

云主机验证使用现有镜像的运行依赖和本次编译结果，并补入缺失依赖闭包。这是隔离研发验收，公共 API 和正式 Worker 尚未发布。测试模型不代表真实云模型业务验收。

仓库级 `tsconfig.tools.json` 仍有其他模块的类型错误；不将专项通过描述为全库所有检查通过。本轮服务端构建已通过，之前驻留记录中的资源移交类型阻断属于历史检查结果。

浏览器验收中还观察到：自带 Chromium 的页面权限查询与通知权限不一致，Service Worker 返回 `denied`；Chrome 的部分尝试虽有权限也未读取到通知。最终 Chrome 受控测试读到了真实 Service Worker 的通知记录，未替换 `showNotification` 的结果。诊断包装只记录事件及原显示方法的成功/异常，不伪造回执。该结果不能证明所有浏览器、真实供应商投递或 macOS 系统横幅已经稳定可用。

## 交付边界

- 当前云 Worker 消费同一云端账本已有目标；本地 SQLite 与云账号、目标、模型和资源依赖的完整迁移尚未交付。本地关机不会自动将本地分身迁到云端。
- 关机前已经授权并落在云端账本的目标，可以由已部署的独立 Worker 继续推进；当前公共测试服务仍未升级和启用该 Worker。
- 外部推送服务接受回执为 `accepted`，不是设备显示证明。发送后、回执写入前崩溃可能重试；稳定 topic/tag 用于折叠提醒，不承诺系统层精确一次。
- 最多登记十个浏览器订阅；只投递登记后、未读且不超过二十四小时的分身通知。重试及静默时段结束后仍重新校验权限；已交给提供方的在途提醒不能收回。
- 手机原生 APNs/FCM、签名安装包系统通知、真实多设备离线接管不在本次已通过范围。浏览器 Web Push 不等于这些能力已完成。

## 重跑

使用 Node 24 和 `.local/test-database.yaml` 指向的独立测试数据库，先构建，再执行：

```sh
npm run build:server
node node_modules/vitest/vitest.mjs run tests/notification-web-push.pg.test.ts tests/notification-push-transport.test.ts tests/notification-push-worker.test.ts tests/companion-cloud-worker.pg.test.ts tests/companion-resident-worker.pg.test.ts tests/companion-system-notifications.test.ts tests/companion-notifications.test.ts tests/companion-continuation-transfer.test.ts
npm run test -w @keeco/client -- shared/notifications/browserPush.test.ts app/settings/CompanionSettings.test.tsx
npm run typecheck -w @keeco/client
```

浏览器验收需要当前工作区 Vite 5173，本机已安装 Chrome 的入口为 `node scripts/acceptance/companion-web-push.mjs --controlled-subscription --chrome`。受控模式替换浏览器订阅与提供方传输，真实认证 API、数据库、设置页面和通知 Service Worker 仍执行；报告必须区分该模式与真实推送。

移除 `--controlled-subscription` 使用真实浏览器提供方；`--chrome` 使用已安装 Chrome，`--headed` 显示临时浏览器。所有模式使用临时 profile、PG schema、附件、密钥及 cookie，退出清理。证据分别在 `.local/companion-web-push-controlled/` 和 `.local/companion-web-push-real/`。
