# Document

Maintains document identity, versions, proposals and modification receipts. Confirmed edits create new versions. Stale selections or versions cannot overwrite newer content; model text is not a successful write receipt.

## Configuration

Specify document names, target versions, selections and proposal decisions in the document editor. Storage and attachment locations are platform settings, not user-supplied server paths.

[Configuration scope and validation](configuration.md)

## Availability and troubleshooting

Loading reflects the actual Cordis runtime. Catalog visibility alone does not grant execution permission; check conversation availability, dependencies, configuration and resource grants. Inspect actual receipts when a task fails. Refreshing a catalog cannot turn a failed task into a successful one.
