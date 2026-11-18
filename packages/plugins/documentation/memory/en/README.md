# LinKeeMem

Stores, retrieves, corrects and forgets memory within explicit account and resource boundaries, returning sources and actual receipts. Enterprise membership does not transfer all personal memory. The embedded engine recalls authorized Markdown documents from the global, personal, team, project and agent scopes. Personal-local hosts provide personal and authorized project documents.

## Using LinKeeMem on desktop

Open **Capabilities → Plugins → LinKeeMem** to install the built-in memory plugin. It includes the shared-memory Skill, server and client. During installation KeeCo looks for an existing LinKeeMem server on this machine. If it finds one, review the endpoint and authorize the connection. KeeCo then uses that server as a client. Otherwise KeeCo starts the built-in server for its sessions. Manage other clients’ access to the hosted server in the MCP Registry.

Choose **Open memory** on the plugin page to access the active library. An existing deployment supplies its own tool catalog. You can also select the authorized library in a session.

Open the library by name to browse its live content. The graph shows entity and relationship types. Search for an entity and follow its relationships. Search memories by keyword, or open Documents to browse saved notes and uploads and search passages across the library or within one document. Passage search uses the library’s configured retriever.

Use **Experience** to record when a procedure applies and the steps to follow. A workflow in memory search results can also be used to start an experience. Open an experience, choose **Save as Skill**, review the body and name it, then choose **Save to library**. Open **Skill** to read the library’s skills. Skills saved from an experience link back to their source.

For example, select “Engineering library” in the session, then ask “Save our decision to release on Thursdays in the Engineering library and read it back,” or “Draft a team summary of our release decisions for me to review.” Document and table tools use data accessible to the independent service; KeeCo attachments are not uploaded automatically.

Existing memories stay in their respective data directories when connecting to a local deployment. Each external tool call sends its arguments to the selected service; other clients with access to that shared library can read what you write. Disconnecting or revoking access leaves its data intact.

## Configuration

Plugin Config is empty. Manage memory content and allowed operations through memory management or conversation requests. Platform services own storage connections.

[Configuration scope and validation](configuration.md)

## Availability and troubleshooting

Loading reflects the actual Cordis runtime. Catalog visibility alone does not grant execution permission; check conversation availability, dependencies, configuration and resource grants. Inspect actual receipts when a task fails. Refreshing a catalog cannot turn a failed task into a successful one.
