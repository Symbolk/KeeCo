# LinKeeMem

Stores, retrieves, corrects and forgets memory within explicit account and resource boundaries, returning sources and actual receipts. Enterprise membership does not transfer all personal memory. The embedded engine recalls authorized Markdown documents from the global, personal, team, project and agent scopes. Personal-local hosts provide personal and authorized project documents.

## Independent memory libraries

Open **Capabilities → Plugins → LinKeeMem** on desktop or Web to install its Skill and MCP connection. Open **MCP Registry** from the plugin to configure the client connection. Desktop also offers client sharing grants for the embedded memory service. Independent libraries connect to a running [LinKeeMem master](https://gitee.com/tlaic/link-to-memory/tree/master) service. Authorize and enable the connection, then select the library by its registered name in the session that needs it. Once you have an authorized, enabled library, **Materials → Memory** also shows a **LinKeeMem libraries** shortcut. The service supplies the tool catalog: memory and team summaries, skill evolution, shortcuts, knowledge documents, tables, graphs and workspace operations.

Open the library by name to browse its live content. The graph shows entity and relationship types. Search for an entity and follow its relationships. Search memories by keyword, or open Documents to browse saved notes and uploads and search passages across the library or within one document. Passage search uses the library’s configured retriever.

Use **Experience** to record when a procedure applies and the steps to follow. A workflow in memory search results can also be used to start an experience. Open an experience, choose **Save as Skill**, review the body and name it, then choose **Save to library**. Open **Skill** to read the library’s skills. Skills saved from an experience link back to their source.

For example, select “Engineering library” in the session, then ask “Save our decision to release on Thursdays in the Engineering library and read it back,” or “Draft a team summary of our release decisions for me to review.” Document and table tools use data accessible to the independent service; KeeCo attachments are not uploaded automatically.

KeeCo continues to own its five embedded memory scopes. Connecting a library does not copy those documents or send a conversation to the library. Each external tool call sends its arguments to the selected service; other clients with access to that shared library can read what you write. Disconnecting or revoking access leaves its data intact.

## Configuration

Plugin Config is empty. Manage memory content and allowed operations through memory management or conversation requests. Platform services own storage connections.

[Configuration scope and validation](configuration.md)

## Availability and troubleshooting

Loading reflects the actual Cordis runtime. Catalog visibility alone does not grant execution permission; check conversation availability, dependencies, configuration and resource grants. Inspect actual receipts when a task fails. Refreshing a catalog cannot turn a failed task into a successful one.
