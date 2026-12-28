// Run: npm test
// How long the bell shows each alert (28 Dec 2026). The time limits themselves
// run in Postgres; this checks each person gets the right set of them.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  BOOKING_APPROVAL_TITLE, EOD_SUMMARY_TITLE, SALES_PNL_TITLE, TEAM_EOD_SUMMARY_TITLE, visibleNotificationSql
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
  assert.match(sales, /'REMINDER' THEN true/);
});

test("the alerts kept 48 hours are matched by the titles they're sent with", () => {
  for (const title of [BOOKING_APPROVAL_TITLE, SALES_PNL_TITLE, EOD_SUMMARY_TITLE, TEAM_EOD_SUMMARY_TITLE]) {
    assert.ok(sales.includes(`'${title}'`), title);
    assert.ok(!title.includes("'"), "titles go into the SQL as they are");
  }
});
