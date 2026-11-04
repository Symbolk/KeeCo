# App Store canonical lint repair — 2026-11-01

## Scope and acceptance

Task 5 restores the canonical root lint after the UI4D-C independent review gate passed. Scope is limited to ignoring immutable `.superpowers/sdd/**` review snapshots in the root ESLint global ignore list, and replacing the four `window.innerWidth` references in `scripts/acceptance/office-templates-browser.mjs` with `globalThis.innerWidth`. The four browser assertions and their conditions remain unchanged; no browser globals are added to the Node script environment.

Acceptance: run root `npm run lint` using Node 24; run `node --check` and Prettier `--check` on both changed source files; record exact commands, exits, logs and hashes in the task evidence journal. Preserve the five existing root lint warnings, report all failures honestly, and do not run browser automation or the broader `npm run check`. No unrelated fixes, baseline changes, rule suppressions, product UI changes, data/config changes, commits, pushes, resets or checkout operations are in scope.

## Starting evidence

Before editing, exact source bytes and hashes, plus the prior nonexistence of this review record, were captured in `.superpowers/sdd/2026-10-31-app-store-implementation/task-5-evidence/task-5-before.json`. The prior canonical lint log reports nine errors: five in immutable `ui4d-before` snapshots and four `window` no-undef references, plus five warnings. Its recorded SHA-256 is `af8e5fa54edbf49daecd9eee46ec24de0dd56beac30eac4eabeada25a36643a2`.

## Result

- Root `npm run lint`: exit 0. It reports the same five root warnings (unused eslint-disable directives in `apps/desktop/src/preload.cjs`, `packages/cordis-plugin-loader/src/config/utils.ts`, `packages/cosmokit/src/string.ts`, and twice in `packages/schemastery/src/index.ts`). The client lint nested in this command also reports five warnings: four `no-explicit-any` occurrences at `src/client/shared/authoring/agentWorkflow/canvas/flowgramNodeRegistries.tsx` lines 107/112 and one at `src/client/shared/connections/RepositoryBrowserDialog.test.tsx` line 116. Architecture guards pass. Style-token check reports 26 violations removed since baseline and suggests `--update`; no baseline update was made. The existing boundary baseline notice remains: `packages/cordis-plugin-loader/src/platform-node.ts:0` (`yaml-config`).
- `node --check` passes for both changed source files.
- Prettier `--check` fails for `scripts/acceptance/office-templates-browser.mjs`. A read-only formatter diff shows only unrelated existing wrapping changes elsewhere in that file; those lines were left untouched. `eslint.config.js` passed the same Prettier check.
- No browser automation was run, and browser behavior was not exercised. The broader `npm run check` was not run.

Exact argv, cwd, exit status, logs and SHA-256 values are in `.superpowers/sdd/2026-10-31-app-store-implementation/task-5-evidence/task-5-checks.jsonl`; frozen before/after bytes and hashes are in `task-5-owned-inventory.json`.
