-- Keep FIFO independent of the caller's waiting deadline. Existing rows stay ahead.
ALTER TABLE resource_dispatch_queue ADD COLUMN position bigint NOT NULL DEFAULT 0;
CREATE INDEX resource_dispatch_queue_order ON resource_dispatch_queue(resource,state,actor,position,id);
