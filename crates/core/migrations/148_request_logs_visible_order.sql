-- Cover the visibility check when skipping rows, without adding another index per write.
DROP INDEX IF EXISTS idx_request_logs_created_at_id;
CREATE INDEX IF NOT EXISTS idx_request_logs_created_at_id ON request_logs(created_at DESC, id DESC, cleared_at);
-- Keep time-bounded status counts covered too, so the planner can still use the status range.
DROP INDEX IF EXISTS idx_request_logs_status_code_created_at_id;
CREATE INDEX idx_request_logs_status_code_created_at_id ON request_logs(status_code, created_at DESC, id DESC, cleared_at);
