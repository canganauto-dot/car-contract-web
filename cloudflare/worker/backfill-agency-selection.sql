-- Run after runtime.sql on existing installs. Recover the most recent
-- unchecked -> checked transition, ignoring notes written while checked.
-- Existing queue positions and issued requests are never rewritten.
WITH events AS (
  SELECT i.id AS item_id, a.rowid AS event_id,
         json_extract(CASE WHEN json_valid(a.detail) THEN a.detail ELSE '{}' END, '$.received') AS checked
  FROM app__audit_events a
  JOIN contract_private__agency_items i ON i.id=a.entity_id AND i.workspace=a.company_id
  WHERE a.action='agency_save' AND a.entity_type='agency'
    AND i.active=1 AND i.received=1 AND i.batch_id IS NULL
    AND NOT EXISTS (SELECT 1 FROM cf_agency_selection q WHERE q.item_id=i.id)
), transitions AS (
  SELECT item_id,event_id,checked,
         lag(checked,1,0) OVER (PARTITION BY item_id ORDER BY event_id) AS previous
  FROM events WHERE checked IN (0,1)
)
INSERT INTO cf_agency_selection(item_id)
SELECT item_id FROM transitions WHERE checked=1 AND previous=0
GROUP BY item_id ORDER BY max(event_id);
