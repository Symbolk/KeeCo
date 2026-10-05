-- 0157_provider_spend_limit.sql
-- P12 (B04 模型预算/计费遵守回执幂等): provider-scoped hard spending cap.
--
-- budget-plugin.ts documented "financial reservations/hard spending caps are
-- not implemented" — the governed model path enforced rpm/tpm windows but had
-- no money ceiling at all. This column gives each provider row (per tenant
-- catalog) a nullable daily spend ceiling in micro-units (1e-6 of the pricing
-- currency), threaded exactly like rpm_limit/tpm_limit:
--
--   * null (default) — no cap; nothing changes for existing providers;
--   * >= 1 — the governed dispatch path pre-checks the tenant+provider spend
--     window before the call and charges each call's metered costMicros into
--     it afterwards, but ONLY on a 'recorded' ledger outcome: a replayed
--     requestId is a 'duplicate' and never re-charges the window, so the cap
--     obeys the same receipt idempotency as billing (V47 receipt truth: an
--     over-limit outcome refuses the NEXT call, never falsifies the settled
--     one).
--
-- bigint, not integer: micro-unit costs of large token volumes exceed int32.
--
-- Dev-plan note: written during P12 development and applied only at unified
-- verification (P16) or an explicit later operator request — never against a
-- live user database during development.

ALTER TABLE model_providers
  ADD COLUMN IF NOT EXISTS spend_limit_micros bigint;
