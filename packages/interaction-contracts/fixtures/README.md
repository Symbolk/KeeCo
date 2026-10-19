# Golden fixtures

Cross-language contract samples for `@keeco/interaction-contracts`. Every
`valid/**.json` must parse with the TypeScript Zod schemas AND validate
against the matching JSON Schema in `../schemas/`; every `invalid/*.json`
must be rejected by both (structural parity), except files under
`invalid/semantic-*` which encode TS-only semantic rules (e.g. canonical
recovery mapping) and are asserted against Zod alone.

Layout:

- `actions/` — semantic action union samples (targets, bounds, strictness).
- `observations/` — DOM/AX/image observation and transform samples.
- `capabilities/` — provider manifests, including the limited mobile host.
- `negotiation/` — the three WP02 negotiation samples (no-mouse client, web
  client without native host, limited mobile host) plus envelope messages.
- `receipts/` — execution/effect/verification receipts and close receipts.
- `errors/` — error taxonomy samples with canonical recovery mapping.

Identifiers are synthetic UUID v7-shaped constants; no real account, run or
attachment data appears here.
