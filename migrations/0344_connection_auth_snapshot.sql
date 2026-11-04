-- A reauthorization attempt must retain the connection version it began against.
-- Old pending attempts without a snapshot cannot publish over a changed connection.
ALTER TABLE connection_auth_attempts ADD COLUMN connection_snapshot jsonb;
