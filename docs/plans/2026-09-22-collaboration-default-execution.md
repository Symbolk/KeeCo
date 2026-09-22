# Collaboration defaults and execution preferences

Continue the full migration; do not close S0–S4 based on this increment.

- Put persisted per-user collaboration defaults behind a collaboration-domain
  port. Canonical `/api/v1/collaboration-defaults` handlers and old thin aliases
  use that same store. Missing preferences must not invent a vendor/model.
- Consult defaults only after exact request replay checks. Freeze effective model,
  parameters and approval mode in admitted runs and plan content. Confirmation,
  continuation and worker recovery consume frozen facts rather than current defaults.
- Explicit input overrides saved preferences. An installed Agent's publication
  remains its model authority; a user default model is a fallback for free runs.
- Translate thinking low/standard/high to reasoning.effort low/medium/high and
  speed to execution.speed, with explicit canonical parameters taking precedence.
  Use the existing profile compiler and reject unavailable controls. Preserve
  original native/run request digests when no new preference fields are supplied;
  draft digests must distinguish actor and explicit inputs from inherited defaults.
  Keep historical digests intact and document the required redraft on old retries.
- Persist selected plugin defaults in plans; until plugin consumption is implemented,
  direct runs with those defaults must refuse instead of silently ignoring them.
- Verify settings readback and owner isolation, changed defaults after draft and
  after atomic admission, replay with an unavailable defaults store, actual provider
  bytes and independent-worker recovery, then run the required repository gates.
