# 数字分身离线通知与常驻执行闭环

用户授权自主研发和调试，常规实现选择不再逐项确认。延续现有 Session/Run、统一账号和共享通知事实；不用另一个定时器或复制本地账号来冒充云端续行。

## 本阶段实现

1. 补齐标准 Web Push：通知设置中登记当前浏览器，订阅绑定经认证的统一账号与登录会话；退出、撤销会话、账号停用和资源权限撤销都阻断后续发送。VAPID 私钥由受控文件加载，订阅正文使用现有 SecretsBox 加密。
2. API 和独立 Worker 复用持久投递队列。数据库领取和租约负责并发，失联后重试有界；推送服务接受不等于设备显示。失效订阅清理，失败与重试状态可读取。免打扰及系统渠道设置在发送时重新校验。
3. Service Worker 仅显示通用提示，点击进入原会话；不缓存业务页面，不携带任务正文。浏览器允许通知必须由用户点击触发；拒绝或网络失败保留可恢复状态。
4. 补齐常驻 Worker 部署配置及恢复验收，沿用云端共享账本。自动接管只能对同一执行权威下的持久目标生效；跨独立数据库必须先完成身份、依赖和任务权威移交。

## 实现顺序和验证

先写契约、存储、投递、装配、界面及测试，再做静态交接后统一验证。测试覆盖账号隔离、退出撤销、渠道关闭、免打扰、并发领取、崩溃租约、410 失效、429/超时重试以及浏览器失败恢复。隔离 PG schema、附件和 cookie，真实推送与受控传输分别记录，不将模拟回执称为设备已显示。

## 协议依据

- [Web Push 库官方文档](https://github.com/web-push-libs/web-push/blob/master/README.md)：VAPID、TTL、加密负载和网络超时。
- [PushManager.subscribe](https://developer.mozilla.org/en-US/docs/Web/API/PushManager/subscribe)：用户操作触发订阅及 applicationServerKey。
- [Apple Web Push](https://developer.apple.com/documentation/usernotifications/sending-web-push-notifications-in-web-apps-and-browsers)：浏览器系统推送的服务端协议。

## 静态交接

Web Push 契约、受控 VAPID 传输、加密订阅、PG 领取/重试、API/Worker 装配、浏览器订阅与通知 Service Worker、常驻 Worker 部署叠加配置及故障测试已准备。现在进入统一构建与隔离验证；任何真实浏览器/推送供应商未完成的步骤会单独记录。

## 验证结果

完整服务端构建、23 项后端专项、11 项前端测试、前端类型检查及新增模块 lint 通过。独立 Worker 的 API 关闭及强制重启恢复在本机和已配置云主机上通过隔离验证。Chrome 受控订阅、真实 API 和关闭应用页后的 Service Worker 通知通过；真实提供方订阅仍超时，公共服务部署及完整本地目标迁云尚未完成。具体事实和重跑入口见[验收记录](../reviews/2026-10-25-companion-offline-push.md)。
