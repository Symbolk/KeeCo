# Skill conversion

Converts authorized task evidence into reviewable skill candidates, advancing leased background jobs and recovery. Candidates are not published skills; recovery does not bypass review or invent missing evidence.

## Configuration

Platform composition config: sweepIntervalMs 2000 (100–60000 ms); leaseTtlMs 30000 (1000–600000 ms); sweepBatch 8 (1–64); observationTimeoutMs 1800000 (60000–86400000 ms). Administrators save online configuration and restart. No conversation editor.

[Configuration scope and validation](configuration.md)

## Availability and troubleshooting

Loading reflects the actual Cordis runtime. Catalog visibility alone does not grant execution permission; check conversation availability, dependencies, configuration and resource grants. Inspect actual receipts when a task fails. Refreshing a catalog cannot turn a failed task into a successful one.
