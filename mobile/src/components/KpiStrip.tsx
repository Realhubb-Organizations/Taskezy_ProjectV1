// The website's Reports KPI block (TeamReports KpiBlock / MarketingReports
// cards) on a phone: a thin navy strip on top, then one row of number tiles
// that scrolls sideways — grey label, big coloured number, a small ⌄ on the
// right, thin lines between tiles — and a thin scroll bar under the row.
import React, { useState } from "react";
import { ActivityIndicator, Animated, LayoutChangeEvent, Pressable, StyleSheet, Text, View } from "react-native";
import { ChevronDown } from "lucide-react-native";
import { colors } from "../theme";

export interface KpiTile {
  key: string;
  label: string;
  /** Already formatted ("1,245", "2.5"). */
  value: string;
  color: string;
  onPress?: () => void;
  /** Highlighted (its list is open). */
  active?: boolean;
}

const TILE_W = 150;
const LINE = "#CBD5E1"; // slate-300, like the website
const TRACK_W = 64;

export default function KpiStrip({ tiles, loading, flat = false }: {
  tiles: KpiTile[];
  loading: boolean;
  /** Inside another card: no outer shadow. */
  flat?: boolean;
}) {
  const [boxW, setBoxW] = useState(0);
  const [scrollX] = useState(() => new Animated.Value(0));
  const contentW = tiles.length * TILE_W;
  const scrollable = boxW > 0 && contentW > boxW;
  // Thumb width and travel across a short centred track.
  const thumbW = scrollable ? Math.max(16, (boxW / contentW) * TRACK_W) : TRACK_W;
  const maxScroll = Math.max(1, contentW - boxW);
  const thumbX = scrollX.interpolate({ inputRange: [0, maxScroll], outputRange: [0, TRACK_W - thumbW], extrapolate: "clamp" });

  const onLayout = (e: LayoutChangeEvent) => {
    const w = Math.round(e.nativeEvent.layout.width);
    if (w !== boxW) setBoxW(w);
  };

  return (
    <View style={[styles.card, !flat && styles.shadow]}>
      <View style={styles.band} />
      <View style={styles.body} onLayout={onLayout}>
        <Animated.ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          scrollEventThrottle={16}
          onScroll={Animated.event([{ nativeEvent: { contentOffset: { x: scrollX } } }], { useNativeDriver: true })}
          nestedScrollEnabled
        >
          {tiles.map((t, i) => (
            <Pressable
              key={t.key}
              disabled={!t.onPress}
              onPress={t.onPress}
              accessibilityLabel={`${t.label}, ${t.value}`}
              style={({ pressed }) => [styles.tile, i < tiles.length - 1 && styles.divider, (pressed || t.active) && styles.tileOn]}
            >
              <View style={styles.text}>
                <Text style={styles.label} numberOfLines={1}>{t.label}</Text>
                {loading ? (
                  <ActivityIndicator size="small" style={styles.spinner} />
                ) : (
                  <Text style={[styles.value, { color: t.color }]} numberOfLines={1}>{t.value}</Text>
                )}
              </View>
              {!!t.onPress && <ChevronDown size={14} color={t.active ? colors.link : colors.textFaint} />}
            </Pressable>
          ))}
        </Animated.ScrollView>
        {scrollable && (
          <View style={styles.trackWrap} pointerEvents="none">
            <View style={styles.track}>
              <Animated.View style={[styles.thumb, { width: thumbW, transform: [{ translateX: thumbX }] }]} />
            </View>
          </View>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 16, overflow: "hidden", backgroundColor: colors.white },
  shadow: { elevation: 1, shadowColor: "#0F172A", shadowOpacity: 0.05, shadowRadius: 3, shadowOffset: { width: 0, height: 1 } },
  band: { height: 24, backgroundColor: colors.primary },
  body: { borderWidth: 1, borderTopWidth: 0, borderColor: LINE, borderBottomLeftRadius: 16, borderBottomRightRadius: 16, backgroundColor: colors.white },
  tile: { width: TILE_W, minHeight: 72, paddingHorizontal: 12, paddingVertical: 12, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 6 },
  divider: { borderRightWidth: 1, borderRightColor: LINE },
  tileOn: { backgroundColor: colors.activeCard },
  text: { flex: 1, minWidth: 0 },
  label: { fontSize: 11, fontWeight: "500", color: colors.textSoft },
  value: { marginTop: 6, fontSize: 18, lineHeight: 22, fontWeight: "800" },
  spinner: { alignSelf: "flex-start", marginTop: 6, height: 22 },
  trackWrap: { alignItems: "center", paddingBottom: 6, paddingTop: 2 },
  track: { width: TRACK_W, height: 3, borderRadius: 2, backgroundColor: "#E2E8F0", overflow: "hidden" },
  thumb: { height: 3, borderRadius: 2, backgroundColor: "#94A3B8" }
});
