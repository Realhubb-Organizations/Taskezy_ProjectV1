// Run: npm test
// The history note is the only place a Google lead's sheet tab is stored, so
// the "not linked" alert and the waiting-leads lists depend on it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { sheetImportNote } from "../src/modules/sheet-import/sheetImportNote";

test("a lead with no linked property always gets a note naming its sheet tab", () => {
  assert.equal(sheetImportNote({ sourceSheet: "Granada" }, false), "Imported from Google Ads lead-form sheet (Granada).");
});

test("a linked lead gets a note only when the sheet has earlier sales activity", () => {
  assert.equal(sheetImportNote({ sourceSheet: "Granada" }, true), null);
  assert.equal(
    sheetImportNote({ sourceSheet: "Granada", status: "RNR", remarks: "Call later" }, true),
    "Imported from Google Ads lead-form sheet (Granada). Prior status: RNR · Remarks: Call later"
  );
});

test("no tab name and nothing to record means no note", () => {
  assert.equal(sheetImportNote({}, false), null);
  assert.equal(sheetImportNote({ status: "RNR" }, false), "Imported from Google Ads lead-form sheet (unknown project). Prior status: RNR");
});
