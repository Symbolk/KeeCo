# LinKeeMem: configuration

Plugin Config is empty. Manage memory content and allowed operations through memory management or conversation requests. Platform services own storage connections.

## Connect an independent LinKeeMem service

1. Have the library owner start the HTTP service using the [upstream instructions](https://gitee.com/tlaic/link-to-memory). Use a dedicated deployment and data directory for independent data. A shared upstream profile is not a KeeCo user or team access boundary.
2. Install **Capabilities → Plugins → LinKeeMem**. The standard plugin includes the shared-memory Skill and an MCP connection to `http://127.0.0.1:8765/mcp` on the KeeCo backend host. For another deployment, open **Add MCP service** in the MCP Registry, select **LinKeeMem** under **Plugins**, and register the endpoint to install its Skill with the connection. Use HTTPS remotely.
3. Open **MCP Registry** from the plugin and select **Connection settings** for the external service. Resolve and review the IP addresses. Allow private networking for an approved loopback or private address. Current LinKeeMem supports MCP `2026-07-28`. For older deployments select the corresponding handshake version. Enter the service token in the Bearer Token field, save the approval and enable the plugin.
4. Review the discovered tools and add the library in the desired session's plugin selector. After saving a memory, use `memory_recall` to verify the content and obtain its ID for `memory_forget`. For rollup and evolution, follow the tool's actual `needsModel` result.
5. Reopen the connection from the list to disconnect, change approved addresses or credentials, or revoke access. Register a new connection to change the service URL.

## Scope and effective configuration

Conversation configuration affects subsequent tasks in that conversation. Shared installation configuration affects subsequent executions using the installation. Platform startup configuration follows the deployment workflow. Per-call input is not permanent configuration. Running tasks retain their execution bindings; disablement, revocation and operation permissions are still checked. Check the actual effective, pending or restart-required result after saving.

## Validation

Public conversation fields appear only when the plugin declares them. The backend validates and assembles the saved configuration. Keep invalid input as a draft and correct the reported problem; undeclared fields cannot bypass validation. Use dedicated secret forms, never descriptions, messages or combination JSON.

[Back to overview](README.md)
