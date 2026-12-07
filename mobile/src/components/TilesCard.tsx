// The lead-count tiles as one card, like the website: a grey Date Range bar
// (with "View Detailed Analytics" for Admin / Manager), Total Leads large on
// top, then the other tiles in a 3-column grid. No icons on tiles.
import React from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import { ChevronRight } from "lucide-react-native";
import DateRangeBar from "./DateRangeBar";
import { CustomRange, DateRangeKey } from "../helpers";
import { colors } from "../theme";

export interface Tile {
  label: string;
  value: number;
  color: string;
}

const LINE = "#EDEFF3";

export default function TilesCard({
  total,
  tiles,
  loading,
  range,
  customRange,
  onPresetChange,
  onCustomApply,
  onOpenTile,
  onOpenAnalytics
}: {
  total: Tile | null; // shown large on top; null = no hero row
  tiles: Tile[];
  loading: boolean;
  range: DateRangeKey;
  customRange: CustomRange | null;
  onPresetChange: (v: Exclude<DateRangeKey, "custom">) => void;
  onCustomApply: (r: CustomRange) => void;
  onOpenTile: (label: string) => void;
  onOpenAnalytics?: () => void; // Admin / Manager only, like the website
}) {
  const rows = Math.ceil(tiles.length / 3);
  // Pad the last row so the grid lines stay even.
  const cells: (Tile | null)[] = [...tiles, ...Array((3 - (tiles.length % 3)) % 3).fill(null)];

  const number = (t: Tile, big = false) =>
    loading ? <ActivityIndicator size="small" /> : <Text style={[big ? styles.heroValue : styles.value, { color: t.color }]}>{t.value}</Text>;

  return (
    <View style={styles.card}>
      <View style={styles.head}>
        <DateRangeBar range={range} customRange={customRange} onPresetChange={onPresetChange} onCustomApply={onCustomApply} />
        {onOpenAnalytics && (
          <Pressable onPress={onOpenAnalytics} hitSlop={8}>
            <Text style={styles.link}>View Detailed Analytics</Text>
          </Pressable>
        )}
      </View>

      {total && (
        <Pressable onPress={() => onOpenTile(total.label)} style={({ pressed }) => [styles.hero, pressed && styles.pressed]}>
          <View style={styles.heroText}>
            <Text style={styles.heroLabel}>{total.label}</Text>
            {number(total, true)}
          </View>
          <ChevronRight size={16} color={colors.textFaint} />
        </Pressable>
      )}

      <View style={styles.grid}>
        {cells.map((t, i) => {
          const edge = [i % 3 !== 2 && styles.rightLine, Math.floor(i / 3) < rows - 1 && styles.bottomLine];
          if (!t) return <View key={`blank-${i}`} style={[styles.tile, ...edge]} />;
          return (
            <Pressable key={t.label} onPress={() => onOpenTile(t.label)} style={({ pressed }) => [styles.tile, ...edge, pressed && styles.pressed]}>
              <Text style={styles.label} numberOfLines={2}>{t.label}</Text>
              <View style={styles.bottom}>
                {number(t)}
                <ChevronRight size={13} color={colors.textFaint} />
              </View>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: colors.white, borderRadius: 16, borderWidth: 1, borderColor: LINE, overflow: "hidden" },
  head: { height: 46, paddingHorizontal: 14, backgroundColor: "#F3F4F6", borderBottomWidth: 1, borderBottomColor: LINE, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  link: { fontSize: 12.5, fontWeight: "700", color: colors.link },
  hero: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", padding: 14, borderBottomWidth: 1, borderBottomColor: LINE },
  heroText: { gap: 2 },
  heroLabel: { fontSize: 12.5, color: colors.textSoft },
  heroValue: { fontSize: 30, lineHeight: 36, fontWeight: "800", letterSpacing: -0.6 },
  grid: { flexDirection: "row", flexWrap: "wrap" },
  tile: { width: "33.333%", height: 88, paddingHorizontal: 12, paddingVertical: 11, justifyContent: "space-between" },
  rightLine: { borderRightWidth: 1, borderRightColor: LINE },
  bottomLine: { borderBottomWidth: 1, borderBottomColor: LINE },
  pressed: { backgroundColor: colors.activeCard },
  label: { fontSize: 11.5, lineHeight: 15, color: colors.textSoft },
  bottom: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  value: { fontSize: 21, lineHeight: 24, fontWeight: "700" }
});
