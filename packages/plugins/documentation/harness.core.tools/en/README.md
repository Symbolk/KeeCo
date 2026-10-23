# Tool runtime

Registers scoped tools, validates inputs and policy, binds an implementation and returns results or failures. Registration is not global access. In-flight definitions cannot silently change.

## Configuration

Trusted toolsConfig.mode supports native, ptc and both; default native. This controls tool presentation, not permission. Business inputs follow each tool schema; no ordinary conversation form.

[Configuration scope and validation](configuration.md)

## Availability and troubleshooting

Loading reflects the actual Cordis runtime. Catalog visibility alone does not grant execution permission; check conversation availability, dependencies, configuration and resource grants. Inspect actual receipts when a task fails. Refreshing a catalog cannot turn a failed task into a successful one.
