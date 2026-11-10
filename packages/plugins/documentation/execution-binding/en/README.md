# Execution bindings

Resolves model, skill, plugin and resource revisions when a task starts. The binding records the identifiers, revisions and capabilities used. Revocation and operation permissions remain live checks; new defaults do not replace a running task's implementation.

## Configuration

Select resources using their own forms and either pin a revision or follow the currently effective installed version. No independent user parameters.

[Configuration scope and validation](configuration.md)

## Availability and troubleshooting

Loading reflects the actual Cordis runtime. Catalog visibility alone does not grant execution permission; check conversation availability, dependencies, configuration and resource grants. Inspect actual receipts when a task fails. Refreshing a catalog cannot turn a failed task into a successful one.
