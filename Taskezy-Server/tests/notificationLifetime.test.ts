// Run: npm test
// How long the bell shows each alert (28 Dec 2026). The time limits themselves
// run in Postgres; this checks each person gets the right set of them.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  BOOKING_APPROVAL_TITLE, DELETE_ONCE_OPENED_SQL, EOD_SUMMARY_TITLE, FINISHED_NOTIFICATION_SQL, META_WARNING, SALES_PNL_TITLE, TEAM_EOD_SUMMARY_TITLE, visibleNotificationSql
} from "../src/modules/notifications/notificationLifetime";

const sales = visibleNotificationSql({ role: "AGENT", department: "SALES" });

test("only Marketing's reminders go after a day", () => {
  const marketing = visibleNotificationSql({ role: "AGENT", department: "MARKETING" });
  assert.match(marketing, /'REMINDER' THEN created_at > now\(\) - interval '1 day'/);
  for (const user of [
    { role: "AGENT", department: "SALES" }, { role: "AGENT", department: "HR" },
    { role: "ADMIN", department: null }, { role: "ADMIN", department: "MARKETING" } // an Admin stays an Admin
  ]) {
    assert.equal(visibleNotificationSql(user), sales, `${user.role}/${user.department}`);
  }
  assert.match(sales, /'REMINDER' THEN \(created_at > now\(\) - interval '48 hours'/);
});

test("the alerts kept 48 hours are matched by the titles they're sent with", () => {
  for (const title of [BOOKING_APPROVAL_TITLE, SALES_PNL_TITLE, EOD_SUMMARY_TITLE, TEAM_EOD_SUMMARY_TITLE]) {
    assert.ok(sales.includes(`'${title}'`), title);
    assert.ok(!title.includes("'"), "titles go into the SQL as they are");
  }
});

test("the cleanup deletes by the same limits the bell hides by", () => {
  const limits = (sql: string) => sql.slice(sql.indexOf("WHEN category = 'NEW_LEAD'"), sql.indexOf("END"));
  assert.equal(limits(FINISHED_NOTIFICATION_SQL), limits(sales));
  assert.match(FINISHED_NOTIFICATION_SQL, /u\.role = 'AGENT' AND u\.department = 'MARKETING'/);
});

test("an opened reminder is kept for a day, so it isn't sent twice; announcements stay for the others", () => {
  assert.match(DELETE_ONCE_OPENED_SQL, /category <> 'REMINDER' OR created_at < now\(\) - interval '24 hours'/);
  assert.match(DELETE_ONCE_OPENED_SQL, /recipient_user_id IS NOT NULL AND/);
  assert.ok(FINISHED_NOTIFICATION_SQL.includes(DELETE_ONCE_OPENED_SQL));
});

test("reminders go after 48 hours, HRMS and Finance after 72; the Meta lead-loss warnings stay", () => {
  for (const sql of [sales, FINISHED_NOTIFICATION_SQL]) {
    assert.match(sql, /system <> 'CRM' THEN created_at > now\(\) - interval '72 hours'/);
    assert.match(sql, /category = 'REMINDER' THEN[^W]*interval '(48 hours|1 day)'/);
    for (const start of Object.values(META_WARNING)) assert.ok(sql.includes(`title LIKE '${start}%'`));
  }
  for (const start of Object.values(META_WARNING)) assert.doesNotMatch(start, /['%_]/, "the starts go into LIKE as they are");
});
