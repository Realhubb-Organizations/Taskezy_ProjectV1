// Thin strip shown while the phone has no internet — the native stand-in for
// the live app's offline page (frontend/public/app-offline.html, "Can't reach
// Taskezy"), same wording. It doesn't block the screen: whatever is already
// loaded stays usable, and each screen has its own Retry for failed loads.
import React from "react";
import { StyleSheet, Text, View } from "react-native";
import { useNetworkState } from "expo-network";
import { colors } from "../theme";

export default function OfflineBanner() {
  const net = useNetworkState();
  // Same rule as SideMenu: only "offline" when the phone says so for sure.
  const offline = net.isConnected === false || net.isInternetReachable === false;
  if (!offline) return null;
  return (
    <View style={styles.bar} accessibilityRole="alert">
      <Text style={styles.text}>Can&apos;t reach Taskezy. Check your internet connection and try again.</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { backgroundColor: colors.amberBg, borderBottomWidth: 1, borderBottomColor: colors.amberBorder, paddingHorizontal: 16, paddingVertical: 8 },
  text: { fontSize: 12.5, fontWeight: "600", color: colors.amberText, textAlign: "center" }
});
