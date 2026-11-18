# LinKeeMem: configuration

Plugin Config is empty. Manage memory content and allowed operations through memory management or conversation requests. Platform services own storage connections.

## Connect an independent LinKeeMem service

1. Have the library owner start the HTTP service using the [upstream instructions](https://gitee.com/tlaic/link-to-memory). Use a dedicated deployment and data directory for independent data. A shared upstream profile is not a KeeCo user or team access boundary.
2. Open **Capabilities → Plugins → LinKeeMem → Connect a memory library**. Choose a recognizable name and enter the service URL, for example `http://127.0.0.1:8765/mcp` on the same host. The KeeCo backend makes the request, so loopback refers to that host. Use HTTPS remotely.
3. Resolve and review the service IP addresses. Explicitly allow private networking for loopback or private addresses. Current master uses MCP `2025-06-18`. Enter the service token in the Bearer Token field, save the approval and turn on the connection. Registering the URL alone grants no access.
4. Review the discovered tools and add the library in the desired session's plugin selector. After saving a memory, use `memory_recall` to verify the content and obtain its ID for `memory_forget`. For rollup and evolution, follow the tool's actual `needsModel` result.
5. Reopen the connection from the list to disconnect, change approved addresses or credentials, or revoke access. Register a new connection to change the service URL.

## Scope and effective configuration

Conversation configuration affects subsequent tasks in that conversation. Shared installation configuration affects subsequent executions using the installation. Platform startup configuration follows the deployment workflow. Per-call input is not permanent configuration. Running tasks retain their execution bindings; disablement, revocation and operation permissions are still checked. Check the actual effective, pending or restart-required result after saving.

## Validation

Public conversation fields appear only when the plugin declares them. The backend validates and assembles the saved configuration. Keep invalid input as a draft and correct the reported problem; undeclared fields cannot bypass validation. Use dedicated secret forms, never descriptions, messages or combination JSON.

[Back to overview](README.md)
