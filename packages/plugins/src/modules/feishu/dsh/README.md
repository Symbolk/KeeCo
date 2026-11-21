# 在 DSH 中读取飞书日历

安装发行包后，DSH 会注册 `feishu_list_calendars` 和 `feishu_read_events`。后者接收日历 ID（`calendarId`）和 ISO 8601 起止时间（`from`、`to`）。

DSH 管理员在 profile 的 `cordis.patch.yml` 指定本机连接文件。文件路径使用绝对路径。

```yaml
- id: feishu-calendar
  config:
    connectionFile: /etc/dsh/feishu-connection.json
```

连接文件的三个字符串字段为 `origin`（提供设备通道的 KeeCo HTTPS 服务源地址）、`deviceKey`（已关联账号的设备凭据）和 `connectionId`（该账号可访问的飞书连接 ID）。将文件保存在发行包外，限制为 DSH 进程用户可读，例如权限 `0600`。KeeCo 在每次调用时检查设备、工作区权限、连接归属和飞书授权。此目标提供日历和日程读取。飞书消息、组织目录和写入操作由 KeeCo 原生包提供。
