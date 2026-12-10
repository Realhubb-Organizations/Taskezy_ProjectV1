// "Date Range All Time ▾" — tapping it opens the same presets as the web
// dashboard (Today … All Time) plus Custom, which asks for a start and end date.
// variant="button": the website's table-toolbar DateRangePicker trigger —
// an outlined "📅 All Time" button.
import React, { useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { Calendar, Check, ChevronDown, ChevronRight } from "lucide-react-native";
import { CustomRange, DATE_RANGE_OPTIONS, dateRangeLabel, DateRangeKey } from "../helpers";
import { colors } from "../theme";
import CenterDialog, { afterDialogCloses, DialogOption } from "./CenterDialog";
import { DateRangeDialog } from "./AppDateTimePickers";

export default function DateRangeBar({
  range,
  customRange,
  onPresetChange,
  onCustomApply,
  variant = "bar"
}: {
  range: DateRangeKey;
  customRange: CustomRange | null;
  onPresetChange: (v: Exclude<DateRangeKey, "custom">) => void;
  onCustomApply: (r: CustomRange) => void;
  variant?: "bar" | "button";
}) {
  const [open, setOpen] = useState(false);

  const [customOpen, setCustomOpen] = useState(false);
  // The calendar opens after the preset list has closed (two pop-ups at once lag on Android).
  const chooseCustom = () => { setOpen(false); afterDialogCloses(() => setCustomOpen(true)); };

  return (
    <View>
      {variant === "button" ? (
        <Pressable onPress={() => setOpen(true)} hitSlop={4} style={styles.toolBtn} accessibilityLabel={`Date range, ${dateRangeLabel(range, customRange)}`}>
          <Calendar size={13} color={colors.link} />
          <Text style={styles.toolText} numberOfLines={1}>{dateRangeLabel(range, customRange)}</Text>
        </Pressable>
      ) : (
        <Pressable onPress={() => setOpen(true)} hitSlop={8} style={styles.button}>
          <Text style={styles.label}>Date Range </Text>
          <Text style={styles.value}>{dateRangeLabel(range, customRange)}</Text>
          <ChevronDown size={14} color={colors.text} />
        </Pressable>
      )}

      {/* Centred pop-up so every option stays clear of the phone's nav bar. */}
      <CenterDialog open={open} title="Date Range" onClose={() => setOpen(false)}>
        <ScrollView style={styles.list}>
          {DATE_RANGE_OPTIONS.map(o => (
            <DialogOption
              key={o.value}
              label={o.label}
              selected={range === o.value}
              onPress={() => { onPresetChange(o.value); setOpen(false); }}
              right={range === o.value ? <Check size={16} color={colors.navy} strokeWidth={2.6} /> : undefined}
            />
          ))}
          <DialogOption
            label="Custom"
            selected={range === "custom"}
            onPress={chooseCustom}
            right={range === "custom" ? <Check size={16} color={colors.navy} strokeWidth={2.6} /> : <ChevronRight size={16} color={colors.textSoft} />}
          />
        </ScrollView>
      </CenterDialog>

      {/* Start then end in one calendar. Website picker stops at today — no future dates. */}
      <DateRangeDialog
        open={customOpen}
        value={customRange}
        max={new Date()}
        onClose={() => setCustomOpen(false)}
        onApply={onCustomApply}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  button: { flexDirection: "row", alignItems: "center", gap: 2, paddingVertical: 4 },
  // Website toolbar trigger: 35 tall, radius 6.5, thin dark border, blue calendar icon.
  toolBtn: { height: 35, paddingHorizontal: 12, borderRadius: 6.5, borderWidth: 0.5, borderColor: "#000000", backgroundColor: colors.white, flexDirection: "row", alignItems: "center", gap: 7, maxWidth: 220 },
  toolText: { fontSize: 12.5, color: colors.text, flexShrink: 1 },
  label: { fontSize: 13, color: colors.text },
  value: { fontSize: 13, fontWeight: "700", color: colors.text, marginRight: 4 },
  list: { flexGrow: 0, paddingVertical: 4 }
});
