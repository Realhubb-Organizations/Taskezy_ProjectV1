// "Update Call Status" — the phone version of the website's
// components/crm/useCallStatusUpdate.tsx popup. Tapping a lead's call status
// first lists the 4 call statuses, then this form:
//   - a note is always required (saved as the lead's note)
//   - a sub-status is required for Connected and Not Reachable
//   - the next call is optional for every result (not for Connected +
//     Unqualified); same 5-minute clash check, same "Already scheduled" ask.
import React, { useEffect, useRef, useState } from "react";
import { Alert, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { Check } from "lucide-react-native";
import { apiCreateFollowup, apiGetLead, apiListFollowupsPage, ApiUserDirectoryEntry, isLeadChangedError } from "../api";
import type { SeenCallResult } from "../apiCalls";
import { apiUpdateCallStatus } from "../apiDataCalling";
import { anySubStatusOf, CALL_STATUS_OPTIONS, CallStatus, CallSubStatus, DcLead, subStatusOptionsFor } from "../dataCalling";
import { fullName } from "../directory";
import { toYMD } from "../helpers";
import { Sheet } from "./LeadActionSheets";
import NextCallFields from "./NextCallFields";
import { colors } from "../theme";
import { useScrollToEndOnKeyboard } from "../useKeyboardHeight";

// ---------- website lib/duplicateFollowupCheck.ts ----------
const AGENT_CONFLICT_WINDOW_MS = 5 * 60 * 1000;
const SAME_LEAD_MIN_GAP_MS = 60 * 1000;

export function formatFollowupWhen(iso: string): string {
  const d = new Date(iso);
  const time = d.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });
  if (d.toDateString() === new Date().toDateString()) return `today at ${time}`;
  return `on ${d.toLocaleDateString("en-IN", { day: "numeric", month: "short" })} at ${time}`;
}

/** findAgentScheduleConflict + agentConflictMessage: null when the time is free. */
export async function agentConflictMessage(agentId: string, iso: string, excludeLeadId?: string): Promise<string | null> {
  const picked = new Date(iso);
  const t = picked.getTime();
  const day = toYMD(picked);
  const { rows } = await apiListFollowupsPage(1, 100, { assignedToId: [agentId], status: ["UPCOMING"], dateFrom: day, dateTo: day });
  const others = rows.filter(r => r.lead_id !== excludeLeadId);
  const conflict = others.find(r => Math.abs(new Date(r.scheduled_at).getTime() - t) < AGENT_CONFLICT_WINDOW_MS);
  if (!conflict) return null;
  const times = others.map(r => new Date(r.scheduled_at).getTime());
  const dayEnd = new Date(`${day}T23:59:59`).getTime();
  let suggested: string | null = null;
  for (let c = t; c <= dayEnd; c += AGENT_CONFLICT_WINDOW_MS) {
    if (!times.some(x => Math.abs(x - c) < AGENT_CONFLICT_WINDOW_MS)) { suggested = new Date(c).toISOString(); break; }
  }
  const base = `You already have "${conflict.lead_name}" scheduled ${formatFollowupWhen(conflict.scheduled_at)}.`;
  return suggested ? `${base} Try ${formatFollowupWhen(suggested)} instead.` : `${base} Nothing's free the rest of today — try tomorrow.`;
}

const askScheduleAgain = (leadName: string, existingAt: string) => new Promise<boolean>(resolve => {
  Alert.alert(
    "Already scheduled",
    `${leadName} already has a follow-up scheduled ${formatFollowupWhen(existingAt)}. Schedule again, or keep the existing one?`,
    [
      { text: "Keep Existing", style: "cancel", onPress: () => resolve(false) },
      { text: "Schedule Again", onPress: () => resolve(true) }
    ],
    { cancelable: true, onDismiss: () => resolve(false) }
  );
});

/** One sub-status choice: green Qualified, red Unqualified, navy for the Not Reachable reasons. */
export function SubStatusChip({ option, selected, onPick }: { option: CallSubStatus; selected: boolean; onPick: () => void }) {
  const on = option === "Qualified" ? styles.subQualified : option === "Unqualified" ? styles.subUnqualified : styles.subNavy;
  const onText = option === "Qualified" ? styles.subQualifiedText : option === "Unqualified" ? styles.subUnqualifiedText : styles.subNavyText;
  return (
    <Pressable onPress={onPick} accessibilityState={{ selected }} style={[styles.sub, selected && on]}>
      <Text style={[styles.subText, selected && onText]} numberOfLines={1}>{option}</Text>
    </Pressable>
  );
}

export default function UpdateCallStatusSheet({ lead, users, onClose, onSaved }: {
  lead: DcLead | null; // null = closed
  users: ApiUserDirectoryEntry[];
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const [callStatus, setCallStatus] = useState<CallStatus | null>(null);
  const [subStatus, setSubStatus] = useState<CallSubStatus | null>(null);
  const [date, setDate] = useState("");
  const [time, setTime] = useState("10:00");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  // The status + note already saved in this attempt (e.g. the next call then
  // failed): Save again skips them unless they were changed, so no repeat note.
  const savedStatusRef = useRef<string | null>(null);
  // Someone else set a call result after this opened: that result, sent as
  // "what you saw" next time (the form and note are kept).
  const [latestSeen, setLatestSeen] = useState<SeenCallResult | null>(null);
  // Typing the note: keep it and Save above the keyboard.
  const scrollRef = useScrollToEndOnKeyboard(!!lead && !!callStatus);

  useEffect(() => {
    if (!lead) return;
    setCallStatus(null); setSubStatus(null); setDate(""); setTime("10:00"); setNote(""); setError("");
    savedStatusRef.current = null;
    setLatestSeen(null);
  }, [lead]);

  if (!lead) return null;

  const pickStatus = (s: CallStatus) => {
    setCallStatus(s);
    // Same call status as now keeps its sub-status preselected (website).
    setSubStatus(lead.callStatus === s ? anySubStatusOf(lead) : null);
    setError("");
  };

  const subOptions = subStatusOptionsFor(callStatus);
  const showNextCall = !(callStatus === "Connected" && subStatus === "Unqualified");

  const save = async () => {
    if (!callStatus || saving) return;
    const text = note.trim();
    if (!text) return setError("Please write a note.");
    if (subOptions.length > 0 && !subStatus) return setError(`Please pick a sub-status for ${callStatus}.`);
    const needsNextCall = showNextCall && !!date;
    let scheduledAtIso: string | null = null;
    if (needsNextCall) {
      const parsed = new Date(`${date}T${time}`);
      if (isNaN(parsed.getTime())) return setError("That date/time isn't valid. Please pick it again.");
      if (parsed.getTime() < Date.now()) return setError("The next calling time must be in the future.");
      scheduledAtIso = parsed.toISOString();
    }
    setSaving(true);
    setError("");
    try {
      // The lead's own agent id first (like canEditCallStatus); the name only for older rows without it.
      const ownerId = lead.assignedAgentId ?? users.find(u => fullName(u) === lead.assignedAgent)?.id;
      if (scheduledAtIso && ownerId) {
        const clash = await agentConflictMessage(ownerId, scheduledAtIso, lead.id);
        if (clash) { setError(clash); return; }
      }
      const sub = subOptions.length > 0 ? subStatus : null;
      const statusKey = JSON.stringify([lead.id, callStatus, sub, text]);
      if (savedStatusRef.current !== statusKey) {
        const seen = latestSeen ?? { callStatus: lead.callStatus ?? null, callSubStatus: lead.callSubStatus ?? null };
        await apiUpdateCallStatus(lead.id, callStatus, sub, text, seen);
        savedStatusRef.current = statusKey;
      }
      let nextCallFailed = false;
      if (needsNextCall && scheduledAtIso) {
        let existing: { scheduled_at: string } | null = null;
        try {
          const { rows } = await apiListFollowupsPage(1, 1, { leadId: [lead.id], status: ["UPCOMING"] });
          existing = rows[0] ?? null;
        } catch {
          nextCallFailed = true;
        }
        if (!nextCallFailed) {
          const scheduleAgain = existing ? await askScheduleAgain(lead.name, existing.scheduled_at) : true;
          if (existing && scheduleAgain && Math.abs(new Date(scheduledAtIso).getTime() - new Date(existing.scheduled_at).getTime()) < SAME_LEAD_MIN_GAP_MS) {
            setError("Pick a time at least 1 minute apart from the existing schedule.");
            return;
          }
          // Website addFollowupCall: saved only when the agent is known; the website
          // only logs a failure — here the agent is told the next call wasn't booked.
          if (scheduleAgain) {
            if (!ownerId) nextCallFailed = true;
            else {
              await apiCreateFollowup({ scheduledAt: scheduledAtIso, leadId: lead.id, leadName: lead.name, phone: lead.phone, callType: "CALLBACK", assignedToId: ownerId })
                .catch(err => { console.warn("Could not book the next call:", err); nextCallFailed = true; });
            }
          }
        }
      }
      onSaved(nextCallFailed ? `${lead.name}: Call status saved, but the next call could not be booked.` : `${lead.name}: call status saved.`);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save. Please try again.");
      if (isLeadChangedError(err)) {
        apiGetLead(lead.id)
          .then(row => setLatestSeen({ callStatus: row.call_status ?? null, callSubStatus: row.call_sub_status ?? null }))
          .catch(() => { /* the message still says what changed */ });
      }
    } finally {
      setSaving(false);
    }
  };

  // Step 1 lists the call statuses; step 2 is the form. One sheet, so it doesn't flicker between them.
  return (
    <Sheet
      open
      title={callStatus ? "Update Call Status" : "Call Status"}
      subtitle={callStatus ? `${lead.name} · ${callStatus}` : lead.name}
      onClose={() => !saving && onClose()}
    >
      {!callStatus ? (
        <View style={styles.list}>
          {CALL_STATUS_OPTIONS.map(s => {
            const on = lead.callStatus === s;
            return (
              <Pressable key={s} onPress={() => pickStatus(s)} style={styles.option}>
                <Text style={[styles.optionText, on && styles.optionOn]}>{s}</Text>
                {on && <Check size={16} color={colors.navy} strokeWidth={2.6} />}
              </Pressable>
            );
          })}
        </View>
      ) : (
      <ScrollView ref={scrollRef} style={styles.scroll} contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
        {subOptions.length > 0 && (
          <View style={styles.field}>
            <Text style={styles.label}>Sub-status<Text style={styles.star}> *</Text></Text>
            <View style={styles.subGrid}>
              {subOptions.map(o => (
                <View key={o} style={styles.subCell}>
                  <SubStatusChip option={o} selected={subStatus === o} onPick={() => { setSubStatus(o); setError(""); }} />
                </View>
              ))}
            </View>
          </View>
        )}
        {showNextCall && (
          <NextCallFields dateLabel="Next Call Date (optional)" date={date} time={time} onDate={v => { setDate(v); setError(""); }} onTime={setTime} />
        )}
        <View style={styles.field}>
          <Text style={styles.label}>Notes<Text style={styles.star}> *</Text></Text>
          <TextInput
            value={note}
            onChangeText={v => { setNote(v); setError(""); }}
            multiline
            maxLength={2000}
            textAlignVertical="top"
            placeholder="What happened on the call?"
            placeholderTextColor={colors.textFaint}
            style={styles.textarea}
          />
        </View>
        {!!error && <Text style={styles.error}>{error}</Text>}
        <View style={styles.row2}>
          <Pressable onPress={() => setCallStatus(null)} disabled={saving} style={styles.secondary}><Text style={styles.secondaryText}>Back</Text></Pressable>
          <Pressable onPress={save} disabled={saving} style={[styles.primary, saving && styles.disabled]}><Text style={styles.primaryText}>{saving ? "Saving..." : "Save"}</Text></Pressable>
        </View>
      </ScrollView>
      )}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  list: { paddingHorizontal: 8 },
  option: { minHeight: 50, paddingHorizontal: 12, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  optionText: { fontSize: 14.5, color: colors.text },
  optionOn: { color: colors.navy, fontWeight: "700" },
  scroll: { flexGrow: 0, flexShrink: 1 },
  body: { paddingHorizontal: 20, gap: 16, paddingBottom: 4 },
  field: { gap: 8 },
  label: { fontSize: 12.5, fontWeight: "600", color: colors.textMid },
  star: { color: "#EF4444" },
  subGrid: { flexDirection: "row", flexWrap: "wrap", marginHorizontal: -5 },
  subCell: { width: "50%", paddingHorizontal: 5, paddingBottom: 10 },
  sub: { height: 44, borderRadius: 11, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.white, alignItems: "center", justifyContent: "center", paddingHorizontal: 8 },
  subText: { fontSize: 13.5, fontWeight: "600", color: colors.textMid },
  subQualified: { backgroundColor: "#ECFDF5", borderColor: "#6EE7B7" },
  subQualifiedText: { color: "#047857" },
  subUnqualified: { backgroundColor: "#FEF2F2", borderColor: "#FCA5A5" },
  subUnqualifiedText: { color: "#DC2626" },
  subNavy: { backgroundColor: colors.primary, borderColor: colors.primary },
  subNavyText: { color: colors.white },
  textarea: { minHeight: 96, borderWidth: 1, borderColor: colors.border, borderRadius: 11, paddingHorizontal: 12, paddingTop: 12, paddingBottom: 12, fontSize: 14, color: colors.text },
  error: { fontSize: 13, color: colors.error },
  row2: { flexDirection: "row", gap: 10 },
  secondary: { flex: 1, height: 48, borderRadius: 12, borderWidth: 1, borderColor: colors.border, alignItems: "center", justifyContent: "center" },
  secondaryText: { fontSize: 14.5, fontWeight: "600", color: colors.text },
  primary: { flex: 1, height: 48, borderRadius: 12, backgroundColor: colors.primary, alignItems: "center", justifyContent: "center" },
  primaryText: { fontSize: 14.5, fontWeight: "600", color: colors.white },
  disabled: { opacity: 0.6 }
});
