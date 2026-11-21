# LinkeeMem: configuration

Plugin Config is empty. Manage memory content and allowed operations through memory management or conversation requests. Platform services own storage connections.

## Start the built-in memory server

Open **Capabilities → Plugins → LinkeeMem** in KeeCo Desktop and select **Install and start server**. When the server is running, select **Open memory**. To give another client access, select **Manage sharing in the MCP registry** and grant read or write access to specific memory scopes. The registry provides that client’s endpoint and credentials.

On Web, the deployment manages the shared engine. When the plugin shows **Built-in memory engine is ready**, open memory to access the scopes available to your account.

If installation fails, check the reported permissions or version issue and retry. If the plugin is installed and startup fails, resolve the reported host or listening port issue and select **Retry start**.

## Use an existing local LinkeeMem server

1. Start the LinkeeMem HTTP service on the machine running the KeeCo backend. The plugin checks local listening ports, including non-default ports. If KeeCo is already hosting the service, select **Detect local service** on the plugin page.
2. Review the detected endpoint and select **Install and connect** or **Connect to this service**. KeeCo uses that endpoint in client mode and keeps it across restarts, even when the service is offline.
3. If the server requires credentials, select **Configure access token** to open this LinkeeMem connection in the MCP Registry. Review the address and IP, allow loopback access as needed, and enter the Bearer token issued by the server. Save the approval and enable the connection. Use these same settings to update or revoke access.
4. Once connected, select **Open memory**. The server supplies the available tools and the connection grants determine which operations you can use.

## Scope and effective configuration

Conversation configuration affects subsequent tasks in that conversation. Shared installation configuration affects subsequent executions using the installation. Platform startup configuration follows the deployment workflow. Per-call input is not permanent configuration. Running tasks retain their execution bindings; disablement, revocation and operation permissions are still checked. Check the actual effective, pending or restart-required result after saving.

## Validation

Public conversation fields appear only when the plugin declares them. The backend validates and assembles the saved configuration. Keep invalid input as a draft and correct the reported problem; undeclared fields cannot bypass validation. Use dedicated secret forms, never descriptions, messages or combination JSON.

[Back to overview](README.md)
