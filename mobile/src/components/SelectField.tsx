// A form field that opens a centred pop-up list to pick one option (the
// website's SearchableSelect "field" variant): search box, tick on the
// chosen row, and × on the field when clearable.
import React, { useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { Check, ChevronDown, Search, X } from "lucide-react-native";
import { colors } from "../theme";
import CenterDialog, { dialogStyles } from "./CenterDialog";
import PlatformLabel from "./PlatformLabel";

export interface Option { value: string; label: string }

export default function SelectField({ label, required, placeholder, options, value, onChange, error, clearable, logos }: {
  label: string;
  required?: boolean;
  placeholder: string;
  options: Option[];
  value: string;
  onChange: (v: string) => void;
  error?: string;
  clearable?: boolean;
  /** Options shown with their Meta / Google / Data logo (website renderLabel={PlatformLabel}). */
  logos?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const current = options.find(o => o.value === value);
  const shown = query.trim() ? options.filter(o => o.label.toLowerCase().includes(query.trim().toLowerCase())) : options;

  return (
    <View style={styles.wrap}>
      {!!label && <Text style={styles.label}>{label}{required && <Text style={styles.star}> *</Text>}</Text>}
      <Pressable onPress={() => { setQuery(""); setOpen(true); }} style={[styles.box, !!error && styles.boxError]}>
        {logos && current
          ? <View style={styles.logoValue}><PlatformLabel text={current.label} size={16} fontSize={14} color={colors.text} /></View>
          : <Text style={[styles.value, !current && styles.placeholder]} numberOfLines={1}>{current ? current.label : placeholder}</Text>}
        {clearable && !!value
          ? <Pressable onPress={() => onChange("")} hitSlop={10} accessibilityLabel={`Clear ${label}`}><X size={16} color={colors.textSoft} /></Pressable>
          : <ChevronDown size={16} color={colors.textSoft} />}
      </Pressable>
      {!!error && <Text style={styles.error}>{error}</Text>}

      {/* Centred pop-up so the last options stay clear of the phone's nav bar. */}
      <CenterDialog
        open={open}
        title={label || placeholder}
        onClose={() => setOpen(false)}
        header={options.length > 5 ? (
          <View style={styles.search}>
            <Search size={16} color={colors.textSoft} />
            <TextInput value={query} onChangeText={setQuery} placeholder="Search..." placeholderTextColor={colors.textFaint} style={styles.searchInput} autoCorrect={false} autoCapitalize="none" />
            {query !== "" && <Pressable onPress={() => setQuery("")} hitSlop={8} accessibilityLabel="Clear search"><X size={15} color={colors.textSoft} /></Pressable>}
          </View>
        ) : undefined}
        footer={clearable && !!value ? (
          <View style={dialogStyles.footer}>
            <Pressable onPress={() => { onChange(""); setOpen(false); }} style={dialogStyles.btnGhost}><Text style={dialogStyles.btnGhostText}>Clear</Text></Pressable>
            <Pressable onPress={() => setOpen(false)} style={dialogStyles.btnPrimary}><Text style={dialogStyles.btnPrimaryText}>Done</Text></Pressable>
          </View>
        ) : undefined}
      >
        <ScrollView style={styles.list} keyboardShouldPersistTaps="handled">
          {shown.length === 0 && <Text style={styles.empty}>{options.length === 0 ? "No options yet" : "No matches found"}</Text>}
          {shown.map(o => {
            const on = o.value === value;
            return (
              <Pressable key={o.value} onPress={() => { onChange(o.value); setOpen(false); }} style={[styles.option, on && styles.optionOnRow]}>
                {logos
                  ? <View style={styles.logoValue}><PlatformLabel text={o.label} size={16} fontSize={14.5} color={on ? colors.navy : colors.text} /></View>
                  : <Text style={[styles.optionText, on && styles.optionOn]} numberOfLines={2}>{o.label}</Text>}
                {on && <Check size={16} color={colors.navy} strokeWidth={2.6} />}
              </Pressable>
            );
          })}
        </ScrollView>
      </CenterDialog>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 6 },
  label: { fontSize: 12.5, fontWeight: "600", color: colors.textMid },
  star: { color: "#EF4444" },
  box: { height: 46, borderWidth: 1, borderColor: colors.border, borderRadius: 11, paddingHorizontal: 12, flexDirection: "row", alignItems: "center", justifyContent: "space-between", backgroundColor: colors.white },
  boxError: { borderColor: "#FCA5A5" },
  value: { flex: 1, fontSize: 14, color: colors.text },
  logoValue: { flex: 1, flexDirection: "row", minWidth: 0 },
  placeholder: { color: colors.textFaint },
  error: { fontSize: 12, color: colors.error },
  search: { marginHorizontal: 16, marginTop: 12, marginBottom: 6, height: 42, borderRadius: 9, borderWidth: 1, borderColor: colors.border, flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 12 },
  searchInput: { flex: 1, fontSize: 14, color: colors.text, paddingVertical: 0 },
  list: { flexGrow: 0, paddingHorizontal: 6, paddingVertical: 4 },
  empty: { padding: 14, color: colors.textFaint, fontSize: 13 },
  option: { minHeight: 48, paddingHorizontal: 12, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 },
  optionOnRow: { backgroundColor: colors.tint, borderRadius: 6 },
  optionText: { flex: 1, fontSize: 14.5, color: colors.text },
  optionOn: { color: colors.navy, fontWeight: "700" }
});
