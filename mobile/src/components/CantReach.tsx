// Full-screen "Can't reach Taskezy" page shown when the app opens without a
// working connection — same wording and look as the live app's offline page
// (frontend/public/app-offline.html). The saved sign-in is kept; Retry tries
// again.
import React from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { WifiOff } from "lucide-react-native";
import { colors } from "../theme";

export default function CantReach({ onRetry }: { onRetry: () => void }) {
  return (
    <View style={styles.page}>
      <View style={styles.icon}><WifiOff size={30} color={colors.navy} /></View>
      <Text style={styles.title}>Can&apos;t reach Taskezy</Text>
      <Text style={styles.text}>Check your internet connection and try again. Your data is safe.</Text>
      <Pressable onPress={onRetry} style={({ pressed }) => [styles.button, pressed && styles.pressed]} accessibilityRole="button">
        <Text style={styles.buttonText}>Retry</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.white, alignItems: "center", justifyContent: "center", paddingHorizontal: 24, gap: 14 },
  icon: { width: 64, height: 64, borderRadius: 32, backgroundColor: "#EEF1FB", alignItems: "center", justifyContent: "center" },
  title: { fontSize: 18, fontWeight: "700", color: colors.text, marginTop: 6 },
  text: { fontSize: 14, color: colors.textSoft, textAlign: "center", maxWidth: 300, lineHeight: 21 },
  button: { marginTop: 10, borderRadius: 12, backgroundColor: colors.navy, paddingVertical: 12, paddingHorizontal: 36, minWidth: 180, alignItems: "center" },
  pressed: { opacity: 0.8 },
  buttonText: { color: colors.white, fontSize: 15, fontWeight: "700" }
});
