# Channel runtime

Validates message sources, bindings and authorization; records processing and sending receipts, and resumes recoverable records. Receipt by KeeCo is not proof of delivery to the recipient. Duplicate events require deduplication.

## Configuration

Configure channel applications, credentials, targets and bindings in channel management. Recovery scans and intervals belong to runtime services, not conversation parameters.

[Configuration scope and validation](configuration.md)

## Availability and troubleshooting

Loading reflects the actual Cordis runtime. Catalog visibility alone does not grant execution permission; check conversation availability, dependencies, configuration and resource grants. Inspect actual receipts when a task fails. Refreshing a catalog cannot turn a failed task into a successful one.
