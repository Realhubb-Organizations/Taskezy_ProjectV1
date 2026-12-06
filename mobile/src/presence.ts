// "Active" in Team Activity — the website's lib/usePresenceHeartbeat.ts:
// POST /api/v1/presence/heartbeat { active, deviceLabel } right away and then
// every 60 seconds while signed in. The website sends active=false when its
// tab is hidden; here that is the app going to the background (screen off,
// another app), after which nothing more is sent until it comes back.
// Offline is worked out by the server itself (from the live connection), so
// signing out just stops sending. Best effort: a failed send is ignored, the
// next one catches up.
import { AppState, Platform } from "react-native";
import { request } from "./api";

const HEARTBEAT_INTERVAL_MS = 60_000;

// Same `${manufacturer} ${model}` label the website's phone app sends (and
// notificationStream.ts uses), so the server knows which phone this is.
function deviceLabel(): string | undefined {
  if (Platform.OS !== "android") return undefined;
  const c = Platform.constants as { Manufacturer?: string; Model?: string };
  const label = `${c.Manufacturer ?? ""} ${c.Model ?? ""}`.trim();
  return label || undefined;
}

function sendHeartbeat(active: boolean): void {
  request<{ ok: boolean }>("/api/v1/presence/heartbeat", {
    method: "POST",
    body: JSON.stringify({ active, deviceLabel: deviceLabel() })
  }).catch(() => { /* best effort — the next heartbeat catches up */ });
}

let stopCurrent: (() => void) | null = null;

/** Start sending heartbeats for the signed-in user. Returns a stop function. */
export function startPresence(): () => void {
  stopPresence();
  let timer: ReturnType<typeof setInterval> | null = null;

  const resume = () => {
    if (timer) return;
    sendHeartbeat(true);
    timer = setInterval(() => sendHeartbeat(true), HEARTBEAT_INTERVAL_MS);
  };
  const pause = () => {
    if (!timer) return;
    clearInterval(timer);
    timer = null;
    sendHeartbeat(false);
  };

  if (AppState.currentState === "active") resume();
  // "inactive" (iOS only, e.g. pulling down Control Center) is brief — ignored.
  const sub = AppState.addEventListener("change", s => {
    if (s === "active") resume();
    else if (s === "background") pause();
  });

  const stop = () => {
    sub.remove();
    if (timer) clearInterval(timer);
    timer = null;
    if (stopCurrent === stop) stopCurrent = null;
  };
  stopCurrent = stop;
  return stop;
}

/** Stop sending (sign-out). Safe to call when not started. */
export function stopPresence(): void {
  stopCurrent?.();
}
