// In-app notification sound — the website's lib/notificationSound.ts on the
// phone. A live notification that arrives while the app is open plays the
// same file the website plays for its kind (new lead / reminder / everything
// else), debounced like the website: a burst within 600 ms plays once, and
// the latest one's kind wins. Muting is per phone (Settings → Preference →
// Notification Sounds) and only affects this in-app sound, not the Android
// push notification channels.
import { AppState } from "react-native";
import * as SecureStore from "expo-secure-store";
import { createAudioPlayer, setAudioModeAsync, type AudioPlayer } from "expo-audio";

export type NotificationSoundKind = "leads" | "reminder" | "activity";

const SOUND_FILES: Record<NotificationSoundKind, number> = {
  leads: require("../assets/sounds/leads.mp3"),
  reminder: require("../assets/sounds/reminder.mp3"),
  activity: require("../assets/sounds/activity.mp3")
};

/** Website resolveNotificationSoundKind (CRM part): New Lead and Reminder get their own tone, the rest share "activity". */
export function resolveNotificationSoundKind(category: string): NotificationSoundKind {
  if (category === "NEW_LEAD") return "leads";
  if (category === "REMINDER") return "reminder";
  return "activity";
}

// Same key name as the website's localStorage key.
const MUTE_KEY = "taskezy_notif_sound_muted";
let muted: boolean | null = null;

export async function loadNotificationSoundMuted(): Promise<boolean> {
  if (muted === null) {
    try { muted = (await SecureStore.getItemAsync(MUTE_KEY)) === "1"; } catch { muted = false; }
  }
  return muted;
}

export async function setNotificationSoundMuted(next: boolean): Promise<void> {
  muted = next;
  try { await SecureStore.setItemAsync(MUTE_KEY, next ? "1" : "0"); } catch { /* still muted for this session */ }
}

const players: Partial<Record<NotificationSoundKind, AudioPlayer>> = {};
let modeSet = false;

async function play(kind: NotificationSoundKind) {
  if (await loadNotificationSoundMuted()) return;
  // Only while the app is on screen — in the background the push
  // notification makes its own sound.
  if (AppState.currentState !== "active") return;
  try {
    if (!modeSet) {
      modeSet = true;
      // A short alert: respect the phone's silent/vibrate mode and don't
      // pause music or other apps' audio.
      await setAudioModeAsync({ playsInSilentMode: false, interruptionMode: "mixWithOthers" }).catch(() => {});
    }
    let player = players[kind];
    if (!player) {
      player = createAudioPlayer(SOUND_FILES[kind]);
      player.volume = 0.85; // website volume
      players[kind] = player;
    }
    await player.seekTo(0).catch(() => {});
    player.play();
  } catch {
    // A sound that fails must never break the notification itself.
  }
}

const DEBOUNCE_MS = 600;
let pending: NotificationSoundKind | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
const heard = new Set<string>();

/** Call for each live notification; plays once per burst (website AppContext pendingSoundRef). */
export function queueNotificationSound(id: string, category: string) {
  if (heard.has(id)) return; // only new notifications
  heard.add(id);
  pending = resolveNotificationSoundKind(category);
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    timer = null;
    const kind = pending;
    pending = null;
    if (kind) play(kind);
  }, DEBOUNCE_MS);
}
