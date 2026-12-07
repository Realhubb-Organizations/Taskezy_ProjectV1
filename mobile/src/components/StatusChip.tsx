// Lead status pill: coloured dot + label, never wraps.
import React from "react";
import { StyleSheet, Text, View } from "react-native";
import { statusColors } from "../leadStatus";

export default function StatusChip({ label }: { label: string }) {
  const { fg, bg } = statusColors(label);
  return (
    <View style={[styles.chip, { backgroundColor: bg }]}>
      <View style={[styles.dot, { backgroundColor: fg }]} />
      <Text style={[styles.text, { color: fg }]} numberOfLines={1}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  chip: { flexShrink: 0, height: 24, paddingHorizontal: 10, borderRadius: 12, flexDirection: "row", alignItems: "center", gap: 6 },
  dot: { width: 6, height: 6, borderRadius: 3 },
  text: { fontSize: 11.5, fontWeight: "700" }
});
