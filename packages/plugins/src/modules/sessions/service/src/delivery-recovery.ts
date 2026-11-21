import type { DeliveryManifest } from '@keeco/contracts';

const prefix = 'delivery:';
const receiptSegment = ':receipt:';
type ReceiptOutcome = DeliveryManifest['receipts'][number]['outcome'];
const terminalOutcomes: readonly ReceiptOutcome[] = ['succeeded', 'failed'];

export function isTerminalReceipt(outcome: ReceiptOutcome) {
  return terminalOutcomes.includes(outcome);
}

export function deliveryReceiptEventId(manifest: string, target: string, outcome: string) {
  return `${prefix}${manifest}${receiptSegment}${target}:${outcome}`;
}

export interface DeliveryRecoveryCursor {
  manifestId: string;
  targetId: string;
}

export function pendingDeliveryTargetsQuery(
  dialect: 'pg' | 'sqlite',
  limit: number,
  after?: DeliveryRecoveryCursor,
  hasEventLog = true
) {
  const pg = dialect === 'pg';
  const targets = pg ? 'unnest(m.executing_targets) t(value)' : 'json_each(m.executing_targets) t';
  const receipts = pg ? 'jsonb_array_elements(m.receipts) r(value)' : 'json_each(m.receipts) r';
  const owned = pg ? 'keeco_owns_execution(m.execution_scope)' : "m.execution_scope='local'";
  const eventKey = `'${prefix}' || m.id || '${receiptSegment}' || t.value || ':' || (r.value->>'outcome')`;
  const limitParam = pg ? '$1' : '?1';
  const manifestParam = pg ? '$2' : '?2',
    targetParam = pg ? '$3' : '?3';
  const rotation = after
    ? `CASE WHEN (m.id,t.value) > (${manifestParam},${targetParam}) THEN 0 ELSE 1 END,`
    : '';
  const missingEvent = hasEventLog
    ? `NOT EXISTS (SELECT 1 FROM session_events e WHERE e.session_id=m.session_id AND e.source_kind='session'
          AND e.type='delivery.receipt' AND e.source_event_id=${eventKey})`
    : 'TRUE';
  // Repair durable receipts first. Within each group continue after the last attempted
  // target, wrapping once so claims awaiting manual reconciliation cannot block the queue.
  return {
    sql: `SELECT m.tenant_id,m.id,t.value AS target_id
      FROM session_delivery_manifests m CROSS JOIN ${targets}
      LEFT JOIN ${receipts} ON r.value->>'targetId'=t.value
        AND r.value->>'outcome' IN (${terminalOutcomes.map((outcome) => `'${outcome}'`).join(',')})
      WHERE ${owned} AND m.status IN ('executing','partial','completed','failed')
        AND (r.value IS NULL OR ${missingEvent})
      ORDER BY (r.value IS NULL),${rotation} m.id,t.value LIMIT ${limitParam}`,
    params: [
      Math.max(1, Math.min(100, limit)),
      ...(after ? [after.manifestId, after.targetId] : [])
    ]
  };
}
