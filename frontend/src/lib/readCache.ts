import type { DataTopic } from "./liveRefresh";

// Saved copies of server answers, kept only in this tab's memory, so a page
// opened again doesn't re-ask what it asked a moment ago. A copy is reused
// only while it is younger than its age limit and none of the areas it shows
// has changed since it was asked (the server's data-changed message →
// AppContext → markReadCacheOld). Any save, sign-in and sign-out throw every
// copy away (apiClient.ts), so a user always sees their own change at once
// and never anyone else's copies. Copies are reused only while the live
// connection is open: without it, other people's changes would go unseen.

const DEFAULT_MAX_AGE_MS = 5 * 60_000;

interface SavedCopy {
  answer: Promise<unknown>;
  askedAt: number;
  areas: DataTopic[];
  /** Each area's change count when this was asked. */
  changeCounts: number[];
  maxAgeMs: number;
}

const changeCounts = new Map<DataTopic, number>();
const copies = new Map<string, SavedCopy>();
let liveUpdatesOn = false;

const countsOf = (areas: DataTopic[]) => areas.map(area => changeCounts.get(area) ?? 0);

function isFresh(copy: SavedCopy): boolean {
  const now = countsOf(copy.areas);
  return liveUpdatesOn && Date.now() - copy.askedAt < copy.maxAgeMs && copy.changeCounts.every((count, i) => count === now[i]);
}

/**
 * `load()`'s answer, or the saved one for the same `key` if it is still
 * fresh. Two asks at the same moment share one call. An answer still on its
 * way when one of `areas` changes is never treated as fresh, and a failed
 * answer is never kept.
 */
export function cachedRead<T>(key: string, areas: DataTopic[], load: () => Promise<T>, maxAgeMs = DEFAULT_MAX_AGE_MS): Promise<T> {
  const saved = copies.get(key);
  if (saved && isFresh(saved)) return saved.answer as Promise<T>;
  copies.forEach((copy, k) => { if (!isFresh(copy)) copies.delete(k); }); // keep memory to the fresh ones
  const copy: SavedCopy = { answer: load(), askedAt: Date.now(), areas, changeCounts: countsOf(areas), maxAgeMs };
  copies.set(key, copy);
  copy.answer.catch(() => { if (copies.get(key) === copy) copies.delete(key); });
  return copy.answer as Promise<T>;
}

/** Something in these areas changed on the server: copies that show them are old. */
export function markReadCacheOld(areas: DataTopic[]): void {
  areas.forEach(area => changeCounts.set(area, (changeCounts.get(area) ?? 0) + 1));
}

export function clearReadCache(): void {
  copies.clear();
}

/** The live connection opened (true) or dropped (false). Either way, anything saved before can't be trusted. */
export function setReadCacheLive(on: boolean): void {
  liveUpdatesOn = on;
  copies.clear();
}
