// Team and property lists, loaded once per login and shared by every screen
// (filters, "who can change this status", assign pickers). Reloaded with
// refreshDirectory() after a user / property is added, edited or removed, on
// pull-to-refresh, and when the app comes back after a while. A failed first
// load retries on its own.
import { useEffect, useState } from "react";
import { apiListAllProperties, apiListUsers, ApiPropertyRow, ApiUserDirectoryEntry } from "./api";

let users: ApiUserDirectoryEntry[] | null = null;
let leadProperties: ApiPropertyRow[] | null = null;
let loading: Promise<void> | null = null;
let generation = 0; // bumped on logout, so a late answer for the old session is dropped
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let retryDelay = 3000;
const MAX_RETRY_DELAY_MS = 60_000;
const listeners = new Set<() => void>();

function scheduleRetry() {
  if (retryTimer || listeners.size === 0) return;
  retryTimer = setTimeout(() => { retryTimer = null; load(); }, retryDelay);
  retryDelay = Math.min(retryDelay * 2, MAX_RETRY_DELAY_MS);
}

function load(): Promise<void> {
  if (!loading) {
    const gen = generation;
    loading = Promise.all([apiListUsers(), apiListAllProperties("LEADS")])
      .then(([u, p]) => {
        if (gen !== generation) return;
        users = u; leadProperties = p; retryDelay = 3000;
        listeners.forEach(l => l());
      })
      .catch(() => {
        if (gen !== generation) return;
        // Nothing loaded yet: try again by itself. A failed refresh keeps the old lists.
        if (users === null) scheduleRetry();
      })
      .finally(() => { if (gen === generation) loading = null; });
  }
  return loading;
}

/** Reload the team and property lists (keeps showing the current ones meanwhile). */
export function refreshDirectory(): Promise<void> {
  if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
  return load();
}

/** Forget everything on logout so the next person starts fresh. */
export function resetDirectory() {
  generation++;
  users = null;
  leadProperties = null;
  loading = null;
  retryDelay = 3000;
  if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
}

export function useDirectory() {
  const [, setTick] = useState(0);
  useEffect(() => {
    const l = () => setTick(t => t + 1);
    listeners.add(l);
    if (users === null) load();
    return () => { listeners.delete(l); };
  }, []);
  return { users: users ?? [], properties: leadProperties ?? [], ready: users !== null };
}

export const fullName = (u: ApiUserDirectoryEntry) => [u.first_name, u.last_name].filter(Boolean).join(" ");
