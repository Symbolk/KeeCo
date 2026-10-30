import assert from 'node:assert/strict';
import { refundHighlightsIncident } from './highlights-incident-refund.mjs';

// Only failed automatic extra attempts with the same authoritative input as
// their base dispatch are eligible. Successful retries keep their real cost.
export async function refundModelRetryIncident(client, input) {
  await client.query("SELECT pg_advisory_xact_lock(hashtext('monthly-budget'),hashtext($1))", [
    input.tenantId
  ]);
  for (const entry of input.entries) {
    assert(
      /^attempt:.+:recovery:[1-9][0-9]*$/.test(entry.requestId),
      'not an automatic extra attempt'
    );
    const baseId = entry.requestId.replace(/:recovery:[0-9]+$/, '');
    const rows = (
      await client.query(
        `SELECT t.request_id,t.request_snapshot#>>'{contextPack,inputDigest}' AS digest,
      e.status FROM request_traces t LEFT JOIN usage_events e ON e.tenant_id=t.tenant_id AND e.request_id=t.request_id
      WHERE t.tenant_id=$1 AND t.request_id=ANY($2::text[]) FOR UPDATE OF t`,
        [input.tenantId, [entry.requestId, baseId]]
      )
    ).rows;
    const base = rows.find((r) => r.request_id === baseId),
      extra = rows.find((r) => r.request_id === entry.requestId);
    assert(
      base?.digest && base.digest === entry.digest && extra?.digest === base.digest,
      'automatic retry input mismatch'
    );
    assert(
      ['failed', 'cancelled'].includes(extra.status),
      'successful or unfinished retry cannot be waived'
    );
  }
  return refundHighlightsIncident(client, {
    ...input,
    auditAction: 'model_retry.incident_quota_refund'
  });
}
