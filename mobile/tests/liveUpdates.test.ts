// Run: node --test mobile/tests/*.test.ts (Node 22.18+ runs TypeScript directly).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createLiveBatcher, liveKeyOf, bumpTopics, topicsOf, EMPTY_LIVE, FIRST_WAIT_MS, MIN_GAP_MS } from "../src/liveUpdates.ts";

// A hand-driven clock, so the 0.5 s / 3 s timing is checked exactly.
function fakeClock() {
  let now = 0;
  let queue: { at: number; fn: () => void; id: number }[] = [];
  let nextId = 1;
  return {
    now: () => now,
    setTimeout: (fn: () => void, ms: number) => { const id = nextId++; queue.push({ at: now + ms, fn, id }); return id; },
    clearTimeout: (id: unknown) => { queue = queue.filter(t => t.id !== id); },
    advance(ms: number) {
      const end = now + ms;
      for (;;) {
        const due = queue.filter(t => t.at <= end).sort((a, b) => a.at - b.at)[0];
        if (!due) break;
        queue = queue.filter(t => t !== due);
        now = due.at;
        due.fn();
      }
      now = end;
    }
  };
}

test("a burst of changes becomes one update after 0.5 s, with every area in it", () => {
  const clock = fakeClock();
  const flushed: string[][] = [];
  const b = createLiveBatcher(t => flushed.push([...t].sort()), clock);
  b.add(["leads"]);
  clock.advance(100);
  b.add(["tasks", "leads"]);
  clock.advance(FIRST_WAIT_MS - 101);
  assert.equal(flushed.length, 0);
  clock.advance(1);
  assert.deepEqual(flushed, [["leads", "tasks"]]);
});

test("while changes keep coming, at most one update every 3 s", () => {
  const clock = fakeClock();
  const at: number[] = [];
  const b = createLiveBatcher(() => at.push(clock.now()), clock);
  for (let t = 0; t < 10_000; t += 200) { b.add(["leads"]); clock.advance(200); }
  clock.advance(MIN_GAP_MS);
  assert.equal(at[0], FIRST_WAIT_MS);
  for (let i = 1; i < at.length; i++) assert.ok(at[i] - at[i - 1] >= MIN_GAP_MS, `gap ${at[i] - at[i - 1]}`);
  // the last change is never lost: an update follows it
  assert.ok(at[at.length - 1] >= 9_800);
});

test("after a quiet spell the next change waits only 0.5 s again", () => {
  const clock = fakeClock();
  const at: number[] = [];
  const b = createLiveBatcher(() => at.push(clock.now()), clock);
  b.add(["leads"]);
  clock.advance(10_000);
  b.add(["leads"]);
  clock.advance(10_000);
  assert.deepEqual(at, [FIRST_WAIT_MS, 10_000 + FIRST_WAIT_MS]);
});

test("cancel drops what is waiting", () => {
  const clock = fakeClock();
  let n = 0;
  const b = createLiveBatcher(() => n++, clock);
  b.add(["leads"]);
  b.cancel();
  clock.advance(10_000);
  assert.equal(n, 0);
});

test("each screen's key moves only for its own areas", () => {
  const v = bumpTopics(EMPTY_LIVE, ["calendar"]);
  assert.equal(liveKeyOf(v, ["leads"]), liveKeyOf(EMPTY_LIVE, ["leads"]));
  assert.notEqual(liveKeyOf(v, ["calendar", "followups"]), liveKeyOf(EMPTY_LIVE, ["calendar", "followups"]));
  assert.equal(EMPTY_LIVE.calendar, 0); // bumping makes a new object
});

test("only known areas are read from a server event", () => {
  assert.deepEqual(topicsOf({ topics: ["leads", "nope", 3, "users"] }), ["leads", "users"]);
  assert.deepEqual(topicsOf("garbage"), []);
  assert.deepEqual(topicsOf(null), []);
});
