// Bottom tab bar: a white bar with a curved dip under the open tab. The open
// tab rises into a navy circle in that dip (white icon, navy label below);
// the other tabs are grey. The dip and circle slide to whichever tab is tapped.
import React, { useEffect, useRef, useState } from "react";
import { Animated, Easing, Image, LayoutChangeEvent, Pressable, StyleSheet, Text, View } from "react-native";
import Svg, { Path } from "react-native-svg";
import { SessionUser } from "../helpers";
import { bottomBarItems, CrmNavName, hasCrmAccess, NAV_ICONS, NavName, tabLabel } from "../nav";
import { colors } from "../theme";

const BAR_TOP = 26; // room above the bar for the raised circle
const BAR_HEIGHT = 62;
const CIRCLE = 54;
const IDLE = "#64748B";

// Bar outline with a smooth dip centred at cx for the circle.
function barPath(w: number, cx: number): string {
  const y = BAR_TOP;
  const h = BAR_TOP + BAR_HEIGHT;
  return [
    `M0 ${y}`,
    `L${cx - 54} ${y}`,
    `C${cx - 37} ${y} ${cx - 40} ${y + 33} ${cx} ${y + 33}`,
    `C${cx + 40} ${y + 33} ${cx + 37} ${y} ${cx + 54} ${y}`,
    `L${w} ${y}`,
    `L${w} ${h}`,
    `L0 ${h}`,
    "Z"
  ].join(" ");
}

export default function BottomBar({ user, active, onSelect }: { user: SessionUser; active: NavName; onSelect: (n: NavName) => void }) {
  const [width, setWidth] = useState(0);
  const [cx, setCx] = useState(0);
  const anim = useRef(new Animated.Value(0)).current;
  const crm = hasCrmAccess(user);
  const { left, right } = bottomBarItems(user);
  const tabs: CrmNavName[] = [...left, "Dashboard", ...right];
  // A page that isn't a bottom tab (Settings, Calendar…): no raised circle.
  const rawIndex = tabs.indexOf(active as CrmNavName);
  const onTab = rawIndex >= 0;
  const index = Math.max(0, rawIndex);
  const tabW = tabs.length ? width / tabs.length : 0;
  const target = tabW * index + tabW / 2;

  // Slide the dip and circle to the open tab.
  useEffect(() => {
    if (!width) return;
    const id = anim.addListener(({ value }) => setCx(value));
    Animated.timing(anim, { toValue: target, duration: 260, easing: Easing.out(Easing.cubic), useNativeDriver: false }).start();
    return () => anim.removeListener(id);
  }, [anim, target, width]);

  // No CRM pages for users outside SALES (non-Admin), so no tabs at all.
  if (!crm) return null;

  const onLayout = (e: LayoutChangeEvent) => {
    const w = e.nativeEvent.layout.width;
    if (!width) anim.setValue((w / tabs.length) * index + w / tabs.length / 2);
    setWidth(w);
  };

  return (
    <View style={styles.wrap} onLayout={onLayout}>
      {width > 0 && (
        <Svg width={width} height={BAR_TOP + BAR_HEIGHT} style={styles.svg}>
          <Path d={onTab ? barPath(width, cx || target) : `M0 ${BAR_TOP} L${width} ${BAR_TOP} L${width} ${BAR_TOP + BAR_HEIGHT} L0 ${BAR_TOP + BAR_HEIGHT} Z`} fill={colors.white} stroke="#E5E7EB" strokeWidth={1} />
        </Svg>
      )}
      <View style={styles.row}>
        {tabs.map(name => {
          const isActive = onTab && name === active;
          return (
            <Pressable key={name} onPress={() => onSelect(name)} style={styles.tab} accessibilityLabel={name} accessibilityState={{ selected: isActive }}>
              {isActive
                ? <View style={styles.iconSpacer} />
                : <Image source={NAV_ICONS[name]} style={[styles.icon, { tintColor: IDLE }]} />}
              <Text style={[styles.label, isActive ? styles.labelActive : styles.labelIdle]} numberOfLines={1}>{tabLabel(name)}</Text>
            </Pressable>
          );
        })}
      </View>
      {width > 0 && onTab && (
        <Animated.View pointerEvents="none" style={[styles.circle, { transform: [{ translateX: Animated.subtract(anim, CIRCLE / 2) }] }]}>
          <Image source={NAV_ICONS[tabs[index]]} style={styles.circleIcon} />
        </Animated.View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { height: BAR_TOP + BAR_HEIGHT, backgroundColor: "transparent" },
  svg: { position: "absolute", left: 0, top: 0 },
  row: { position: "absolute", left: 0, right: 0, top: BAR_TOP, height: BAR_HEIGHT, flexDirection: "row" },
  tab: { flex: 1, alignItems: "center", justifyContent: "flex-end", paddingBottom: 9, gap: 4 },
  icon: { width: 22, height: 22 },
  iconSpacer: { height: 22 },
  label: { fontSize: 11.5 },
  labelIdle: { color: IDLE, fontWeight: "500" },
  labelActive: { color: colors.primary, fontWeight: "800" },
  circle: {
    position: "absolute", left: 0, top: 0, width: CIRCLE, height: CIRCLE, borderRadius: CIRCLE / 2,
    backgroundColor: colors.primary, alignItems: "center", justifyContent: "center",
    elevation: 5, shadowColor: "#0B0447", shadowOpacity: 0.25, shadowRadius: 6, shadowOffset: { width: 0, height: 3 }
  },
  circleIcon: { width: 24, height: 24, tintColor: colors.white }
});
