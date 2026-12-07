// JS side of the local CallLogReader module (android/.../CallLogModule.kt),
// the Expo copy of the live Capacitor app's CallLogPlugin. Android only;
// on any other platform (or an old build without the module) it is null.
import { Platform } from "react-native";
import { requireOptionalNativeModule } from "expo";

export interface CallLogEntry {
  phoneNumber: string;
  callType: string;
  callDate: string;
  durationSeconds: number;
}

interface PermissionResponse {
  status: "granted" | "denied" | "undetermined";
  granted: boolean;
  canAskAgain: boolean;
}

interface CallLogReaderModule {
  getPermissionsAsync(): Promise<PermissionResponse>;
  requestPermissionsAsync(): Promise<PermissionResponse>;
  readEntries(sinceMillis: number): Promise<{ entries: CallLogEntry[]; truncated: boolean }>;
}

const CallLogReader: CallLogReaderModule | null =
  Platform.OS === "android" ? requireOptionalNativeModule<CallLogReaderModule>("CallLogReader") : null;

export default CallLogReader;
