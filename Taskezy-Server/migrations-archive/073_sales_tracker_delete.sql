-- 073: Bookings and payments can now be deleted from the Sales Tracker
-- (select rows → Delete, after a confirm popup). Until now nothing in these
-- tables was ever deleted (057), so the app had no DELETE right on them.
--
-- Deleting a booking also deletes its brokerage details and payments.
-- Deleting a payment re-works its brokerage's and booking's status.
-- Cancel still exists for keeping a booking on record.
--
-- Run as the table owner (taskezy_admin) BEFORE deploying the server.
-- Safe to re-run.

GRANT DELETE ON booked_users, brokerage_details, brokerage_payments TO taskezy_app;
