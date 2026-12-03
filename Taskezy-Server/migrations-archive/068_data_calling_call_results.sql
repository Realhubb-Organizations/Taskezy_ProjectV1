-- 068: Data Calling call results are now Connected / Call Back / RNR / Not Reachable.
--
--   Connected      -> sub-status required: Qualified / Unqualified
--   Not Reachable  -> sub-status required: Switch Off / Invalid Number / Never Responded / Out of Service
--   Call Back, RNR -> no sub-status
--
-- Old values (decided by Priya, 3 Dec 2026):
--   Called        -> RNR
--   Wrong Number  -> Not Reachable · Invalid Number
--   Not Reachable -> stays Not Reachable (no sub-status; old rows only)
--
-- Deleted Data Calling leads keep their old values in their archive snapshot;
-- the app maps those the same way when it reads them.
--
-- Run as the table owner (taskezy_admin) BEFORE deploying the server.
-- Safe to re-run.

BEGIN;

-- 1. Drop the old checks on call_status / call_sub_status (whatever they are named).
DO $$
DECLARE c record;
BEGIN
  FOR c IN
    SELECT conname FROM pg_constraint
    WHERE conrelid = 'leads'::regclass AND contype = 'c'
      AND (pg_get_constraintdef(oid) ILIKE '%call_status%' OR pg_get_constraintdef(oid) ILIKE '%call_sub_status%')
  LOOP
    EXECUTE format('ALTER TABLE leads DROP CONSTRAINT %I', c.conname);
  END LOOP;
END $$;

-- 2. Move old values. call_status_at is left as it was, so reports keep
--    counting each result on the day it was really set.
UPDATE leads SET call_status = 'RNR', call_sub_status = NULL WHERE call_status = 'Called';
UPDATE leads SET call_status = 'Not Reachable', call_sub_status = 'Invalid Number' WHERE call_status = 'Wrong Number';

-- 3. New checks.
ALTER TABLE leads ADD CONSTRAINT leads_call_status_check
  CHECK (call_status IS NULL OR call_status IN ('Connected', 'Call Back', 'RNR', 'Not Reachable'));

ALTER TABLE leads ADD CONSTRAINT leads_call_sub_status_check
  CHECK (
    call_sub_status IS NULL
    OR (call_status = 'Connected' AND call_sub_status IN ('Qualified', 'Unqualified'))
    OR (call_status = 'Not Reachable' AND call_sub_status IN ('Switch Off', 'Invalid Number', 'Never Responded', 'Out of Service'))
  );

COMMIT;

-- Check (read-only): SELECT call_status, call_sub_status, count(*) FROM leads WHERE call_status IS NOT NULL GROUP BY 1, 2 ORDER BY 1, 2;
