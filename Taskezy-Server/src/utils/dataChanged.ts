import { RequestHandler } from "express";
import { publishToAll, publishToUser } from "./sseHub";

// "Something in this area changed" — a client gets one small `data-changed`
// SSE event ({ topics }) and quietly refetches whatever it's showing for
// those topics. No record data goes over the wire; each client's refetch is
// still scoped by its own role. Lead changes go only to the people who can
// see the lead (leads.realtime.ts); everything else goes to everyone.
//
// Changes landing within COALESCE_MS of each other go out as ONE event per
// person, so a bulk import / bulk reassign of hundreds of leads is a single
// refresh on every screen, not hundreds. The app adds its own short wait and
// refreshes at most every few seconds (AppContext.tsx).
export type DataTopic = "leads" | "followups" | "tasks" | "calllog" | "properties" | "users" | "calendar" | "adspend";

const COALESCE_MS = 300;
const pendingForAll = new Set<DataTopic>();
const pendingByUser = new Map<string, Set<DataTopic>>();
let timer: NodeJS.Timeout | null = null;

function sendSoon(): void {
  if (timer) return;
  timer = setTimeout(() => {
    timer = null;
    const forAll = new Set(pendingForAll);
    const byUser = new Map(pendingByUser);
    pendingForAll.clear();
    pendingByUser.clear();
    if (forAll.size > 0) publishToAll("data-changed", { topics: [...forAll] });
    byUser.forEach((topics, userId) => {
      const rest = [...topics].filter(t => !forAll.has(t)); // already told with everyone
      if (rest.length > 0) publishToUser(userId, "data-changed", { topics: rest });
    });
  }, COALESCE_MS);
  timer.unref?.();
}

/** Tell every connected client. */
export function broadcastDataChanged(...topics: DataTopic[]): void {
  for (const t of topics) pendingForAll.add(t);
  sendSoon();
}

/** Tell only these users. */
export function sendDataChangedTo(userIds: Iterable<string>, ...topics: DataTopic[]): void {
  for (const userId of userIds) {
    const set = pendingByUser.get(userId) ?? new Set<DataTopic>();
    topics.forEach(t => set.add(t));
    pendingByUser.set(userId, set);
  }
  sendSoon();
}

/**
 * Mounted in front of a router: any successful write (non-GET, status < 400)
 * through it announces the given topics, so no individual route can forget to.
 */
export function broadcastOnWrite(...topics: DataTopic[]): RequestHandler {
  return (req, res, next) => {
    if (req.method !== "GET" && req.method !== "HEAD" && req.method !== "OPTIONS") {
      res.on("finish", () => {
        if (res.statusCode < 400) broadcastDataChanged(...topics);
      });
    }
    next();
  };
}
