# Feishu

One plugin connects calendars, documents, files, spreadsheets, tasks, approvals, messaging and the organization directory. It calls the Feishu OpenAPI over HTTPS; no Feishu CLI is required. Enabling it grants no Feishu permissions.

Calendar access requires an authorized account and a selected calendar. Read, update and delete check their respective permissions. Messaging requires channel credentials and an authorized destination; callbacks are verified independently. Directory sync requires enterprise authorization and a verified source organization and destination team.

Desktop uses local connections. Enterprise message ingress and directory sync run on the Web host. [Configuration](configuration.md).

Each document, drive, spreadsheet and task operation checks its own resource and scopes. Approval records require an application identity. On Web, an authorized administrator installs and enables the bundle per tenant. Existing credentials alone cannot activate it. Preview directory changes again after re-enabling it.
