# Model runtime

Registers available model providers and routes in a Cordis scope and returns actual responses. A service being loaded does not imply that any provider is registered; unavailable routes fail explicitly.

## Configuration

Configure endpoints, credentials and models in provider forms. Gateway authorization still applies. No independent conversation parameters.

[Configuration scope and validation](configuration.md)

## Availability and troubleshooting

Loading reflects the actual Cordis runtime. Catalog visibility alone does not grant execution permission; check conversation availability, dependencies, configuration and resource grants. Inspect actual receipts when a task fails. Refreshing a catalog cannot turn a failed task into a successful one.
