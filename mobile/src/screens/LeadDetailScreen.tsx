// Phone version of the website's LeadDetailDrawer: header (name, status,
// phone/email with copy for Admin), Change Status, next call, Notes (edit),
// details, Ad source (Admin) and Activity History.
import React, { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Image, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import * as Clipboard from "expo-clipboard";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ArrowRight, Check, Copy, Pencil, Phone, X } from "lucide-react-native";
import { apiGetLead, apiListAllProperties, apiUpdateLeadNote, ApiLeadRow, ApiPropertyRow } from "../api";
import { PropertySheet, ReassignSheet, ScheduleCallSheet } from "../components/LeadActionSheets";
import { displayEmail, displayPhone, formatTaskClock, isAdmin, isAdminOrManager, SessionUser } from "../helpers";
import { nextCallFor, normalizeCallResult } from "../dataCalling";
import { fullName, useDirectory } from "../directory";
import { changeLeadStatus } from "../leadStatusChange";
import { CALL_SCHEDULE_STATUSES, canChangeLeadStatus, deriveActivityTimeline, LeadStatus, STATUS_LOCKED_HINT, statusChoices, statusOf } from "../leadStatus";
import StatusChip from "../components/StatusChip";
import { useCallFeedback } from "../components/CallFeedbackSheet";
import WebIcon from "../components/WebIcon";
import LoadError from "../components/LoadError";
import { colors } from "../theme";
import { useKeyboardHeight } from "../useKeyboardHeight";

const WHATSAPP_ICON = require("../../assets/icons/whatsapp.png");

const fmtDateTime = (iso: string | null | undefined) => {
  if (!iso) return "—";
  const d = new Date(iso);
  return isNaN(d.getTime()) ? "—" : `${d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })}, ${formatTaskClock(d).slice(0, 5)}`;
};

// "14 Oct 2026, 12:18 pm" — same as the website's activity timeline.
const fmtLogTime = (iso: string) => {
  const d = new Date(iso);
  return isNaN(d.getTime()) ? iso : d.toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: true });
};

// Website lastActivityTime: newest log, else when the lead was captured.
const lastActivity = (l: ApiLeadRow): string => {
  const newest = (l.logs || []).reduce<string | null>((best, g) => (!best || new Date(g.timestamp).getTime() > new Date(best).getTime() ? g.timestamp : best), null);
  return newest ? fmtLogTime(newest) : l.created_at ? fmtLogTime(l.created_at) : "—";
};

// Website ContactIcons platformFromText — the Admin's Source label.
const platformOf = (text: string): string => {
  if (/meta|facebook|instagram/i.test(text)) return "Meta";
  if (/google/i.test(text)) return "Google";
  if (/^(data|bulk upload)$/i.test(text.trim())) return "Data";
  return text;
};

export default function LeadDetailScreen({ leadId, user, onChanged }: { leadId: string; user: SessionUser; onChanged: () => void }) {
  const { users, properties, ready: directoryReady } = useDirectory();
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [reassignOpen, setReassignOpen] = useState(false);
  const [propertyOpen, setPropertyOpen] = useState(false);
  // null = not loaded yet (the picker shows a spinner until then).
  const [dcProperties, setDcProperties] = useState<ApiPropertyRow[] | null>(null);
  const [dcPropertiesFailed, setDcPropertiesFailed] = useState(false);
  const loadDcProperties = () => {
    setDcPropertiesFailed(false);
    apiListAllProperties("DATA_CALLING").then(setDcProperties).catch(() => setDcPropertiesFailed(true));
  };
  const [lead, setLead] = useState<ApiLeadRow | null>(null);
  const [error, setError] = useState("");
  const [statusOpen, setStatusOpen] = useState(false);
  const [noteOpen, setNoteOpen] = useState(false);
  const [message, setMessage] = useState("");
  const [copied, setCopied] = useState<string | null>(null);

  const load = useCallback(() => {
    apiGetLead(leadId).then(l => { setLead(l); setError(""); }).catch(err => setError(err instanceof Error ? err.message : "Could not load this lead."));
  }, [leadId]);
  useEffect(() => { load(); }, [load]);

  // Call / WhatsApp + the after-call feedback form (website callTrigger.ts + CallFeedbackGate).
  const calls = useCallFeedback(user, { onMessage: setMessage, onDone: () => { load(); onChanged(); } });

  useEffect(() => {
    if (!message) return;
    const t = setTimeout(() => setMessage(""), 3500);
    return () => clearTimeout(t);
  }, [message]);

  if (!lead) {
    return <View style={styles.center}>{error ? <LoadError message={error} onRetry={() => { setError(""); load(); }} /> : <ActivityIndicator />}</View>;
  }

  const admin = isAdmin(user);
  const status = statusOf(lead.status_code);
  const canEdit = canChangeLeadStatus(lead, user, users);
  // Website lib/followups.ts nextCallFor: "Due now" for its first 10 minutes, then overdue.
  const next = nextCallFor(lead.task_due_at ?? undefined);
  const overdue = !!next?.overdue;
  const dueNow = !!next?.due;
  // Website: Assigned To = who first had it; Reassigned To = who has it now.
  const assignedTo = lead.previous_agent_name || lead.assigned_agent_name || "Unassigned";
  const reassignedTo = lead.previous_agent_name ? (lead.assigned_agent_name || "Unassigned") : "—";

  // ---- Website LeadDetailDrawer rules for the three actions ----
  const isDataCallingLead = lead.source === "Bulk Upload";
  const canSchedule = CALL_SCHEDULE_STATUSES.includes(status) && canEdit;
  // Reassign: Admin any lead; Manager their own or their team's leads.
  const owner = users.find(u => u.id === lead.assigned_agent_id);
  const canReassign = admin || (user.roleType === "Manager" && (lead.assigned_agent_id === user.id || owner?.manager_id === user.id));
  const assignable = users.filter(u => u.status !== "INACTIVE" && fullName(u) !== lead.assigned_agent_name &&
    (u.role === "AGENT" ? (!u.department || u.department === "SALES") : u.role === "ADMIN" && u.department === "SALES"));
  const reassignTargets = (admin ? assignable : assignable.filter(u => u.id === user.id || u.manager_id === user.id || u.role_type === "MANAGER"))
    .map(u => ({ id: u.id, name: fullName(u) })).sort((a, b) => a.name.localeCompare(b.name));
  // Property: Data Calling leads — Admins; other leads — the Super Admin and Managers.
  const canEditProperty = isDataCallingLead ? admin : user.email === "tech@realhubb.in" || user.roleType === "Manager";
  const shownProperty = isDataCallingLead ? (lead.data_calling_property_name || lead.property_name) : lead.property_name;
  const afterAction = (msg: string) => { setMessage(msg); load(); onChanged(); };

  const copy = async (key: string, value: string) => {
    await Clipboard.setStringAsync(value);
    setCopied(key);
    setTimeout(() => setCopied(null), 1500);
  };

  const changeStatus = async (next: LeadStatus) => {
    // Status + the calendar entry the website adds for Booked / EOI.
    await changeLeadStatus(lead, next);
    setMessage(`Status updated to: ${next}`);
    load();
    onChanged();
  };

  const saveNote = async (note: string) => {
    await apiUpdateLeadNote(lead.id, note);
    setMessage("Note saved.");
    load();
    onChanged();
  };

  const timeline = deriveActivityTimeline(lead.logs || []);

  return (
    <View style={styles.flex}>
      <ScrollView style={styles.flex} contentContainerStyle={styles.content}>
        <View style={styles.head}>
          <View style={styles.titleRow}>
            <View style={styles.nameRow}>
              <Text style={styles.name}>{lead.name}</Text>
              <StatusChip label={status} />
              {/* MissedCountBadge: Admins and Managers only */}
              {isAdminOrManager(user) && !!lead.missed_task_count && <Text style={styles.missed}>Missed ×{lead.missed_task_count}</Text>}
            </View>
            {/* Small "✎ Status" on the right — opens Change Status. */}
            {canEdit && (
              <Pressable onPress={() => setStatusOpen(true)} style={styles.statusBtn} accessibilityLabel="Change Status" hitSlop={6}>
                <Pencil size={13} color={colors.white} />
                <Text style={styles.statusBtnText}>Status</Text>
              </Pressable>
            )}
          </View>
          <View style={styles.contactRow}>
            <WebIcon name="calllog" size={15} />
            <Text style={styles.phone}>{displayPhone(lead.phone, user)}</Text>
            {admin && (
              <Pressable onPress={() => copy("phone", lead.phone)} hitSlop={10} accessibilityLabel="Copy phone">
                {copied === "phone" ? <Check size={15} color="#059669" /> : <Copy size={15} color={colors.textFaint} />}
              </Pressable>
            )}
          </View>
          <View style={styles.contactRow}>
            <Text style={styles.email}>{lead.email ? displayEmail(lead.email, user) : "No email"}</Text>
            {admin && !!lead.email && (
              <Pressable onPress={() => copy("email", lead.email!)} hitSlop={10} accessibilityLabel="Copy email">
                {copied === "email" ? <Check size={15} color="#059669" /> : <Copy size={15} color={colors.textFaint} />}
              </Pressable>
            )}
          </View>

          {/* Website lead panel: WhatsApp and Call. The real number is used; only the text above is masked. */}
          <View style={styles.actionRow}>
            <Pressable onPress={() => calls.startCall(lead)} style={styles.callBtn} accessibilityLabel="Call">
              <Phone size={16} color={colors.white} fill={colors.white} strokeWidth={0} />
              <Text style={styles.callBtnText}>Call</Text>
            </Pressable>
            <Pressable onPress={() => calls.startWhatsApp(lead)} style={styles.waBtn} accessibilityLabel="WhatsApp message">
              <Image source={WHATSAPP_ICON} style={styles.waIcon} />
              <Text style={styles.waBtnText}>WhatsApp</Text>
            </Pressable>
          </View>

          <View style={styles.updatedRow}>
            <Text style={styles.updated}>Last Updated : <Text style={styles.updatedValue}>{lastActivity(lead)}</Text></Text>
            {/* Ad-source attribution — Admin-only on the website. */}
            {admin && (
              <View style={styles.sourceRow}>
                <Text style={styles.updated}>Source : </Text>
                <WebIcon name="campaigns" size={13} />
                <Text style={styles.updatedValue} numberOfLines={1}>{platformOf(lead.source || lead.campaign || "Direct / Manual Entry")}</Text>
              </View>
            )}
          </View>

          {!canEdit && <Text style={styles.locked}>{STATUS_LOCKED_HINT}</Text>}
        </View>

        {!!message && <View style={styles.banner}><Check size={15} color="#047857" /><Text style={styles.bannerText}>{message}</Text></View>}

        <View style={[styles.nextBox, overdue && styles.nextBoxOverdue, dueNow && styles.nextBoxDue]}>
          <WebIcon name="calllog" size={18} color={overdue ? "#B91C1C" : dueNow ? "#B45309" : undefined} />
          <View style={styles.flex}>
            <Text style={[styles.nextLabel, overdue && styles.overdueText, dueNow && styles.dueText]}>{overdue ? "NEXT CALL · OVERDUE" : dueNow ? "NEXT CALL · DUE NOW" : "NEXT CALL"}</Text>
            <Text style={styles.nextValue}>{next ? fmtDateTime(lead.task_due_at) : "Not scheduled"}</Text>
          </View>
          {canSchedule && <Pressable onPress={() => setScheduleOpen(true)} hitSlop={8}><Text style={styles.link}>Schedule Call</Text></Pressable>}
        </View>

        <View style={styles.card}>
          <View style={styles.cardTitleRow}>
            <View style={styles.titleWithIcon}><WebIcon name="notes" size={15} color={colors.text} /><Text style={styles.cardTitle}>Notes</Text></View>
            {canEdit && <Pressable onPress={() => setNoteOpen(true)} hitSlop={8}><Text style={styles.link}>{lead.notes ? "Edit" : "Add note"}</Text></Pressable>}
          </View>
          <Text style={styles.noteText}>{lead.notes || "No note yet."}</Text>
          {!!lead.notes_updated_by_name && <Text style={styles.meta}>Last edited by {lead.notes_updated_by_name} · {fmtDateTime(lead.notes_updated_at)}</Text>}
        </View>

        <View style={styles.card}>
          <Text style={styles.cardTitle}>Details</Text>
          <Row icon={<WebIcon name="agent" size={15} />} label="Assigned To" value={assignedTo} />
          <Row icon={<WebIcon name="agent" size={15} />} label="Reassigned To" value={reassignedTo}
            action={canReassign && reassignTargets.length > 0 ? { label: "Reassign", onPress: () => setReassignOpen(true) } : undefined} />
          <Row icon={<WebIcon name="properties" size={15} />} label="Property" value={shownProperty || "Not set"}
            tag={<View style={[styles.tag, shownProperty ? styles.tagOn : null]}><Text style={[styles.tagText, shownProperty ? styles.tagOnText : null]}>{shownProperty ? "Assigned" : "Unassigned"}</Text></View>}
            action={canEditProperty ? { label: "Change", onPress: () => {
              if (isDataCallingLead && !dcProperties) loadDcProperties();
              setPropertyOpen(true);
            } } : undefined} />
          <Row icon={<WebIcon name="calendar" size={15} />} label="Captured at" value={fmtDateTime(lead.created_at)} last />
        </View>

        {/* Where a lead from Data Calling started (website "Data Calling History"). */}
        {!!lead.sub_source && (() => {
          const call = normalizeCallResult(lead.call_status, lead.call_sub_status);
          const nc = call.callStatus === "RNR" && Number(lead.rnr_call_count) ? `NC${Number(lead.rnr_call_count)}` : "";
          const result = call.callStatus ? [call.callStatus, call.callSubStatus, nc].filter(Boolean).join(" · ") : "Not called";
          return (
            <View style={styles.card}>
              <Text style={styles.cardTitle}>Data Calling History</Text>
              <Row icon={<WebIcon name="notes" size={15} />} label="Batch" value={lead.sub_source} />
              <Row icon={<WebIcon name="agent" size={15} />} label="Uploaded by" value={lead.uploaded_by_name || "—"} />
              <Row icon={<WebIcon name="calendar" size={15} />} label="Uploaded on" value={lead.created_at ? fmtLogTime(lead.created_at) : "—"} />
              <Row icon={<WebIcon name="calllog" size={15} />} label="Call Result" value={result} />
              <Row icon={<WebIcon name="properties" size={15} />} label="Data Calling Property" value={lead.data_calling_property_name || "—"} last={!lead.revived_at} />
              {!!lead.revived_at && <Row icon={<WebIcon name="calendar" size={15} />} label="Revived on" value={fmtLogTime(lead.revived_at)} last />}
            </View>
          );
        })()}

        {/* Ad-source attribution — Admin-only on the website. */}
        {admin && (lead.campaign || lead.meta_page_name || lead.meta_form_id) && (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>Ad source</Text>
            {!!lead.campaign && <Row icon={<WebIcon name="campaigns" size={15} />} label="Campaign" value={lead.campaign} />}
            {!!lead.meta_page_name && <Row icon={<WebIcon name="campaigns" size={15} />} label="Meta Page" value={lead.meta_page_name} />}
            {!!lead.meta_form_id && <Row icon={<WebIcon name="campaigns" size={15} />} label="Lead Form ID" value={lead.meta_form_id} last />}
          </View>
        )}

        <View style={styles.card}>
          <Text style={styles.cardTitle}>Activity History</Text>
          {timeline.length === 0 ? <Text style={styles.meta}>No activity recorded yet.</Text> : (
            // Fixed-height box that scrolls on its own (like the website), so a
            // long history doesn't make the whole page long.
            <ScrollView style={styles.tlBox} contentContainerStyle={styles.tlBoxContent} nestedScrollEnabled showsVerticalScrollIndicator>
            <View style={styles.tl}>
              <View style={styles.tlLine} />
              {timeline.map((e, i) => {
                const changed = e.fromLabel && e.toLabel && e.fromLabel !== e.toLabel;
                const label = e.toLabel || e.fromLabel;
                return (
                  <View key={`${e.log.timestamp}-${i}`} style={[styles.tlItem, i === timeline.length - 1 && styles.tlLast]}>
                    <View style={styles.tlDot} />
                    <View style={styles.tlDate}><Text style={styles.tlDateText}>{fmtLogTime(e.log.timestamp)}</Text></View>
                    <View style={styles.tlCard}>
                      <Text style={styles.tlMsg}>{e.log.message}</Text>
                      <View style={styles.tlFoot}>
                        {label ? (
                          <View style={styles.tlLabelRow}>
                            {changed ? (<><Text style={styles.tlLabel}>{e.fromLabel}</Text><ArrowRight size={11} color={colors.text} /><Text style={styles.tlLabel}>{e.toLabel}</Text></>) : <Text style={styles.tlLabel}>{label}</Text>}
                          </View>
                        ) : <View />}
                        <Text style={styles.tlUser}>{e.log.user}</Text>
                      </View>
                    </View>
                  </View>
                );
              })}
            </View>
            </ScrollView>
          )}
        </View>
      </ScrollView>

      <StatusSheet open={statusOpen} lead={lead} isAdmin={admin} onClose={() => setStatusOpen(false)} onSave={changeStatus} />
      <ScheduleCallSheet open={scheduleOpen} lead={lead} onClose={() => setScheduleOpen(false)} onSaved={afterAction} />
      <ReassignSheet open={reassignOpen} lead={lead} targets={reassignTargets} onClose={() => setReassignOpen(false)} onSaved={afterAction} />
      <PropertySheet open={propertyOpen} lead={lead} isDataCalling={isDataCallingLead} current={shownProperty}
        options={(isDataCallingLead ? dcProperties : directoryReady ? properties : null)?.map(p => ({ id: p.id, name: p.name })) ?? null}
        loadFailed={isDataCallingLead && dcPropertiesFailed} onRetry={loadDcProperties}
        onClose={() => setPropertyOpen(false)} onSaved={afterAction} />
      <NoteSheet open={noteOpen} initial={lead.notes || ""} onClose={() => setNoteOpen(false)} onSave={saveNote} />
    </View>
  );
}

function Row({ icon, label, value, last, action, tag }: { icon: React.ReactNode; label: string; value: string; last?: boolean; action?: { label: string; onPress: () => void }; tag?: React.ReactNode }) {
  return (
    <View style={[styles.row, !last && styles.rowLine]}>
      <View style={styles.rowLabel}><View style={styles.rowIcon}>{icon}</View><Text style={styles.rowLabelText}>{label}</Text>{tag}</View>
      <Text style={styles.rowValue} numberOfLines={2}>{value}</Text>
      {action && <Pressable onPress={action.onPress} hitSlop={8}><Text style={styles.rowAction}>{action.label}</Text></Pressable>}
    </View>
  );
}

function Sheet({ open, title, subtitle, onClose, children }: { open: boolean; title: string; subtitle?: string; onClose: () => void; children: React.ReactNode }) {
  const insets = useSafeAreaInsets();
  // The Modal doesn't resize for the keyboard: lift the sheet above it.
  const kb = useKeyboardHeight(open);
  return (
    <Modal visible={open} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      <Pressable style={[styles.backdrop, { paddingTop: insets.top + 24, paddingBottom: kb }]} onPress={onClose}>
        <Pressable style={[styles.sheet, { paddingBottom: (kb ? 0 : insets.bottom) + 16 }]} onPress={() => {}}>
          <View style={styles.handle} />
          <View style={styles.sheetTop}>
            <Text style={styles.sheetTitle}>{title}</Text>
            <Pressable onPress={onClose} hitSlop={10} accessibilityLabel="Close"><X size={20} color={colors.textSoft} /></Pressable>
          </View>
          {!!subtitle && <Text style={styles.sheetSub}>{subtitle}</Text>}
          {children}
        </Pressable>
      </Pressable>
    </Modal>
  );
}

export function StatusSheet({ open, lead, isAdmin: admin, onClose, onSave }: { open: boolean; lead: ApiLeadRow; isAdmin: boolean; onClose: () => void; onSave: (s: LeadStatus) => Promise<void> }) {
  const [picked, setPicked] = useState<LeadStatus | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => { if (open) { setPicked(null); setError(""); } }, [open]);
  const choices = statusChoices(lead, admin);

  const save = async () => {
    if (!picked) return;
    setSaving(true);
    setError("");
    try {
      await onSave(picked);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not change the status.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Sheet open={open} title="Change Status" subtitle={`${lead.name} · now ${statusOf(lead.status_code)}`} onClose={onClose}>
      <ScrollView style={styles.sheetList} contentContainerStyle={styles.sheetListContent}>
        {choices.length === 0 && <Text style={styles.meta}>This status is final — it can't be changed.</Text>}
        {choices.map(c => {
          const on = picked === c.status;
          return (
            <Pressable key={c.status} disabled={c.disabled} onPress={() => setPicked(c.status)} style={[styles.opt, on && styles.optOn, c.disabled && styles.optDisabled]}>
              <View style={styles.optTop}>
                <StatusChip label={c.status} />
                {on && <Check size={16} color={colors.navy} strokeWidth={2.6} />}
              </View>
              {!!c.hint && <Text style={styles.optHint}>{c.hint}</Text>}
            </Pressable>
          );
        })}
      </ScrollView>
      {!!error && <Text style={styles.error}>{error}</Text>}
      <Pressable onPress={save} disabled={!picked || saving} style={[styles.primary, !picked && styles.primaryOff, saving && styles.disabledBtn]}>
        <Text style={[styles.primaryText, !picked && styles.primaryTextOff]}>{saving ? "Saving..." : "Save status"}</Text>
      </Pressable>
    </Sheet>
  );
}

function NoteSheet({ open, initial, onClose, onSave }: { open: boolean; initial: string; onClose: () => void; onSave: (n: string) => Promise<void> }) {
  const [text, setText] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => { if (open) { setText(initial); setError(""); } }, [open, initial]);
  const save = async () => {
    setSaving(true);
    setError("");
    try {
      await onSave(text.trim());
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the note.");
    } finally {
      setSaving(false);
    }
  };
  return (
    <Sheet open={open} title={initial ? "Edit note" : "Add note"} onClose={onClose}>
      <TextInput
        value={text}
        onChangeText={setText}
        placeholder="e.g. Wants a 3BHK under 1.5 Cr, call after 6 pm"
        placeholderTextColor={colors.textFaint}
        multiline
        maxLength={2000}
        style={styles.noteInput}
        textAlignVertical="top"
      />
      {!!error && <Text style={styles.error}>{error}</Text>}
      <Pressable onPress={save} disabled={saving || !text.trim()} style={[styles.primary, !text.trim() && styles.primaryOff, saving && styles.disabledBtn]}>
        <Text style={[styles.primaryText, !text.trim() && styles.primaryTextOff]}>{saving ? "Saving..." : "Save note"}</Text>
      </Pressable>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  center: { flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: colors.page },
  content: { backgroundColor: colors.page, paddingBottom: 32, gap: 14 },
  head: { backgroundColor: colors.white, padding: 16, paddingTop: 8, borderBottomWidth: 1, borderBottomColor: "#EDEFF3", gap: 8 },
  titleRow: { flexDirection: "row", alignItems: "flex-start", gap: 10 },
  nameRow: { flex: 1, flexDirection: "row", alignItems: "center", gap: 10, flexWrap: "wrap" },
  name: { fontSize: 23, fontWeight: "800", color: colors.text, letterSpacing: -0.4, flexShrink: 1 },
  contactRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  phone: { fontSize: 14, color: colors.textMid },
  email: { fontSize: 13.5, color: colors.textSoft },
  statusBtn: { marginTop: 2, height: 34, paddingHorizontal: 12, borderRadius: 9, backgroundColor: colors.primary, flexDirection: "row", alignItems: "center", gap: 6 },
  statusBtnText: { color: colors.white, fontSize: 13, fontWeight: "700" },
  actionRow: { flexDirection: "row", gap: 10, marginTop: 4 },
  callBtn: { flex: 1, height: 42, borderRadius: 10, backgroundColor: colors.primary, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 },
  callBtnText: { color: colors.white, fontSize: 14, fontWeight: "700" },
  waBtn: { flex: 1, height: 42, borderRadius: 10, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.white, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 },
  waIcon: { width: 18, height: 18 },
  waBtnText: { color: colors.text, fontSize: 14, fontWeight: "700" },
  locked: { marginTop: 6, fontSize: 12.5, color: colors.textSoft },
  banner: { marginHorizontal: 16, flexDirection: "row", alignItems: "center", gap: 8, backgroundColor: "#ECFDF5", borderWidth: 1, borderColor: "#D1FAE5", borderRadius: 12, padding: 10 },
  bannerText: { fontSize: 13, fontWeight: "600", color: "#047857" },
  nextBox: { marginHorizontal: 16, flexDirection: "row", alignItems: "center", gap: 12, backgroundColor: colors.white, borderWidth: 1, borderColor: "#EDEFF3", borderRadius: 14, padding: 14 },
  nextBoxOverdue: { backgroundColor: "#FFF5F5", borderColor: "#FBD5D5" },
  nextBoxDue: { backgroundColor: "#FFFBEB", borderColor: "#FDE68A" },
  dueText: { color: "#B45309" },
  missed: { fontSize: 11, fontWeight: "700", color: "#DC2626" },
  updatedRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap" },
  updated: { fontSize: 12.5, color: colors.text },
  updatedValue: { fontSize: 12.5, color: colors.textSoft, flexShrink: 1 },
  sourceRow: { flexDirection: "row", alignItems: "center", gap: 4, flexShrink: 1 },
  tag: { borderWidth: 1, borderColor: colors.border, backgroundColor: "#F8FAFC", borderRadius: 8, paddingHorizontal: 6, paddingVertical: 1 },
  tagOn: { borderColor: "#A7F3D0", backgroundColor: "#ECFDF5" },
  tagText: { fontSize: 10.5, fontWeight: "600", color: colors.textSoft },
  tagOnText: { color: "#047857" },
  nextLabel: { fontSize: 11.5, fontWeight: "700", color: colors.textSoft },
  overdueText: { color: "#B91C1C" },
  nextValue: { fontSize: 14, fontWeight: "600", color: colors.text, marginTop: 2 },
  card: { marginHorizontal: 16, backgroundColor: colors.white, borderWidth: 1, borderColor: "#EDEFF3", borderRadius: 16, padding: 14, gap: 8 },
  cardTitleRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  titleWithIcon: { flexDirection: "row", alignItems: "center", gap: 8 },
  cardTitle: { fontSize: 15, fontWeight: "700", color: colors.text },
  link: { fontSize: 13, fontWeight: "600", color: colors.link },
  noteText: { fontSize: 14, lineHeight: 21, color: colors.textMid },
  meta: { fontSize: 11.5, color: colors.textFaint },
  row: { flexDirection: "row", alignItems: "center", minHeight: 46, gap: 10 },
  rowLine: { borderBottomWidth: 1, borderBottomColor: "#F1F5F9" },
  rowLabel: { width: 132, flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap", rowGap: 4 },
  rowIcon: { width: 16, alignItems: "center" },
  rowLabelText: { fontSize: 13.5, color: colors.textSoft },
  rowValue: { flex: 1, fontSize: 13.5, fontWeight: "600", color: colors.text, textAlign: "right" },
  rowAction: { fontSize: 12.5, fontWeight: "700", color: colors.link, marginLeft: 4 },
  // Activity History — website LeadDetailDrawer timeline.
  tlBox: { maxHeight: 420, borderWidth: 1, borderColor: "#CBD5E1", borderRadius: 12, backgroundColor: "#F7F8FE" },
  tlBoxContent: { padding: 12 },
  tl: { position: "relative", paddingLeft: 24 },
  tlLine: { position: "absolute", left: 6, top: 8, bottom: 8, width: 1, backgroundColor: "#334155" },
  tlItem: { paddingBottom: 16 },
  tlLast: { paddingBottom: 0 },
  tlDot: { position: "absolute", left: -24, top: 5, width: 14, height: 14, borderRadius: 7, backgroundColor: "#C9CDF6", borderWidth: 1, borderColor: "#4B5578" },
  tlDate: { alignSelf: "flex-start", backgroundColor: "#0B2A55", borderRadius: 5, paddingHorizontal: 12, paddingVertical: 4, marginBottom: 6 },
  tlDateText: { color: colors.white, fontSize: 12.5 },
  tlCard: { backgroundColor: "#EFFAFD", borderWidth: 1, borderColor: "#94A3B8", borderRadius: 8, paddingHorizontal: 12, paddingTop: 12, paddingBottom: 8 },
  tlMsg: { fontSize: 13.5, lineHeight: 19, color: colors.text },
  tlFoot: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, marginTop: 10, paddingTop: 7, borderTopWidth: 1, borderTopColor: "#E2E8F0" },
  tlLabelRow: { flexDirection: "row", alignItems: "center", gap: 4, flexShrink: 1, flexWrap: "wrap" },
  tlLabel: { fontSize: 12.5, color: colors.text },
  tlUser: { fontSize: 12.5, color: colors.textSoft, flexShrink: 0 },
  error: { color: colors.error, fontSize: 13, paddingHorizontal: 20 },
  backdrop: { flex: 1, backgroundColor: "rgba(15,23,42,0.45)", justifyContent: "flex-end" },
  sheet: { backgroundColor: colors.white, borderTopLeftRadius: 22, borderTopRightRadius: 22, paddingTop: 10, gap: 12, maxHeight: "88%" },
  handle: { alignSelf: "center", width: 40, height: 4, borderRadius: 2, backgroundColor: colors.border },
  sheetTop: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 20 },
  sheetTitle: { fontSize: 18, fontWeight: "700", color: colors.text },
  sheetSub: { fontSize: 13, color: colors.textSoft, paddingHorizontal: 20, marginTop: -6 },
  sheetList: { paddingHorizontal: 20, flexShrink: 1 },
  sheetListContent: { gap: 8, paddingBottom: 4 },
  opt: { borderWidth: 1, borderColor: colors.border, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 11 },
  optOn: { borderColor: colors.navy, backgroundColor: colors.tint },
  optDisabled: { opacity: 0.5 },
  optTop: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  optHint: { fontSize: 11.5, color: colors.textSoft, marginTop: 6 },
  primary: { marginHorizontal: 20, height: 50, borderRadius: 12, backgroundColor: colors.primary, alignItems: "center", justifyContent: "center" },
  primaryText: { color: colors.white, fontSize: 15, fontWeight: "600" },
  disabledBtn: { opacity: 0.5 },
  // Nothing to save yet: plain grey, not faded navy.
  primaryOff: { backgroundColor: "#E5E7EB" },
  primaryTextOff: { color: "#9CA3AF" },
  noteInput: { marginHorizontal: 20, minHeight: 120, borderWidth: 1, borderColor: colors.border, borderRadius: 12, padding: 12, fontSize: 14, color: colors.text }
});
