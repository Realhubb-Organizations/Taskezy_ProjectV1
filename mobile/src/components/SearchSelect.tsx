// Phone version of the website's SearchableDropdown.tsx — the one dropdown
// used for every filter and picker:
//   SearchMultiSelect — filters; any number of values, [] = no filter (All).
//   SearchSelect      — one value (rows per page, a single-choice filter, ...).
// The trigger reads "Label: value ▾ ×"; tapping it opens a centred pop-up with a
// search box, the option list (tick boxes for multi), Clear and Done.
import React, { useMemo, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { Check, ChevronDown, Filter, Search, X } from "lucide-react-native";
import { colors } from "../theme";
import CenterDialog from "./CenterDialog";
import PlatformLabel from "./PlatformLabel";

/** disabled + hint: shown greyed out and not pickable, with the reason under it (SearchSelect only). */
export interface PickOption {
  value: string; label: string; disabled?: boolean; hint?: string;
  /** SearchMultiSelect: listed under this heading; tick the heading for the whole group (website Team filter). */
  group?: string;
}
export type OptionsInput = (string | PickOption)[];

/**
 * pill = compact toolbar filter; field = full-width with the label above (filter sheet / forms);
 * header = a table column heading ("STATUS" + a solid funnel, navy while filtering) that
 * filters that column, like the website's inline SearchableMultiSelect (HeaderFilter) in a <th>; toolbar = the website's toolbar dropdown, which
 * reads just "Member ▾" until something is picked; toolbar-icon = the website's Reports
 * filter button: "🏠 Property ▾" — optional blue icon, the label always shown, a small
 * count once values are picked (SearchableMultiSelect variant="toolbar" with a label).
 */
export type SelectVariant = "pill" | "field" | "header" | "toolbar" | "toolbar-icon";

const normalize = (options: OptionsInput): PickOption[] =>
  options.map(o => (typeof o === "string" ? { value: o, label: o } : o));

function useFiltered(opts: PickOption[], query: string) {
  const q = query.trim().toLowerCase();
  return q ? opts.filter(o => o.label.toLowerCase().includes(q) || !!o.group?.toLowerCase().includes(q)) : opts;
}

// ---------------------------------------------------------------- sheet shell

function Sheet({ open, title, query, onQuery, searchable, onClose, children, footer, searchPlaceholder = "Search..." }: {
  open: boolean;
  searchPlaceholder?: string;
  title: string;
  query: string;
  onQuery: (q: string) => void;
  searchable: boolean;
  onClose: () => void;
  children: React.ReactNode;
  footer: React.ReactNode;
}) {
  // A centred pop-up, not a bottom sheet: the last options stay clear of the phone's nav bar.
  return (
    <CenterDialog
      open={open}
      title={title}
      onClose={onClose}
      footer={footer}
      header={searchable ? (
        <View style={styles.search}>
          <Search size={15} color={colors.textSoft} />
          <TextInput
            value={query}
            onChangeText={onQuery}
            placeholder={searchPlaceholder}
            placeholderTextColor={colors.textFaint}
            style={styles.searchInput}
            autoCorrect={false}
            autoCapitalize="none"
          />
          {query !== "" && (
            <Pressable onPress={() => onQuery("")} hitSlop={8} accessibilityLabel="Clear search"><X size={15} color={colors.textSoft} /></Pressable>
          )}
        </View>
      ) : undefined}
    >
      <ScrollView style={styles.list} keyboardShouldPersistTaps="handled">{children}</ScrollView>
    </CenterDialog>
  );
}

function Empty({ none }: { none: boolean }) {
  return <Text style={styles.empty}>{none ? "No options yet" : "No matches found"}</Text>;
}

// ---------------------------------------------------------------- triggers

function Trigger({ variant, label, text, placeholderShown, active, onOpen, onClear, disabled, count = 0, icon, logos }: {
  variant: SelectVariant;
  /** Show the picked value with its Meta / Google / Data logo (website renderLabel={PlatformLabel}). */
  logos?: boolean;
  /** toolbar-icon variant: shown before the label. */
  icon?: React.ReactNode;
  label?: string;
  text: string;
  placeholderShown: boolean;
  active: boolean;
  onOpen: () => void;
  onClear?: () => void;
  disabled?: boolean;
  /** header variant: how many values are picked. */
  count?: number;
}) {
  if (variant === "header") {
    return (
      <Pressable onPress={onOpen} disabled={disabled} style={styles.headerTrigger} hitSlop={8} accessibilityLabel={`${label ?? ""} filter${count ? `, ${count} picked` : ""}`}>
        <Text style={[styles.headerText, count > 0 && styles.headerTextOn]} numberOfLines={2}>{label}</Text>
        {/* Website HeaderFilter: a filled funnel after the heading — grey, navy while filtering. */}
        <Filter size={13} color={count > 0 ? colors.navy : "#64748B"} fill={count > 0 ? colors.navy : "#64748B"} />
      </Pressable>
    );
  }
  if (variant === "toolbar-icon") {
    return (
      <Pressable
        onPress={onOpen}
        disabled={disabled}
        style={({ pressed }) => [styles.iconTool, active && styles.boxActive, pressed && styles.iconToolPressed, disabled && styles.disabled]}
        hitSlop={4}
        accessibilityLabel={`${label ?? ""} filter${count ? `, ${count} picked` : ""}`}
      >
        {icon}
        <Text style={styles.iconToolText} numberOfLines={1}>{label}</Text>
        {count > 0 && <View style={styles.countBadge}><Text style={styles.countText}>{count}</Text></View>}
        <ChevronDown size={14} color={colors.textFaint} />
      </Pressable>
    );
  }
  if (variant === "toolbar") {
    return (
      <Pressable onPress={onOpen} disabled={disabled} style={[styles.toolbar, active && styles.boxActive, disabled && styles.disabled]} hitSlop={4}>
        {logos && !placeholderShown
          ? <PlatformLabel text={text} size={14} fontSize={12.5} color={active ? colors.navy : colors.text} />
          : <Text style={[styles.pillText, active && styles.pillValueOn]} numberOfLines={1}>{text}</Text>}
        {active && onClear ? (
          <Pressable onPress={onClear} hitSlop={10} accessibilityLabel={`Clear ${label ?? ""}`}><X size={14} color={colors.textSoft} /></Pressable>
        ) : (
          <ChevronDown size={14} color={colors.textSoft} />
        )}
      </Pressable>
    );
  }
  if (variant === "field") {
    return (
      <View style={styles.fieldWrap}>
        {!!label && <Text style={styles.fieldLabel}>{label}</Text>}
        <Pressable onPress={onOpen} disabled={disabled} style={[styles.fieldBox, active && styles.boxActive, disabled && styles.disabled]}>
          {logos && !placeholderShown
            ? <View style={styles.fieldLogoValue}><PlatformLabel text={text} size={16} fontSize={14} color={colors.text} /></View>
            : <Text style={[styles.fieldValue, placeholderShown && styles.placeholder]} numberOfLines={1}>{text}</Text>}
          {active && onClear ? (
            <Pressable onPress={onClear} hitSlop={10} accessibilityLabel={`Clear ${label ?? ""}`}><X size={16} color={colors.textSoft} /></Pressable>
          ) : (
            <ChevronDown size={16} color={colors.textSoft} />
          )}
        </Pressable>
      </View>
    );
  }
  return (
    <Pressable onPress={onOpen} disabled={disabled} style={[styles.pill, active && styles.boxActive, disabled && styles.disabled]} hitSlop={4}>
      {logos && !placeholderShown ? (
        <View style={styles.pillLogoRow}>
          {!!label && <Text style={[styles.pillText, styles.pillLabel]} numberOfLines={1}>{label}:</Text>}
          <PlatformLabel text={text} size={14} fontSize={12.5} color={active ? colors.navy : colors.text} />
        </View>
      ) : (
        <Text style={styles.pillText} numberOfLines={1}>
          {!!label && <Text style={styles.pillLabel}>{label}: </Text>}
          <Text style={active ? styles.pillValueOn : undefined}>{text}</Text>
        </Text>
      )}
      {active && onClear ? (
        <Pressable onPress={onClear} hitSlop={10} accessibilityLabel={`Clear ${label ?? ""}`}><X size={14} color={colors.textSoft} /></Pressable>
      ) : (
        <ChevronDown size={14} color={colors.textSoft} />
      )}
    </Pressable>
  );
}

// ---------------------------------------------------------------- multi

export function SearchMultiSelect({
  label,
  options,
  selected,
  onChange,
  placeholder = "All",
  variant = "pill",
  disabled,
  icon,
  logos
}: {
  label: string;
  options: OptionsInput;
  selected: string[];
  onChange: (next: string[]) => void;
  /** Trigger text when nothing is picked (= no filter). */
  placeholder?: string;
  variant?: SelectVariant;
  disabled?: boolean;
  /** toolbar-icon variant: icon before the label. */
  icon?: React.ReactNode;
  /** Options shown with their Meta / Google / Data logo (website renderLabel={PlatformLabel}). */
  logos?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const opts = useMemo(() => normalize(options), [options]);
  const shown = useFiltered(opts, query);
  const labelOf = (v: string) => opts.find(o => o.value === v)?.label ?? v;
  const allOn = opts.length > 0 && opts.every(o => selected.includes(o.value));
  const toggle = (v: string) => onChange(selected.includes(v) ? selected.filter(s => s !== v) : [...selected, v]);

  const text = selected.length === 0 ? placeholder
    : selected.length === 1 ? labelOf(selected[0])
    : `${labelOf(selected[0])} +${selected.length - 1}`;

  return (
    <>
      <Trigger
        variant={variant}
        label={label}
        text={text}
        placeholderShown={selected.length === 0}
        active={selected.length > 0}
        onOpen={() => { setQuery(""); setOpen(true); }}
        onClear={() => onChange([])}
        disabled={disabled}
        count={selected.length}
        icon={icon}
        logos={logos && selected.length === 1}
      />
      <Sheet
        open={open}
        title={label}
        query={query}
        onQuery={setQuery}
        searchable
        onClose={() => setOpen(false)}
        footer={
          <View style={styles.footer}>
            <Pressable onPress={() => onChange([])} disabled={selected.length === 0} style={[styles.btnGhost, selected.length === 0 && styles.disabled]}>
              <Text style={styles.btnGhostText}>Clear</Text>
            </Pressable>
            <Pressable onPress={() => setOpen(false)} style={styles.btnPrimary}>
              <Text style={styles.btnPrimaryText}>Done</Text>
            </Pressable>
          </View>
        }
      >
        {opts.length > 0 && query.trim() === "" && (
          <Pressable onPress={() => onChange(allOn ? [] : opts.map(o => o.value))} style={[styles.option, styles.selectAll]}>
            <View style={[styles.box, allOn && styles.boxOn]}>{allOn && <Check size={12} color={colors.white} strokeWidth={3} />}</View>
            <Text style={styles.selectAllText}>Select All</Text>
          </Pressable>
        )}
        {shown.length === 0 ? <Empty none={opts.length === 0} /> : shown.map((o, i) => {
          const on = selected.includes(o.value);
          // Grouped lists (Team filter): a heading row before each group's first option.
          const heading = o.group && o.group !== shown[i - 1]?.group ? (() => {
            const members = shown.filter(x => x.group === o.group).map(x => x.value);
            const groupOn = members.every(v => selected.includes(v));
            const flip = () => onChange(groupOn
              ? selected.filter(v => !members.includes(v))
              : Array.from(new Set([...selected, ...members])));
            return (
              <Pressable key={`group:${o.group}`} onPress={flip} style={[styles.option, styles.groupRow]}>
                <View style={[styles.box, groupOn && styles.boxOn]}>{groupOn && <Check size={12} color={colors.white} strokeWidth={3} />}</View>
                <Text style={styles.groupText} numberOfLines={1}>{o.group}</Text>
              </Pressable>
            );
          })() : null;
          const row = (
            <Pressable key={o.value} onPress={() => toggle(o.value)} style={[styles.option, o.group ? styles.groupItem : null]}>
              <View style={[styles.box, on && styles.boxOn]}>{on && <Check size={12} color={colors.white} strokeWidth={3} />}</View>
              {logos
                ? <View style={styles.optionLogo}><PlatformLabel text={o.label} size={16} fontSize={14} color={colors.text} /></View>
                : <Text style={styles.optionText} numberOfLines={2}>{o.label}</Text>}
            </Pressable>
          );
          return heading ? <React.Fragment key={`g:${o.value}`}>{heading}{row}</React.Fragment> : row;
        })}
      </Sheet>
    </>
  );
}

// ---------------------------------------------------------------- single

export function SearchSelect({
  label,
  options,
  value,
  onChange,
  placeholder = "Select...",
  variant = "pill",
  clearable = true,
  searchable = true,
  disabled,
  logos,
  renderTrigger,
  searchPlaceholder
}: {
  label: string;
  options: OptionsInput;
  value: string;
  /** Draw your own trigger (e.g. a status pill); call `open` to show the list. */
  renderTrigger?: (open: () => void) => React.ReactNode;
  searchPlaceholder?: string;
  onChange: (next: string) => void;
  placeholder?: string;
  variant?: SelectVariant;
  /** Shows × on the trigger and a Clear button that sets the value back to "". */
  clearable?: boolean;
  /** Short fixed lists (rows per page) don't need the search box. */
  searchable?: boolean;
  disabled?: boolean;
  /** Options shown with their Meta / Google / Data logo (website renderLabel={PlatformLabel}). */
  logos?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const opts = useMemo(() => normalize(options), [options]);
  const shown = useFiltered(opts, query);
  const current = opts.find(o => o.value === value);
  const hasValue = value !== "";
  const pick = (v: string) => { onChange(v); setOpen(false); };
  const openList = () => { setQuery(""); setOpen(true); };

  return (
    <>
      {renderTrigger ? renderTrigger(openList) : <Trigger
        variant={variant}
        label={label}
        text={current ? current.label : hasValue ? value : placeholder}
        placeholderShown={!hasValue}
        active={clearable && hasValue}
        onOpen={() => { setQuery(""); setOpen(true); }}
        onClear={clearable ? () => onChange("") : undefined}
        disabled={disabled}
        count={hasValue ? 1 : 0}
        logos={logos && hasValue}
      />}
      <Sheet
        open={open}
        title={label}
        query={query}
        onQuery={setQuery}
        searchable={searchable}
        searchPlaceholder={searchPlaceholder}
        onClose={() => setOpen(false)}
        footer={clearable && hasValue ? (
          <View style={styles.footer}>
            <Pressable onPress={() => pick("")} style={styles.btnGhost}><Text style={styles.btnGhostText}>Clear</Text></Pressable>
            <Pressable onPress={() => setOpen(false)} style={styles.btnPrimary}><Text style={styles.btnPrimaryText}>Done</Text></Pressable>
          </View>
        ) : null}
      >
        {shown.length === 0 ? <Empty none={opts.length === 0} /> : shown.map(o => {
          const on = o.value === value;
          return (
            <Pressable key={o.value} onPress={() => pick(o.value)} disabled={o.disabled} accessibilityState={{ disabled: !!o.disabled, selected: on }} style={[styles.option, on && styles.optionOnRow, o.disabled && styles.optionDisabled]}>
              {logos
                ? <View style={styles.optionLogo}><PlatformLabel text={o.label} size={16} fontSize={14} color={on ? colors.navy : colors.text} /></View>
                : o.hint ? (
                  <View style={styles.optionBody}>
                    <Text style={[styles.optionText, on && styles.optionOn]} numberOfLines={2}>{o.label}</Text>
                    <Text style={styles.optionHint}>{o.hint}</Text>
                  </View>
                ) : <Text style={[styles.optionText, on && styles.optionOn]} numberOfLines={2}>{o.label}</Text>}
              {on && <Check size={16} color={colors.navy} strokeWidth={2.6} />}
            </Pressable>
          );
        })}
      </Sheet>
    </>
  );
}

const styles = StyleSheet.create({
  // table column heading trigger
  headerTrigger: { flexDirection: "row", alignItems: "center", gap: 5, flexShrink: 1 },
  headerText: { fontSize: 11.5, fontWeight: "600", color: "#64748B", letterSpacing: 0.6, textTransform: "uppercase", flexShrink: 1 },
  headerTextOn: { color: colors.navy },
  // website toolbar dropdown
  toolbar: { flexDirection: "row", alignItems: "center", gap: 6, borderWidth: 1, borderColor: colors.border, borderRadius: 8, paddingHorizontal: 10, height: 35, maxWidth: 200, backgroundColor: colors.white },
  // website Reports filter button (toolbar-icon)
  iconTool: { flexDirection: "row", alignItems: "center", gap: 7, borderWidth: 1, borderColor: "#CBD5E1", borderRadius: 8, paddingHorizontal: 12, height: 40, maxWidth: 220, backgroundColor: colors.white },
  iconToolPressed: { backgroundColor: "#F8FAFC" },
  iconToolText: { fontSize: 13, fontWeight: "500", color: colors.text, flexShrink: 1 },
  countBadge: { minWidth: 18, height: 18, borderRadius: 9, paddingHorizontal: 5, backgroundColor: colors.navy, alignItems: "center", justifyContent: "center" },
  countText: { fontSize: 10.5, fontWeight: "700", color: colors.white },
  // pill trigger (toolbar)
  pill: { flexDirection: "row", alignItems: "center", gap: 6, borderWidth: 1, borderColor: colors.border, borderRadius: 7, paddingHorizontal: 10, height: 34, maxWidth: 220, backgroundColor: colors.white },
  pillText: { fontSize: 12.5, color: colors.text, flexShrink: 1 },
  pillLabel: { color: colors.textSoft },
  pillValueOn: { color: colors.navy, fontWeight: "600" },
  boxActive: { borderColor: colors.navy },
  disabled: { opacity: 0.45 },
  // field trigger (stacked)
  fieldWrap: { gap: 6 },
  fieldLabel: { fontSize: 12.5, fontWeight: "600", color: colors.textMid },
  fieldBox: { height: 44, borderWidth: 1, borderColor: colors.border, borderRadius: 9, paddingHorizontal: 12, flexDirection: "row", alignItems: "center", gap: 8, backgroundColor: colors.white },
  fieldValue: { flex: 1, fontSize: 14, color: colors.text },
  placeholder: { color: colors.textSoft },
  // pop-up
  search: { marginHorizontal: 16, marginTop: 12, marginBottom: 6, height: 42, borderRadius: 8, borderWidth: 1, borderColor: colors.border, flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 10 },
  searchInput: { flex: 1, fontSize: 14, color: colors.text, paddingVertical: 0 },
  list: { flexGrow: 0, paddingHorizontal: 6, paddingVertical: 4 },
  empty: { padding: 14, color: colors.textFaint, fontSize: 13, fontStyle: "italic" },
  option: { minHeight: 48, paddingHorizontal: 12, flexDirection: "row", alignItems: "center", gap: 12 },
  optionOnRow: { backgroundColor: colors.tint, borderRadius: 6 },
  selectAll: { borderBottomWidth: 1, borderBottomColor: colors.border },
  groupRow: { marginTop: 4, backgroundColor: "#F8FAFC", borderRadius: 6 },
  groupText: { flex: 1, fontSize: 13, fontWeight: "700", color: colors.textMid },
  groupItem: { paddingLeft: 30 },
  selectAllText: { fontSize: 13.5, color: colors.textMid, fontWeight: "600" },
  box: { width: 18, height: 18, borderRadius: 4, borderWidth: 1.5, borderColor: "#94A3B8", alignItems: "center", justifyContent: "center" },
  boxOn: { backgroundColor: colors.navy, borderColor: colors.navy },
  optionText: { flex: 1, fontSize: 14, color: colors.text },
  optionLogo: { flex: 1, flexDirection: "row", minWidth: 0 },
  fieldLogoValue: { flex: 1, flexDirection: "row", minWidth: 0 },
  pillLogoRow: { flexDirection: "row", alignItems: "center", gap: 4, flexShrink: 1, minWidth: 0 },
  optionOn: { color: colors.navy, fontWeight: "600" },
  // website: disabled options opacity-40, reason shown (title tooltip there).
  optionDisabled: { opacity: 0.45 },
  optionBody: { flex: 1, paddingVertical: 8, gap: 3 },
  optionHint: { fontSize: 11.5, color: colors.textSoft },
  footer: { flexDirection: "row", gap: 10, paddingHorizontal: 16, paddingTop: 12, paddingBottom: 14, borderTopWidth: 1, borderTopColor: colors.border },
  btnGhost: { flex: 1, height: 44, borderRadius: 8, borderWidth: 1, borderColor: colors.border, alignItems: "center", justifyContent: "center" },
  btnGhostText: { fontSize: 14, fontWeight: "600", color: colors.textMid },
  btnPrimary: { flex: 1, height: 44, borderRadius: 8, backgroundColor: colors.primary, alignItems: "center", justifyContent: "center" },
  btnPrimaryText: { fontSize: 14, fontWeight: "600", color: colors.white }
});
