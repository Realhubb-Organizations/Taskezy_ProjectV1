// Run: npm test
// Where HRMS (Dastak) opens from the website (src/lib/hrmsAddress.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const source = fs.readFileSync(fileURLToPath(new URL("../src/lib/hrmsAddress.ts", import.meta.url)), "utf8");
const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } });
const { hrmsFrameAddress, hrmsTabAddress } = await import(`data:text/javascript,${encodeURIComponent(outputText)}`);

const HRMS = "https://hrms.taskezy.in";

test("in its own tab HRMS opens signed in, with the pass after the # so no server logs it", () => {
  assert.equal(hrmsTabAddress(HRMS, "abc+/="), "https://hrms.taskezy.in/#taskezy-pass=abc%2B%2F%3D");
  assert.equal(hrmsTabAddress(HRMS, null), "https://hrms.taskezy.in/");
});

test("inside Taskezy's /hrms page HRMS is told it sits inside Taskezy", () => {
  assert.equal(hrmsFrameAddress(HRMS, "abc"), "https://hrms.taskezy.in/?in=taskezy#taskezy-pass=abc");
  assert.equal(hrmsFrameAddress(HRMS, null), "https://hrms.taskezy.in/?in=taskezy");
});
