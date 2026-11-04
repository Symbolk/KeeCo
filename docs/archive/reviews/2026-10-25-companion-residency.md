# 数字分身驻留与通知验收

后续自主研发已补充独立常驻进程强制重启、Web Push 队列与浏览器设置；完整服务端构建现已通过。下文保留首轮验收事实，当前状态见[常驻执行与 Web Push](2026-10-25-companion-offline-push.md)。

## 已实现

- 独立 Worker 使用共享分身执行策略和目标授权，API 不在线时仍可推进云端已有目标；通知生产者复用共享模块。
- 桌面系统通知经受信宿主协商，固定通用内容；原生 show 才记为显示，投递回执持久化。失败每五分钟重试，后续失败重新计算间隔；读取、关闭渠道和账号变更清除对应通知。
- 设置页保存、重读并消费系统通知渠道，宿主不支持时限制启用，未确认显示时展示失败状态。
- 显式委托封存 Run 续接；源端仍有活动周期目标时拒绝转交，避免两个设备重复推进。

## 证据及限制

| 验收 | 结果 |
| --- | --- |
| 本次系统通知、通知持久化和活动目标阻断 | 3 文件，11 测试通过 |
| 设置页保存、能力限制和原生失败反馈 | 5 测试通过，前端类型检查通过 |
| 云 Worker、双宿主续接及续接恢复 | 4 文件，5 测试通过；受控模型与隔离数据库 |
| 浏览器设置保存、重开、通知跳转、冲突保留、390px 键盘路径 | 通过；宿主通知为受控 fixture，报告 `.local/companion-phase2/report.json` |
| 测试平台云主机上的独立容器验证 | 通过：关闭 API 后一轮成功、一轮失败、目标暂停、通知唯一、Worker 重建不重复；模型为容器内受控服务 |
| 真实 macOS Electron 通知适配 | `supported=true, shown=0, failed=1`，没有确认显示；不能记为原生通知成功 |
| 全量服务端构建 | 早期通过；后续复查受资源交接模块的类型不一致阻断，不能宣称当前全量构建通过 |

本次云端验证使用已配置的 testplatform 所在 tlaic-dev 主机；未替换公共 API 镜像，未读取或复制业务凭据。独立网络无公网端口，独立数据库容器不挂载业务卷，测试后容器和网络查询为空，公共健康检查仍为 ready。

云端验收容器使用已有镜像中的 Node/运行依赖，覆盖本轮工作区代码；发现旧镜像缺少 multicast-dns、selfsigned、werift 后，补入当前本地已安装的对应依赖闭包。该方式只用于隔离调试，不是正式发布镜像或完整新版本安装验收。

全量构建错误涉及 `peer-connections-core.ts` 的 handoff document/artifact 范围与 `local-resource-handoff.ts` 的 memory 类型扩展；本次未通过强制类型转换绕开这些错误。

## 可重复入口

使用 Node 24：

```sh
npx vitest run tests/companion-system-notifications.test.ts tests/companion-notifications.test.ts tests/companion-continuation-transfer.test.ts
npx vitest run tests/companion-cloud-worker.pg.test.ts tests/peer-run-continuation-stop.test.ts tests/peer-run-continuation-native.test.ts tests/remote-run-continuation.test.ts
npm run test -w @keeco/client -- app/settings/CompanionSettings.test.tsx
node scripts/acceptance/companion-system-native.mjs
```

数据库用例要求 `.local/test-database.yaml` 指向独立测试数据库。真实通知入口会尝试显示一条通用系统通知，使用临时 Electron 用户目录，不修改日常桌面宿主；报告写入 `.local/companion-system-native/report.json`。Electron 开发宿主的回执不能代替签名安装包及手机原生推送验收。

## 未完成

公共云服务升级及 Worker 常驻部署、真实云模型业务验收、已安装客户端系统通知、浏览器关闭后的 Web Push/手机推送、统一账号认领与完整目标移交、异常离线自动接管尚未完成。当前成果不能表述为本地关机后原有分身会自动无缝迁往云端。
