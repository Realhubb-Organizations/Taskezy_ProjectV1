// A table row's Action cell — the website's RowActionsMenu / LeadRowActionsMenu:
// one grey "•••" square that opens a small menu (WhatsApp, Call, …, Delete
// in red under a divider). The menu opens under the button, kept on screen.
import React, { useRef, useState } from "react";
import { Modal, Pressable, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { MoreHorizontal } from "lucide-react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { colors } from "../theme";

export interface RowAction {
  label: string;
  icon?: React.ReactNode;
  onPress: () => void;
  disabled?: boolean;
  /** Red, under a divider (Delete). */
  danger?: boolean;
}

const MENU_W = 196;
const ITEM_H = 44;

export default function RowActionsMenu({ actions, label = "Row actions" }: { actions: RowAction[]; label?: string }) {
  const btn = useRef<React.ComponentRef<typeof View>>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const win = useWindowDimensions();
  const insets = useSafeAreaInsets();
  if (actions.length === 0) return null;
  const normal = actions.filter(a => !a.danger);
  const danger = actions.filter(a => a.danger);
  const menuH = actions.length * ITEM_H + (danger.length && normal.length ? 9 : 0) + 12;

  const open = () => {
    btn.current?.measureInWindow((x: number, y: number, w: number, h: number) => {
      // Right edge lines up with the button, like the website; never off screen.
      const left = Math.max(8, Math.min(x + w - MENU_W, win.width - MENU_W - 8));
      const below = y + h + 4;
      // Opens upward when it would reach the phone's nav bar.
      const floor = win.height - insets.bottom - 16; // lowest the menu may reach (above the nav bar)
      const wanted = below + menuH > floor ? y - menuH - 4 : below;
      // Never under the nav bar or the status bar, whatever the button's spot.
      const top = Math.max(insets.top + 8, Math.min(wanted, floor - menuH));
      setPos({ top, left });
    });
  };
  const run = (a: RowAction) => {
    if (a.disabled) return;
    setPos(null);
    a.onPress();
  };
  const item = (a: RowAction) => (
    <Pressable
      key={a.label}
      onPress={() => run(a)}
      disabled={a.disabled}
      style={({ pressed }) => [styles.item, pressed && (a.danger ? styles.itemDangerPressed : styles.itemPressed), a.disabled && styles.disabled]}
      accessibilityRole="menuitem"
    >
      {a.icon}
      <Text style={[styles.itemText, a.danger && styles.dangerText]}>{a.label}</Text>
    </Pressable>
  );

  return (
    <>
      <Pressable
        ref={btn}
        onPress={open}
        hitSlop={6}
        style={({ pressed }) => [styles.btn, (pressed || !!pos) && styles.btnOn]}
        accessibilityLabel={label}
        accessibilityRole="button"
      >
        <MoreHorizontal size={16} color="#475569" />
      </Pressable>
      <Modal visible={!!pos} transparent statusBarTranslucent navigationBarTranslucent animationType="fade" onRequestClose={() => setPos(null)}>
        <Pressable style={StyleSheet.absoluteFill} onPress={() => setPos(null)} />
        {pos && (
          <View style={[styles.menu, { top: pos.top, left: pos.left }]} accessibilityRole="menu">
            {normal.map(item)}
            {danger.length > 0 && normal.length > 0 && <View style={styles.divider} />}
            {danger.map(item)}
          </View>
        )}
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  // website: h-8 w-8 rounded-lg bg-slate-100 text-slate-600
  btn: { width: 32, height: 32, borderRadius: 8, backgroundColor: "#F1F5F9", alignItems: "center", justifyContent: "center" },
  btnOn: { backgroundColor: "#E2E8F0" },
  menu: {
    position: "absolute", width: MENU_W, paddingVertical: 6, backgroundColor: colors.white, borderRadius: 12,
    borderWidth: 1, borderColor: colors.border, elevation: 8,
    shadowColor: "#0F172A", shadowOpacity: 0.12, shadowRadius: 12, shadowOffset: { width: 0, height: 4 }
  },
  item: { height: ITEM_H, paddingHorizontal: 14, flexDirection: "row", alignItems: "center", gap: 12 },
  itemPressed: { backgroundColor: "#F8FAFC" },
  itemDangerPressed: { backgroundColor: "#FEF2F2" },
  itemText: { fontSize: 14, color: colors.textMid },
  dangerText: { color: colors.error },
  divider: { height: 1, backgroundColor: "#F1F5F9", marginVertical: 4 },
  disabled: { opacity: 0.4 }
});
