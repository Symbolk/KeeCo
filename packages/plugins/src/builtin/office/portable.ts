/**
 * Portable subset entry for `@keeco/plugins/builtin/office` (phase 5d,
 * 2026-10-23).
 *
 * The office builtin's full barrel closes over Node-only document engines
 * (pdf-format pulls @napi-rs/canvas; the service pulls fs/path tooling).
 * Execution-plane's session document-context lane reaches the builtin for
 * ONE value: `reviewScopeValid` — the pure P14-5b review-scope rule (and
 * its ReviewScope type) — plus the AttachmentUnderstanding/AttachmentText
 * types the attachment seams declare. `review-scope.ts` is pure (its only
 * imports are the document domain's types module), so the trusted mobile
 * bundle aliases `@keeco/plugins/builtin/office` here; Node consumers keep
 * the full barrel.
 */
export * from './service/src/review-scope.js';
