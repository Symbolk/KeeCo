---
name: klein-compile
description: 将当前已授权的 Plane 项目源码编译为独立的 KeeCo 插件，并绑定会话已有的网站标签。
---

在项目会话中选择 Klein，通过 `klein.inspect` 检查源码。传入 `{}` 即可使用当前项目。需要源码授权时，请用户通过 KeeCo 项目目录选择器添加项目。

调用 `klein.compile` 生成插件 Bundle，可指定版本，如 `{"version":"0.1.0"}`。返回的 `compiledPluginId` 标识本次编译，工具清单和覆盖率说明此版本能读取哪些数据。

安装时，将 `compiledPluginId` 与会话中已打开的网站标签 `resourceId` 传给 `klein.install`。复用原标签的登录态。安装返回插件的 `packageId`、`installationId`、状态和操作清单。再次安装同一产物时复用编译凭据。

选择已安装的 Plane 插件，使用已授权的网站标签读取工作区、项目列表和项目详情。Plane 可独立安装、启停和卸载，在任一已授予相应浏览器资源的会话中运行。源码发生变化时，指定新版本重新编译。
