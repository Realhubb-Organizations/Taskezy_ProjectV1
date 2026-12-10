// A centred pop-up for option lists (dropdowns, Date Range, Rows per page, the
// row "•••" menu). Bottom sheets sat behind the phone's navigation bar on some
// Android phones, so the last options couldn't be tapped — this card sits in
// the middle of the screen instead: dimmed backdrop, white card (radius 16,
// max 360 wide, max 70% of the screen tall), title row with ×, a scrolling
// body and an optional footer (Clear / Done) pinned at the card's bottom.
import React from "react";
import { Modal, Pressable, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { X } from "lucide-react-native";
import { colors } from "../theme";
import { useKeyboardHeight } from "../useKeyboardHeight";

export default function CenterDialog({ open, title, onClose, children, footer, header }: {
  open: boolean;
  /** Omit for a menu with no title row. */
  title?: string;
  onClose: () => void;
  /** The body; wrap long lists in a ScrollView (style={{ flexGrow: 0 }}). */
  children: React.ReactNode;
  /** Pinned under the body (Clear / Done). */
  footer?: React.ReactNode;
  /** Fixed under the title (a search box). */
  header?: React.ReactNode;
}) {
  const insets = useSafeAreaInsets();
  const win = useWindowDimensions();
  // The search box's keyboard pushes the card up instead of covering the list.
  const kb = useKeyboardHeight(open);
  const bottom = Math.max(insets.bottom, kb) + 16;
  // 70% of the screen, and never under the status bar, navigation bar or keyboard.
  const maxH = Math.max(160, Math.min(win.height * 0.7, win.height - insets.top - 16 - bottom));
  return (
    <Modal visible={open} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      <Pressable
        style={[styles.backdrop, { paddingTop: insets.top + 16, paddingBottom: bottom }]}
        onPress={onClose}
        accessibilityLabel="Close"
      >
        <Pressable style={[styles.card, { maxHeight: maxH }]} onPress={() => {}}>
          {!!title && (
            <View style={styles.top}>
              <Text style={styles.title} numberOfLines={1}>{title}</Text>
              <Pressable onPress={onClose} hitSlop={12} style={styles.close} accessibilityLabel="Close">
                <X size={20} color={colors.textSoft} />
              </Pressable>
            </View>
          )}
          {header}
          <View style={styles.body}>{children}</View>
          {footer}
        </Pressable>
      </Pressable>
    </Modal>
  );
}

/**
 * Runs `open` once a closing dialog's fade-out has finished. Opening a second
 * pop-up (Modal) while the first is still closing makes Android stutter and
 * sometimes not show the second one at all — e.g. Date Range → Custom.
 */
export function afterDialogCloses(open: () => void): void {
  setTimeout(open, 320);
}

/** A plain 48px option row for a CenterDialog list. */
export function DialogOption({ label, selected, onPress, right }: {
  label: string;
  selected?: boolean;
  onPress: () => void;
  right?: React.ReactNode;
}) {
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [styles.option, selected && styles.optionOnRow, pressed && styles.optionPressed]}
      accessibilityRole="button"
      accessibilityState={{ selected: !!selected }}
    >
      <Text style={[styles.optionText, selected && styles.optionOn]} numberOfLines={2}>{label}</Text>
      {right}
    </Pressable>
  );
}

export const dialogStyles = StyleSheet.create({
  footer: { flexDirection: "row", gap: 10, paddingHorizontal: 16, paddingTop: 12, paddingBottom: 14, borderTopWidth: 1, borderTopColor: colors.border },
  btnGhost: { flex: 1, height: 44, borderRadius: 8, borderWidth: 1, borderColor: colors.border, alignItems: "center", justifyContent: "center" },
  btnGhostText: { fontSize: 14, fontWeight: "600", color: colors.textMid },
  btnPrimary: { flex: 1, height: 44, borderRadius: 8, backgroundColor: colors.primary, alignItems: "center", justifyContent: "center" },
  btnPrimaryText: { fontSize: 14, fontWeight: "600", color: colors.white },
  disabled: { opacity: 0.45 }
});

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: "rgba(15,23,42,0.45)", alignItems: "center", justifyContent: "center", paddingHorizontal: 20 },
  card: {
    width: "100%", maxWidth: 360, backgroundColor: colors.white, borderRadius: 16, overflow: "hidden",
    elevation: 10, shadowColor: "#0F172A", shadowOpacity: 0.16, shadowRadius: 16, shadowOffset: { width: 0, height: 6 }
  },
  top: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingLeft: 18, paddingRight: 10, height: 54, borderBottomWidth: 1, borderBottomColor: colors.border },
  title: { flex: 1, fontSize: 16, fontWeight: "700", color: colors.text },
  close: { width: 40, height: 40, alignItems: "center", justifyContent: "center" },
  body: { flexShrink: 1 },
  option: { minHeight: 48, paddingHorizontal: 18, flexDirection: "row", alignItems: "center", gap: 12 },
  optionOnRow: { backgroundColor: colors.tint },
  optionPressed: { backgroundColor: "#F8FAFC" },
  optionText: { flex: 1, fontSize: 14.5, color: colors.text },
  optionOn: { color: colors.navy, fontWeight: "600" }
});
