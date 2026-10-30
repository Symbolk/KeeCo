import assert from 'node:assert/strict';

// Caller owns the transaction and backup. Preserve supplier receipts and pricing;
// only waive the member's liability and release its quota holds. The monthly
// settlement service must honor legacy_quota_exempt for late receipts.
export async function refundHighlightsIncident(
  client,
  { tenantId, entries, auditId, auditAction = 'highlights.incident_quota_refund' }
) {
  await client.query("SELECT pg_advisory_xact_lock(hashtext('monthly-budget'),hashtext($1))", [
    tenantId
  ]);
  const records = [],
    deltas = new Map();
  const seen = new Set();
  for (const entry of entries) {
    assert(!seen.has(entry.requestId), 'duplicate refund request');
    seen.add(entry.requestId);
    const e = (
      await client.query(
        'SELECT * FROM usage_events WHERE tenant_id=$1 AND request_id=$2 FOR UPDATE',
        [tenantId, entry.requestId]
      )
    ).rows[0];
    assert(e && e.subject_user_id === entry.userId, 'refund identity changed');
    if (e.legacy_quota_exempt) continue;
    const trace = (
      await client.query(
        "SELECT request_snapshot#>>'{contextPack,inputDigest}' AS digest FROM request_traces WHERE tenant_id=$1 AND request_id=$2",
        [tenantId, entry.requestId]
      )
    ).rows[0];
    assert.equal(trace?.digest, entry.digest, 'refund input evidence changed');
    const r = (
      await client.query(
        'SELECT * FROM monthly_quota_reservations WHERE tenant_id=$1 AND request_id=$2 FOR UPDATE',
        [tenantId, entry.requestId]
      )
    ).rows[0];
    assert(
      r && ['settled', 'reserved', 'uncertain'].includes(r.state),
      'unsupported reservation state'
    );
    const quotas = (
      await client.query(
        'SELECT q.* FROM monthly_quotas q JOIN monthly_quota_reservation_subjects s ON s.quota_id=q.id WHERE s.reservation_id=$1 ORDER BY q.id FOR UPDATE OF q',
        [r.id]
      )
    ).rows;
    assert(quotas.length > 0, 'missing quota associations');
    const settled = r.state === 'settled';
    const amounts = [
      settled ? r.actual_tokens : '0',
      settled ? r.actual_cost : '0',
      settled ? '0' : r.estimated_tokens,
      settled ? '0' : r.estimated_cost
    ];
    assert(
      amounts.every((x) => x != null),
      'missing ledger amounts'
    );
    for (const q of quotas) {
      const changed = await client.query(
        `UPDATE monthly_quotas SET used_tokens=used_tokens-$2,used_cost=used_cost-$3,reserved_tokens=reserved_tokens-$4,reserved_cost=reserved_cost-$5,updated_at=now()
       WHERE id=$1 AND used_tokens>=$2 AND used_cost>=$3 AND reserved_tokens>=$4 AND reserved_cost>=$5 RETURNING id`,
        [q.id, ...amounts]
      );
      assert.equal(changed.rowCount, 1, 'quota underflow');
      if (!deltas.has(q.id)) deltas.set(q.id, q);
    }
    if (!settled)
      await client.query(
        'UPDATE monthly_quota_reservations SET estimated_tokens=0,estimated_cost=0,updated_at=now() WHERE id=$1',
        [r.id]
      );
    await client.query('UPDATE usage_events SET legacy_quota_exempt=true WHERE id=$1', [e.id]);
    records.push({
      requestId: entry.requestId,
      reason: entry.reason,
      digest: entry.digest,
      usageBefore: e,
      reservationBefore: r,
      quotaIds: quotas.map((q) => q.id)
    });
  }
  if (records.length)
    await client.query(
      'INSERT INTO ops_audit_trail(id,action,resource_id,note) VALUES($1,$2,$3,$4)',
      [
        auditId,
        auditAction,
        tenantId,
        JSON.stringify({
          authorization:
            'User requested refunding anomalous background retries for liurui and all similarly affected users',
          records,
          quotasBefore: [...deltas.values()],
          supplierReceiptsPreserved: true
        })
      ]
    );
  return {
    auditId,
    refundedRequests: records.map((x) => x.requestId),
    quotasBefore: [...deltas.values()]
  };
}
