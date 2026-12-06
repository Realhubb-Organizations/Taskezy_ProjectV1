// Flat bottom tab bar: every tab the same size, Dashboard in the middle.
// The open tab's icon sits in a soft navy pill, with a bold label.
import React from "react";
import { Image, Pressable, StyleSheet, Text, View } from "react-native";
import { SessionUser } from "../helpers";
import { bottomBarItems, CrmNavName, hasCrmAccess, NAV_ICONS, NavName, tabLabel } from "../nav";
import { colors } from "../theme";

// Same colours as the website's menu icons: navy, darkest navy when open.
const ACTIVE = colors.primary;
const INACTIVE = colors.navIcon;

export default function BottomBar({ user, active, onSelect }: { user: SessionUser; active: NavName; onSelect: (n: NavName) => void }) {
  // No CRM pages for users outside SALES (non-Admin), so no tabs at all.
  if (!hasCrmAccess(user)) return null;
  const { left, right } = bottomBarItems(user);
  const tabs: CrmNavName[] = [...left, "Dashboard", ...right];

  return (
    <View style={styles.bar}>
      {tabs.map(name => {
        const isActive = name === active;
        const tint = isActive ? ACTIVE : INACTIVE;
        return (
          <Pressable key={name} onPress={() => onSelect(name)} style={({ pressed }) => [styles.tab, pressed && styles.pressed]} accessibilityLabel={name}>
            <View style={[styles.pill, isActive && styles.pillOn]}>
              <Image source={NAV_ICONS[name]} style={[styles.icon, { tintColor: tint }]} />
            </View>
            <Text style={[styles.label, { color: isActive ? ACTIVE : colors.textSoft }, isActive && styles.labelActive]} numberOfLines={1}>{tabLabel(name)}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { flexDirection: "row", backgroundColor: colors.white, borderTopWidth: 1, borderTopColor: colors.border },
  tab: { flex: 1, alignItems: "center", paddingTop: 8, paddingBottom: 8, gap: 3 },
  pill: { width: 56, height: 30, borderRadius: 15, alignItems: "center", justifyContent: "center" },
  pillOn: { backgroundColor: colors.tint },
  pressed: { opacity: 0.6 },
  icon: { width: 22, height: 22 },
  label: { fontSize: 11, fontWeight: "600" },
  labelActive: { fontWeight: "800" }

});
