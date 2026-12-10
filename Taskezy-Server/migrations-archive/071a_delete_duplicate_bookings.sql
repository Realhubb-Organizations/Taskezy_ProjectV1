-- 071a: Delete the duplicate bookings found before 071 (unique phone per booking).
--
-- Decided by Bhavuk, 10 Dec 2026: these three are duplicates and are deleted
-- outright (not cancelled), with their brokerage details and payments.
--
-- Run as the table owner (taskezy_admin) BEFORE 071_booking_unique_phone.sql.
-- Step 1 only reads. Step 2 deletes, and stops without deleting anything if a
-- booking listed here is the only active booking for its phone number (it
-- wouldn't be a duplicate then). Safe to re-run: rows already gone are skipped.

-- Step 1: preview. Every active booking sharing a phone with the three, so
-- you can see which one stays.
SELECT b.booking_id,
       b.booking_id IN ('21514e7a-f946-4ed3-80c3-681cd3ae5e05',
                        '3c78feb7-5142-4bc2-a23a-1b865ed8f62a',
                        'ec863e32-0b36-4218-8d68-4081225877bc') AS to_delete,
       b.lead_phone_number, b.lead_name, b.property_name, b.unit_number, b.booking_date,
       (SELECT count(*) FROM brokerage_details d WHERE d.booking_id = b.booking_id) AS brokerage_rows,
       (SELECT count(*) FROM brokerage_payments p JOIN brokerage_details d USING (brokerage_id)
         WHERE d.booking_id = b.booking_id) AS payment_rows
  FROM booked_users b
 WHERE NOT b.is_cancelled
   AND b.lead_phone_number IN (SELECT lead_phone_number FROM booked_users
                                WHERE booking_id IN ('21514e7a-f946-4ed3-80c3-681cd3ae5e05',
                                                     '3c78feb7-5142-4bc2-a23a-1b865ed8f62a',
                                                     'ec863e32-0b36-4218-8d68-4081225877bc'))
 ORDER BY b.lead_phone_number, to_delete, b.booking_date;

-- Step 2: delete.
BEGIN;

DO $$
DECLARE
  ids UUID[] := ARRAY['21514e7a-f946-4ed3-80c3-681cd3ae5e05',
                      '3c78feb7-5142-4bc2-a23a-1b865ed8f62a',
                      'ec863e32-0b36-4218-8d68-4081225877bc']::uuid[];
  orphaned TEXT;
BEGIN
  -- Each phone must keep at least one active booking after the delete.
  SELECT string_agg(DISTINCT x.lead_phone_number, ', ') INTO orphaned
    FROM booked_users x
   WHERE x.booking_id = ANY(ids)
     AND NOT EXISTS (SELECT 1 FROM booked_users k
                      WHERE k.lead_phone_number = x.lead_phone_number
                        AND NOT k.is_cancelled
                        AND k.booking_id <> ALL(ids));
  IF orphaned IS NOT NULL THEN
    RAISE EXCEPTION 'Deleting these would leave no booking for: %. Nothing was deleted.', orphaned;
  END IF;

  DELETE FROM brokerage_payments
   WHERE brokerage_id IN (SELECT brokerage_id FROM brokerage_details WHERE booking_id = ANY(ids));
  DELETE FROM brokerage_details WHERE booking_id = ANY(ids);
  DELETE FROM booked_users WHERE booking_id = ANY(ids);
END $$;

COMMIT;
