// Top bar from the website's phone layout: ☰ menu + page name on the left,
// bell + round profile initials on the right. Tapping the initials shows
// name and email (Logout lives in the ☰ menu only). Inner screens show a back arrow instead of ☰.
import React, { useState } from "react";
import { Modal, Pressable, StyleSheet, Text, View } from "react-native";
import { ChevronLeft, Menu } from "lucide-react-native";
import { initialsFor, SessionUser } from "../helpers";
import NotificationBell from "./NotificationBell";
import type { NotificationTarget } from "../notificationTarget";
import { colors } from "../theme";

export default function TopBar({
  title,
  user,
  onMenu,
  onBack,
  onLogout,
  onOpenLead,
  onNotificationNavigate
}: {
  title: string;
  user: SessionUser;
  onMenu: () => void;
  onBack?: () => void;
  onLogout: () => void;
  onOpenLead?: (leadId: string) => void;
  /** Where a tapped notification goes (lead, alert leads list, or a section). */
  onNotificationNavigate?: (target: NotificationTarget) => void;
}) {
  const [userMenuOpen, setUserMenuOpen] = useState(false);

  return (
    <View style={styles.bar}>
      <View style={styles.left}>
        {onBack ? (
          <Pressable onPress={onBack} hitSlop={10} style={styles.iconButton} accessibilityLabel="Back">
            <ChevronLeft size={24} color="#334155" />
          </Pressable>
        ) : (
          <Pressable onPress={onMenu} hitSlop={10} style={styles.iconButton} accessibilityLabel="Open menu">
            <Menu size={22} color="#334155" />
          </Pressable>
        )}
        <Text style={styles.title} numberOfLines={1}>{title}</Text>
      </View>

      <View style={styles.right}>
        <NotificationBell onOpenLead={onOpenLead} onNavigate={onNotificationNavigate} />
        <Pressable onPress={() => setUserMenuOpen(true)} hitSlop={6} accessibilityLabel="Profile">
          <View style={styles.avatar}>
            <Text style={styles.avatarText}>{initialsFor(user.name)}</Text>
          </View>
        </Pressable>
      </View>

      <Modal visible={userMenuOpen} transparent animationType="fade" onRequestClose={() => setUserMenuOpen(false)}>
        <Pressable style={styles.backdrop} onPress={() => setUserMenuOpen(false)}>
          <View style={styles.userMenu}>
            <View style={styles.userInfo}>
              <Text style={styles.userName} numberOfLines={1}>{user.name}</Text>
              <Text style={styles.userEmail} numberOfLines={1}>{user.email}</Text>
            </View>
          </View>
        </Pressable>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { height: 56, flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 12, backgroundColor: colors.white, borderBottomWidth: 1, borderBottomColor: colors.border },
  left: { flexDirection: "row", alignItems: "center", gap: 6, flex: 1, minWidth: 0 },
  iconButton: { width: 40, height: 40, alignItems: "center", justifyContent: "center", marginLeft: -6 },
  title: { fontSize: 15, fontWeight: "700", color: "#000", flexShrink: 1 },
  right: { flexDirection: "row", alignItems: "center", gap: 14 },
  avatar: { width: 32, height: 32, borderRadius: 16, backgroundColor: colors.navy, alignItems: "center", justifyContent: "center" },
  avatarText: { color: colors.white, fontSize: 12, fontWeight: "700" },
  backdrop: { flex: 1 },
  userMenu: { position: "absolute", top: 100, right: 12, width: 224, backgroundColor: colors.white, borderRadius: 12, borderWidth: 1, borderColor: colors.border, elevation: 8, overflow: "hidden" },
  userInfo: { paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: "#F1F5F9" },
  userName: { fontSize: 13, fontWeight: "700", color: "#1E293B" },
  userEmail: { fontSize: 11, color: colors.textSoft },
  logoutRow: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 16, paddingVertical: 12 },
  logoutText: { fontSize: 13, fontWeight: "700", color: "#DC2626" }
});
