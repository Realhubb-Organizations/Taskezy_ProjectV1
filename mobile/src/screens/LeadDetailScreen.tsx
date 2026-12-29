// Phone version of the website's LeadDetailDrawer: header (name, phone/email
// with copy for Admin, Campaign ▾ for Admin), Current Status pill (tap to
// change), Notes ▾ (inline editor), Last Updated / Source, details and
// Activity History.
import CenterDialog from "../components/CenterDialog";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Alert, Image, Keyboard, Modal, Pressable, ScrollView, ScrollViewInstance, StyleSheet, Text, TextInput, View } from "react-native";
import * as Clipboard from "expo-clipboard";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ArrowRight, Check, ChevronDown, Copy, Mail, Phone, X } from "lucide-react-native";
import { apiGetLead, apiListAllProperties, apiUpdateLeadNote, ApiLeadRow, ApiPropertyRow, isLeadChangedError } from "../api";
import { PropertySheet, ReassignSheet, ScheduleCallSheet } from "../components/LeadActionSheets";
import { displayEmail, displayPhone, formatTaskClock, isAdmin, canViewCampaigns, seesTeam, SessionUser } from "../helpers";
import { seesAllLeads } from "../viewOnlyAccess";
import { canEditCallStatus, DcLead, nextCallFor, normalizeCallResult, toDcLead } from "../dataCalling";
import type { DcLeadRow } from "../apiDataCalling";
import UpdateCallStatusSheet from "../components/UpdateCallStatusSheet";
import { fullName, useDirectory } from "../directory";
import { changeLeadStatus } from "../leadStatusChange";
import { CALL_SCHEDULE_STATUSES, canChangeLeadStatus, deriveActivityTimeline, LeadStatus, STATUS_LOCKED_HINT, statusBorder, statusChoices, statusColors, statusOf } from "../leadStatus";
import StatusChip from "../components/StatusChip";
import { StatusPill } from "../components/WebTable";
import { SearchSelect } from "../components/SearchSelect";
import KeyboardPage from "../components/KeyboardPage";
import { useCallFeedback } from "../components/CallFeedbackSheet";
import WebIcon from "../components/WebIcon";
import PlatformLabel from "../components/PlatformLabel";
import LoadError from "../components/LoadError";
import { colors } from "../theme";
import { useKeyboardHeight } from "../useKeyboardHeight";

// Website drawer: the note editor's disabled "Update note" — plain grey.
const OFF_BG = "#E5E7EB";
const OFF_TEXT = "#9CA3AF";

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
  const [savingStatus, setSavingStatus] = useState(false);
  // Data Calling lead: its call status is changed in the same popup as on the Data Calling list.
  const [callLead, setCallLead] = useState<DcLead | null>(null);
  // Website "Notes ▾" (note editor under the status row) and "Campaign ▾" (ad details) — both closed at first.
  const [notesOpen, setNotesOpen] = useState(false);
  const [campaignOpen, setCampaignOpen] = useState(false);
  const [noteDraft, setNoteDraft] = useState("");
  const [savingNote, setSavingNote] = useState(false);
  const [message, setMessage] = useState("");
  const [copied, setCopied] = useState<string | null>(null);

  const load = useCallback(() => {
    apiGetLead(leadId).then(l => { setLead(l); setError(""); }).catch(err => setError(err instanceof Error ? err.message : "Could not load this lead."));
  }, [leadId]);
  useEffect(() => { load(); }, [load]);
  // The box starts with the saved note (and again after it's saved / reloaded).
  const savedNote = lead?.notes ?? "";
  const [draftFor, setDraftFor] = useState<string | null>(null);
  if (lead && draftFor !== savedNote) { setDraftFor(savedNote); setNoteDraft(savedNote); }

  // Keep the note box and "Update note" above the keyboard: KeyboardPage
  // shrinks the page, then this scrolls the panel into the visible part.
  const scrollRef = useRef<ScrollViewInstance>(null);
  const scrollY = useRef(0);
  const viewH = useRef(0);
  const headY = useRef(0);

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
  const seesAll = seesAllLeads(user); // Admin and HR: what to show, never what to change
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

  // ---- Current Status ▾ — website drawer: the current status (ticked) plus
  // the statuses the rules allow from it (nextStatusOptions); greyed out with
  // the reason: no going back after Followup/Site Visit, Dead Lead before
  // 15 calling days (non-Admin) — withDeadLeadGate. ----
  const choices = statusChoices(lead, admin);
  const statusOptions = [
    { value: status, label: status },
    ...choices.map(c => ({ value: c.status, label: c.status, disabled: c.disabled, hint: c.hint }))
  ];
  const saveStatus = async (next: LeadStatus) => {
    setSavingStatus(true);
    try {
      await changeLeadStatus(lead, next);
      setMessage(`Status updated to: ${next}`);
      load();
      onChanged();
    } catch (err) {
      Alert.alert("Status not changed", err instanceof Error ? err.message : "Could not change the status. Please try again.");
      // Someone else changed it meanwhile: show the lead as it is now.
      if (isLeadChangedError(err)) load();
    } finally {
      setSavingStatus(false);
    }
  };
  const pickStatus = (value: string) => {
    const next = value as LeadStatus;
    if (savingStatus || next === status) return;
    const choice = choices.find(c => c.status === next);
    if (!choice || choice.disabled) return;
    // Website: an "Optional" step asks first.
    if (choice.needsConfirm) {
      Alert.alert(`Move to "${next}"?`, `This isn't a typical next step from "${status}" — confirm you want to do this anyway.`, [
        { text: "Cancel", style: "cancel" },
        { text: "Yes, move it", onPress: () => { saveStatus(next); } }
      ]);
      return;
    }
    saveStatus(next);
  };

  // ---- Notes ▾ — website handleSaveNote ----
  const noteChanged = !!noteDraft.trim() && noteDraft.trim() !== savedNote;
  // `seenNote`: the note this one replaces, sent as "what you saw" (website handleSaveNote).
  const saveNote = async (seenNote: string = savedNote) => {
    const note = noteDraft.trim();
    if (!note || note === savedNote || savingNote) return;
    setSavingNote(true);
    try {
      await apiUpdateLeadNote(lead.id, note, seenNote);
      setNotesOpen(false);
      Keyboard.dismiss();
      setMessage("Note saved.");
      load();
      onChanged();
    } catch (err) {
      if (isLeadChangedError(err)) {
        // Someone else changed the note meanwhile. The typed text stays in the
        // box; their note is shown, and saving over it is one tap.
        const fresh = await apiGetLead(lead.id).catch(() => null);
        if (fresh) { setDraftFor(fresh.notes ?? ""); setLead(fresh); }
        const theirs = fresh?.notes ?? "";
        Alert.alert("Someone else changed this note", `${err.message}\n\nTheir note:\n${theirs || "(empty)"}`, [
          { text: "Not now", style: "cancel" },
          ...(fresh ? [{ text: "Save mine anyway", onPress: () => { saveNote(theirs); } }] : [])
        ]);
        return;
      }
      Alert.alert("Note not saved", err instanceof Error ? err.message : "Could not save the note. Please try again.");
    } finally {
      setSavingNote(false);
    }
  };

  // Campaign ▾ — website adFields: Admin, and HR with campaign access; only the fields the lead has.
  const adFields = admin || (seesAll && canViewCampaigns(user)) ? [
    ...(lead.meta_page_name ? [{ label: "Meta Page", value: lead.meta_page_name }] : []),
    ...(lead.meta_form_id ? [{ label: "Lead Form ID", value: lead.meta_form_id }] : []),
    ...(lead.campaign ? [{ label: "Campaign", value: lead.campaign }] : [])
  ] : [];
  // Website callSubStatusOf: Qualified / Unqualified of a Connected call, shown before the status.
  const callResult = normalizeCallResult(lead.call_status, lead.call_sub_status);
  const subStatus = callResult.callStatus === "Connected" && (callResult.callSubStatus === "Qualified" || callResult.callSubStatus === "Unqualified") ? callResult.callSubStatus : null;
  const pill = statusColors(status);
  // A lead still being worked in Data Calling: its current status is the call
  // result (RNR, Call Back, ...), the same as on the Data Calling list and the
  // Dashboard's Data Calling tasks, not the Leads status. Once it's in Leads
  // (qualified, revived or removed from Data Calling), the Leads status applies.
  const dcRow = lead as DcLeadRow;
  const dcLead = !!lead.sub_source && !dcRow.removed_from_data_calling_at && !dcRow.revived_at ? toDcLead(dcRow) : null;
  const canEditCall = !!dcLead && canEditCallStatus(dcLead, user, users);

  const timeline = deriveActivityTimeline(lead.logs || []);

  return (
    <KeyboardPage style={styles.flex}>
      <ScrollView
        ref={scrollRef}
        style={styles.flex}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        onLayout={e => { viewH.current = e.nativeEvent.layout.height; }}
        onScroll={e => { scrollY.current = e.nativeEvent.contentOffset.y; }}
        scrollEventThrottle={32}
      >
        <View style={styles.head} onLayout={e => { headY.current = e.nativeEvent.layout.y; }}>
          <View style={styles.nameRow}>
            <Text style={styles.name}>{lead.name}</Text>
            {/* MissedCountBadge: Admins, Managers and HR */}
            {seesTeam(user) && !!lead.missed_task_count && <Text style={styles.missed}>Missed ×{lead.missed_task_count}</Text>}
          </View>
          <View style={styles.contactRow}>
            <WebIcon name="calllog" size={15} />
            <Text style={styles.phone}>{displayPhone(lead.phone, user)}</Text>
            {seesAll && (
              <Pressable onPress={() => copy("phone", lead.phone)} hitSlop={10} accessibilityLabel="Copy phone">
                {copied === "phone" ? <Check size={15} color="#059669" /> : <Copy size={15} color={colors.textFaint} />}
              </Pressable>
            )}
            {/* Website: "Campaign ▾" at the right of the phone row — Admin only, when the lead has ad details. */}
            {adFields.length > 0 && (
              <Pressable onPress={() => setCampaignOpen(o => !o)} style={styles.toggle} hitSlop={8} accessibilityRole="button" accessibilityState={{ expanded: campaignOpen }} accessibilityLabel="Campaign">
                <Text style={styles.toggleText}>Campaign</Text>
                <ChevronDown size={14} color={colors.text} style={campaignOpen ? styles.flip : undefined} />
              </Pressable>
            )}
          </View>
          {campaignOpen && adFields.length > 0 && (
            <View style={styles.campaignBox}>
              {adFields.map(f => (
                <View key={f.label}>
                  <Text style={styles.campaignLabel}>{f.label} :</Text>
                  <Text style={styles.campaignValue} selectable>{f.value}</Text>
                </View>
              ))}
            </View>
          )}
          <View style={styles.contactRow}>
            <Mail size={15} color={lead.email ? colors.textSoft : "#CBD5E1"} />
            {lead.email ? (
              <>
                <Text style={styles.email}>{displayEmail(lead.email, user)}</Text>
                {seesAll && (
                  <Pressable onPress={() => copy("email", lead.email!)} hitSlop={10} accessibilityLabel="Copy email">
                    {copied === "email" ? <Check size={15} color="#059669" /> : <Copy size={15} color={colors.textFaint} />}
                  </Pressable>
                )}
              </>
            ) : <Text style={styles.noEmail}>No email</Text>}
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

          {/* Website: "Current Status :" + pill (tap to change) ... "Notes ▾" on the right. */}
          <View style={styles.statusRow}>
            <View style={styles.statusLeft}>
              <Text style={styles.statusLabel}>Current Status :</Text>
              {!!subStatus && (
                <View style={[styles.subBadge, subStatus === "Qualified" ? styles.subOk : styles.subBad]}>
                  <Text style={[styles.subText, { color: subStatus === "Qualified" ? "#047857" : "#DC2626" }]}>{subStatus}</Text>
                </View>
              )}
              {dcLead ? (
                <StatusPill text={dcLead.callStatus || (canEditCall ? "Not called" : "Not called yet")} editable={canEditCall} onPress={() => setCallLead(dcLead)} />
              ) : canEdit ? (
                <SearchSelect
                  label="Change Status"
                  options={statusOptions}
                  value={status}
                  onChange={pickStatus}
                  clearable={false}
                  searchPlaceholder="Search status..."
                  renderTrigger={open => (
                    <Pressable onPress={open} disabled={savingStatus} hitSlop={6} accessibilityRole="button" accessibilityLabel={`Status: ${status}. Change status`}
                      style={[styles.pill, { backgroundColor: pill.bg, borderColor: statusBorder(status) }, savingStatus && styles.dim]}>
                      <Text style={[styles.pillText, { color: pill.fg }]} numberOfLines={1}>{savingStatus ? "Saving..." : status}</Text>
                      <ChevronDown size={13} color={pill.fg} />
                    </Pressable>
                  )}
                />
              ) : (
                <View style={[styles.pill, { backgroundColor: pill.bg, borderColor: statusBorder(status) }]} accessibilityLabel={`Status: ${status}`}>
                  <Text style={[styles.pillText, { color: pill.fg }]} numberOfLines={1}>{status}</Text>
                </View>
              )}
            </View>
            <Pressable onPress={() => setNotesOpen(o => !o)} style={styles.toggle} hitSlop={8} accessibilityRole="button" accessibilityState={{ expanded: notesOpen }} accessibilityLabel="Notes">
              <WebIcon name="notes" size={15} color={colors.text} />
              <Text style={styles.toggleText}>Notes</Text>
              <ChevronDown size={14} color={colors.text} style={notesOpen ? styles.flip : undefined} />
            </Pressable>
          </View>

          <View style={styles.updatedRow}>
            <Text style={styles.updated}>Last Updated : <Text style={styles.updatedValue}>{lastActivity(lead)}</Text></Text>
            {/* Ad-source attribution — Admin and HR, as on the website. */}
            {seesAll && (
              <View style={styles.sourceRow}>
                <Text style={styles.updated}>Source : </Text>
                {/* Website drawer: <PlatformLabel ... iconOnly /> — just the logo, text when no platform. */}
                <PlatformLabel text={lead.source || lead.campaign || "Direct / Manual Entry"} iconOnly size={15} fontSize={12.5} color={colors.textSoft} />
              </View>
            )}
          </View>

          {/* Notes ▾ — opens the lead's note in a centred popup. Owner / their manager / Admin edit it; others read it. */}
          <CenterDialog
            open={notesOpen}
            title="Notes"
            onClose={() => setNotesOpen(false)}
            footer={canEdit ? (
              <View style={styles.noteFoot}>
                <Text style={styles.noteMeta} numberOfLines={2}>
                  {lead.notes_updated_by_name ? `Last edited by ${lead.notes_updated_by_name}` : ""}
                </Text>
                <Pressable onPress={() => saveNote()} disabled={!noteChanged || savingNote} style={[styles.noteBtn, !noteChanged && styles.noteBtnOff, savingNote && styles.dim]} accessibilityRole="button">
                  <Text style={[styles.noteBtnText, !noteChanged && styles.noteBtnTextOff]}>{savingNote ? "Saving..." : savedNote ? "Update note" : "Save note"}</Text>
                </Pressable>
              </View>
            ) : undefined}
          >
            <View style={styles.notePanel}>
              {canEdit ? (
                <TextInput
                  value={noteDraft}
                  onChangeText={setNoteDraft}
                  placeholder="Write a note about this lead — e.g. Wants a 3BHK under 1.5 Cr, call after 6 pm"
                  placeholderTextColor={colors.textFaint}
                  multiline
                  maxLength={2000}
                  style={styles.noteBox}
                  textAlignVertical="top"
                  accessibilityLabel="Lead note"
                />
              ) : (
                <>
                  <Text style={styles.noteText}>{savedNote || "No note yet."}</Text>
                  {!!lead.notes_updated_by_name && <Text style={styles.noteMeta}>Last edited by {lead.notes_updated_by_name}</Text>}
                </>
              )}
            </View>
          </CenterDialog>

          {!canEdit && <Text style={styles.locked}>{STATUS_LOCKED_HINT}</Text>}
        </View>

        {!!message && <View style={styles.banner}><Check size={15} color="#047857" /><Text style={styles.bannerText}>{message}</Text></View>}

        <View style={styles.card}>
          <Text style={styles.cardTitle}>Details</Text>
          {/* Website LeadDetailDrawer grid: 2 columns of "Label :" over value. */}
          <View style={styles.grid}>
            <Field label="Assigned To">
              <View style={styles.valueRow}><WebIcon name="agent" size={15} /><Text style={styles.fieldValue} numberOfLines={1}>{assignedTo}</Text></View>
            </Field>
            <Field label="Property" extra={
              <View style={[styles.tag, shownProperty ? styles.tagOn : null]}><Text style={[styles.tagText, shownProperty ? styles.tagOnText : null]}>{shownProperty ? "Assigned" : "Unassigned"}</Text></View>
            }>
              {canEditProperty ? (
                <Picker text={shownProperty || "Not set"} label="Change property" onPress={() => {
                  if (isDataCallingLead && !dcProperties) loadDcProperties();
                  setPropertyOpen(true);
                }} />
              ) : <Text style={styles.fieldValue} numberOfLines={2}>{shownProperty || "Not set"}</Text>}
            </Field>
            <Field label="Reassigned To">
              {canReassign && reassignTargets.length > 0 ? (
                <Picker text={reassignedTo === "—" ? "Select" : reassignedTo} label="Reassign" onPress={() => setReassignOpen(true)} />
              ) : (
                <View style={styles.valueRow}>
                  {reassignedTo !== "—" && <WebIcon name="agent" size={15} />}
                  <Text style={styles.fieldValue} numberOfLines={1}>{reassignedTo}</Text>
                </View>
              )}
            </Field>
            <Field label="Captured at"><Text style={styles.fieldValue}>{fmtDateTime(lead.created_at)}</Text></Field>
            {/* Website lib/followups.ts nextCallFor colouring: amber "Due now", red "Overdue". */}
            <Field label="Next Call Date">
              <Text style={[styles.fieldValue, overdue && styles.overdueText, dueNow && styles.dueText]}>
                {overdue && <Text style={styles.callFlag}>OVERDUE </Text>}
                {dueNow && <Text style={styles.callFlag}>DUE NOW </Text>}
                {next ? fmtDateTime(lead.task_due_at) : "—"}
              </Text>
            </Field>
            {canSchedule && (
              <Field label="Schedule Call"><Picker text="Select" label="Schedule Call" onPress={() => setScheduleOpen(true)} /></Field>
            )}
          </View>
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

      <UpdateCallStatusSheet lead={callLead} users={users} onClose={() => setCallLead(null)} onSaved={afterAction} />
      <ScheduleCallSheet open={scheduleOpen} lead={lead} onClose={() => setScheduleOpen(false)} onSaved={afterAction} />
      <ReassignSheet open={reassignOpen} lead={lead} targets={reassignTargets} onClose={() => setReassignOpen(false)} onSaved={afterAction} onChangedMeanwhile={load} />
      <PropertySheet open={propertyOpen} lead={lead} isDataCalling={isDataCallingLead} current={shownProperty}
        options={(isDataCallingLead ? dcProperties : directoryReady ? properties : null)?.map(p => ({ id: p.id, name: p.name })) ?? null}
        loadFailed={isDataCallingLead && dcPropertiesFailed} onRetry={loadDcProperties}
        onClose={() => setPropertyOpen(false)} onSaved={afterAction} onChangedMeanwhile={load} />
    </KeyboardPage>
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

// One cell of the Details grid (website metaFields): bold "Label :" over its value.
function Field({ label, extra, children }: { label: string; extra?: React.ReactNode; children: React.ReactNode }) {
  return (
    <View style={styles.field}>
      <View style={styles.fieldLabelRow}><Text style={styles.fieldLabel}>{label} :</Text>{extra}</View>
      {children}
    </View>
  );
}

// Website inline SearchableSelect look: value + small grey chevron; tap opens the sheet.
function Picker({ text, label, onPress }: { text: string; label: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} hitSlop={8} accessibilityRole="button" accessibilityLabel={label} style={styles.valueRow}>
      <Text style={[styles.fieldValue, styles.pickerText]} numberOfLines={1}>{text}</Text>
      <ChevronDown size={15} color={colors.textFaint} />
    </Pressable>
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

/** `onSave` gets the lead as shown, whose status is sent as "what you saw" (changeLeadStatus). */
export function StatusSheet({ open, lead, isAdmin: admin, onClose, onSave }: { open: boolean; lead: ApiLeadRow; isAdmin: boolean; onClose: () => void; onSave: (s: LeadStatus, seen: ApiLeadRow) => Promise<void> }) {
  const [picked, setPicked] = useState<LeadStatus | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  // Changed by someone else meanwhile: the lead as it is now, so "now …", the
  // choices and the next save all use the latest status.
  const [latest, setLatest] = useState<ApiLeadRow | null>(null);
  useEffect(() => { if (open) { setPicked(null); setError(""); setLatest(null); } }, [open]);
  const shown = latest && latest.id === lead.id ? latest : lead;
  const choices = statusChoices(shown, admin);

  const save = async () => {
    if (!picked) return;
    setSaving(true);
    setError("");
    try {
      await onSave(picked, shown);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not change the status.");
      if (isLeadChangedError(err)) {
        setPicked(null);
        apiGetLead(lead.id).then(setLatest).catch(() => { /* the message still says what changed */ });
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <Sheet open={open} title="Change Status" subtitle={`${lead.name} · now ${statusOf(shown.status_code)}`} onClose={onClose}>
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

const styles = StyleSheet.create({
  flex: { flex: 1 },
  center: { flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: colors.page },
  content: { backgroundColor: colors.page, paddingBottom: 32, gap: 14 },
  head: { backgroundColor: colors.white, padding: 16, paddingTop: 8, borderBottomWidth: 1, borderBottomColor: "#EDEFF3", gap: 8 },
  nameRow: { flexDirection: "row", alignItems: "center", gap: 10, flexWrap: "wrap" },
  name: { fontSize: 23, fontWeight: "800", color: colors.text, letterSpacing: -0.4, flexShrink: 1 },
  contactRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  phone: { fontSize: 14, color: colors.textMid },
  email: { fontSize: 13.5, color: colors.textSoft },
  noEmail: { fontSize: 14, color: colors.textFaint },
  // "Campaign ▾" / "Notes ▾" toggles (website: plain text + chevron that turns over when open).
  toggle: { marginLeft: "auto", flexDirection: "row", alignItems: "center", gap: 4, paddingVertical: 2 },
  toggleText: { fontSize: 13.5, color: colors.text },
  flip: { transform: [{ rotate: "180deg" }] },
  campaignBox: { borderWidth: 1, borderColor: colors.border, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, gap: 8 },
  campaignLabel: { fontSize: 13.5, fontWeight: "700", color: colors.textSoft },
  campaignValue: { fontSize: 12.5, fontWeight: "500", color: colors.text },
  // Current Status row — website: bold label, coloured rounded pill with its border.
  statusRow: { flexDirection: "row", alignItems: "center", gap: 8, marginTop: 6, paddingTop: 12, borderTopWidth: 1, borderTopColor: colors.border },
  statusLeft: { flex: 1, flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap", rowGap: 6 },
  statusLabel: { fontSize: 14, fontWeight: "700", color: colors.text },
  pill: { flexDirection: "row", alignItems: "center", gap: 4, borderWidth: 1, borderRadius: 999, paddingHorizontal: 11, paddingVertical: 3, maxWidth: 200 },
  pillText: { fontSize: 12.5, fontWeight: "600", flexShrink: 1 },
  subBadge: { borderWidth: 1, borderRadius: 8, paddingHorizontal: 7, paddingVertical: 1 },
  subOk: { backgroundColor: "#ECFDF5", borderColor: "#A7F3D0" },
  subBad: { backgroundColor: "#FEF2F2", borderColor: "#FECACA" },
  subText: { fontSize: 12, fontWeight: "800" },
  dim: { opacity: 0.6 },
  // Notes ▾ panel — website textarea + "Last edited by" + Update note.
  notePanel: { gap: 8, paddingHorizontal: 16, paddingVertical: 12 },
  noteBox: { minHeight: 84, maxHeight: 180, backgroundColor: "#F8FAFC", borderWidth: 1, borderColor: colors.border, borderRadius: 12, paddingHorizontal: 12, paddingTop: 9, paddingBottom: 9, fontSize: 13.5, color: colors.text },
  noteFoot: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10, paddingHorizontal: 16, paddingVertical: 12 },
  noteMeta: { flex: 1, fontSize: 12, color: colors.textFaint },
  noteBtn: { height: 36, paddingHorizontal: 14, borderRadius: 8, backgroundColor: colors.primary, alignItems: "center", justifyContent: "center" },
  noteBtnOff: { backgroundColor: OFF_BG },
  noteBtnText: { color: colors.white, fontSize: 13, fontWeight: "600" },
  noteBtnTextOff: { color: OFF_TEXT },
  actionRow: { flexDirection: "row", gap: 10, marginTop: 4 },
  callBtn: { flex: 1, height: 42, borderRadius: 10, backgroundColor: colors.primary, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 },
  callBtnText: { color: colors.white, fontSize: 14, fontWeight: "700" },
  waBtn: { flex: 1, height: 42, borderRadius: 10, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.white, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 },
  waIcon: { width: 18, height: 18 },
  waBtnText: { color: colors.text, fontSize: 14, fontWeight: "700" },
  locked: { marginTop: 6, fontSize: 12.5, color: colors.textSoft },
  banner: { marginHorizontal: 16, flexDirection: "row", alignItems: "center", gap: 8, backgroundColor: "#ECFDF5", borderWidth: 1, borderColor: "#D1FAE5", borderRadius: 12, padding: 10 },
  bannerText: { fontSize: 13, fontWeight: "600", color: "#047857" },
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
  overdueText: { color: "#B91C1C" },
  card: { marginHorizontal: 16, backgroundColor: colors.white, borderWidth: 1, borderColor: "#EDEFF3", borderRadius: 16, padding: 14, gap: 8 },
  cardTitle: { fontSize: 15, fontWeight: "700", color: colors.text },
  noteText: { fontSize: 13.5, lineHeight: 20, color: colors.textMid },
  meta: { fontSize: 11.5, color: colors.textFaint },
  row: { flexDirection: "row", alignItems: "center", minHeight: 46, gap: 10 },
  rowLine: { borderBottomWidth: 1, borderBottomColor: "#F1F5F9" },
  rowLabel: { width: 132, flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap", rowGap: 4 },
  rowIcon: { width: 16, alignItems: "center" },
  rowLabelText: { fontSize: 13.5, color: colors.textSoft },
  rowValue: { flex: 1, fontSize: 13.5, fontWeight: "600", color: colors.text, textAlign: "right" },
  rowAction: { fontSize: 12.5, fontWeight: "700", color: colors.link, marginLeft: 4 },
  // Details grid — website LeadDetailDrawer metaFields (2 columns).
  grid: { flexDirection: "row", flexWrap: "wrap", rowGap: 18, marginTop: 4 },
  field: { width: "50%", paddingRight: 12, gap: 6 },
  fieldLabelRow: { flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap", rowGap: 4 },
  fieldLabel: { fontSize: 15, fontWeight: "700", color: colors.text },
  fieldValue: { fontSize: 15, color: colors.text, flexShrink: 1 },
  valueRow: { flexDirection: "row", alignItems: "center", gap: 5, alignSelf: "flex-start", maxWidth: "100%" },
  pickerText: { flexShrink: 1 },
  callFlag: { fontSize: 12.5, fontWeight: "700" },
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
});
