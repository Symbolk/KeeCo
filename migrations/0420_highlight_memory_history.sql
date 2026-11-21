-- 0232 favorites could predate the withdrawal triggers. Recover the earliest
-- revision still safe to quote, including replacement followed by restoration.
WITH history AS (
  SELECT v.record_id,v.revision,v.data,
    lag(v.revision) OVER versions AS prior_revision,
    lag(v.data->>'body') OVER versions AS prior_body
  FROM memory_versions v JOIN memory_records r ON r.id=v.record_id AND v.revision<=r.revision
  WINDOW versions AS (PARTITION BY v.record_id ORDER BY v.revision)
), boundaries AS (
  SELECT record_id,max(CASE
    WHEN data->>'erased'='true' OR data->>'deleted'='true' THEN revision::bigint+1
    WHEN prior_revision IS NULL OR revision-prior_revision<>1 OR
      highlight_withdraws_memory(prior_body,data->>'body',false) THEN revision
    ELSE 0 END) AS earliest
  FROM history GROUP BY record_id
), retention AS (
  SELECT r.id,greatest(b.earliest, CASE
    WHEN r.deleted THEN r.revision::bigint+1
    WHEN tip.revision IS NULL OR highlight_withdraws_memory(tip.data->>'body',r.body,false) THEN r.revision
    ELSE 1 END) AS earliest
  FROM memory_records r LEFT JOIN boundaries b ON b.record_id=r.id
  LEFT JOIN memory_versions tip ON tip.record_id=r.id AND tip.revision=r.revision
), marks AS (
  SELECT id,source_id,coalesce(source_locator->>'revision',occurrence->>'revision',
    CASE WHEN starts_with(source_event_key,'memory:'||source_id||':')
      THEN substr(source_event_key,length(source_id)+9) END) AS marked
  FROM highlights WHERE source_kind='memory_record' AND NOT redacted
), withdrawn AS (
  UPDATE highlights h SET redacted=true,revision=h.revision+1,updated_at=now()
  FROM marks m JOIN retention r ON r.id=m.source_id
  WHERE h.id=m.id AND CASE WHEN m.marked ~ '^[0-9]{1,10}$' THEN m.marked::bigint ELSE 1 END < r.earliest
  RETURNING h.id
), jobs AS (
  UPDATE highlight_discovery_jobs j SET redacted=true FROM retention r
  WHERE j.stream='memory' AND j.source_id=r.id AND NOT j.redacted
    AND CASE WHEN j.event_key ~ '^[0-9]{1,10}$' THEN j.event_key::bigint ELSE 1 END < r.earliest
)
UPDATE highlight_ops o SET detail='{}' FROM withdrawn h WHERE o.highlight_id=h.id;
