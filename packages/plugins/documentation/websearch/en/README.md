# Web search

Uses configured search and page-reading providers under network policy, retaining sources and failures. Search snippets are not full-page reads. Private addresses, redirects and target restrictions remain governed.

## Configuration

Configure providers, defaults, enabled state, endpoints and credentials in Web Search administration. Keywords, URLs and result scope are task inputs. No service keys in conversations.

[Configuration scope and validation](configuration.md)

## Availability and troubleshooting

Loading reflects the actual Cordis runtime. Catalog visibility alone does not grant execution permission; check conversation availability, dependencies, configuration and resource grants. Inspect actual receipts when a task fails. Refreshing a catalog cannot turn a failed task into a successful one.
