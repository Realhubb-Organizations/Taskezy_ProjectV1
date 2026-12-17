-- 075: HR department, for the HR role (Dashboard, Properties, Leads, Data
-- Calling, Reports, Sales PNL). Marketing already exists as a department.
-- Only adds an allowed value: no existing user or row changes.
--
-- Run as the table owner (taskezy_admin) BEFORE deploying the server.
-- Safe to re-run.

ALTER TYPE department ADD VALUE IF NOT EXISTS 'HR';
