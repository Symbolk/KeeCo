# Legacy history

Read-only, authorized access to original Matter records after retirement. This package has no entity allocation, workflow execution, write methods or migrations that rewrite historical IDs. Database migration 0255 blocks historical writes independently of the application.

The old Collaboration and Matter implementations live only in `tests/helpers/retired-*` as historical evidence and migration fixtures. Production must not import them. Session aliases, archive records, Matter facts and bindings remain authoritative for their original references.
