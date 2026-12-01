# 代码仓库连接（GitHub / Gitee）

在插件的「账号与授权」或项目的仓库选择器中点击「连接 GitHub」或「连接 Gitee」。系统浏览器会打开平台授权页。应用和回调由部署管理员配置。

- **GitHub** 在 GitHub 安装 KeeCo 应用，选择个人账号或组织下允许访问的仓库。等待组织批准时，可在批准后回到 KeeCo 检查仓库访问权限。
- **Gitee** 在 Gitee 确认授权后回到 KeeCo，勾选仓库并保存。KeeCo 只读取和操作这次选择的仓库。

在账号行打开「管理仓库访问」可以调整选择。初次连接仅开启仓库与分支读取。推送、合并请求等写操作在账号行的「已授权操作」中单独开启。重新授权会核对平台账号身份，并保留原连接及其项目绑定。

## 管理员配置网页授权

1. 在 GitHub 注册 GitHub App，按需配置 Contents 和 Pull requests 权限，并使用失效可续期的用户访问令牌。在 Gitee 注册 OAuth 应用。
2. 登记 KeeCo 的回调地址。路径固定，对应提供方分别为 `/integrations/connections/github/callback` 和 `/integrations/connections/gitee/callback`。部署时使用 HTTPS。本机开发可以使用回环地址，例如 `http://127.0.0.1:4310/integrations/connections/github/callback`。
3. 将应用凭据写入权限为 `0600` 的 JSON 文件。使用绝对路径配置 `repositoryOAuthFile`，然后重启 API。

   ```yaml
   repositoryOAuthFile: /absolute/runtime/repository-oauth.json
   ```

   ```json
   {
     "github": {
       "githubAppSlug": "keeco-github-connector",
       "clientId": "<应用 Client ID>",
       "clientSecret": "<应用 Client Secret>",
       "redirectUri": "https://keeco.example.test/integrations/connections/github/callback"
     },
     "gitee": {
       "clientId": "<应用 Client ID>",
       "clientSecret": "<应用 Client Secret>",
       "redirectUri": "https://keeco.example.test/integrations/connections/gitee/callback"
     }
   }
   ```

按这一方式配置的连接入口使用网页授权。旧部署仍可兼容已有的 GitHub OAuth 应用和访问令牌连接。部署启用逐仓库授权后，旧连接需要用同一平台账号重新授权，再按照选库结果使用仓库。
