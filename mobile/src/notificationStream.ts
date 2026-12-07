// Live notifications, like the website's EventSource in AppContext: one
// connection to GET /notifications/stream while anything is listening,
// opened with a fresh one-time ticket each time (a ticket can't be reused),
// and reopened 3s after it drops (5s if the ticket itself failed).
// React Native has no EventSource, so this reads the event stream through
// XMLHttpRequest's growing responseText instead.
import { Platform } from "react-native";
import type { ApiNotificationRow } from "./api";
import { apiCreateNotificationStreamTicket, buildNotificationStreamUrl } from "./apiNotifications";

type Listener = (event: string, data: unknown) => void;

const listeners = new Set<Listener>();
let xhr: XMLHttpRequest | null = null;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let running = false;
// Bumped on every (re)connect so callbacks from an old connection are ignored.
let generation = 0;

// Long sessions: start a fresh connection once the buffered text gets big,
// since responseText keeps everything received so far.
const MAX_RESPONSE_CHARS = 512 * 1024;

// Same `${manufacturer} ${model}` label the website's phone app sends, so
// per-device presence knows which phone this connection is.
function deviceLabel(): string | undefined {
  if (Platform.OS !== "android") return undefined;
  const c = Platform.constants as { Manufacturer?: string; Model?: string };
  const label = `${c.Manufacturer ?? ""} ${c.Model ?? ""}`.trim();
  return label || undefined;
}

function emit(event: string, data: unknown) {
  listeners.forEach(l => {
    try { l(event, data); } catch { /* one listener must not break the others */ }
  });
}

function scheduleReconnect(ms: number) {
  if (!running || reconnectTimer) return;
  reconnectTimer = setTimeout(() => { reconnectTimer = null; connect(); }, ms);
}

function closeConnection() {
  generation++;
  if (xhr) {
    const old = xhr;
    xhr = null;
    old.onreadystatechange = null;
    old.onerror = null;
    try { old.abort(); } catch { /* already closed */ }
  }
}

async function connect() {
  if (!running) return;
  closeConnection();
  const myGeneration = generation;
  let ticket: string;
  try {
    ({ ticket } = await apiCreateNotificationStreamTicket());
  } catch {
    if (myGeneration === generation) scheduleReconnect(5000);
    return;
  }
  if (!running || myGeneration !== generation) return;

  const req = new XMLHttpRequest();
  xhr = req;
  let seen = 0;
  let buffer = "";
  let opened = false;

  const handleBlock = (block: string) => {
    let event = "message";
    const dataLines: string[] = [];
    for (const line of block.split("\n")) {
      if (!line || line.startsWith(":")) continue;
      const colon = line.indexOf(":");
      const field = colon < 0 ? line : line.slice(0, colon);
      let value = colon < 0 ? "" : line.slice(colon + 1);
      if (value.startsWith(" ")) value = value.slice(1);
      if (field === "event") event = value;
      else if (field === "data") dataLines.push(value);
    }
    if (dataLines.length === 0) return;
    let data: unknown = dataLines.join("\n");
    try { data = JSON.parse(data as string); } catch { /* keep the raw text */ }
    emit(event, data);
  };

  req.onreadystatechange = () => {
    if (myGeneration !== generation) return;
    if (req.readyState === 3 || req.readyState === 4) {
      if (req.status !== 200) {
        if (req.readyState === 4) { closeConnection(); scheduleReconnect(3000); }
        return;
      }
      if (!opened) { opened = true; emit("open", null); }
      const text = req.responseText || "";
      buffer += text.slice(seen);
      seen = text.length;
      buffer = buffer.replace(/\r\n?/g, "\n");
      let split = buffer.indexOf("\n\n");
      while (split >= 0) {
        handleBlock(buffer.slice(0, split));
        buffer = buffer.slice(split + 2);
        split = buffer.indexOf("\n\n");
      }
      if (seen > MAX_RESPONSE_CHARS && req.readyState === 3) {
        closeConnection();
        connect();
        return;
      }
    }
    if (req.readyState === 4) {
      closeConnection();
      scheduleReconnect(3000);
    }
  };
  req.onerror = () => {
    if (myGeneration !== generation) return;
    closeConnection();
    scheduleReconnect(3000);
  };
  req.open("GET", buildNotificationStreamUrl(ticket, deviceLabel()));
  req.setRequestHeader("Accept", "text/event-stream");
  req.setRequestHeader("Cache-Control", "no-cache");
  req.send();
}

/**
 * Listen to the live stream's events ("notification", "data-changed",
 * "leads-changed", "call-attempt-resolved", plus "open" whenever the
 * connection (re)opens). The connection stays open while anyone listens.
 */
export function subscribeToStream(listener: Listener): () => void {
  listeners.add(listener);
  if (!running) {
    running = true;
    connect();
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      running = false;
      if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
      closeConnection();
    }
  };
}

/** Just the new notifications. */
export function subscribeToNotifications(onNotification: (row: ApiNotificationRow) => void, onOpen?: () => void): () => void {
  return subscribeToStream((event, data) => {
    if (event === "notification" && data && typeof data === "object") onNotification(data as ApiNotificationRow);
    else if (event === "open") onOpen?.();
  });
}

/**
 * A notification was opened somewhere in the app (bell or banner), so the
 * other places showing it can mark it read too. Delivered as a "local-read"
 * event with the notification row.
 */
export function announceNotificationRead(row: ApiNotificationRow) {
  emit("local-read", row);
}

/** Reconnect now (e.g. the app came back to the foreground and the old connection may be dead). */
export function reconnectStream() {
  if (!running) return;
  if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
  connect();
}
