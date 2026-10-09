# 网页工具的部署网络配置

网页抓取和搜索 provider 请求由执行服务发出。代理地址必须能从承载网页能力的 API 或 worker 进程访问，与用户浏览器所在设备无关。手机、其他电脑上的用户访问同一个 KeeCo 服务，不需要配置同一台本机代理。

使用标准 `proxy-agent` 客户端和 `proxy-from-env` 环境变量读取。绕过规则采用 [DeepSeek Harness 的 policy.ts](https://github.com/deepseek-ai/deepseek-harness/blob/5badb15009ae1756c3afe0ae0cef1faafc290ccc/packages/util/http-proxy/src/policy.ts)，源码保留 MIT 声明。没有按操作系统另写代理协议、DNS 服务或系统设置探测。

## 模式与优先级

默认配置不含代理地址或指定 DNS，适用于能够直接出网的部署：

```yaml
websearch:
  proxyMode: auto
  noProxy: ''
  dnsServers: []
```

| 模式           | 路由                                                                                                                          |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `auto`（默认） | 优先使用 `websearch.proxyUrl`；未设置时读取目标协议对应的 `HTTP_PROXY`／`HTTPS_PROXY`，再回退到 `ALL_PROXY`；都未设置则直连。 |
| `direct`       | 忽略代理环境变量，使用直连。配置中不能同时设置 `proxyUrl`，否则启动校验失败。                                                 |
| `proxy`        | 必须显式配置 `proxyUrl`，否则启动校验失败。除绕过目的地外使用该代理。                                                         |

同名环境变量非空小写值优先，例如 `https_proxy` 优先于 `HTTPS_PROXY`。`HTTPS_PROXY` 指目标为 HTTPS 时使用的代理，代理本身仍可为 `http://proxy.example.com:3128`，客户端使用 CONNECT 建立隧道。

选中代理后，连接失败、认证拒绝或配置无效都会返回明确错误，**不会在失败后重试直连**。支持 HTTP 和 HTTPS 代理，支持代理 URL 中编码后的用户名密码；不接受 SOCKS、PAC URL 或带路径、查询、片段的代理 URL。当前操作系统的代理设置不会自动导入服务进程，必须通过部署 YAML 或标准环境变量提供。

## 部署示例

明确需要使用代理的服务：

```yaml
websearch:
  proxyMode: proxy
  proxyUrl: http://proxy.example.com:3128
  noProxy: 'service.example.net,internal-api.example.net:8443'
```

由部署平台管理代理时，保持 `proxyMode: auto`，省略 YAML `proxyUrl`，向服务进程注入：

```text
HTTP_PROXY=http://proxy.example.com:3128
HTTPS_PROXY=http://proxy.example.com:3128
NO_PROXY=localhost,127.0.0.1,::1,service.example.net
```

强制使用部署环境的直连网络：

```yaml
websearch:
  proxyMode: direct
```

- **本机开发**：当前机器已存在的代理地址只保存在 gitignored 的 `config/local.yaml`；默认配置、示例和部署镜像不绑定这个地址。迁移设备时重新配置，不复制旧机器的本地地址。
- **容器**：`127.0.0.1` 是容器自身。代理在宿主机或另一容器时，使用该容器能访问的宿主机地址或代理服务 DNS。不同容器平台的宿主机地址机制不同，不预设固定名称。宿主机的环境变量不会自动成为容器环境变量，需在部署编排中显式注入。
- **分离的 API／worker**：分别配置实际承载网页能力的进程；worker 使用 API 提供的网页能力时，出网位置在该 API。不要假设 API 的环境变量、回环地址或文件会传播到远程 worker。
- **凭据**：使用部署秘密配置或受控配置文件，不能提交到仓库或暴露给浏览器／模型。修改环境变量或 YAML 后重启对应进程。部署平台仍须避免在自身日志中打印完整秘密配置。

## 绕过规则、DNS 与权限

`websearch.noProxy` 与有效的 `NO_PROXY`／`no_proxy` 合并，均先于显式代理和环境代理生效。规则用逗号或空白分隔，支持：

- 域名及其子域名：`example.com`、`.example.com`、`*.example.com`；不会匹配 `notexample.com` 或 `example.com.attacker.test`。这里沿用 DSH 的域名后缀语义。
- 可选端口：`example.com:443`，省略目标端口时按 HTTP 80／HTTPS 443 比较。
- IPv4、IPv6 与带端口的括号 IPv6：`127.0.0.1`、`::1`、`[::1]:8080`。
- `*`：全部绕过。**不支持 CIDR 网段表达式**。

绕过仅表示改走直连，不是访问授权。直连仍解析、检查并固定目标地址；私网资源需要既有 ACL 授权，非标准端口需要部署策略许可，云元数据地址继续禁止。显式私网 IP 和既有本地域名规则也会进入这条受校验的直连路径。

普通域名经代理时，由代理解析最终目标，避免本地的假 IP／分流 DNS 与代理解析相互冲突。代理必须是部署方信任并管理的出口，其最终 DNS 与私网出网控制由代理承担。目的域名黑名单、重定向检查和 TLS 证书校验仍保留。每个重定向都会重新决定直连／代理并检查目标权限。

`dnsServers: []` 表示直连使用执行主机的默认 DNS。只有部署方有明确需求时才填专用 DNS，且只影响直连；无需为代理路径另外配置 DNS。TLS 校验保持启用，证书问题应通过部署的证书信任配置解决。

## 故障定位与验证范围

| 原因                                   | 排查方向                                                               |
| -------------------------------------- | ---------------------------------------------------------------------- |
| `proxy_configuration_invalid`          | 模式、代理协议及 URL 格式；不会回显代理凭据。                          |
| `proxy_connection_failed`              | 从执行容器／主机到代理的可达性。                                       |
| `proxy_denied`                         | 代理认证或 CONNECT 的 407 拒绝。                                       |
| `dns_unavailable`／`connection_failed` | 直连所在主机的 DNS 和目标连接。                                        |
| `tls_failed`                           | 目标／代理的证书及信任链。                                             |
| `ssrf_blocked`／`acl_denied`           | 实际目标地址、内网许可或目的域名规则；不是所有网络失败都应靠重试解决。 |

上游 HTTP 403 等状态与传输故障分开返回；代理可用不代表所有站点都允许访问。

自动化回归使用本地 HTTP 代理、CONNECT 拒绝、直连服务和受控 DNS，覆盖模式／环境变量优先级、绕过规则、私网限制、重定向和故障不直连。当前开发机另有真实代理验证；未声称已在所有操作系统、容器网络或企业代理产品上完成实机验收。
