-- 072: Every Leads export a Manager makes is recorded here, with the reason
-- they had to give. Tech and Sanjeev are emailed for each one
-- (modules/leads/leadExport.ts, config/leadExport.ts).
--
-- Nothing is ever deleted: this is an audit trail.
--
-- Run as the table owner (taskezy_admin) BEFORE deploying the server.
-- Safe to re-run.

CREATE TABLE IF NOT EXISTS lead_exports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  exported_by UUID REFERENCES users(id) ON DELETE SET NULL,
  exported_by_name TEXT NOT NULL,              -- kept as text so the row stays readable if the user is removed
  reason TEXT NOT NULL CHECK (btrim(reason) <> ''),
  lead_count INTEGER NOT NULL CHECK (lead_count >= 0),
  -- Leads per property in the file, e.g. {"Prestige Villas": 40, "No property": 3}.
  property_counts JSONB NOT NULL DEFAULT '{}',
  filters JSONB NOT NULL DEFAULT '{}',         -- the table filters the export was made with
  email_sent BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_lead_exports_created_at ON lead_exports (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_lead_exports_exported_by ON lead_exports (exported_by);

GRANT SELECT, INSERT ON lead_exports TO taskezy_app;
GRANT UPDATE (email_sent) ON lead_exports TO taskezy_app;
