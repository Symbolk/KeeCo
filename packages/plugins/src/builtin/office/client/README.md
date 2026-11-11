# Office 浏览器界面

Office 插件拥有文档编辑、预览、批注、草稿、版本历史和模板界面，以及 `officeUI`
中的编辑器注册、版本绑定和生命周期。应用通过
`@keeco/plugins/builtin/office/client` 及 package.json 中声明的浏览器子入口复用这些实现。
用户应用只负责导航、页面容器和宿主装配，不另存 Office 编辑器实现。

`styles` 中的样式随 Office 界面维护。共享控件、无状态 HTML/PDF/文件渲染仍使用
`@keeco/components`；请求、认证、Office DTO 和插件 UI 输入契约使用 `@keeco/shared`
或 `@keeco/contracts`。此目录不得导入应用页面、服务端 Office 入口或数据库实现。
API 与服务端继续拥有身份、资源授权、版本及持久化写入。

浏览器源码由客户端 TypeScript、ESLint、Vitest 和 Vite 工具链检查与打包；
服务端插件编译排除此目录。测试仍覆盖原有编辑、只读预览、草稿恢复、批注和模板行为。
新增浏览器公开入口应声明 `browser` 条件，继续接受架构闭包、控件、弹窗和设计 token 检查。
