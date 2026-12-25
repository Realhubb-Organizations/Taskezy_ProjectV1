// Live updates, the website's way (frontend/src/lib/liveRefresh.ts): the
// server's `data-changed` event names the areas that changed
// (Taskezy-Server/src/utils/dataChanged.ts), and each screen reloads only for
// the areas it shows. Changes arriving together become one update 0.5 s after
// the first; while they keep coming, at most one update every 3 s.

export type DataTopic = "leads" | "followups" | "tasks" | "calllog" | "properties" | "users" | "calendar" | "adspend";
export type LiveVersion = Record<DataTopic, number>;

export const ALL_TOPICS: readonly DataTopic[] = ["leads", "followups", "tasks", "calllog", "properties", "users", "calendar", "adspend"];
export const EMPTY_LIVE: LiveVersion = { leads: 0, followups: 0, tasks: 0, calllog: 0, properties: 0, users: 0, calendar: 0, adspend: 0 };
export const FIRST_WAIT_MS = 500;
export const MIN_GAP_MS = 3000;

/** One number for a screen's refreshKey: it moves only when one of its areas changed. */
export function liveKeyOf(version: LiveVersion, topics: readonly DataTopic[]): number {
  return topics.reduce((sum, t) => sum + version[t], 0);
}

export function bumpTopics(version: LiveVersion, topics: readonly DataTopic[]): LiveVersion {
  const next = { ...version };
  for (const t of topics) next[t] += 1;
  return next;
}

/** The known areas in a `data-changed` event's data ({ topics: [...] }). */
export function topicsOf(data: unknown): DataTopic[] {
  const topics = (data as { topics?: unknown } | null)?.topics;
  return Array.isArray(topics) ? topics.filter((t): t is DataTopic => ALL_TOPICS.includes(t as DataTopic)) : [];
}

interface Clock {
  now: () => number;
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (id: unknown) => void;
}
const realClock: Clock = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: id => clearTimeout(id as ReturnType<typeof setTimeout>)
};

/** Collects changed areas and hands them to `flush` on the 0.5 s / 3 s timing. */
export function createLiveBatcher(flush: (topics: DataTopic[]) => void, clock: Clock = realClock) {
  const pending = new Set<DataTopic>();
  let timer: unknown = null;
  let lastFlush = -Infinity;
  const fire = () => {
    timer = null;
    lastFlush = clock.now();
    const topics = [...pending];
    pending.clear();
    if (topics.length > 0) flush(topics);
  };
  return {
    add(topics: readonly DataTopic[]) {
      topics.forEach(t => pending.add(t));
      if (timer !== null || pending.size === 0) return;
      timer = clock.setTimeout(fire, Math.max(FIRST_WAIT_MS, lastFlush + MIN_GAP_MS - clock.now()));
    },
    cancel() {
      if (timer !== null) clock.clearTimeout(timer);
      timer = null;
      pending.clear();
    }
  };
}
