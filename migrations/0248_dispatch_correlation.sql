-- Upstream/attempt correlation for receipt-driven release after owner crashes.
-- Correlation is an external protocol marker, separate from the queue entity ID.
ALTER TABLE resource_dispatch_queue ADD COLUMN request_id text;
CREATE INDEX resource_dispatch_queue_request ON resource_dispatch_queue(request_id);
