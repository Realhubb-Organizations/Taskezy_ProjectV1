-- 071: A booking is unique per phone number.
--
-- Only one active (not cancelled) booking may carry a given lead_phone_number.
-- Cancelled bookings don't count, so a number can be booked again after its
-- booking is cancelled. The server checks this first and shows a readable
-- message (salesTracker.service.ts); this index stops two saves racing.
--
-- If active duplicates already exist, this stops and lists them: cancel the
-- extra booking(s) in the Sales Tracker, then run it again.
--
-- Run as the table owner (taskezy_admin) BEFORE deploying the server.
-- Safe to re-run.

DO $$
DECLARE
  dupes TEXT;
BEGIN
  SELECT string_agg(format('%s (%s bookings: %s)', lead_phone_number, n, ids), E'\n')
    INTO dupes
    FROM (SELECT lead_phone_number, count(*) AS n, string_agg(booking_id::text, ', ') AS ids
            FROM booked_users
           WHERE NOT is_cancelled
           GROUP BY lead_phone_number
          HAVING count(*) > 1) d;
  IF dupes IS NOT NULL THEN
    RAISE EXCEPTION E'Active bookings share a phone number. Cancel the extras, then re-run 071:\n%', dupes;
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_booked_users_phone
  ON booked_users (lead_phone_number)
  WHERE NOT is_cancelled;
