// Call / WhatsApp a lead, then the feedback form that must be filled after.
// Copied from the website:
//   lib/callTrigger.ts           — Call / WhatsApp buttons, "ask when you come back"
//   lib/callLeadCache.ts         — the lead is remembered before the call
//   components/CallFeedbackGate  — the form (can't be skipped or closed)
//   components/crm/PendingFeedbackPopup — "Call feedback pending" (held feedback)
//   context/AppContext.tsx       — recordCallEnded / submitCallFeedback / restore on start
//
// Admin: calls and messages work as before, no feedback form.
// Everyone else: when they come back to the app after the dialer / WhatsApp,
// a call attempt is logged and the form opens. Nothing else in the app can be
// used until it is saved (the Android back button does nothing).
//
// HOW OTHER SCREENS USE IT
//   const calls = useCallFeedback(user, { onMessage: setMessage, onDone: reload });
//   <Pressable onPress={() => calls.startCall(lead)} />       // lead: { id, name, phone } or a full ApiLeadRow
//   <Pressable onPress={() => calls.startWhatsApp(lead)} />
// The form itself is drawn only by <CallFeedbackHost> in App (always mounted,
// never inside a hidden page), so it never opens twice. Several screens can
// use the hook at once; the newest one gets onDone.
import React, { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { ActivityIndicator, Animated, AppState, Image, Linking, Modal, Pressable, ScrollView, ScrollViewInstance, StyleSheet, Text, TextInput, View } from "react-native";
import * as SecureStore from "expo-secure-store";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Check, Phone } from "lucide-react-native";
import { apiGetLead, apiListFollowupsPage, apiGetSiteVisitHistory, apiUpdateLeadNote, ApiLeadRow, ApiRequestError, isLeadChangedError, setFeedbackPendingHandler } from "../api";
import { shownStatusCode } from "../leadStatusChange";
import {
  apiCreateCallAttempt, apiGetPendingCallAttempt, apiListHeldCallFeedback, apiReportCallLeadLoadError, apiResumeCallAttempt,
  apiSubmitCallFeedback, apiUpdateCallStatus, apiUpdateLeadStatusFromFeedback, ApiCallAttemptRow, CallStatus, HeldCallFeedback
} from "../apiCalls";
import { displayPhone, isAdmin, SessionUser, toYMD } from "../helpers";
import { isHr, seesAllLeads } from "../viewOnlyAccess";
import { LeadStatus, NO_GOING_BACK, STATUS_TO_CODE, statusChoices, statusOf } from "../leadStatus";
import SchedulePicker, { PickedTime } from "./SchedulePicker";
import StatusChip from "./StatusChip";
import AnimatedLogo from "./AnimatedLogo";
import { colors } from "../theme";
import { useKeyboardHeight } from "../useKeyboardHeight";

const WHATSAPP_ICON = require("../../assets/icons/whatsapp.png");

// ---------- What can be called ----------

/** Anything with an id, name and phone — a full lead row, a task card, a Data Calling row. */
export type CallLead = Pick<ApiLeadRow, "id" | "name" | "phone"> & Partial<ApiLeadRow>;

// ---------- WhatsApp (website lib/callTrigger.ts) ----------

/** The team's approved opening message, signed with the agent's first name and the project. */
export function leadWhatsAppMessage(leadName: string, senderName?: string | null, property?: string | null): string {
  const firstName = leadName.trim().split(/\s+/)[0] || leadName;
  const sender = senderName?.trim().split(/\s+/)[0];
  const project = property?.trim();
  const hasProject = !!project && !["—", "-", "Not set", "Unassigned"].includes(project);
  const signOff = [sender, hasProject ? project : null].filter(Boolean).join(", ");
  return [
    `Hello ${firstName},`,
    "Thank you for showing interest in our property listings!",
    "We noticed that you recently enquired about some properties and would love to help you find the right one.",
    "Could you please share a few more details about your requirements, such as your preferred location, budget, property type, and any specific preferences? This will help us suggest the most suitable options for you.",
    "Looking forward to assisting you!",
    ...(signOff ? [`— ${signOff}`] : [])
  ].join("\n");
}

/** wa.me needs the full number: 10-digit Indian numbers get 91 in front. */
export function whatsAppNumber(phone: string): string {
  const digits = phone.replace(/[^0-9]/g, "");
  return /^[6-9]\d{9}$/.test(digits) ? `91${digits}` : digits;
}

// ---------- Shared state (one form for the whole app, like the website's AppContext) ----------

interface FeedbackState {
  attempt: ApiCallAttemptRow | null;
  held: HeldCallFeedback[];
  /** The newest screen using the hook — only it shows the form. */
  hostTop: number | null;
}

let state: FeedbackState = { attempt: null, held: [], hostTop: null };
const listeners = new Set<() => void>();
const hosts: number[] = [];
let nextHostId = 1;
let restoredForUser: string | null = null;
let doneHandler: (() => void) | null = null;

function setState(patch: Partial<FeedbackState>) {
  state = { ...state, ...patch };
  listeners.forEach(l => l());
}
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
const getState = () => state;

function refreshHeld() {
  apiListHeldCallFeedback().then(held => setState({ held })).catch(() => { /* keep the last list */ });
}

function setAttempt(attempt: ApiCallAttemptRow | null) {
  const changed = state.attempt?.id !== attempt?.id;
  setState({ attempt });
  // The website reloads the held list whenever the form opens or closes.
  if (changed) refreshHeld();
}

/**
 * Website AppContext's FEEDBACK_PENDING listener: an action on a lead was
 * refused because this agent still owes call feedback for it — reopen that
 * feedback form. Called by api.ts for any request that fails that way; can
 * also be called directly with the attempt id from an ApiRequestError's details.
 */
export function openPendingFeedback(attemptId: string): void {
  if (state.attempt?.id === attemptId) return; // already open
  apiResumeCallAttempt(attemptId)
    .then(attempt => { if (attempt.status === "PENDING_FEEDBACK") setAttempt(attempt); })
    .catch(err => console.warn("Could not reopen the pending call feedback:", err));
}
setFeedbackPendingHandler(openPendingFeedback);

// ---------- The lead being called (website lib/callLeadCache.ts) ----------
// Kept in memory so the form opens with it straight away when the agent comes back.

const MAX_SAVED_AGE_MS = 12 * 60 * 60 * 1000;
let savedLead: { leadId: string; savedAt: number; row: ApiLeadRow } | null = null;

function rememberCallLead(lead: CallLead) {
  if (typeof lead.status_code === "string") {
    savedLead = { leadId: lead.id, savedAt: Date.now(), row: lead as ApiLeadRow };
    return;
  }
  savedLead = null;
  const startedAt = Date.now();
  apiGetLead(lead.id)
    .then(row => { if (!savedLead || savedLead.savedAt < startedAt) savedLead = { leadId: lead.id, savedAt: Date.now(), row }; })
    .catch(() => { /* the form loads it itself */ });
}

function readCallLead(leadId: string): ApiLeadRow | null {
  if (!savedLead || savedLead.leadId !== leadId || Date.now() - savedLead.savedAt > MAX_SAVED_AGE_MS) return null;
  return savedLead.row;
}

// ---------- Pending dial (survives Android closing the app during the call) ----------

const PENDING_CALL_KEY = "taskezy_pending_call_dial";

// The marker carries who dialled, so a different person signing in on this
// phone never gets (or logs) the previous person's call.
async function savePendingDial(userId: string, leadId: string, startedAt: string) {
  try { await SecureStore.setItemAsync(PENDING_CALL_KEY, JSON.stringify({ userId, leadId, startedAt })); } catch { /* memory-only then */ }
}

/** Reads and clears the marker — the first caller to see it wins. Someone else's marker is just dropped. */
async function consumePendingDial(userId: string): Promise<{ leadId: string; startedAt: string } | null> {
  try {
    const raw = await SecureStore.getItemAsync(PENDING_CALL_KEY);
    if (!raw) return null;
    await SecureStore.deleteItemAsync(PENDING_CALL_KEY);
    const parsed = JSON.parse(raw) as { userId?: string; leadId: string; startedAt: string };
    if (parsed.userId !== userId) return null;
    return { leadId: parsed.leadId, startedAt: parsed.startedAt };
  } catch {
    return null;
  }
}

/** Sign-out / session ended: forget the old user's call form, held list and remembered lead. */
export function resetCallFeedbackForSignOut(): void {
  savedLead = null;
  restoredForUser = null;
  setState({ attempt: null, held: [] });
}

const secondsSince = (iso: string) => Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));

async function recordCallEnded(leadId: string, startedAt: string | undefined, durationSeconds: number) {
  setAttempt(await apiCreateCallAttempt({ leadId, channel: "CALL", startedAt, durationSeconds }));
}

async function recordWhatsAppOpened(leadId: string) {
  setAttempt(await apiCreateCallAttempt({ leadId, channel: "WHATSAPP" }));
}

/** Fires once, when the agent comes back to the app after leaving it for the dialer / WhatsApp. */
function armReturnWatcher(onReturn: () => void): () => void {
  let left = false;
  const sub = AppState.addEventListener("change", s => {
    if (s !== "active") { left = true; return; }
    if (!left) return;
    sub.remove();
    onReturn();
  });
  return () => sub.remove();
}

/** Website AppContext session restore: an open form first, else a call the app was closed during. */
async function restoreForUser(user: SessionUser) {
  const userId = user.id;
  if (restoredForUser === userId) return;
  restoredForUser = userId;
  setState({ attempt: null, held: [] });
  // Moved from Sales to HR with a form still open: the server refuses HR's answer, so the form could never be closed.
  if (isHr(user)) return;
  try {
    const existing = await apiGetPendingCallAttempt();
    if (existing) {
      setAttempt(existing);
      await consumePendingDial(userId); // superseded
      return;
    }
    const dial = await consumePendingDial(userId);
    if (dial) {
      await recordCallEnded(dial.leadId, dial.startedAt, secondsSince(dial.startedAt));
      return;
    }
  } catch (err) {
    console.warn("Could not check for a pending call-feedback form:", err);
  }
  refreshHeld();
}

function triggerLeadCall(lead: CallLead, user: SessionUser, say: (m: string) => void) {
  const noForm = seesAllLeads(user); // Admin and HR: no feedback form, same as the website.
  const startedAt = new Date().toISOString();
  say(`Dialing ${lead.name}...`);
  (async () => {
    if (!noForm) {
      rememberCallLead(lead);
      await savePendingDial(user.id, lead.id, startedAt);
    }
    const disarm = noForm ? null : armReturnWatcher(() => {
      consumePendingDial(user.id).then(pending => {
        if (!pending || pending.leadId !== lead.id) return; // already handled after a restart
        recordCallEnded(lead.id, pending.startedAt, secondsSince(pending.startedAt))
          .catch(err => console.warn("Could not record call feedback gate:", err));
      });
    });
    // The real number is dialled; masking is display-only.
    Linking.openURL(`tel:${lead.phone}`).catch(() => {
      disarm?.();
      if (!noForm) consumePendingDial(user.id);
      say("Could not open the phone dialer.");
    });
  })();
}

function triggerLeadWhatsApp(lead: CallLead, user: SessionUser, say: (m: string) => void) {
  const noForm = seesAllLeads(user); // Admin and HR: no feedback form, same as the website.
  if (!noForm) rememberCallLead(lead);
  const property = lead.property_name || lead.data_calling_property_name || null;
  const msg = encodeURIComponent(leadWhatsAppMessage(lead.name, user.name, property));
  const disarm = noForm ? null : armReturnWatcher(() => {
    recordWhatsAppOpened(lead.id).catch(err => console.warn("Could not record WhatsApp feedback gate:", err));
  });
  Linking.openURL(`https://wa.me/${whatsAppNumber(lead.phone)}?text=${msg}`).catch(() => {
    disarm?.();
    say("Could not open WhatsApp.");
  });
}

// ---------- The hook screens use ----------

export interface UseCallFeedback {
  /** Dials the lead's real number. Non-admins get the feedback form when they come back. */
  startCall: (lead: CallLead) => void;
  /** Opens WhatsApp with the team's opening message. Non-admins get the feedback form when they come back. */
  startWhatsApp: (lead: CallLead) => void;
}

export function useCallFeedback(user: SessionUser, opts?: { onMessage?: (message: string) => void; onDone?: () => void }): UseCallFeedback {
  const [hostId] = useState(() => nextHostId++);
  const { hostTop } = useSyncExternalStore(subscribe, getState);
  const optsRef = useRef(opts);
  useEffect(() => { optsRef.current = opts; });

  useEffect(() => {
    hosts.push(hostId);
    setState({ hostTop: hostId });
    return () => {
      const i = hosts.indexOf(hostId);
      if (i >= 0) hosts.splice(i, 1);
      setState({ hostTop: hosts[hosts.length - 1] ?? null });
    };
  }, [hostId]);

  useEffect(() => { restoreForUser(user); }, [user]);

  const say = useCallback((m: string) => optsRef.current?.onMessage?.(m), []);
  const startCall = useCallback((lead: CallLead) => triggerLeadCall(lead, user, say), [user, say]);
  const startWhatsApp = useCallback((lead: CallLead) => triggerLeadWhatsApp(lead, user, say), [user, say]);

  const isTop = hostTop === hostId;
  useEffect(() => {
    if (!isTop) return;
    doneHandler = () => optsRef.current?.onDone?.();
    return () => { doneHandler = null; };
  }, [isTop]);

  return { startCall, startWhatsApp };
}

/** The one app-wide copy of the form (App renders it once, always mounted). */
export function CallFeedbackHost({ user }: { user: SessionUser }) {
  useEffect(() => { restoreForUser(user); }, [user]);
  return <CallFeedbackSheet user={user} />;
}

// ---------- The form ----------

// How long the logo shows alone before the card fades in (the logo is fully in after ~0.7 s).
const INTRO_MS = 1200;

const CALL_NOT_CONNECTED_REASONS = ["No answer", "Switched off", "Busy", "Wrong number", "Other"];
// Website leadScheduler.ts SCHEDULER_REQUIRED_STATUSES.
const NEEDS_NEXT_CALL: LeadStatus[] = ["RNR", "Call Back", "Followup", "EOI", "Site Visit Scheduled"];
// Data Calling call results (website lib/callSubStatus.ts).
const CALL_STATUS_OPTIONS: CallStatus[] = ["Connected", "Call Back", "RNR", "Not Reachable"];
const subStatusOptionsFor = (s: string | null | undefined): string[] =>
  s === "Connected" ? ["Qualified", "Unqualified"]
  : s === "Not Reachable" ? ["Switch Off", "Invalid Number", "Never Responded", "Out of Service"]
  : [];
/** Old values (Called, Wrong Number) read as today's ones. */
function normalizeCallResult(callStatus: string | null | undefined, sub: string | null | undefined): { callStatus: CallStatus | ""; sub: string | null } {
  if (callStatus === "Called") return { callStatus: "RNR", sub: null };
  if (callStatus === "Wrong Number") return { callStatus: "Not Reachable", sub: "Invalid Number" };
  const st = CALL_STATUS_OPTIONS.find(s => s === callStatus);
  if (!st) return { callStatus: "", sub: null };
  return { callStatus: st, sub: sub && subStatusOptionsFor(st).includes(sub) ? sub : null };
}
type LeadWithSub = ApiLeadRow & { call_sub_status?: string | null };

// Same 5-minute clash rule as the website's findAgentScheduleConflict.
const CLASH_MS = 5 * 60 * 1000;
const whenText = (iso: string) => {
  const d = new Date(iso);
  const time = d.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });
  if (d.toDateString() === new Date().toDateString()) return `today at ${time}`;
  return `on ${d.toLocaleDateString("en-IN", { day: "numeric", month: "short" })} at ${time}`;
};
async function agentConflictMessage(agentId: string, iso: string, leadId: string): Promise<string | null> {
  const picked = new Date(iso);
  const day = toYMD(picked);
  const { rows } = await apiListFollowupsPage(1, 100, { assignedToId: [agentId], status: ["UPCOMING"], dateFrom: day, dateTo: day });
  const others = rows.filter(r => r.lead_id !== leadId);
  const t = picked.getTime();
  const clash = others.find(r => Math.abs(new Date(r.scheduled_at).getTime() - t) < CLASH_MS);
  if (!clash) return null;
  const times = others.map(r => new Date(r.scheduled_at).getTime());
  const dayEnd = new Date(`${day}T23:59:59`).getTime();
  let suggested: string | null = null;
  for (let c = t; c <= dayEnd; c += CLASH_MS) {
    if (!times.some(x => Math.abs(x - c) < CLASH_MS)) { suggested = new Date(c).toISOString(); break; }
  }
  const base = `You already have "${clash.lead_name}" scheduled ${whenText(clash.scheduled_at)}.`;
  return suggested ? `${base} Try ${whenText(suggested)} instead.` : `${base} Nothing's free the rest of today — try tomorrow.`;
}
const isOutsideWorkingHours = (h: number) => h < 9 || h >= 21;

/** The feedback form itself — rendered only by CallFeedbackHost. */
export default function CallFeedbackSheet({ user }: { user: SessionUser }) {
  const { attempt, held } = useSyncExternalStore(subscribe, getState);
  if (attempt) return <FeedbackForm key={attempt.id} attempt={attempt} user={user} />;
  if (held.length > 0) return <HeldList held={held} />;
  return null;
}

function FeedbackForm({ attempt, user }: { attempt: ApiCallAttemptRow; user: SessionUser }) {
  const insets = useSafeAreaInsets();
  // Full-screen Modal doesn't resize for the keyboard: pad the page by its
  // height so the note and the pinned Save & Continue stay above it.
  const kb = useKeyboardHeight();
  const statusScroll = useRef<ScrollViewInstance | null>(null);
  // Steps already saved in this attempt (status / note). If the last step
  // fails, Save & Continue again skips them unless they were changed.
  const savedSteps = useRef<{ status?: string; note?: string }>({});
  const admin = isAdmin(user);
  const isWhatsApp = attempt.channel === "WHATSAPP";

  // Laid out like the login page: the animated TASKEZY logo in the middle,
  // and the "Did the call connect?" card fades in under it.
  const formFade = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const t = setTimeout(() => {
      Animated.timing(formFade, { toValue: 1, duration: 300, useNativeDriver: true }).start();
    }, INTRO_MS);
    return () => clearTimeout(t);
  }, [formFade]);

  // ---- The lead: the copy saved before the call, refreshed in the background ----
  const [lead, setLead] = useState<LeadWithSub | null>(() => readCallLead(attempt.lead_id));
  const [leadLoadFailed, setLeadLoadFailed] = useState<false | "moved" | "error">(false);
  useEffect(() => {
    let cancelled = false;
    let loaded = false;
    let moved = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const RETRY_DELAYS_MS = [1500, 4000, 8000];
    const saved = readCallLead(attempt.lead_id);
    const report = (n: number, err: unknown) => apiReportCallLeadLoadError(attempt.id, {
      stage: "load-lead",
      attempt: n,
      status: err instanceof ApiRequestError ? err.status : undefined,
      message: err instanceof Error ? `${err.name}: ${err.message}`.slice(0, 300) : String(err).slice(0, 300),
      usedSavedCopy: !!saved
    });
    const load = (n: number) => {
      if (cancelled || loaded || moved) return;
      clearTimeout(timer);
      apiGetLead(attempt.lead_id)
        .then(row => { if (cancelled) return; loaded = true; setLead(row); setLeadLoadFailed(false); })
        .catch(err => {
          if (cancelled) return;
          if (err instanceof ApiRequestError && err.status === 404) {
            moved = true;
            setLead(null);
            setLeadLoadFailed("moved");
            return;
          }
          if (n === 0 || n >= RETRY_DELAYS_MS.length) report(n, err);
          if (n < RETRY_DELAYS_MS.length) { timer = setTimeout(() => load(n + 1), RETRY_DELAYS_MS[n]); return; }
          if (!saved) setLeadLoadFailed("error");
        });
    };
    load(0);
    const sub = AppState.addEventListener("change", s => { if (s === "active" && !loaded && !moved) load(RETRY_DELAYS_MS.length); });
    return () => { cancelled = true; clearTimeout(timer); sub.remove(); };
  }, [attempt.id, attempt.lead_id]);

  // While open, ask the server once a minute whether it's still open there
  // (an admin/manager may have closed it, or it was finished on the website).
  useEffect(() => {
    const timer = setInterval(() => {
      apiGetPendingCallAttempt()
        .then(current => { if (!current || current.id !== attempt.id) setAttempt(current); })
        .catch(() => { /* offline — keep the form */ });
    }, 60_000);
    return () => clearInterval(timer);
  }, [attempt.id]);

  const isDataCallingLead = lead?.source === "Bulk Upload";
  const leadStatus = lead ? statusOf(lead.status_code) : null;
  const leadCall = lead ? normalizeCallResult(lead.call_status, lead.call_sub_status) : { callStatus: "" as const, sub: null };

  // Regular leads: the current status, then what the transition rules allow.
  const statusOptions = lead && !isDataCallingLead && leadStatus
    ? [{ status: leadStatus, disabled: false, hint: undefined as string | undefined },
      ...statusChoices(lead, admin).filter(c => admin || !(lead.reached_followup_or_site_visit && NO_GOING_BACK.includes(c.status)))]
    : [];

  const [hadSiteVisit, setHadSiteVisit] = useState(false);
  useEffect(() => {
    setHadSiteVisit(false);
    if (!lead?.id || isDataCallingLead) return;
    let cancelled = false;
    apiGetSiteVisitHistory(lead.id).then(r => { if (!cancelled) setHadSiteVisit(r.hadSiteVisit); }).catch(() => {});
    return () => { cancelled = true; };
  }, [lead?.id, isDataCallingLead]);

  // Step 1: did it happen?  Step 2: the status.
  const [step, setStep] = useState<"ask" | "reason" | "status">("ask");
  const [happened, setHappened] = useState(true);
  const [reason, setReason] = useState("");
  const [reasonText, setReasonText] = useState("");
  const [status, setStatus] = useState<LeadStatus>("New Lead");
  const [callStatus, setCallStatus] = useState<CallStatus | "">("");
  const [callSubStatus, setCallSubStatus] = useState<string | null>(null);
  const [picked, setPicked] = useState<PickedTime | null>(null);
  const [rescheduleReason, setRescheduleReason] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  // Pre-select the lead's current status / call status once it's known.
  useEffect(() => {
    if (!lead) return;
    setStatus(statusOf(lead.status_code));
    const c = normalizeCallResult(lead.call_status, lead.call_sub_status);
    setCallStatus(c.callStatus);
    setCallSubStatus(c.sub);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lead?.id]);

  const notHappenedReason = () => (isWhatsApp ? reasonText.trim() : reason === "Other" ? reasonText.trim() : reason);
  const answerYes = () => { setHappened(true); setError(""); setStep("status"); };
  const answerNo = () => { setHappened(false); setError(""); setStep("reason"); };
  const confirmReason = () => {
    if (!notHappenedReason()) {
      setError(isWhatsApp || reason === "Other" ? "Please add a reason before continuing." : "Please pick a reason.");
      return;
    }
    setError("");
    setStep("status");
  };

  const statusChanged = !!lead && !isDataCallingLead && status !== leadStatus;
  const callSubStatusOptions = subStatusOptionsFor(callStatus);
  const nextCallSubStatus = callSubStatus && callSubStatusOptions.includes(callSubStatus) ? callSubStatus : null;
  const callStatusChanged = !!lead && isDataCallingLead && callStatus !== "" &&
    (callStatus !== leadCall.callStatus || nextCallSubStatus !== leadCall.sub);
  // Never after a WhatsApp message. Regular leads: whenever the status IS one of these.
  const nextCallApplicable = !isWhatsApp && !isDataCallingLead && NEEDS_NEXT_CALL.includes(status);
  // Data Calling: optional, not for Connected + Unqualified.
  const nextCallOptional = !isWhatsApp && isDataCallingLead && callStatus !== "" && !(callStatus === "Connected" && nextCallSubStatus === "Unqualified");
  const isSiteVisitReschedule = !isDataCallingLead && status === "Site Visit Scheduled" && hadSiteVisit;
  const somethingChanged = statusChanged || callStatusChanged;

  const finish = async () => {
    if (submitting) return;
    let scheduledAt: Date | null = null;
    if (nextCallApplicable || (nextCallOptional && picked)) {
      if (!picked) return setError("Pick the date and time of the next call.");
      scheduledAt = new Date(picked.date.getFullYear(), picked.date.getMonth(), picked.date.getDate(), picked.hour, picked.minute);
      if (isNaN(scheduledAt.getTime()) || scheduledAt.getTime() < Date.now()) return setError("The next call must be in the future.");
    }
    if (isSiteVisitReschedule && scheduledAt && !rescheduleReason.trim()) return setError("Please add the reason for rescheduling the site visit.");
    if (isDataCallingLead && callStatusChanged && callSubStatusOptions.length > 0 && !nextCallSubStatus) {
      return setError(`Please pick a sub-status for ${callStatus}.`);
    }
    if (isDataCallingLead && !note.trim()) return setError("Please add a note about the call.");
    if (!somethingChanged && !note.trim()) return setError("Status is unchanged — add a note about what happened.");

    setSubmitting(true);
    setError("");
    try {
      // 0. An agent can't be on two calls at once (refused before anything is saved).
      if (scheduledAt && lead?.assigned_agent_id) {
        const conflict = await agentConflictMessage(lead.assigned_agent_id, scheduledAt.toISOString(), lead.id).catch(() => null);
        if (conflict) { setError(conflict); return; }
      }
      // 1. The lead's status (or call status).
      if (lead && isDataCallingLead && callStatusChanged) {
        const sub = callSubStatusOptions.length > 0 ? nextCallSubStatus : null;
        const key = JSON.stringify(["dc", callStatus, sub, note.trim()]);
        if (savedSteps.current.status !== key) {
          // "What you saw": the call result as loaded (website CallFeedbackGate).
          await apiUpdateCallStatus(lead.id, callStatus as CallStatus, sub, note.trim(), { callStatus: lead.call_status ?? null, callSubStatus: lead.call_sub_status ?? null });
          savedSteps.current.status = key;
        }
      } else if (lead && statusChanged) {
        const key = JSON.stringify(["lead", status]);
        if (savedSteps.current.status !== key) {
          await apiUpdateLeadStatusFromFeedback(lead.id, STATUS_TO_CODE[status], isWhatsApp, shownStatusCode(lead.status_code));
          savedSteps.current.status = key;
        }
      }
      // 1b. Regular leads: the note also becomes the lead's Notes.
      if (lead && !isDataCallingLead && note.trim() && savedSteps.current.note !== note.trim()) {
        await apiUpdateLeadNote(lead.id, note.trim());
        savedSteps.current.note = note.trim();
      }
      // 2. Close the attempt (logged on the lead's timeline); the server books the next call.
      const outcome = isWhatsApp ? (happened ? "Sent" : "Not Sent") : happened ? "Connected" : "Not connected";
      const statusLine = isDataCallingLead
        ? callStatusChanged
          ? `Call status → ${callStatus}${nextCallSubStatus ? ` (${nextCallSubStatus})` : ""}`
          : `Call status kept: ${lead?.call_status ?? "—"}`
        : statusChanged ? `Status → ${status}` : `Status kept: ${leadStatus ?? "—"}`;
      const parts = [!happened ? `Reason: ${notHappenedReason()}` : "", statusLine, note.trim()].filter(Boolean);
      try {
        await apiSubmitCallFeedback(attempt.id, {
          outcome,
          notes: parts.join(". ") || (isWhatsApp ? "Message sent via WhatsApp." : "Call completed."),
          scheduledAt: scheduledAt?.toISOString(),
          rescheduleReason: isSiteVisitReschedule && scheduledAt ? rescheduleReason.trim() : undefined
        });
      } catch (err) {
        // Already closed (e.g. force-closed by an admin): nothing left to save, let the agent out.
        if (!(err instanceof ApiRequestError && (err.status === 404 || /already submitted/i.test(err.message)))) throw err;
      }
      setAttempt(null);
      doneHandler?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save. Please try again.");
      // Someone else changed this lead meanwhile: show it as it is now. The
      // form only resets for another lead, so the choices and note are kept.
      if (isLeadChangedError(err) && lead) {
        apiGetLead(lead.id).then(row => setLead(row as LeadWithSub)).catch(() => { /* the message still says what changed */ });
      }
    } finally {
      setSubmitting(false);
    }
  };

  const title = step === "status"
    ? isDataCallingLead ? "Update the call status" : "Update the lead's status"
    : isWhatsApp ? "Did you send the WhatsApp message?" : "Did the call connect?";
  const subtitle = lead
    ? step === "status"
      ? `${lead.name} · now: ${isDataCallingLead ? lead.call_status ?? "Not called yet" : leadStatus}`
      : `${lead.name} · ${displayPhone(lead.phone, user)}`
    : "";

  return (
    // Can't be closed: no close button, no backdrop, back button does nothing.
    <Modal visible transparent={false} animationType="slide" onRequestClose={() => {}} statusBarTranslucent navigationBarTranslucent>
      {step === "ask" ? (
        <ScrollView style={styles.askPage} contentContainerStyle={[styles.askWrap, { paddingTop: insets.top + 16, paddingBottom: insets.bottom + 16 }]}>
          <View style={styles.askLogo}><AnimatedLogo height={48} /></View>
          <Animated.View style={[styles.askCard, { opacity: formFade }]}>
            <View style={styles.askHead}>
              <View style={styles.askIcon}>
                {isWhatsApp ? <Image source={WHATSAPP_ICON} style={styles.waIconSmall} /> : <Phone size={22} color={colors.navy} />}
              </View>
              <View style={styles.flex}>
                <Text style={styles.askTitle}>{title}</Text>
                {!!subtitle && <Text style={styles.askSub} numberOfLines={1}>{subtitle}</Text>}
              </View>
            </View>
            {!!error && <Text style={styles.error}>{error}</Text>}
            <View style={styles.askStack}>
              <Pressable onPress={answerYes} style={[styles.askBtn, styles.yes]}><Text style={styles.askYesText}>Yes</Text></Pressable>
              <Pressable onPress={answerNo} style={[styles.askBtn, styles.askNo]}><Text style={styles.askNoText}>No</Text></Pressable>
            </View>
            <Text style={styles.askHint}>Fill this to keep working on your leads.</Text>
          </Animated.View>
        </ScrollView>
      ) : (
      <View style={[styles.page, { paddingTop: insets.top + 20, paddingBottom: kb ? kb + 12 : insets.bottom + 20 }]}>
        <View style={styles.head}>
          <View style={styles.iconCircle}>
            {isWhatsApp ? <Image source={WHATSAPP_ICON} style={styles.waIcon} /> : <Phone size={28} color={colors.navy} />}
          </View>
          <Text style={styles.title}>{title}</Text>
          {!!subtitle && <Text style={styles.sub} numberOfLines={1}>{subtitle}</Text>}
        </View>

        {!!error && <Text style={styles.error}>{error}</Text>}

        {step === "reason" && (
          <>
            <ScrollView style={styles.flex} contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
              {!isWhatsApp && (
                <View style={styles.chips}>
                  {CALL_NOT_CONNECTED_REASONS.map(r => (
                    <Pressable key={r} onPress={() => { setReason(r); setError(""); }} style={[styles.chip, reason === r && styles.chipOn]}>
                      <Text style={[styles.chipText, reason === r && styles.chipTextOn]}>{r}</Text>
                    </Pressable>
                  ))}
                </View>
              )}
              {(isWhatsApp || reason === "Other") && (
                <View style={styles.field}>
                  <Text style={styles.label}>Why not?</Text>
                  <TextInput value={reasonText} onChangeText={setReasonText} multiline maxLength={500} autoFocus placeholder="What happened?"
                    placeholderTextColor={colors.textFaint} style={[styles.input, styles.tall]} textAlignVertical="top" />
                </View>
              )}
            </ScrollView>
            <View style={styles.row2}>
              <Pressable onPress={() => { setStep("ask"); setError(""); }} style={styles.secondary}><Text style={styles.secondaryText}>Back</Text></Pressable>
              <Pressable onPress={confirmReason} style={styles.primary}><Text style={styles.primaryText}>Next</Text></Pressable>
            </View>
          </>
        )}

        {step === "status" && (
          <>
            <ScrollView ref={statusScroll} style={styles.flex} contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
              {!!leadLoadFailed && (
                <Text style={styles.warnBox}>
                  {leadLoadFailed === "moved"
                    ? "This lead has been given to another agent since your call, so you can't change its status. Add a note about your call and press Save & Continue."
                    : "Could not load this lead's details. You can still add a note below and continue — status/scheduling can be updated later from the lead itself."}
                </Text>
              )}
              {!lead && !leadLoadFailed && <ActivityIndicator style={styles.loader} />}

              {isDataCallingLead && (
                <View style={styles.field}>
                  <Text style={styles.label}>Call status</Text>
                  <View style={styles.chips}>
                    {CALL_STATUS_OPTIONS.map(s => (
                      <Pressable key={s} onPress={() => { setCallStatus(s); setCallSubStatus(null); setError(""); }} style={[styles.chip, callStatus === s && styles.chipOn]}>
                        <Text style={[styles.chipText, callStatus === s && styles.chipTextOn]}>{s}</Text>
                      </Pressable>
                    ))}
                  </View>
                </View>
              )}
              {isDataCallingLead && callSubStatusOptions.length > 0 && (
                <View style={styles.field}>
                  <Text style={styles.label}>Sub-status (required)</Text>
                  <View style={styles.chips}>
                    {callSubStatusOptions.map(o => (
                      <Pressable key={o} onPress={() => { setCallSubStatus(o); setError(""); }} style={[styles.chip, callSubStatus === o && styles.chipOn]}>
                        <Text style={[styles.chipText, callSubStatus === o && styles.chipTextOn]}>{o}</Text>
                      </Pressable>
                    ))}
                  </View>
                </View>
              )}

              {!isDataCallingLead && lead && (
                <View style={styles.field}>
                  <Text style={styles.label}>Lead status</Text>
                  {statusOptions.map(c => {
                    const on = status === c.status;
                    return (
                      <Pressable key={c.status} disabled={c.disabled} onPress={() => { setStatus(c.status); setError(""); }} style={[styles.opt, on && styles.optOn, c.disabled && styles.optDisabled]}>
                        <View style={styles.optTop}>
                          <StatusChip label={c.status} />
                          {on && <Check size={16} color={colors.navy} strokeWidth={2.6} />}
                        </View>
                        {!!c.hint && <Text style={styles.optHint}>{c.hint}</Text>}
                      </Pressable>
                    );
                  })}
                </View>
              )}

              {(nextCallApplicable || nextCallOptional) && (
                <View style={styles.field}>
                  <Text style={styles.label}>Next call{nextCallOptional ? " (optional)" : ""}</Text>
                  <SchedulePicker agentId={lead?.assigned_agent_id ?? null} leadId={attempt.lead_id} value={picked} onChange={v => { setPicked(v); setError(""); }} />
                  {!!picked && isOutsideWorkingHours(picked.hour) && <Text style={styles.warn}>You are scheduling this call outside working hours (9:00 AM – 9:00 PM).</Text>}
                </View>
              )}
              {isSiteVisitReschedule && nextCallApplicable && (
                <View style={styles.field}>
                  <Text style={styles.label}>Reschedule reason</Text>
                  <TextInput value={rescheduleReason} onChangeText={setRescheduleReason} maxLength={500} placeholder="e.g. Out of station" placeholderTextColor={colors.textFaint} style={styles.input} />
                </View>
              )}

              <View style={styles.field}>
                <Text style={styles.label}>Note {isDataCallingLead || !somethingChanged ? "(required)" : "(optional)"}</Text>
                <TextInput value={note} onChangeText={setNote} multiline maxLength={1000} placeholder="What happened?"
                  // The note is last: once the keyboard is up, scroll it into view.
                  onFocus={() => setTimeout(() => statusScroll.current?.scrollToEnd({ animated: true }), 350)}
                  placeholderTextColor={colors.textFaint} style={[styles.input, styles.tall]} textAlignVertical="top" />
              </View>
            </ScrollView>
            <View style={styles.row2}>
              <Pressable disabled={submitting} onPress={() => { setStep(happened ? "ask" : "reason"); setError(""); }} style={[styles.secondary, submitting && styles.disabled]}>
                <Text style={styles.secondaryText}>Back</Text>
              </Pressable>
              <Pressable disabled={submitting} onPress={finish} style={[styles.primary, submitting && styles.disabled]}>
                <Text style={styles.primaryText}>{submitting ? "Saving..." : "Save & Continue"}</Text>
              </Pressable>
            </View>
          </>
        )}
      </View>
      )}
    </Modal>
  );
}

// "Call feedback pending" — feedback held on leads; can't be closed until each is filled.
function HeldList({ held }: { held: HeldCallFeedback[] }) {
  const insets = useSafeAreaInsets();
  const [openingId, setOpeningId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const fill = async (id: string) => {
    if (openingId) return;
    setOpeningId(id);
    setError("");
    try {
      const resumed = await apiResumeCallAttempt(id);
      if (resumed.status === "PENDING_FEEDBACK") setAttempt(resumed);
      refreshHeld();
    } catch {
      setError("Couldn't open the feedback. Please try again.");
    } finally {
      setOpeningId(null);
    }
  };
  return (
    <Modal visible transparent={false} animationType="slide" onRequestClose={() => {}} statusBarTranslucent navigationBarTranslucent>
      <View style={[styles.page, { paddingTop: insets.top + 56, paddingBottom: insets.bottom + 20 }]}>
        <View style={styles.head}>
          <View style={styles.iconCircle}><Phone size={28} color={colors.navy} /></View>
          <Text style={styles.title}>Call feedback pending</Text>
          <Text style={styles.sub} numberOfLines={1}>{held.length === 1 ? held[0].lead_name ?? "A lead" : `${held.length} leads`}</Text>
        </View>
        <Text style={styles.redBox}>Feedback is pending. Fill it to continue working on your leads.</Text>
        {!!error && <Text style={styles.error}>{error}</Text>}
        <ScrollView style={styles.flex} contentContainerStyle={styles.body}>
          {held.map(h => (
            <View key={h.id} style={styles.heldRow}>
              <View style={styles.flex}>
                <Text style={styles.heldName} numberOfLines={1}>{h.lead_name ?? "Lead"}</Text>
                <Text style={styles.heldMeta}>
                  {h.channel === "WHATSAPP" ? "WhatsApp" : "Call"} · {new Date(h.created_at).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "numeric", minute: "2-digit" })}
                </Text>
              </View>
              <Pressable onPress={() => fill(h.id)} disabled={!!openingId} style={[styles.fillBtn, !!openingId && styles.disabled]}>
                <Text style={styles.primaryText}>{openingId === h.id ? "Opening…" : "Fill now"}</Text>
              </Pressable>
            </View>
          ))}
        </ScrollView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  // "Did the call connect?" — same look as the login page (logo + card).
  askPage: { flex: 1, backgroundColor: colors.page },
  askWrap: { flexGrow: 1, justifyContent: "center", paddingHorizontal: 16 },
  askLogo: { alignSelf: "center", marginBottom: 28 },
  askCard: { backgroundColor: colors.white, borderWidth: 1, borderColor: "#D1D5DB", borderRadius: 8, padding: 20, gap: 16 },
  askHead: { flexDirection: "row", alignItems: "center", gap: 12 },
  askIcon: { width: 44, height: 44, borderRadius: 22, backgroundColor: colors.tint, alignItems: "center", justifyContent: "center" },
  waIconSmall: { width: 24, height: 24 },
  askTitle: { fontSize: 20, fontWeight: "700", color: "#111827" },
  askSub: { fontSize: 13, color: "#6B7280", marginTop: 2 },
  askStack: { gap: 10 },
  askBtn: { height: 46, borderRadius: 6.5, alignItems: "center", justifyContent: "center" },
  askNo: { borderWidth: 1, borderColor: "#D1D5DB", backgroundColor: colors.white },
  askYesText: { color: colors.white, fontSize: 15, fontWeight: "600" },
  askNoText: { color: "#111827", fontSize: 15, fontWeight: "600" },
  askHint: { fontSize: 12.5, color: "#6B7280", textAlign: "center" },
  flex: { flex: 1 },
  page: { flex: 1, backgroundColor: colors.white, paddingHorizontal: 24, gap: 20 },
  head: { gap: 6 },
  iconCircle: { width: 64, height: 64, borderRadius: 32, backgroundColor: colors.tint, alignItems: "center", justifyContent: "center", marginBottom: 18 },
  waIcon: { width: 30, height: 30 },
  title: { fontSize: 24, fontWeight: "800", color: colors.text, letterSpacing: -0.4 },
  sub: { fontSize: 14, color: colors.textSoft },
  stack: { gap: 12 },
  bigBtn: { height: 54, borderRadius: 13, alignItems: "center", justifyContent: "center" },
  yes: { backgroundColor: "#15803D" },
  yesText: { color: colors.white, fontSize: 16, fontWeight: "700" },
  no: { borderWidth: 1, borderColor: colors.border },
  noText: { color: colors.text, fontSize: 16, fontWeight: "700" },
  footHint: { fontSize: 12.5, lineHeight: 18, color: colors.textSoft, textAlign: "center" },
  body: { gap: 16, paddingBottom: 8 },
  field: { gap: 8 },
  label: { fontSize: 12, fontWeight: "700", color: colors.textSoft, letterSpacing: 0.3 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: { height: 38, paddingHorizontal: 14, borderRadius: 19, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.white, justifyContent: "center" },
  chipOn: { backgroundColor: colors.navy, borderColor: colors.navy },
  chipText: { fontSize: 13.5, fontWeight: "600", color: colors.textMid },
  chipTextOn: { color: colors.white },
  opt: { borderWidth: 1, borderColor: colors.border, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 11 },
  optOn: { borderColor: colors.navy, backgroundColor: colors.tint },
  optDisabled: { opacity: 0.5 },
  optTop: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  optHint: { fontSize: 11.5, color: colors.textSoft, marginTop: 6 },
  input: { borderWidth: 1, borderColor: colors.border, borderRadius: 11, paddingHorizontal: 12, minHeight: 46, fontSize: 14, color: colors.text },
  tall: { height: 96, paddingTop: 12 },
  warn: { fontSize: 12, fontWeight: "600", color: "#B45309" },
  warnBox: { fontSize: 12.5, lineHeight: 18, color: colors.amberText, backgroundColor: colors.amberBg, borderWidth: 1, borderColor: colors.amberBorder, borderRadius: 10, padding: 10 },
  redBox: { fontSize: 12.5, lineHeight: 18, fontWeight: "600", color: "#B91C1C", backgroundColor: "#FEF2F2", borderWidth: 1, borderColor: "#FECACA", borderRadius: 10, padding: 10 },
  error: { fontSize: 13, fontWeight: "600", color: colors.error },
  loader: { paddingVertical: 12 },
  row2: { flexDirection: "row", gap: 10 },
  secondary: { flex: 1, height: 50, borderRadius: 12, borderWidth: 1, borderColor: colors.border, alignItems: "center", justifyContent: "center" },
  secondaryText: { fontSize: 15, fontWeight: "600", color: colors.text },
  primary: { flex: 2, height: 50, borderRadius: 12, backgroundColor: colors.primary, alignItems: "center", justifyContent: "center" },
  primaryText: { fontSize: 15, fontWeight: "600", color: colors.white },
  disabled: { opacity: 0.6 },
  heldRow: { flexDirection: "row", alignItems: "center", gap: 12, borderWidth: 1, borderColor: colors.border, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10 },
  heldName: { fontSize: 14, fontWeight: "600", color: colors.text },
  heldMeta: { fontSize: 11.5, color: colors.textFaint, marginTop: 2 },
  fillBtn: { height: 40, paddingHorizontal: 14, borderRadius: 10, backgroundColor: colors.primary, alignItems: "center", justifyContent: "center" }
});
