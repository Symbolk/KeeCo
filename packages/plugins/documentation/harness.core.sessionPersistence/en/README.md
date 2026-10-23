# Session persistence

Persists runtime events in PostgreSQL for cross-process reads and recovery. In-memory records cannot be claimed durable without persistence. Storage failure must prevent admission or return an explicit error.

## Configuration

Platform deployment owns database connections and storage scope. These are not echoed in plugin details or conversation forms. No user parameters.

[Configuration scope and validation](configuration.md)

## Availability and troubleshooting

Loading reflects the actual Cordis runtime. Catalog visibility alone does not grant execution permission; check conversation availability, dependencies, configuration and resource grants. Inspect actual receipts when a task fails. Refreshing a catalog cannot turn a failed task into a successful one.
