# Managed gateway keys

Creates, revokes and inspects service-account gateway credentials under account, model and usage policies. Each request rechecks authorization; a cached model list does not grant access after revocation.

## Configuration

Use the managed-key form for names, scopes and expiry where supported. Keep secrets out of descriptions and conversation JSON. Ordinary details never echo saved secrets.

[Configuration scope and validation](configuration.md)

## Availability and troubleshooting

Loading reflects the actual Cordis runtime. Catalog visibility alone does not grant execution permission; check conversation availability, dependencies, configuration and resource grants. Inspect actual receipts when a task fails. Refreshing a catalog cannot turn a failed task into a successful one.
