// Layout B: the 7 lead-count boxes in one row you swipe sideways, with dots
// underneath. Same labels, colours and numbers as the web dashboard's statCards.
import React, { useState } from "react";
import { ActivityIndicator, NativeScrollEvent, NativeSyntheticEvent, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { ChevronRight } from "lucide-react-native";
import { colors } from "../theme";

export interface StatCard {
  label: string;
  value: number;
  color: string;
}

const CARD_W = 112;
const GAP = 10;
const PER_PAGE = 3;

export default function StatRow({ cards, loading, onPress }: { cards: StatCard[]; loading: boolean; onPress: (label: string) => void }) {
  const pages = Math.ceil(cards.length / PER_PAGE);
  const [page, setPage] = useState(0);

  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent;
    const maxX = Math.max(1, contentSize.width - layoutMeasurement.width);
    setPage(Math.min(pages - 1, Math.round((contentOffset.x / maxX) * (pages - 1))));
  };

  return (
    <View>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.row}
        onScroll={onScroll}
        scrollEventThrottle={32}
        snapToInterval={CARD_W + GAP}
        decelerationRate="fast"
      >
        {cards.map(c => (
          <Pressable key={c.label} onPress={() => onPress(c.label)} style={({ pressed }) => [styles.card, pressed && styles.pressed]}>
            <Text style={styles.label} numberOfLines={2}>{c.label}</Text>
            <View style={styles.bottom}>
              {loading ? <ActivityIndicator size="small" /> : <Text style={[styles.value, { color: c.color }]}>{c.value}</Text>}
              <ChevronRight size={16} color={colors.textFaint} />
            </View>
          </Pressable>
        ))}
      </ScrollView>
      {pages > 1 && (
        <View style={styles.dots}>
          {Array.from({ length: pages }, (_, i) => <View key={i} style={[styles.dot, i === page && styles.dotOn]} />)}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { gap: GAP, paddingVertical: 2 },
  card: {
    backgroundColor: colors.white,
    width: CARD_W,
    minHeight: 96,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "#EEF0F3",
    paddingHorizontal: 12,
    paddingVertical: 12,
    justifyContent: "space-between"
  },
  pressed: { backgroundColor: colors.activeCard },
  label: { fontSize: 12.5, color: colors.textSoft, lineHeight: 17 },
  bottom: { marginTop: 8, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  value: { fontSize: 22, fontWeight: "700" },
  dots: { flexDirection: "row", justifyContent: "center", gap: 6, marginTop: 10 },
  dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: "#CBD5E1" },
  dotOn: { width: 16, backgroundColor: colors.navy }
});
