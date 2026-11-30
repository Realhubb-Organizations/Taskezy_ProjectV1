"use client";

import { useEffect } from "react";
import { Capacitor } from "@capacitor/core";
import { AppUpdate, AppUpdateAvailability } from "@capawesome/capacitor-app-update";
import { useDialog } from "@/components/ui/DialogProvider";

// Asks the Play Store (Google's in-app update API) whether a newer Taskezy
// is live for this phone and, if so, offers to open it. Only works from the
// APK that bundles the plugin (v0.20+); older installs and the website skip
// it silently. "Later" hides it until the next day.
const SNOOZE_KEY = "updatePromptSnoozedOn";
const PENDING_CALL_KEY = "pendingCallDial"; // callTrigger.ts — don't cover the call-feedback popup

function today(): string {
  return new Date().toDateString();
}

export default function UpdatePrompt() {
  const { confirm } = useDialog();

  useEffect(() => {
    if (Capacitor.getPlatform() !== "android" || !Capacitor.isPluginAvailable("AppUpdate")) return;

    const timer = setTimeout(async () => {
      try {
        if (localStorage.getItem(SNOOZE_KEY) === today() || localStorage.getItem(PENDING_CALL_KEY)) return;
        const info = await AppUpdate.getAppUpdateInfo();
        if (info.updateAvailability !== AppUpdateAvailability.UPDATE_AVAILABLE) return;

        const update = await confirm({
          title: "New version available",
          message: "Please update Taskezy to get the latest fixes.",
          confirmLabel: "Update",
          cancelLabel: "Later"
        });
        if (update) await AppUpdate.openAppStore();
        else localStorage.setItem(SNOOZE_KEY, today());
      } catch {
        // No Play Store on the device, offline, or an install not from the
        // Play Store — nothing to offer.
      }
    }, 3000);
    return () => clearTimeout(timer);
  }, [confirm]);

  return null;
}
