// JS side of the local ShareFile module (android/.../ShareFileModule.kt):
// opens the share sheet with a file and a message together. Android only;
// null elsewhere or in an older build without the module.
import { Platform } from "react-native";
import { requireOptionalNativeModule } from "expo";

interface ShareFileModule {
  shareFileWithText(fileUri: string, mimeType: string, text: string, title?: string | null): Promise<boolean>;
}

const ShareFile: ShareFileModule | null =
  Platform.OS === "android" ? requireOptionalNativeModule<ShareFileModule>("ShareFile") : null;

export default ShareFile;
