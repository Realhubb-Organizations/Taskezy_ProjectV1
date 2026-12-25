// Run: npm test
// Two people saving the same lead at once (src/modules/leads/leadConflict.ts):
// the "what you saw" rule and the message the second person gets.
import { test } from "node:test";
import assert from "node:assert/strict";
import { compareWithSeen, leadChangedMessage, saveWithRetry, LeadChangedMeanwhile } from "../src/modules/leads/leadConflict";
import { ApiError } from "../src/utils/ApiError";

test("an app that doesn't send what it saw (older versions) always goes ahead", () => {
  assert.equal(compareWithSeen(undefined, "RNR", "CALL_BACK"), "go");
});

test("nothing changed since they looked: go ahead", () => {
  assert.equal(compareWithSeen("NEW_LEAD", "NEW_LEAD", "CALL_BACK"), "go");
  assert.equal(compareWithSeen(null, null, "agent-2"), "go");
  assert.equal(compareWithSeen("", null, "x"), "go"); // empty and missing are the same
});

test("someone else changed it meanwhile: refused", () => {
  assert.equal(compareWithSeen("NEW_LEAD", "RNR", "CALL_BACK"), "changed");
  assert.equal(compareWithSeen(null, "property-1", "property-2"), "changed");
});

test("someone else already made the same change: nothing to do, nothing lost", () => {
  assert.equal(compareWithSeen("NEW_LEAD", "RNR", "RNR"), "already-done");
});

test("notes compare without outer spaces", () => {
  assert.equal(compareWithSeen("call at 5 ", "call at 5", "call at 6"), "go");
  assert.equal(compareWithSeen("call at 5", "call at 7", "call at 6"), "changed");
});

test("the message says what changed and who did it", () => {
  assert.equal(
    leadChangedMessage("changed to RNR", "Santosh Kumar"),
    "This lead was just changed to RNR by Santosh Kumar. Please check and try again."
  );
  assert.equal(
    leadChangedMessage("given a new note", null),
    "This lead was just given a new note by someone else. Please check and try again."
  );
});

test("a save that lost a race runs once more with fresh data", async () => {
  let runs = 0;
  const result = await saveWithRetry(async () => {
    runs++;
    if (runs === 1) throw new LeadChangedMeanwhile();
    return "saved";
  });
  assert.equal(result, "saved");
  assert.equal(runs, 2);
});

test("losing the race twice gives the person a clear refusal, never a silent overwrite", async () => {
  await assert.rejects(
    saveWithRetry(async () => { throw new LeadChangedMeanwhile(); }),
    (err: unknown) => err instanceof ApiError && err.statusCode === 409 && err.code === "LEAD_CHANGED"
  );
});

test("other errors pass straight through without a retry", async () => {
  let runs = 0;
  await assert.rejects(
    saveWithRetry(async () => { runs++; throw ApiError.badRequest("nope"); }),
    (err: unknown) => err instanceof ApiError && err.statusCode === 400
  );
  assert.equal(runs, 1);
});
