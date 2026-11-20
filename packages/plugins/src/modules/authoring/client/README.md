# authoring 浏览器界面

此目录由 authoring 插件维护，负责智能体及工作流创作、配置、发布和调试入口。
应用通过 package.json 中声明的 `@keeco/plugins/builtin/authoring/client` 浏览器入口使用。

复用 `@keeco/components` 控件以及 `@keeco/shared` 请求、认证与宿主 UI 契约，
不得导入应用页面、服务端入口或数据库实现。路由装配由应用负责。
现有资源身份、授权、存储与插件生命周期保持不变。

源码与测试由客户端工具链检查，服务端插件编译排除此目录。
创作调试通过宿主传入的 `DebugConversation` 复用现有 Session；未装配时明确失败。
