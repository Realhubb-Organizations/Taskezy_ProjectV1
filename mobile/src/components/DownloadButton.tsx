// The website's small "Download CSV" icon button (a download arrow in a
// bordered square). Runs the job once at a time; a failure shows the
// website's message. Closing the share sheet isn't a failure.
import React, { useState } from "react";
import { ActivityIndicator, Alert, Pressable, StyleSheet } from "react-native";
import { Download } from "lucide-react-native";
import { DOWNLOAD_FAILED, isShareCancel } from "../download";
import { colors } from "../theme";

export default function DownloadButton({ onDownload, disabled }: { onDownload: () => Promise<void>; disabled?: boolean }) {
  const [busy, setBusy] = useState(false);
  const run = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await onDownload();
    } catch (err) {
      if (!isShareCancel(err)) Alert.alert("Download", DOWNLOAD_FAILED);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Pressable
      onPress={run}
      disabled={busy || disabled}
      style={({ pressed }) => [styles.btn, pressed && styles.pressed, (busy || disabled) && styles.dim]}
      accessibilityLabel="Download CSV"
      hitSlop={4}
    >
      {busy ? <ActivityIndicator size="small" color={colors.navy} /> : <Download size={16} color={colors.navy} />}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  btn: { width: 34, height: 34, borderRadius: 9, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.white, alignItems: "center", justifyContent: "center" },
  pressed: { backgroundColor: colors.tint },
  dim: { opacity: 0.6 }
});
