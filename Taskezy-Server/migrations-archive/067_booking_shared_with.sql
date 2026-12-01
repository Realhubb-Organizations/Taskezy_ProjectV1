-- 067: Bookings can be shared with a second salesperson ("Shared With").
--
-- Optional. The name is stored next to the id, same as employee_id /
-- salesperson_name, so the booking keeps showing it if the user is removed.
--
-- Run as the table owner (taskezy_admin) BEFORE deploying the server.
-- Safe to re-run.

ALTER TABLE booked_users ADD COLUMN IF NOT EXISTS shared_with_employee_id UUID REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE booked_users ADD COLUMN IF NOT EXISTS shared_with_name TEXT;
