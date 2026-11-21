import type { SessionSqliteDatabase } from '@keeco/session';
import { memoryWithdrawalRule, withdrawnHighlightContent } from './retention.js';

const memorySource = (facts: string) => `json_extract(${facts},'$.source.kind')='memory_record'`;
const sourceId = (facts: string) => `json_extract(${facts},'$.source.id')`;
const revision = (facts: string) => `json_extract(${facts},'$.occurrence.revision')`;
const itemSource = (facts: string) =>
  `json_extract(${facts},'$.source.kind') IN ('session_item','artifact_version')`;

// json_patch removes null-valued keys. json_set keeps the public nullable fields and
// the legacy snapshot shape intact. All paths/values below come from the domain mask.
function scrub(where: (facts: string) => string) {
  const fields = Object.entries({
    ...withdrawnHighlightContent('来源已不可用'),
    'source.available': false,
    'source.locator': null,
    redacted: true
  }).map(([key, value]) => `'$.${key}',json('${JSON.stringify(value).replaceAll("'", "''")}')`);
  const set = `facts=json_set(facts,${fields.join(',')},'$.revision',COALESCE(json_extract(facts,'$.revision'),0)+1)`;
  return ['highlights', 'host_highlight_facts_backup']
    .map(
      (table) =>
        `UPDATE ${table} SET ${set} WHERE COALESCE(json_extract(facts,'$.redacted'),0)=0 AND (${where(table + '.facts')});`
    )
    .join('\n');
}

export const itemRetentionMigration = [
  {
    script: true,
    sql: `
    CREATE TRIGGER highlights_withdraw_item BEFORE DELETE ON session_items BEGIN
      ${scrub(
        (facts) => `(${itemSource(facts)} AND ${sourceId(facts)}=OLD.id) OR EXISTS (
        SELECT 1 FROM json_each(${facts},'$.evidence') evidence WHERE evidence.value->>'itemId'=OLD.id)`
      )}
    END;
    ${scrub(
      (
        facts
      ) => `(${itemSource(facts)} AND NOT EXISTS (SELECT 1 FROM session_items i WHERE i.id=${sourceId(facts)}))
      OR EXISTS (SELECT 1 FROM json_each(${facts},'$.evidence') evidence
        WHERE NOT EXISTS (SELECT 1 FROM session_items i WHERE i.id=evidence.value->>'itemId'))`
    )}
  `
  }
];

// An unchanged body or a change that contains the complete old body preserves its highlights.
function memoryWithdrawn(before: string, after: string) {
  const oldBody = `json_extract(${before},'$.body')`;
  const newBody = `json_extract(${after},'$.body')`;
  return `(WITH content_change AS (SELECT
    COALESCE(json_extract(${after},'$.deleted'),0) AS deleted,
    ${oldBody} IS ${newBody} AS unchanged,
    ${oldBody} IS NOT NULL AND instr(COALESCE(${newBody},''),${oldBody})>0 AS contains_old)
    ${memoryWithdrawalRule})`;
}

const memoryRetentionMigration = [
  {
    script: true,
    sql: `
    CREATE TRIGGER highlights_withdraw_memory_update BEFORE UPDATE OF facts ON memory_records
    WHEN ${memoryWithdrawn('OLD.facts', 'NEW.facts')} BEGIN
      ${scrub((facts) => `${memorySource(facts)} AND ${sourceId(facts)}=OLD.id`)}
    END;
    CREATE TRIGGER highlights_withdraw_memory_delete BEFORE DELETE ON memory_records BEGIN
      ${scrub((facts) => `${memorySource(facts)} AND ${sourceId(facts)}=OLD.id`)}
    END;
    ${scrub(
      (facts) => `${memorySource(facts)} AND NOT EXISTS (
      SELECT 1 FROM memory_records r WHERE r.id=${sourceId(facts)}
      AND NOT json_extract(r.facts,'$.deleted')
      AND (${revision(facts)}=r.revision OR (
        ${revision(facts)}<r.revision AND
        (SELECT count(*) FROM memory_versions v WHERE v.record_id=r.id AND v.revision BETWEEN ${revision(facts)} AND r.revision)=r.revision-${revision(facts)}+1
        AND NOT EXISTS (SELECT 1 FROM memory_versions v LEFT JOIN memory_versions prior
          ON prior.record_id=v.record_id AND prior.revision=v.revision-1
          WHERE v.record_id=r.id AND v.revision BETWEEN ${revision(facts)} AND r.revision
          AND (json_extract(v.data,'$.erased') OR json_extract(v.data,'$.deleted') OR
            (v.revision>${revision(facts)} AND ${memoryWithdrawn('prior.data', 'v.data')})))
      )))`
    )}
  `
  }
];

const initialized = new WeakSet<Pick<SessionSqliteDatabase, 'query' | 'migrate'>>();

/** Both domains are optional. The second one to initialize installs the transactional projection. */
export async function enableMemoryHighlightRetention(
  db: Pick<SessionSqliteDatabase, 'query' | 'migrate'>
) {
  if (initialized.has(db)) return;
  const { rows } =
    await db.query(`SELECT 1 FROM keeco_schema_versions WHERE domain='highlights' AND version>=3
    AND EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='memory_records')`);
  if (!rows.length) return;
  await db.migrate('highlight-memory-withdrawal', 1, memoryRetentionMigration);
  initialized.add(db);
}
