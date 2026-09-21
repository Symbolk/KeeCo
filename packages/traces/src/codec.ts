import { createHash } from 'node:crypto';
import { gzipSync, gunzipSync } from 'node:zlib';
import { TRACE_ARCHIVE_SCHEMA } from './keys.js';

/** Gzip archive envelope for one trace row. Integrity is anchored on the
 *  stored bytes: the ledger records sha256(gzipped) + byte length, and cold
 *  reads verify both before handing a trace back (no smoke data). */

export interface TraceArchiveEnvelope<TTrace> {
  readonly schema: string;
  readonly archivedAt: string;
  readonly trace: TTrace;
}

export interface EncodedTraceArchive {
  readonly body: Buffer;
  readonly sha256: string;
  readonly bytes: number;
}

export function encodeTraceArchive<TTrace>(trace: TTrace, now = new Date()): EncodedTraceArchive {
  const envelope: TraceArchiveEnvelope<TTrace> = {
    schema: TRACE_ARCHIVE_SCHEMA,
    archivedAt: now.toISOString(),
    trace
  };
  const body = gzipSync(Buffer.from(JSON.stringify(envelope), 'utf8'));
  return { body, sha256: createHash('sha256').update(body).digest('hex'), bytes: body.length };
}

export function decodeTraceArchive<TTrace>(body: Buffer): TTrace {
  const envelope = JSON.parse(gunzipSync(body).toString('utf8')) as TraceArchiveEnvelope<TTrace>;
  if (envelope.schema !== TRACE_ARCHIVE_SCHEMA) {
    throw new Error(`Unsupported trace archive schema: ${String(envelope.schema)}`);
  }
  return envelope.trace;
}
