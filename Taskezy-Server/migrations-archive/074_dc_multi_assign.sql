-- 074: One Data Calling lead, several salespeople (Bhavuk, Dec 2026).
--
-- A Data Calling upload now gives every lead to EVERY salesperson picked
-- (50 leads x 5 people = 250 rows). Each salesperson works their own copy,
-- so their calls, results, notes and history never mix with anyone else's.
--
--   1. data_calling_lead_id — the Data Calling lead a row belongs to. Every
--      copy of the same uploaded lead shares it. A copy that qualifies and
--      moves to the Leads page keeps it, so it is always known to be a Data
--      Calling lead with its own history. NULL for ordinary leads (Meta,
--      Google, website, manual, Leads-page uploads).
--   2. A phone is still unique among ordinary leads. Data Calling copies may
--      share a phone (one per salesperson), also with an ordinary lead.
--
-- Run as the table owner (taskezy_admin) BEFORE deploying the server.
-- Safe to re-run.

BEGIN;

ALTER TABLE leads ADD COLUMN IF NOT EXISTS data_calling_lead_id UUID;

-- Every existing Data Calling lead is its own group.
UPDATE leads SET data_calling_lead_id = id
WHERE sub_source IS NOT NULL AND data_calling_lead_id IS NULL;

-- A new Data Calling row with no group yet starts its own.
CREATE OR REPLACE FUNCTION dc_set_data_calling_lead_id() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.sub_source IS NOT NULL AND NEW.data_calling_lead_id IS NULL THEN
    NEW.data_calling_lead_id := NEW.id;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS leads_dc_set_data_calling_lead_id ON leads;
CREATE TRIGGER leads_dc_set_data_calling_lead_id
  BEFORE INSERT ON leads
  FOR EACH ROW EXECUTE FUNCTION dc_set_data_calling_lead_id();

-- Phone unique among ordinary leads only.
ALTER TABLE leads DROP CONSTRAINT IF EXISTS leads_phone_key;
CREATE UNIQUE INDEX IF NOT EXISTS uq_leads_phone_ordinary ON leads (phone) WHERE data_calling_lead_id IS NULL;
CREATE INDEX IF NOT EXISTS idx_leads_phone ON leads (phone);
CREATE INDEX IF NOT EXISTS idx_leads_data_calling_lead_id ON leads (data_calling_lead_id) WHERE data_calling_lead_id IS NOT NULL;

COMMIT;
