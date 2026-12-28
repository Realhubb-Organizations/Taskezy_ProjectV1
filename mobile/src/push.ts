// Push notifications — same as the live app (frontend app/(app)/layout.tsx):
// after sign-in, ask permission, create one channel per sound kind, register
// this phone's FCM token with POST /api/v1/devices, remove it on logout, and
// a tap opens the same place as tapping it in the bell.
import { Platform } from "react-native";
import * as Device from "expo-device";
import * as Notifications from "expo-notifications";
import { request } from "./api";
import { apiGetNotification } from "./apiNotifications";
import { notificationTarget, NotificationTarget } from "./notificationTarget";

// Same channel ids the server picks per category (push.service.ts). HRMS
// carries Dastak's alerts (leave decided, payslip sent…, Dastak ADR 0050): a
// push for a channel that doesn't exist may never show. No Finance channel yet.
const CHANNELS = [
  { id: "leads", name: "New Leads", sound: "leads.mp3" },
  { id: "reminder", name: "Reminders", sound: "reminder.mp3" },
  { id: "activity", name: "Activity Alerts", sound: "activity.mp3" },
  { id: "hrms", name: "HRMS", sound: "hrms.mp3" }
];

let pushToken: string | null = null;
// Bumped on sign-out, so a registration still on its way for the old user is dropped.
let pushSession = 0;
// Sign-out waits at most this long for the server to forget this phone.
const REMOVE_TIMEOUT_MS = 5000;

const apiRegisterDevice = (token: string, deviceName?: string) =>
  request<{ registered: boolean }>("/api/v1/devices", { method: "POST", body: JSON.stringify({ token, platform: "android", deviceName }) });
const apiRemoveDevice = (token: string) =>
  request<{ removed: boolean }>(`/api/v1/devices/${encodeURIComponent(token)}`, { method: "DELETE", timeoutMs: REMOVE_TIMEOUT_MS });

const pushSupported = () => Platform.OS === "android" && Device.isDevice;

function withTimeout<T>(p: Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise(resolve => {
    const timer = setTimeout(() => resolve(fallback), ms);
    p.then(v => resolve(v), () => resolve(fallback)).finally(() => clearTimeout(timer));
  });
}

/** Drops this phone's push token, so nothing reaches it until the next sign-in registers a new one. */
function unregisterThisPhone(): Promise<void> {
  return withTimeout(Notifications.unregisterForNotificationsAsync(), REMOVE_TIMEOUT_MS, undefined);
}

/** Call once signed in. Returns a cleanup for the tap listener. */
export function startPush(onOpen: (t: NotificationTarget) => void): () => void {
  if (!pushSupported()) return () => {};
  const session = pushSession;
  const sub = Notifications.addNotificationResponseReceivedListener(r => openFromPush(r, onOpen));
  // The app was opened by tapping a push while it was closed.
  Notifications.getLastNotificationResponseAsync().then(r => { if (r) openFromPush(r, onOpen); }).catch(() => {});
  (async () => {
    try {
      let { status } = await Notifications.getPermissionsAsync();
      if (status !== "granted") status = (await Notifications.requestPermissionsAsync()).status;
      if (status !== "granted") return;
      for (const ch of CHANNELS) {
        const channel = {
          name: ch.name, importance: Notifications.AndroidImportance.HIGH,
          lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC
        };
        // A build whose native project predates a sound (app.json "sounds",
        // copied in by expo prebuild) still gets the channel, with the phone's
        // default sound: a push for a missing channel may never show.
        await Notifications.setNotificationChannelAsync(ch.id, { ...channel, sound: ch.sound })
          .catch(() => Notifications.setNotificationChannelAsync(ch.id, channel))
          .catch(() => {});
      }
      const { data } = await Notifications.getDevicePushTokenAsync();
      if (session !== pushSession) return; // signed out meanwhile
      pushToken = String(data);
      // A device name is a nicety for Settings' device list — never block on it.
      const deviceName = [Device.manufacturer, Device.modelName].filter(Boolean).join(" ") || undefined;
      apiRegisterDevice(pushToken, deviceName).catch(() => {});
    } catch (err) {
      console.warn("Push registration failed:", err);
    }
  })();
  return () => sub.remove();
}

/**
 * Before signing out (still signed in): tell the server to stop pushes to this
 * phone for the old user. Waits at most ~5s so sign-out never hangs; if the
 * server couldn't be told (no internet), the phone's push token is dropped
 * instead, so the old user's pushes can't arrive here.
 */
export async function stopPush(): Promise<void> {
  const token = pushToken;
  pushToken = null;
  pushSession++;
  if (!pushSupported()) return;
  const removed = token ? await withTimeout(apiRemoveDevice(token).then(() => true), REMOVE_TIMEOUT_MS, false) : false;
  if (!removed) await unregisterThisPhone();
}

/**
 * Session already ended (the server refuses this sign-in, so it can't be asked
 * to forget the phone): drop the push token on the phone itself.
 */
export async function stopPushAfterExpiry(): Promise<void> {
  pushToken = null;
  pushSession++;
  if (!pushSupported()) return;
  await unregisterThisPhone();
}

const handled = new Set<string>();
function openFromPush(r: Notifications.NotificationResponse, onOpen: (t: NotificationTarget) => void) {
  const key = r.notification.request.identifier;
  if (handled.has(key)) return;
  handled.add(key);
  const data = (r.notification.request.content.data ?? {}) as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === "string" && v ? v : undefined);
  // The push only carries the id and link, so load the full notification
  // first; if that fails, fall back to the push's own fields.
  const fallback = () => onOpen(notificationTarget({
    id: str(data.notificationId) ?? "", title: r.notification.request.content.title ?? "", message: "",
    link: str(data.link) ?? null, system: str(data.system) ?? "CRM", lead_id: str(data.leadId) ?? null
  } as unknown as Parameters<typeof notificationTarget>[0]));
  const id = str(data.notificationId);
  if (!id) return fallback();
  apiGetNotification(id)
    .then(row => {
      import("./api").then(m => m.apiMarkNotificationRead(row.id)).catch(() => {});
      onOpen(notificationTarget(row));
    })
    .catch(fallback);
}
