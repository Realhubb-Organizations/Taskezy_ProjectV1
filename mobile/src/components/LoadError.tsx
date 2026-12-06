// "Couldn't load" box with a Retry button — the phone version of the live
// app's offline page (frontend/public/app-offline.html: message + Retry).
// Same look as the Call Log's error box. When the server can't be reached,
// api.ts already turns the error into "Could not reach the server — check
// your connection and try again.", so screens can pass that message through.
import React from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { TriangleAlert } from "lucide-react-native";
import { colors } from "../theme";

export const OFFLINE_TEXT = "Could not reach the server — check your connection and try again.";

export default function LoadError({ message, onRetry }: { message?: string; onRetry: () => void }) {
  return (
    <View style={styles.box}>
      <TriangleAlert size={20} color="#F59E0B" />
      <Text style={styles.text}>{message || OFFLINE_TEXT}</Text>
      <Pressable onPress={onRetry} style={({ pressed }) => [styles.retry, pressed && styles.pressed]} accessibilityRole="button">
        <Text style={styles.retryText}>Retry</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  box: { alignItems: "center", gap: 10, paddingVertical: 24, paddingHorizontal: 16 },
  text: { fontSize: 13, fontWeight: "600", color: colors.textMid, textAlign: "center" },
  retry: { height: 40, paddingHorizontal: 18, borderRadius: 10, backgroundColor: colors.primary, justifyContent: "center" },
  pressed: { opacity: 0.8 },
  retryText: { color: colors.white, fontSize: 13.5, fontWeight: "600" }
});
