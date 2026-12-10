-- 070: Data Calling history per salesperson (Bhavuk, Dec 2026).
--
-- Data Calling Analytics' Salesperson Performance used to count every lead
-- under whoever has it NOW, so moving Navdeep's August leads to Ravi took
-- them (and their results) out of Navdeep's numbers. Now:
--
--   1. dc_assignment_history — one row each time a Data Calling lead is given
--      to a salesperson. Never deleted (no FK to leads), so a lead that is
--      later reassigned or deleted still counts for whoever had it.
--   2. dc_agent_results — each salesperson's own last result on each lead
--      (call status / sub-status / when / lead status). Kept when the lead
--      moves on, so Navdeep keeps his "Qualified".
--   3. A reassigned Data Calling lead starts fresh for the new salesperson
--      (Bhavuk): call result cleared, status New Lead, back on the Data
--      Calling list (also if it was qualified and on the Leads page).
--      Not for revived leads (a fresh Meta/Google enquiry) and never for
--      ordinary Meta / Google / Website leads.
--
-- All three are done by triggers on leads, so every way of assigning
-- (single reassign, bulk reshuffle, upload, round robin…) is covered.
--
-- 4. Fills in the past as well as it can: current owner and result for
--    every Data Calling lead, earlier owners from the "Reassigned to <name>"
--    activity log, and deleted leads from their archive. The owner before a
--    lead's first reassignment is only known when it was reassigned once.
--
-- Run as the table owner (taskezy_admin) BEFORE deploying the server.
-- Safe to re-run.

BEGIN;

CREATE TABLE IF NOT EXISTS dc_assignment_history (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  lead_id     UUID NOT NULL,              -- no FK: kept after the lead is deleted
  agent_id    UUID NOT NULL REFERENCES users(id),
  assigned_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_dc_assignment_history_agent ON dc_assignment_history (agent_id, assigned_at);
CREATE INDEX IF NOT EXISTS idx_dc_assignment_history_lead ON dc_assignment_history (lead_id);

CREATE TABLE IF NOT EXISTS dc_agent_results (
  lead_id         UUID NOT NULL,          -- no FK: kept after the lead is deleted
  agent_id        UUID NOT NULL REFERENCES users(id),
  call_status     TEXT,
  call_sub_status TEXT,
  call_status_at  TIMESTAMPTZ,
  status_code     TEXT,
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (lead_id, agent_id)
);
CREATE INDEX IF NOT EXISTS idx_dc_agent_results_agent ON dc_agent_results (agent_id);

GRANT SELECT, INSERT, UPDATE ON dc_assignment_history, dc_agent_results TO taskezy_app;

-- 3. Reassigned Data Calling lead starts fresh (BEFORE: changes the row itself).
CREATE OR REPLACE FUNCTION dc_reassigned_lead_starts_fresh() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.sub_source IS NOT NULL AND NEW.revived_at IS NULL
     AND NEW.assigned_agent_id IS DISTINCT FROM OLD.assigned_agent_id THEN
    NEW.call_status := NULL;
    NEW.call_sub_status := NULL;
    NEW.call_status_at := NULL;
    NEW.status_code := 'NEW_LEAD';
    NEW.removed_from_data_calling_at := NULL;
    -- A qualified lead had moved to the Leads page (source "Data"); back to Data Calling.
    IF NEW.source = 'Data' THEN NEW.source := 'Bulk Upload'; END IF;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS leads_dc_reassigned_starts_fresh ON leads;
CREATE TRIGGER leads_dc_reassigned_starts_fresh
  BEFORE UPDATE OF assigned_agent_id ON leads
  FOR EACH ROW EXECUTE FUNCTION dc_reassigned_lead_starts_fresh();

-- 1 + 2. History (AFTER: sees the final row).
CREATE OR REPLACE FUNCTION dc_record_history() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.sub_source IS NULL THEN RETURN NULL; END IF;

  IF TG_OP = 'INSERT' OR NEW.assigned_agent_id IS DISTINCT FROM OLD.assigned_agent_id THEN
    INSERT INTO dc_assignment_history (lead_id, agent_id, assigned_at)
    VALUES (NEW.id, NEW.assigned_agent_id, CASE WHEN TG_OP = 'INSERT' THEN COALESCE(NEW.created_at, now()) ELSE now() END);
    IF TG_OP = 'UPDATE' AND NEW.revived_at IS NULL THEN
      INSERT INTO lead_logs (lead_id, user_id, user_name_snapshot, message)
      VALUES (NEW.id, NULL, 'System', 'Reassigned Data Calling lead starts fresh: call result cleared, status New Lead.');
    END IF;
  END IF;

  -- A result set while the same salesperson has the lead is theirs. (On a
  -- reassignment the cleared result belongs to nobody — skipped.)
  IF NEW.call_status IS NOT NULL AND (
       TG_OP = 'INSERT' OR (
         NEW.assigned_agent_id IS NOT DISTINCT FROM OLD.assigned_agent_id AND (
           NEW.call_status IS DISTINCT FROM OLD.call_status OR
           NEW.call_sub_status IS DISTINCT FROM OLD.call_sub_status OR
           NEW.call_status_at IS DISTINCT FROM OLD.call_status_at OR
           NEW.status_code IS DISTINCT FROM OLD.status_code))) THEN
    INSERT INTO dc_agent_results (lead_id, agent_id, call_status, call_sub_status, call_status_at, status_code, updated_at)
    VALUES (NEW.id, NEW.assigned_agent_id, NEW.call_status, NEW.call_sub_status, NEW.call_status_at, NEW.status_code, now())
    ON CONFLICT (lead_id, agent_id) DO UPDATE
      SET call_status = EXCLUDED.call_status, call_sub_status = EXCLUDED.call_sub_status,
          call_status_at = EXCLUDED.call_status_at, status_code = EXCLUDED.status_code, updated_at = now();
  END IF;
  RETURN NULL;
END $$;

DROP TRIGGER IF EXISTS leads_dc_record_history ON leads;
CREATE TRIGGER leads_dc_record_history
  AFTER INSERT OR UPDATE OF assigned_agent_id, call_status, call_sub_status, call_status_at, status_code ON leads
  FOR EACH ROW EXECUTE FUNCTION dc_record_history();

-- 4. The past (only when nothing was recorded yet, so re-running adds nothing).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM dc_assignment_history) THEN RETURN; END IF;

  -- Salespeople by full name (only names that belong to one person).
  CREATE TEMP TABLE dc_names ON COMMIT DROP AS
    SELECT first_name || COALESCE(' ' || last_name, '') AS name, (array_agg(id))[1] AS id
    FROM users GROUP BY 1 HAVING count(*) = 1;

  -- Earlier owners: every "Reassigned to <name>" log on a Data Calling lead.
  INSERT INTO dc_assignment_history (lead_id, agent_id, assigned_at)
  SELECT ll.lead_id, n.id, ll.created_at
  FROM lead_logs ll
  JOIN leads l ON l.id = ll.lead_id AND l.sub_source IS NOT NULL
  JOIN dc_names n ON n.name = substring(ll.message from '^Reassigned to (.*?)(\. Note:.*)?$')
  WHERE ll.message LIKE 'Reassigned to %';

  -- The first owner, when the lead was reassigned exactly once (previous_agent_id).
  INSERT INTO dc_assignment_history (lead_id, agent_id, assigned_at)
  SELECT l.id, l.previous_agent_id, l.created_at
  FROM leads l
  WHERE l.sub_source IS NOT NULL AND l.previous_agent_id IS NOT NULL
    AND (SELECT count(*) FROM lead_logs ll WHERE ll.lead_id = l.id AND ll.message LIKE 'Reassigned to %') <= 1
    AND EXISTS (SELECT 1 FROM users u WHERE u.id = l.previous_agent_id);

  -- The current owner, unless a log row already has them.
  INSERT INTO dc_assignment_history (lead_id, agent_id, assigned_at)
  SELECT l.id, l.assigned_agent_id, COALESCE(l.reassigned_at, l.created_at)
  FROM leads l
  WHERE l.sub_source IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM dc_assignment_history h WHERE h.lead_id = l.id AND h.agent_id = l.assigned_agent_id);

  -- Deleted Data Calling leads: whoever had them when deleted.
  INSERT INTO dc_assignment_history (lead_id, agent_id, assigned_at)
  SELECT DISTINCT ON (a.lead_id) a.lead_id, (a.lead_snapshot->>'assigned_agent_id')::uuid,
         COALESCE((a.lead_snapshot->>'reassigned_at')::timestamptz, (a.lead_snapshot->>'created_at')::timestamptz, a.deleted_at)
  FROM lead_deletion_archive a
  WHERE a.restored_at IS NULL AND a.lead_snapshot->>'sub_source' IS NOT NULL
    AND EXISTS (SELECT 1 FROM users u WHERE u.id = (a.lead_snapshot->>'assigned_agent_id')::uuid)
    AND NOT EXISTS (SELECT 1 FROM leads l WHERE l.id = a.lead_id)
  ORDER BY a.lead_id, a.deleted_at DESC;

  -- Results: each lead's current result belongs to its current owner.
  INSERT INTO dc_agent_results (lead_id, agent_id, call_status, call_sub_status, call_status_at, status_code)
  SELECT l.id, l.assigned_agent_id, l.call_status, l.call_sub_status, l.call_status_at, l.status_code
  FROM leads l
  WHERE l.sub_source IS NOT NULL AND l.call_status IS NOT NULL
  ON CONFLICT DO NOTHING;

  -- …and a deleted lead's to whoever had it (old values mapped as in migration 068).
  INSERT INTO dc_agent_results (lead_id, agent_id, call_status, call_sub_status, call_status_at, status_code)
  SELECT DISTINCT ON (a.lead_id) a.lead_id, (a.lead_snapshot->>'assigned_agent_id')::uuid,
         CASE a.lead_snapshot->>'call_status' WHEN 'Called' THEN 'RNR' WHEN 'Wrong Number' THEN 'Not Reachable' ELSE a.lead_snapshot->>'call_status' END,
         CASE a.lead_snapshot->>'call_status' WHEN 'Called' THEN NULL WHEN 'Wrong Number' THEN 'Invalid Number' ELSE a.lead_snapshot->>'call_sub_status' END,
         (a.lead_snapshot->>'call_status_at')::timestamptz,
         a.lead_snapshot->>'status_code'
  FROM lead_deletion_archive a
  WHERE a.restored_at IS NULL AND a.lead_snapshot->>'sub_source' IS NOT NULL
    AND a.lead_snapshot->>'call_status' IS NOT NULL
    AND EXISTS (SELECT 1 FROM users u WHERE u.id = (a.lead_snapshot->>'assigned_agent_id')::uuid)
    AND NOT EXISTS (SELECT 1 FROM leads l WHERE l.id = a.lead_id)
  ORDER BY a.lead_id, a.deleted_at DESC
  ON CONFLICT DO NOTHING;
END $$;

COMMIT;
