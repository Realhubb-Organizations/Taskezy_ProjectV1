-- 069: Repair the source of leads added by hand from the Leads page / CRM
-- Dashboard.
--
-- Their Add Lead form's Source (Meta Ads, Google Ads, Referral Code, ...)
-- was saved into leads.campaign and leads.source was left empty, so Reports
-- and the Leads page showed "-" as the source and the Source filters
-- (Google Ads / Meta Ads / Data Calling) never counted them. Fixed in the
-- app (Dec 2026); this copies the value already saved in campaign into
-- source for the leads added before the fix.
--
-- Safe to target this way: every automatic path always sets a source
-- (Meta: 'Meta Ads', Google sheet: the row's source or 'Google Ads Sheet',
-- Data Calling / bulk upload: 'Data' / 'Bulk Upload' or the chosen one), so
-- an empty source with a campaign filled in only comes from this bug.
-- campaign is left as it is (nothing is lost; the Campaign column shows
-- campaign first anyway).
--
-- Check first (how many, and which values):
--   SELECT campaign, count(*) FROM leads
--   WHERE source IS NULL AND NULLIF(TRIM(campaign), '') IS NOT NULL GROUP BY 1;
--
-- Run as the table owner (taskezy_admin). Can run before or after deploy.

UPDATE leads
SET source = TRIM(campaign)
WHERE source IS NULL
  AND NULLIF(TRIM(campaign), '') IS NOT NULL;
