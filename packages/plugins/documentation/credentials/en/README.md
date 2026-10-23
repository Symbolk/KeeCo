# Credentials

Protects credentials by plugin and installation, checking write permission and reading secrets only at authorized execution points. Ordinary views expose configured status, not existing secrets. Unsafe storage conditions reject writes.

## Configuration

Use the consuming plugin's dedicated credential form. Follow its blank-field, update and delete semantics. Master keys never belong in a plugin form or conversation JSON. Saved credentials do not prove third-party connectivity.

[Configuration scope and validation](configuration.md)

## Availability and troubleshooting

Loading reflects the actual Cordis runtime. Catalog visibility alone does not grant execution permission; check conversation availability, dependencies, configuration and resource grants. Inspect actual receipts when a task fails. Refreshing a catalog cannot turn a failed task into a successful one.
