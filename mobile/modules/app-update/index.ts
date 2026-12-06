// JS side of the local PlayAppUpdate module (android/.../AppUpdateModule.kt),
// the Expo copy of the live Capacitor app's @capawesome/capacitor-app-update.
// Android only; on any other platform, or an older build, it is null.
import { Platform } from "react-native";
import { requireOptionalNativeModule } from "expo";

/** Google Play's UpdateAvailability values. */
export const UpdateAvailability = { UNKNOWN: 0, UPDATE_NOT_AVAILABLE: 1, UPDATE_AVAILABLE: 2, DEVELOPER_TRIGGERED_UPDATE_IN_PROGRESS: 3 } as const;

interface PlayAppUpdateModule {
  /** Rejects when Play services are missing or the app wasn't installed from Google Play. */
  getAppUpdateInfo(): Promise<{ updateAvailability: number; availableVersionCode: string; installStatus: number }>;
  openAppStore(): Promise<boolean>;
}

const PlayAppUpdate: PlayAppUpdateModule | null =
  Platform.OS === "android" ? requireOptionalNativeModule<PlayAppUpdateModule>("PlayAppUpdate") : null;

export default PlayAppUpdate;
