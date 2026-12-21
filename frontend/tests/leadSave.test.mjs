// Run: npm test
// What Upload New Lead says when the server refuses a lead (src/lib/leadSave.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";
import ts from "typescript";

registerHooks({
  resolve: (name, context, next) => next(/^\.\.?\/[^.]+$/.test(name) ? `${name}.ts` : name, context),
  load: (url, context, next) =>
    url.endsWith(".ts")
      ? {
          format: "module",
          shortCircuit: true,
          source: ts.transpileModule(fs.readFileSync(fileURLToPath(url), "utf8"), {
            compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 }
          }).outputText
        }
      : next(url, context)
});
const { duplicateLeadMessage, leadSaveError } = await import("../src/lib/leadSave.ts");
const refused = (status, message) => Object.assign(new Error(message), { status });

test("a duplicate keeps the wording people already know", () => {
  assert.equal(duplicateLeadMessage("9845012345"), "Compliance Violation: Lead with phone number +91-9845012345 already exists in database partition.");
  assert.equal(duplicateLeadMessage("+971554223805"), "Compliance Violation: Lead with phone number +971554223805 already exists in database partition.");
  assert.equal(leadSaveError(refused(409, "A lead with phone number 9845012345 already exists."), "9845012345"), duplicateLeadMessage("9845012345"));
});

test("any other refusal shows the server's reason; a dropped connection a plain message", () => {
  assert.equal(leadSaveError(refused(403, "You can only upload leads for yourself or your own team."), "9845012345"), "You can only upload leads for yourself or your own team.");
  assert.equal(leadSaveError("boom", "9845012345"), "Could not save this lead. Please try again.");
});
