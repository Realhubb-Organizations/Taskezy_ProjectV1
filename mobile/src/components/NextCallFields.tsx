// "Next Call Date (optional)" + "Time" side by side — the website's date and
// time inputs in the Update Call Status popup and the after-call feedback.
// Each opens the app's own date / time pop-up.
import React, { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { ChevronDown } from "lucide-react-native";
import { isOutsideWorkingHours, WORKING_HOURS_LABEL } from "../dataCalling";
import { colors } from "../theme";
import { DatePickerDialog, TimePickerDialog } from "./AppDateTimePickers";

export default function NextCallFields({ dateLabel, date, time, onDate, onTime }: {
  dateLabel: string;
  date: string; // YYYY-MM-DD or ""
  time: string; // HH:mm or ""
  onDate: (v: string) => void;
  onTime: (v: string) => void;
}) {
  const today = new Date();
  const [dateOpen, setDateOpen] = useState(false);
  const [timeOpen, setTimeOpen] = useState(false);
  const openDate = () => setDateOpen(true);
  const openTime = () => setTimeOpen(true);
  const dateText = date ? new Date(`${date}T00:00:00`).toLocaleDateString("en-IN", { day: "2-digit", month: "2-digit", year: "numeric" }) : "dd/mm/yyyy";
  const timeText = time ? new Date(`2000-01-01T${time}:00`).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" }) : "--:--";

  return (
    <View style={styles.wrap}>
      <View style={styles.row}>
        <View style={styles.col}>
          <Text style={styles.label}>{dateLabel}</Text>
          <Pressable onPress={openDate} style={styles.box}>
            <Text style={[styles.value, !date && styles.placeholder]}>{dateText}</Text>
            <ChevronDown size={15} color={colors.textSoft} />
          </Pressable>
        </View>
        <View style={styles.col}>
          <Text style={styles.label}>Time</Text>
          <Pressable onPress={openTime} style={styles.box}>
            <Text style={[styles.value, !time && styles.placeholder]}>{timeText}</Text>
            <ChevronDown size={15} color={colors.textSoft} />
          </Pressable>
        </View>
      </View>
      {!!time && isOutsideWorkingHours(time) && (
        <Text style={styles.warn}>You are scheduling this call outside working hours ({WORKING_HOURS_LABEL}).</Text>
      )}
      {/* The next call can't be in the past. */}
      <DatePickerDialog
        open={dateOpen}
        title={dateLabel.replace(/\s*\(optional\)/i, "")}
        value={date}
        min={new Date(today.getFullYear(), today.getMonth(), today.getDate())}
        onClose={() => setDateOpen(false)}
        onPick={onDate}
      />
      <TimePickerDialog open={timeOpen} title="Time" value={time} fallback="10:00" onClose={() => setTimeOpen(false)} onPick={onTime} />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 6 },
  row: { flexDirection: "row", gap: 10 },
  col: { flex: 1, gap: 6 },
  label: { fontSize: 12.5, fontWeight: "600", color: colors.textMid },
  box: { height: 46, borderWidth: 1, borderColor: colors.border, borderRadius: 11, paddingHorizontal: 12, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  value: { fontSize: 14, color: colors.text },
  placeholder: { color: colors.textFaint },
  warn: { fontSize: 12, fontWeight: "600", color: "#B45309" }
});
