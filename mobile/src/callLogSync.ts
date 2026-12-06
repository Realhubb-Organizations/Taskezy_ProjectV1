// Same as the website's lib/callLogSync.ts (used by the live Android app):
// best-effort sync of this phone's call log to the server. Called once when
// the Call Log page opens, before its first fetch. Never throws, and does
// nothing on iOS / web or when the user says no to the permission.
//   - Ask for READ_CALL_LOG if not granted yet; if refused, quietly give up.
//   - Read calls newer than the last sync time (native side: newest first, max 1000).
//   - POST /api/v1/call-log/sync in batches of 500 ({ entries }).
//   - Calls with no number (private / unknown caller) are skipped: the server
//     needs a number (1-32 chars) and would refuse the whole batch otherwise.
//     They still count as read, so the "last synced" mark moves past them.
//   - Move the "last synced" mark to now, but only when the read was not cut off.
import * as SecureStore from "expo-secure-store";
import CallLogReader from "../modules/call-log";
import { request } from "./api";

// One "last synced" mark per signed-in person, so someone else signing in on
// this phone starts their own, and a returning person carries on from theirs.
const LEGACY_LAST_SYNCED_KEY = "callLogLastSyncedAtMs";
const lastSyncedKey = (userId: string) => `callLogLastSyncedAtMs_${userId.replace(/[^A-Za-z0-9._-]/g, "_")}`;
const SYNC_BATCH_SIZE = 500;
// Server rule (call-log.routes.ts): phoneNumber trimmed, 1 to 32 characters.
const MAX_NUMBER_LENGTH = 32;

function hasUsableNumber(phoneNumber: unknown): boolean {
  if (typeof phoneNumber !== "string") return false;
  const n = phoneNumber.trim();
  return n.length > 0 && n.length <= MAX_NUMBER_LENGTH;
}

export async function syncDeviceCallLog(userId: string): Promise<void> {
  if (!CallLogReader) return;

  try {
    const perm = await CallLogReader.getPermissionsAsync();
    if (perm.status !== "granted") {
      const requested = await CallLogReader.requestPermissionsAsync();
      if (requested.status !== "granted") return;
    }

    const key = lastSyncedKey(userId);
    // The old shared mark can't say whose it was — drop it.
    SecureStore.deleteItemAsync(LEGACY_LAST_SYNCED_KEY).catch(() => {});
    const storedSince = Number(await SecureStore.getItemAsync(key));
    const sinceMillis = Number.isFinite(storedSince) && storedSince > 0 ? storedSince : 0;

    const read = await CallLogReader.readEntries(sinceMillis);
    const truncated = read.truncated;
    const entries = read.entries.filter(e => hasUsableNumber(e.phoneNumber));
    for (let i = 0; i < entries.length; i += SYNC_BATCH_SIZE) {
      await request<{ received: number; inserted: number }>("/api/v1/call-log/sync", {
        method: "POST",
        body: JSON.stringify({ entries: entries.slice(i, i + SYNC_BATCH_SIZE) })
      });
    }

    if (!truncated) await SecureStore.setItemAsync(key, String(Date.now()));
  } catch (err) {
    console.warn("Could not sync device call log:", err);
  }
}
