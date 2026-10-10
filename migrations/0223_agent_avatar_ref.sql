-- T1 (agent development plan): agent avatar identity moves server-side.
-- The conversational studio previously kept the picked avatar only in
-- localStorage (tlaic.agent-studio.avatar:<agentId>). The column stores the
-- persistence reference instead:
--   '/...'            — a bundled static asset path (library avatars)
--   'attachment:<id>' — an uploaded image on the existing agent attachment
--                       plane (DocumentAttachments.publish), referenced by id
-- NULL keeps the platform default. Data URLs are deliberately rejected: the
-- bytes belong in the attachment plane, not the agents row.
ALTER TABLE agents ADD COLUMN avatar_ref text;

ALTER TABLE agents ADD CONSTRAINT agents_avatar_ref_shape CHECK (
  avatar_ref IS NULL OR (
    length(avatar_ref) BETWEEN 1 AND 512
    AND (
      avatar_ref LIKE '/%'
      OR avatar_ref ~ '^attachment:[0-9a-f][0-9a-f-]{35}$'
    )
  )
);
