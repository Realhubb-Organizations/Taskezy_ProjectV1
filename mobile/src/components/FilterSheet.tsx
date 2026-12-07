// "Filters" bottom sheet: the page's filters stacked as searchable dropdown
// fields (same as the website's SearchableMultiSelect / SearchableSelect),
// each with its own × to clear. Empty selection on a filter = no filter.
import React from "react";
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { X } from "lucide-react-native";
import { colors } from "../theme";
import { SearchMultiSelect, SearchSelect } from "./SearchSelect";

export interface FilterSection {
  key: string;
  title: string;
  options: { value: string; label: string }[];
  selected: string[];
  onChange: (next: string[]) => void;
  /** Single-select on the website — pick one value (selected holds 0 or 1). */
  single?: boolean;
  /** Trigger text when nothing is picked (default "All"). */
  placeholder?: string;
}

export default function FilterSheet({ open, sections, onClose, onClearAll }: {
  open: boolean;
  sections: FilterSection[];
  onClose: () => void;
  onClearAll: () => void;
}) {
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={open} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      <Pressable style={[styles.backdrop, { paddingTop: insets.top + 24 }]} onPress={onClose}>
        <Pressable style={[styles.sheet, { paddingBottom: insets.bottom + 14 }]} onPress={() => {}}>
          <View style={styles.top}>
            <Text style={styles.title}>Filters</Text>
            <View style={styles.topRight}>
              <Pressable onPress={onClearAll} hitSlop={8}><Text style={styles.clear}>Clear all</Text></Pressable>
              <Pressable onPress={onClose} hitSlop={10} accessibilityLabel="Close"><X size={20} color={colors.textSoft} /></Pressable>
            </View>
          </View>
          <ScrollView style={styles.body} contentContainerStyle={styles.bodyContent} keyboardShouldPersistTaps="handled">
            {sections.map(sec => sec.single ? (
              <SearchSelect
                key={sec.key}
                variant="field"
                label={sec.title}
                placeholder={sec.placeholder ?? "All"}
                options={sec.options}
                value={sec.selected[0] ?? ""}
                onChange={v => sec.onChange(v ? [v] : [])}
              />
            ) : (
              <SearchMultiSelect
                key={sec.key}
                variant="field"
                label={sec.title}
                placeholder={sec.placeholder ?? "All"}
                options={sec.options}
                selected={sec.selected}
                onChange={sec.onChange}
              />
            ))}
          </ScrollView>
          <Pressable onPress={onClose} style={styles.done}><Text style={styles.doneText}>Show results</Text></Pressable>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: "rgba(15,23,42,0.45)", justifyContent: "flex-end" },
  sheet: { backgroundColor: colors.white, borderTopLeftRadius: 16, borderTopRightRadius: 16, paddingTop: 6, maxHeight: "85%" },
  top: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 18, paddingVertical: 12 },
  topRight: { flexDirection: "row", alignItems: "center", gap: 18 },
  title: { fontSize: 16, fontWeight: "700", color: colors.text },
  clear: { fontSize: 13, fontWeight: "600", color: colors.link },
  body: { paddingHorizontal: 18 },
  bodyContent: { gap: 14, paddingBottom: 12 },
  done: { marginHorizontal: 18, marginTop: 8, height: 46, borderRadius: 8, backgroundColor: colors.primary, alignItems: "center", justifyContent: "center" },
  doneText: { color: colors.white, fontSize: 14, fontWeight: "600" }
});
