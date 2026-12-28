// The ☰ side menu from the website's phone layout: logo, signed-in user,
// the CRM menu (filtered by role, same as the website) and Logout.
import React from "react";
import { Image, Modal, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { IndianRupee, LogOut, Target, X } from "lucide-react-native";
import Svg, { Circle, Path } from "react-native-svg";
import AnimatedLogo from "./AnimatedLogo";
import { useNetworkState } from "expo-network";
import { SessionUser } from "../helpers";
import { crmMenuItems, financeMenuItems, NAV_ICONS, NavName, STATIC_NAV_ICONS, staticMenuItems } from "../nav";
import { colors } from "../theme";
import { openHrms } from "../hrms";

export default function SideMenu({
  open,
  user,
  active,
  onClose,
  onSelect,
  onLogout
}: {
  open: boolean;
  user: SessionUser;
  active: NavName;
  onClose: () => void;
  onSelect: (name: NavName) => void;
  onLogout: () => void;
}) {
  const insets = useSafeAreaInsets();
  // Online = this phone can reach the internet right now.
  const net = useNetworkState();
  const online = net.isConnected !== false && net.isInternetReachable !== false;
  return (
    <Modal visible={open} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      <View style={styles.wrap}>
        <View style={[styles.drawer, { paddingTop: insets.top + 16, paddingBottom: insets.bottom + 8 }]}>
          <View style={styles.top}>
            <View style={styles.logoWrap}><AnimatedLogo height={34} /></View>
            <Pressable onPress={onClose} hitSlop={10} accessibilityLabel="Close menu">
              <X size={20} color={colors.textSoft} />
            </Pressable>
          </View>

          <View style={styles.userCard}>
            <View style={styles.userIcon}>
              {/* Solid person silhouette, the same for everyone. */}
              <Svg width={20} height={20} viewBox="0 0 512 512" accessibilityElementsHidden>
                <Circle cx={256} cy={128} r={120} fill={colors.navIcon} />
                <Path d="M256 272c-110 0-200 70-206 160-2 24 4 48 30 48h352c26 0 32-24 30-48-6-90-96-160-206-160z" fill={colors.navIcon} />
              </Svg>
              <View style={[styles.presence, online ? styles.presenceOn : styles.presenceOff]} accessibilityLabel={online ? "Online" : "Offline"}>
                {!online && <X size={8} color={colors.white} strokeWidth={4} />}
              </View>
            </View>
            <View style={styles.userText}>
              <Text style={styles.userName} numberOfLines={1}>{user.name}</Text>
              <Text style={styles.userEmail} numberOfLines={1}>{user.email}</Text>
            </View>
          </View>

          <ScrollView style={styles.nav}>
            {/* Website's HRMS row above the groups: Dastak, opened signed in, for whom the server allows. */}
            {user.canOpenHrms && (
              <Pressable onPress={() => { onClose(); openHrms(); }} style={[styles.item, styles.hrmsItem]} accessibilityLabel="Open HRMS">
                <Target size={17} color={colors.navIcon} />
                <Text style={styles.itemText}>HRMS</Text>
              </Pressable>
            )}
            {crmMenuItems(user).length > 0 && <Text style={styles.groupLabel}>CRM</Text>}
            {crmMenuItems(user).map(name => {
              const isActive = name === active;
              return (
                <Pressable key={name} onPress={() => onSelect(name)} style={[styles.item, isActive && styles.itemActive]}>
                  <Image source={NAV_ICONS[name]} style={[styles.itemIcon, { tintColor: isActive ? colors.white : colors.navIcon }]} />
                  <Text style={[styles.itemText, isActive && styles.itemTextActive]}>{name}</Text>
                </Pressable>
              );
            })}
            {/* Website's FINANCE group: Sales PNL for the Sales Tracker accounts. */}
            {financeMenuItems(user).length > 0 && <Text style={[styles.groupLabel, styles.groupGap]}>FINANCE</Text>}
            {financeMenuItems(user).map(name => {
              const isActive = name === active;
              return (
                <Pressable key={name} onPress={() => onSelect(name)} style={[styles.item, isActive && styles.itemActive]}>
                  <IndianRupee size={17} color={isActive ? colors.white : colors.navIcon} />
                  <Text style={[styles.itemText, isActive && styles.itemTextActive]}>{name}</Text>
                </Pressable>
              );
            })}
            {/* Website's static links below the groups (Organization, Team Activity). */}
            {staticMenuItems(user).length > 0 && (
              <View style={styles.staticLinks}>
                {staticMenuItems(user).map(name => {
                  const isActive = name === active;
                  const Icon = STATIC_NAV_ICONS[name];
                  return (
                    <Pressable key={name} onPress={() => onSelect(name)} style={[styles.item, isActive && styles.itemActive]}>
                      <Icon size={17} color={isActive ? colors.white : colors.navIcon} />
                      <Text style={[styles.itemText, isActive && styles.itemTextActive]}>{name}</Text>
                    </Pressable>
                  );
                })}
              </View>
            )}
          </ScrollView>

          <Pressable onPress={onLogout} style={styles.logout}>
            <LogOut size={17} color="#DC2626" />
            <Text style={styles.logoutText}>Logout</Text>
          </Pressable>
        </View>
        <Pressable style={styles.backdrop} onPress={onClose} />
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  hrmsItem: { marginBottom: 8 },
  wrap: { flex: 1, flexDirection: "row" },
  drawer: { width: "82%", maxWidth: 288, backgroundColor: colors.white, padding: 20 },
  backdrop: { flex: 1, backgroundColor: "rgba(15,23,42,0.4)" },
  top: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingBottom: 16, marginBottom: 16, borderBottomWidth: 1, borderBottomColor: "#F1F5F9" },
  logo: { height: 32, width: 140 },
  // Lines the logo up with the "CRM" heading below.
  logoWrap: { paddingLeft: 16 },
  presence: { position: "absolute", right: -2, bottom: -2, width: 13, height: 13, borderRadius: 7, borderWidth: 2, borderColor: colors.white, alignItems: "center", justifyContent: "center" },
  presenceOn: { backgroundColor: "#22C55E" },
  presenceOff: { backgroundColor: "#DC2626" },
  userCard: { flexDirection: "row", alignItems: "center", gap: 10, padding: 12, borderRadius: 12, borderWidth: 1, borderColor: colors.border, backgroundColor: "#F8FAFC", marginBottom: 16 },
  userIcon: { width: 32, height: 32, borderRadius: 16, backgroundColor: colors.white, borderWidth: 1, borderColor: colors.border, alignItems: "center", justifyContent: "center" },
  userText: { flex: 1, minWidth: 0 },
  userName: { fontSize: 12, fontWeight: "700", color: "#1E293B" },
  userEmail: { fontSize: 10, color: colors.textSoft },
  nav: { flex: 1 },
  groupLabel: { fontSize: 13, fontWeight: "800", color: "#1E293B", paddingHorizontal: 16, paddingVertical: 10 },
  groupGap: { marginTop: 8 },
  item: { flexDirection: "row", alignItems: "center", gap: 10, minHeight: 44, paddingHorizontal: 12, marginLeft: 16, borderRadius: 8 },
  itemActive: { backgroundColor: colors.navy },
  itemIcon: { width: 17, height: 17 },
  staticLinks: { marginTop: 8, paddingTop: 8, borderTopWidth: 1, borderTopColor: "#F1F5F9" },
  itemText: { fontSize: 13.5, fontWeight: "600", color: colors.textSoft },
  itemTextActive: { color: colors.white },
  logout: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 16, paddingVertical: 14, borderTopWidth: 1, borderTopColor: "#F1F5F9" },
  logoutText: { fontSize: 13.5, fontWeight: "700", color: "#DC2626" }
});
