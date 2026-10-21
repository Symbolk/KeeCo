# 测试站设备授权 403 修复

- 环境：`https://testplatform.tlaic.ac.cn`，`tlaic-dev`。
- 本地 `test` 已从 `81a43fc6` 快进到远端 `5410ea8b`，没有切换分支或运行目录。
- 症状：已登录用户在设备授权页面核验设备，`POST /api/v1/account/device-authorization/inspect` 返回空响应 403。

## 原因与修复

`web-device-authorization.ts` 比较 Origin 与 Fastify 解析的请求协议、主机。测试站 Caddy 容器当前地址为 `172.18.0.5`，但配置仍信任旧代理地址 `172.18.0.8`；因此 Caddy 的 HTTPS 转发协议未被采纳，正常同源请求被拒绝。

仅将测试站 `/mnt/user/zhoupeng/keeco-test/shared/config.yaml` 的 `server.trustedProxyAddresses` 中旧地址替换为 `172.18.0.5`，保留回环地址和同源校验。重启 `keeco-test-api-1`；未更换镜像、修改生产环境或写入业务测试实体。

原配置备份：`/mnt/user/zhoupeng/keeco-test/backups/config-before-device-origin-20261019.yaml`，权限 0600。回退时恢复该文件内容并重启同一 API；回退也会恢复原故障。

## 验证

- 在独立 Fastify 实例中加载已部署的真实授权路由，账号解析返回未登录，不连接数据库：旧代理配置使 inspect/approve 均返回 403；修正后均进入认证并返回 401；跨源请求及非受信地址伪造转发头仍返回 403。8 个断言通过。
- 测试 API 就绪检查返回 200，database ready，release `independent-execution-990e78460af3`；容器 healthy。
- 用户原浏览器页面重新核验成功，显示设备和账号确认页面。最终设备授权留给用户确认，没有代为授予连接权限。

## 后续部署约束

Docker 动态地址在重建代理容器时可能改变。重建测试站 edge 后，应核对实际代理地址与 `server.trustedProxyAddresses`，并在地址变化时同步配置、重启 API；不得为修复此问题关闭同源校验或信任任意转发来源。本次没有为代理配置固定 IP。
