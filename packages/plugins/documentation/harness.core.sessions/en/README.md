# Runtime sessions

Creates or reads Harness sessions and appends ordered execution events. In-memory sessions alone do not provide cross-process persistence.

## Configuration

No user-editable core fields. Submit messages through conversations; the configured persistence service owns storage policy.

[Configuration scope and validation](configuration.md)

## Availability and troubleshooting

Loading reflects the actual Cordis runtime. Catalog visibility alone does not grant execution permission; check conversation availability, dependencies, configuration and resource grants. Inspect actual receipts when a task fails. Refreshing a catalog cannot turn a failed task into a successful one.
