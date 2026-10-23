# Tag service

Maintains catalog and model classifications and associations with permission checks. Tags do not grant access; equal names do not merge identities or make disabled resources executable.

## Configuration

Plugin Config is empty. Edit tag names and associations in the resource or tag management form.

[Configuration scope and validation](configuration.md)

## Availability and troubleshooting

Loading reflects the actual Cordis runtime. Catalog visibility alone does not grant execution permission; check conversation availability, dependencies, configuration and resource grants. Inspect actual receipts when a task fails. Refreshing a catalog cannot turn a failed task into a successful one.
