// Same as the live app's frontend/src/components/UpdatePrompt.tsx: 3 seconds
// after the app opens, ask Google Play (in-app update API) whether a newer
// Taskezy is live and, if so, offer to open its Play Store page. "Later" hides
// it until the next day. Skipped silently when the app wasn't installed from
// Play, the phone has no Play services, it's offline, or the build doesn't
// have the native module yet. Not shown over a pending call-feedback popup.
import { useEffect } from "react";
import { Alert } from "react-native";
import * as SecureStore from "expo-secure-store";
import PlayAppUpdate, { UpdateAvailability } from "../modules/app-update";

const SNOOZE_KEY = "taskezy_update_prompt_snoozed_on";
// Same key as CallFeedbackSheet.tsx's PENDING_CALL_KEY.
const PENDING_CALL_KEY = "taskezy_pending_call_dial";

const today = () => new Date().toDateString();

export function useUpdatePrompt() {
  useEffect(() => {
    if (!PlayAppUpdate) return;
    const updater = PlayAppUpdate;
    const snooze = () => { SecureStore.setItemAsync(SNOOZE_KEY, today()).catch(() => {}); };

    const timer = setTimeout(async () => {
      try {
        if ((await SecureStore.getItemAsync(SNOOZE_KEY)) === today() || (await SecureStore.getItemAsync(PENDING_CALL_KEY))) return;
        const info = await updater.getAppUpdateInfo();
        if (info.updateAvailability !== UpdateAvailability.UPDATE_AVAILABLE) return;
        Alert.alert(
          "New version available",
          "Please update Taskezy to get the latest fixes.",
          [
            { text: "Later", style: "cancel", onPress: snooze },
            { text: "Update", onPress: () => { updater.openAppStore().catch(() => {}); } }
          ],
          { cancelable: true, onDismiss: snooze }
        );
      } catch {
        // No Play Store on the device, offline, or an install not from the
        // Play Store — nothing to offer.
      }
    }, 3000);
    return () => clearTimeout(timer);
  }, []);
}
