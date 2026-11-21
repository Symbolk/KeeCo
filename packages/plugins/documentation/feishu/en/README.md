# Feishu

**Personal desktop.** Connect your account on the Feishu plugin page. Review and grant access separately for calendars, documents, wikis, Drive, spreadsheets, Base, tasks, Minutes and whiteboards. Choose calendars to sync under Agenda → Calendar sources.

**Documents and wikis.** Open the plugin details, select your account and grant document reading, document writing or wiki access. Ask a session to create a titled document in a Drive folder and append paragraphs, or replace a plain-text paragraph after checking its original text. If appending fails after creation, use the returned document ID to continue. Paragraphs with rich formatting are preserved.

Ask “List the wiki spaces I can access” or “Open this wiki link, list its children and summarize the document.” Reading a Docx page also requires document reading access. Other node types are identified in the directory. The connected user must have the appropriate access in Feishu. For a legacy calendar account, select **Connect another account** and authorize your Feishu identity. [Docs API](https://open.feishu.cn/document/server-docs/docs/docs/docx-v1/document/create) · [Wiki API](https://open.feishu.cn/document/server-docs/docs/wiki-v2/wiki-overview)

The desktop agent can edit the title, time or location of a previously read event, or delete it from the original calendar. Editing and deleting each require their own KeeCo grant and a Feishu user account with the corresponding access.

**Enterprise server.** Configure bot credentials and callback verification to receive messages, send to authorized conversations and update previously sent cards. Directory sync also requires a verified organization binding and permission to read departments and member details.

**Developer interfaces.** The interface contracts section lists every contract, including readers for documents, folders, sheets, tasks, approvals, transcripts and whiteboards. The folder, sheet, task, approval, transcript and whiteboard readers serve application integrations. The feature overview lists operations with a user-facing entry point.

An administrator installs and enables Feishu per tenant. Generate a fresh directory sync preview after re-enabling it. [Configuration](configuration.md)
