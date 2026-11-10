# Historical migration fixtures

This directory contains the former Collaboration implementation for historical
fixtures and older suites that have not yet migrated to current production contracts. It is not a workspace
package, public API, production runtime, or authority for new data. Production
imports are forbidden. Historical table retirement remains in migration 0203.

Some older root-level suites still exercise this retired implementation directly;
they are not proof of current Session/Harness behavior. The explicit historical
suite inventory begins in `tests/history/README.md`. Move each still-relevant
behavior to the current production module before deleting its historical test or
fixture; do not bulk-delete the directory to make an import scan pass.
