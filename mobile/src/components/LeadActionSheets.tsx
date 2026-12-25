// Lead details actions, each following the website's LeadDetailDrawer:
//   Schedule Call — NextCallDropdown + leadScheduler.scheduleCall
//   Reassign      — "Reassigned To" picker + required handover note
//   Property      — the lead's Property picker
import React, { useEffect, useState } from "react";
import { ActivityIndicator, Alert, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Check, X } from "lucide-react-native";
import {
  apiCreateCalendarEvent, apiCreateFollowup, apiGetSiteVisitHistory, apiListFollowupsPage,
  apiGetLead, apiReassignLead, apiSetLeadProperty, ApiLeadRow, isLeadChangedError
} from "../api";
import { toYMD } from "../helpers";
import { statusOf } from "../leadStatus";
import { CALENDAR_ENTRY_FAILED } from "../leadStatusChange";
import SchedulePicker, { PickedTime } from "./SchedulePicker";
import { colors } from "../theme";
import { useKeyboardHeight } from "../useKeyboardHeight";
import CenterDialog, { DialogOption } from "./CenterDialog";
import LoadError from "./LoadError";

// ---------- shared sheet ----------
export function Sheet({ open, title, subtitle, onClose, children }: { open: boolean; title: string; subtitle?: string; onClose: () => void; children: React.ReactNode }) {
  const insets = useSafeAreaInsets();
  // The Modal doesn't resize for the keyboard, so lift the sheet above it
  // (the note box and Save stay visible while typing).
  const kb = useKeyboardHeight(open);
  return (
    // Drawn under the status and navigation bars on Android, so the insets
    // below are exactly the room those bars take (nothing hides behind them).
    <Modal visible={open} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      <Pressable style={[styles.backdrop, { paddingTop: insets.top + 24, paddingBottom: kb }]} onPress={onClose}>
        <Pressable style={[styles.sheet, { paddingBottom: (kb ? 0 : insets.bottom) + 16 }]} onPress={() => {}}>
          <View style={styles.handle} />
          <View style={styles.top}>
            <Text style={styles.title}>{title}</Text>
            <Pressable onPress={onClose} hitSlop={10} accessibilityLabel="Close"><X size={20} color={colors.textSoft} /></Pressable>
          </View>
          {!!subtitle && <Text style={styles.sub}>{subtitle}</Text>}
          {children}
        </Pressable>
      </Pressable>
    </Modal>
  );
}

// ---------- Schedule Call ----------
const AGENT_CONFLICT_WINDOW_MS = 5 * 60 * 1000;
const pad = (n: number) => String(n).padStart(2, "0");
const whenText = (iso: string) => {
  const d = new Date(iso);
  const time = d.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });
  if (d.toDateString() === new Date().toDateString()) return `today at ${time}`;
  return `on ${d.toLocaleDateString("en-IN", { day: "numeric", month: "short" })} at ${time}`;
};
// Website lib/workingHours.ts: 9:00 AM – 9:00 PM.
const isOutsideWorkingHours = (time: string) => { const h = Number(time.split(":")[0]); return h < 9 || h >= 21; };

/** Same 5-minute clash check as the website's findAgentScheduleConflict. */
async function agentConflictMessage(agentId: string, iso: string, leadId: string): Promise<string | null> {
  const picked = new Date(iso);
  const day = toYMD(picked);
  const { rows } = await apiListFollowupsPage(1, 100, { assignedToId: [agentId], status: ["UPCOMING"], dateFrom: day, dateTo: day });
  const others = rows.filter(r => r.lead_id !== leadId);
  const t = picked.getTime();
  const clash = others.find(r => Math.abs(new Date(r.scheduled_at).getTime() - t) < AGENT_CONFLICT_WINDOW_MS);
  if (!clash) return null;
  const times = others.map(r => new Date(r.scheduled_at).getTime());
  const dayEnd = new Date(`${day}T23:59:59`).getTime();
  let suggested: string | null = null;
  for (let c = t; c <= dayEnd; c += AGENT_CONFLICT_WINDOW_MS) {
    if (!times.some(x => Math.abs(x - c) < AGENT_CONFLICT_WINDOW_MS)) { suggested = new Date(c).toISOString(); break; }
  }
  const base = `You already have "${clash.lead_name}" scheduled ${whenText(clash.scheduled_at)}.`;
  return suggested ? `${base} Try ${whenText(suggested)} instead.` : `${base} Nothing's free the rest of today — try tomorrow.`;
}

export function ScheduleCallSheet({ open, lead, onClose, onSaved }: { open: boolean; lead: ApiLeadRow; onClose: () => void; onSaved: (msg: string) => void }) {
  const [picked, setPicked] = useState<PickedTime | null>(null);
  const [reason, setReason] = useState("");
  const [isReschedule, setIsReschedule] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const status = statusOf(lead.status_code);
  const siteVisit = status === "Site Visit Scheduled";

  useEffect(() => {
    if (!open) return;
    setPicked(null); setReason(""); setError(""); setIsReschedule(false);
    // Moving an earlier site visit needs a reason (website NextCallDropdown).
    if (siteVisit) apiGetSiteVisitHistory(lead.id).then(r => setIsReschedule(r.hadSiteVisit)).catch(() => {});
  }, [open, siteVisit, lead.id]);

  const timeStr = picked ? `${pad(picked.hour)}:${pad(picked.minute)}` : "";

  const save = async () => {
    if (!picked) return setError("Pick a date and time.");
    if (isReschedule && !reason.trim()) return setError("Please add the reason for rescheduling the site visit.");
    const at = new Date(picked.date.getFullYear(), picked.date.getMonth(), picked.date.getDate(), picked.hour, picked.minute);
    if (at.getTime() < Date.now()) return setError("The scheduled time must be in the future.");
    if (!lead.assigned_agent_id) return setError("This lead isn't assigned to anyone yet, so a call can't be scheduled.");
    setSaving(true);
    setError("");
    try {
      const iso = at.toISOString();
      const clash = await agentConflictMessage(lead.assigned_agent_id, iso, lead.id);
      if (clash) { setError(clash); return; }
      await apiCreateFollowup({
        scheduledAt: iso,
        leadId: lead.id,
        leadName: lead.name,
        phone: lead.phone,
        callType: siteVisit ? "SITE_VISIT" : "CALLBACK",
        assignedToId: lead.assigned_agent_id,
        rescheduleReason: siteVisit && isReschedule ? reason.trim() : undefined,
        logActivity: true
      });
      // Same calendar entry the website adds.
      apiCreateCalendarEvent({
        system: "CRM",
        eventType: siteVisit ? "SITE_VISIT" : "FOLLOWUP",
        title: `${status} — ${lead.name}`,
        date: toYMD(at),
        time: timeStr,
        description: lead.property_name || "Property",
        leadId: lead.id
      }).catch(err => {
        // The call is scheduled; the website only logs this — here the user is told.
        console.warn("Could not add the calendar entry:", err);
        Alert.alert("Calendar", CALENDAR_ENTRY_FAILED);
      });
      onSaved(`Call scheduled ${whenText(iso)}.`);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save. Please try again.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Sheet open={open} title="Schedule Call" subtitle={`${lead.name} · ${status}`} onClose={onClose}>
      <ScrollView style={styles.scroll} contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
        <SchedulePicker agentId={lead.assigned_agent_id} leadId={lead.id} value={picked} onChange={v => { setPicked(v); setError(""); }} />
        {!!timeStr && isOutsideWorkingHours(timeStr) && <Text style={styles.warn}>You are scheduling this call outside working hours (9:00 AM – 9:00 PM).</Text>}
        {isReschedule && (
          <View style={styles.field}>
            <Text style={styles.pickLabel}>Reschedule reason</Text>
            <TextInput value={reason} onChangeText={setReason} maxLength={500} placeholder="e.g. Out of station" placeholderTextColor={colors.textFaint} style={styles.input} />
          </View>
        )}
      </ScrollView>
      <View style={styles.body}>
        {!!picked && <Text style={styles.summary}>{picked.date.toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" })} at {new Date(2000, 0, 1, picked.hour, picked.minute).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" })}</Text>}
        {!!error && <Text style={styles.error}>{error}</Text>}
        <View style={styles.row2}>
          <Pressable onPress={onClose} disabled={saving} style={styles.secondary}><Text style={styles.secondaryText}>Cancel</Text></Pressable>
          <Pressable onPress={save} disabled={saving || !picked} style={[styles.primary, !picked && styles.primaryOff, saving && styles.disabled]}><Text style={[styles.primaryText, !picked && styles.primaryTextOff]}>{saving ? "Saving..." : "Save"}</Text></Pressable>
        </View>
      </View>
    </Sheet>
  );
}

// ---------- Reassign ----------
/** `onChangedMeanwhile`: someone else changed the lead first; the page behind can show it as it is now. */
export function ReassignSheet({ open, lead, targets, onClose, onSaved, onChangedMeanwhile }: {
  open: boolean; lead: ApiLeadRow; targets: { id: string; name: string }[]; onClose: () => void; onSaved: (msg: string) => void; onChangedMeanwhile?: () => void;
}) {
  const [target, setTarget] = useState<{ id: string; name: string } | null>(null);
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  // The owner as it is now, after someone else reassigned it meanwhile.
  const [latest, setLatest] = useState<ApiLeadRow | null>(null);
  useEffect(() => { if (open) { setTarget(null); setNote(""); setError(""); setLatest(null); } }, [open]);
  const shown = latest && latest.id === lead.id ? latest : lead;

  const save = async () => {
    if (!target) return;
    if (!note.trim()) return setError("Please write a note.");
    if (note.length > 2000) return setError("Notes are limited to 2,000 characters.");
    setSaving(true);
    setError("");
    try {
      await apiReassignLead(lead.id, target.id, note.trim(), shown.assigned_agent_id ?? null);
      onSaved(`Lead reassigned to ${target.name}.`);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not reassign this lead. Please try again.");
      if (isLeadChangedError(err)) {
        apiGetLead(lead.id).then(setLatest).catch(() => { /* the message still says what changed */ });
        onChangedMeanwhile?.();
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <Sheet open={open} title={target ? `Reassign to ${target.name}` : "Reassign lead"} subtitle={lead.name} onClose={onClose}>
      {!target ? (
        <ScrollView style={styles.list}>
          {targets.length === 0 && <Text style={styles.empty}>No one available to reassign to.</Text>}
          {targets.map(t => (
            <Pressable key={t.id} onPress={() => setTarget(t)} style={styles.option}><Text style={styles.optionText}>{t.name}</Text></Pressable>
          ))}
        </ScrollView>
      ) : (
        <View style={styles.body}>
          <Text style={styles.pickLabel}>Note for the new agent</Text>
          <TextInput value={note} onChangeText={setNote} multiline maxLength={2000} textAlignVertical="top" placeholder="e.g. Prefers WhatsApp, site visit pending" placeholderTextColor={colors.textFaint} style={[styles.input, styles.tall]} />
          {!!error && <Text style={styles.error}>{error}</Text>}
          <View style={styles.row2}>
            <Pressable onPress={() => setTarget(null)} disabled={saving} style={styles.secondary}><Text style={styles.secondaryText}>Back</Text></Pressable>
            <Pressable onPress={save} disabled={saving} style={[styles.primary, saving && styles.disabled]}><Text style={styles.primaryText}>{saving ? "Saving..." : "Reassign"}</Text></Pressable>
          </View>
        </View>
      )}
    </Sheet>
  );
}

// ---------- Property ----------
/** `options` null = the list is still loading (spinner, nothing to pick yet);
 *  `loadFailed` + `onRetry` = it couldn't be loaded. */
export function PropertySheet({ open, lead, options, isDataCalling, current: currentProp, onClose, onSaved, loadFailed, onRetry, onChangedMeanwhile }: {
  open: boolean; lead: ApiLeadRow; options: { id: string; name: string }[] | null; isDataCalling: boolean; current: string | null;
  onClose: () => void; onSaved: (msg: string) => void; loadFailed?: boolean; onRetry?: () => void; onChangedMeanwhile?: () => void;
}) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  // The lead as it is now, after someone else changed its property meanwhile.
  const [latest, setLatest] = useState<ApiLeadRow | null>(null);
  useEffect(() => { if (open) { setError(""); setLatest(null); } }, [open]);
  const shown = latest && latest.id === lead.id ? latest : lead;
  // Ticked name: the caller's (Data Calling: its property, else the main one) until refreshed here.
  const current = shown === lead ? currentProp : isDataCalling ? (shown.data_calling_property_name || shown.property_name) : shown.property_name;
  const choose = async (id: string | null, name: string) => {
    if (saving || name === (current || "Not set")) return onClose();
    setSaving(true);
    setError("");
    try {
      // "What you saw": the field this changes (undefined = an older row without it, not checked).
      const seenId = isDataCalling ? shown.data_calling_property_id : shown.property_id;
      await apiSetLeadProperty(lead.id, id, isDataCalling ? "DATA_CALLING" : "MAIN", seenId);
      onSaved(id ? `Property set to ${name}.` : "Property removed.");
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not change the property. Please try again.");
      if (isLeadChangedError(err)) {
        apiGetLead(lead.id).then(setLatest).catch(() => { /* the message still says what changed */ });
        onChangedMeanwhile?.();
      }
    } finally {
      setSaving(false);
    }
  };
  const all = [{ id: null as string | null, name: "Not set" }, ...(options ?? [])];
  return (
    // A plain option list, so a centred pop-up (clear of the phone's nav bar).
    <CenterDialog
      open={open}
      title="Property"
      onClose={onClose}
      header={<>
        <Text style={styles.dialogSub} numberOfLines={1}>{lead.name}</Text>
        {!!error && <Text style={[styles.error, styles.dialogPad]}>{error}</Text>}
      </>}
    >
      {loadFailed ? (
        <LoadError message="Couldn't load the properties." onRetry={() => onRetry?.()} />
      ) : !options ? (
        <ActivityIndicator style={styles.dialogLoader} color={colors.primary} />
      ) : (
      <ScrollView style={styles.dialogList}>
        {all.map(p => {
          const on = p.name === (current || "Not set");
          return (
            <DialogOption
              key={p.id ?? "none"}
              label={p.name}
              selected={on}
              onPress={() => { if (!saving) choose(p.id, p.name); }}
              right={on ? <Check size={16} color={colors.navy} strokeWidth={2.6} /> : undefined}
            />
          );
        })}
      </ScrollView>
      )}
    </CenterDialog>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: "rgba(15,23,42,0.45)", justifyContent: "flex-end" },
  sheet: { backgroundColor: colors.white, borderTopLeftRadius: 22, borderTopRightRadius: 22, paddingTop: 10, gap: 12, maxHeight: "92%" },
  handle: { alignSelf: "center", width: 40, height: 4, borderRadius: 2, backgroundColor: colors.border },
  top: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 20 },
  title: { fontSize: 18, fontWeight: "700", color: colors.text, flexShrink: 1 },
  sub: { fontSize: 13, color: colors.textSoft, paddingHorizontal: 20, marginTop: -6 },
  body: { paddingHorizontal: 20, gap: 12 },
  scroll: { flexGrow: 0, flexShrink: 1 },
  summary: { fontSize: 13.5, fontWeight: "700", color: colors.navy, textAlign: "center" },
  pad: { paddingHorizontal: 20 },
  dialogSub: { fontSize: 13, color: colors.textSoft, paddingHorizontal: 18, paddingTop: 10 },
  dialogPad: { paddingHorizontal: 18, paddingTop: 6 },
  dialogList: { flexGrow: 0, paddingVertical: 6 },
  dialogLoader: { paddingVertical: 28 },
  row2: { flexDirection: "row", gap: 10 },
  pickBox: { flex: 1, borderWidth: 1, borderColor: colors.border, borderRadius: 12, padding: 12, gap: 6 },
  pickLabel: { fontSize: 12, fontWeight: "600", color: colors.textSoft },
  pickValueRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  pickValue: { fontSize: 14.5, fontWeight: "600", color: colors.text },
  placeholder: { color: colors.textFaint, fontWeight: "500" },
  warn: { fontSize: 12, fontWeight: "600", color: "#B45309" },
  field: { gap: 6 },
  input: { borderWidth: 1, borderColor: colors.border, borderRadius: 11, paddingHorizontal: 12, height: 46, fontSize: 14, color: colors.text },
  tall: { height: 110, paddingTop: 12 },
  error: { fontSize: 13, color: colors.error },
  secondary: { flex: 1, height: 48, borderRadius: 12, borderWidth: 1, borderColor: colors.border, alignItems: "center", justifyContent: "center" },
  secondaryText: { fontSize: 14.5, fontWeight: "600", color: colors.text },
  primary: { flex: 1, height: 48, borderRadius: 12, backgroundColor: colors.primary, alignItems: "center", justifyContent: "center" },
  primaryText: { fontSize: 14.5, fontWeight: "600", color: colors.white },
  disabled: { opacity: 0.6 },
  // Not ready yet: plain grey, not a faded navy.
  primaryOff: { backgroundColor: "#E5E7EB" },
  primaryTextOff: { color: "#9CA3AF" },
  list: { paddingHorizontal: 8, flexShrink: 1 },
  empty: { padding: 14, fontSize: 13, color: colors.textFaint },
  option: { minHeight: 48, paddingHorizontal: 12, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  optionText: { fontSize: 14.5, color: colors.text, flex: 1 },
  optionOn: { color: colors.navy, fontWeight: "700" }
});
