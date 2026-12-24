import React, { useState, useEffect, useMemo, useRef } from "react";
import { createPortal } from "react-dom";
import { X, Phone, Mail, ArrowRight, Copy, Check, ChevronDown } from "lucide-react";
import { useApp, Lead, LeadStatus, mapApiLeadToFrontendLead } from "@/context/AppContext";
import { canReassignAnyLead, isViewOnly } from "@/lib/viewOnlyAccess";
import { useDialog } from "@/components/ui/DialogProvider";
import { SearchableSelect } from "@/components/ui/SearchableDropdown";
import { apiGetLead, apiSetLeadProperty, isLeadChangedError } from "@/lib/apiClient";
import { isSuperAdminUser } from "@/lib/superAdmin";
import { deriveActivityTimeline, nextStatusOptions, statusBadgeClasses, withDeadLeadGate } from "@/lib/leadStatusMapping";
import { canChangeLeadStatus, canReassignThisLead, isLeadAssignableUser, STATUS_LOCKED_HINT } from "@/lib/leadAssignment";
import { maskPhone, maskEmail } from "@/lib/maskPII";
import { canTriggerLeadCall, triggerLeadCall, triggerLeadWhatsApp } from "@/lib/callTrigger";
import { WhatsAppIcon, PlatformLabel } from "@/components/icons/ContactIcons";
import { callSubStatusOf, ncLabel } from "@/lib/callSubStatus";
import { CALL_SCHEDULE_STATUSES, useLeadStatusScheduler } from "@/lib/leadScheduler";
import LeadScheduleModal from "./LeadScheduleModal";
import NextCallDropdown from "./NextCallDropdown";
import MissedCountBadge from "@/components/crm/MissedCountBadge";
import { formatFollowupDate, formatFollowupTime, nextCallFor } from "@/lib/followups";
import { useDataCallingProperties } from "@/lib/useDataCallingProperties";
import { useFullLeadHistory } from "@/lib/useFullLeadHistory";

interface LeadDetailDrawerProps {
  lead: Lead | null;
  isOpen: boolean;
  onClose: () => void;
  /** `seenStatus`: the status the drawer showed; the server refuses if someone changed it meanwhile. */
  onUpdateStatus: (leadId: string, status: LeadStatus, seenStatus?: LeadStatus) => void | Promise<void>;
  /** Called after a reassignment has been saved, so the caller can refresh its list. */
  onReassigned?: (leadId: string) => void;
  /** Called after the lead's note is saved, so the caller can update its list. */
  onNoteSaved?: (leadId: string, note: string, updated: Lead | null) => void;
  /** Called after the lead's property is saved, so the caller can update its list. */
  onPropertySaved?: (leadId: string, updated: Lead | null) => void;
}

export default function LeadDetailDrawer({
  lead,
  isOpen,
  onClose,
  onUpdateStatus,
  onReassigned,
  onNoteSaved,
  onPropertySaved
}: LeadDetailDrawerProps) {
  const { users, properties, currentUser, activeRole, reassignLead, updateLeadNote, recordCallEnded, recordWhatsAppOpened } = useApp();
  const { toast, confirm, prompt: promptDialog } = useDialog();
  // Marketing / HR see what an admin sees here; the edit controls stay off
  // (Marketing can still reassign).
  const viewOnly = isViewOnly(currentUser);
  const asAdmin = activeRole === "ADMIN" || viewOnly;
  const callAllowed = canTriggerLeadCall(asAdmin, currentUser?.email);
  const [localStatus, setLocalStatus] = useState<LeadStatus>("New Lead");
  // A Data Calling lead not yet qualified uses Data Calling's own property
  // list (never linked to agents); every other lead uses the main one.
  const isDataCallingLead = lead?.source === "Bulk Upload";
  // A Data Calling lead's property: Admins and the Super Admin only. A main
  // property: same gate as the Leads table's own inline Property editor
  // (LeadDashboard.tsx's canAssignProperty) — Super Admin + any manager.
  const canEditProperty = isDataCallingLead
    ? activeRole === "ADMIN"
    : isSuperAdminUser(currentUser?.email) || currentUser?.role_type === "Manager";
  const dataCallingProperties = useDataCallingProperties(isOpen && isDataCallingLead && canEditProperty);
  const propertyOptions = isDataCallingLead ? dataCallingProperties : properties;
  // The lead as it is now: the page's copy, or a newer one this drawer saved or
  // reloaded after "someone else changed it" (pages don't always refresh their copy).
  const [latest, setLatest] = useState<Lead | null>(null);
  const current = latest && latest.id === lead?.id ? latest : lead;
  const shownProperty = isDataCallingLead ? current?.dataCallingProperty || current?.property : current?.property;
  const [savingProperty, setSavingProperty] = useState(false);
  // RNR/Call Back/Followup/Site Visit Scheduled are gated behind a blocking
  // popup (LeadScheduleModal below) that collects the next-call date/time +
  // a note before the status actually changes — every other status still
  // commits immediately. setLocalStatus runs as part of `commit` so it only
  // reflects reality once the change is real (not optimistically before a
  // popup the agent might still cancel). Called unconditionally (before the
  // `if (!isOpen || !lead) return null` guard below) since it's a hook.
  // Another lead may be open by the time the server answers: only the lead
  // still shown takes the new status.
  const shownLeadId = useRef(lead?.id);
  shownLeadId.current = lead?.id;
  const scheduler = useLeadStatusScheduler(async (id, status, seenStatus) => {
    try {
      await onUpdateStatus(id, status, seenStatus);
    } catch (err) {
      if (isLeadChangedError(err)) await showLatest(id);
      throw err;
    }
    if (shownLeadId.current === id) setLocalStatus(status);
  });
  const [reassigning, setReassigning] = useState(false);
  // The lead's current note: what's saved, and the text being edited.
  const [savedNote, setSavedNote] = useState("");
  const [noteDraft, setNoteDraft] = useState("");
  const [savingNote, setSavingNote] = useState(false);
  // Someone else changed this lead meanwhile: show it as it is now. A typed,
  // unsaved note is kept; an untouched note box shows the new note.
  const showLatest = async (leadId: string): Promise<Lead | null> => {
    const row = await apiGetLead(leadId).catch(() => null);
    if (!row || shownLeadId.current !== leadId) return null;
    const fresh = mapApiLeadToFrontendLead(row);
    setLatest(fresh);
    setLocalStatus(fresh.status);
    if (noteDraft === savedNote) setNoteDraft(fresh.notes ?? "");
    setSavedNote(fresh.notes ?? "");
    return fresh;
  };
  const [copiedField, setCopiedField] = useState<string | null>(null);
  // "Notes ▾" next to the status — the note editor opens under the status row.
  const [notesOpen, setNotesOpen] = useState(false);
  // "Campaign ▾" — opens the lead's ad details (Meta Page, Form ID, Campaign).
  const [campaignOpen, setCampaignOpen] = useState(false);
  useEffect(() => { setNotesOpen(false); setCampaignOpen(false); }, [lead?.id]);
  const history = useFullLeadHistory(lead, isOpen); // null while loading
  // Any click outside the Campaign button/panel closes it.
  const campaignRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!campaignOpen) return;
    const onDown = (e: PointerEvent) => {
      if (campaignRef.current && !campaignRef.current.contains(e.target as Node)) setCampaignOpen(false);
    };
    document.addEventListener("pointerdown", onDown, true);
    return () => document.removeEventListener("pointerdown", onDown, true);
  }, [campaignOpen]);

  // Who this lead can be handed to: an ADMIN or Marketing — any active sales user; a
  // Manager — herself or her direct reports; agents can't reassign at all.
  // Mirrors leads.service.ts (which is what actually enforces it — this list
  // just keeps the picker from offering choices that would come back 403).
  const reassignTargets = useMemo(() => {
    if (!currentUser) return [];
    const others = users.filter(u => u.name !== current?.assignedAgent && isLeadAssignableUser(u));
    if (activeRole === "ADMIN" || canReassignAnyLead(currentUser)) return others;
    if (currentUser.role_type === "Manager") {
      // Herself, her direct reports and every other manager (same as the
      // server), minus the lead's current owner — so a one-person team still
      // offers the manager.
      return others.filter(u => u.id === currentUser.id || u.managerId === currentUser.id || u.role_type === "Manager");
    }
    // Agents can't reassign leads (admins and managers only).
    return [];
  }, [users, currentUser, activeRole, current?.assignedAgent]);

  useEffect(() => {
    if (lead) {
      setLatest(null);
      setLocalStatus(lead.status);
      setCopiedField(null);
      setSavedNote(lead.notes ?? "");
      setNoteDraft(lead.notes ?? "");
    }
  }, [lead]);

  if (!isOpen || !lead) return null;

  const handleCall = () => {
    triggerLeadCall(lead, {
      isAdmin: asAdmin,
      userEmail: currentUser?.email,
      toast,
      onCallEnded: (leadId, startedAt, durationSeconds) => {
        recordCallEnded(leadId, startedAt, durationSeconds).catch((err) =>
          console.warn("Could not record call feedback gate:", err)
        );
      }
    });
  };

  const handleWhatsApp = () => {
    triggerLeadWhatsApp(lead, {
      isAdmin: asAdmin,
      senderName: currentUser?.name,
      onReturn: (leadId) => {
        recordWhatsAppOpened(leadId).catch((err) => console.warn("Could not record WhatsApp feedback gate:", err));
      }
    });
  };

  // Only statuses the transition matrix allows from the lead's current one
  // are offered — "Optional" ones need a one-tap confirm first (see
  // leadStatusMapping.ts). The backend re-enforces this independently
  // (leadStatusTransitions.ts), so a stale option here can't actually
  // commit anything it shouldn't — this is purely about not showing a
  // choice that would just come back as a 400.
  const statusChoices = nextStatusOptions(localStatus, activeRole === "ADMIN");
  const statusOptionsList = withDeadLeadGate([localStatus, ...statusChoices.map(c => c.status)], lead, activeRole === "ADMIN");

  const handleSelectStatus = async (nextStatus: LeadStatus) => {
    const choice = statusChoices.find(c => c.status === nextStatus);
    if (choice?.needsConfirm) {
      const ok = await confirm({
        title: `Move to "${nextStatus}"?`,
        message: `This isn't a typical next step from "${localStatus}" — confirm you want to do this anyway.`,
        confirmLabel: "Yes, move it"
      });
      if (!ok) return;
    }
    scheduler.requestChange({ ...lead, status: localStatus }, nextStatus);
  };

  const handleSaveNote = async () => {
    const note = noteDraft.trim();
    if (!note || note === savedNote || savingNote) return;
    setSavingNote(true);
    try {
      let seenNote = savedNote;
      for (;;) {
        try {
          const updated = await updateLeadNote(lead.id, note, seenNote);
          setSavedNote(note);
          setNoteDraft(note);
          onNoteSaved?.(lead.id, note, updated);
          setNotesOpen(false);
          toast("Note saved.", "success");
          return;
        } catch (err) {
          if (!isLeadChangedError(err)) throw err;
          // Someone else saved a note meanwhile: the typed text stays in the
          // box; show theirs and let this person decide.
          const fresh = await showLatest(lead.id);
          if (!fresh) throw err;
          const theirs = fresh.notes ?? "";
          const saveMine = await confirm({
            title: "Someone else changed this note",
            message: `${err.message}\n\nTheir note:\n${theirs || "(no note)"}`,
            confirmLabel: "Save mine anyway",
            cancelLabel: "Not now"
          });
          if (!saveMine) return;
          seenNote = theirs;
        }
      }
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not save the note. Please try again.", "error");
    } finally {
      setSavingNote(false);
    }
  };

  // "Reassigned To" dropdown: picking a teammate asks for the required
  // handover note, then reassigns (the server enforces who may go to whom).
  const handleReassign = async (target: string) => {
    if (!target || reassigning) return;
    const note = await promptDialog({
      title: `Reassign to ${target}`,
      message: lead.name,
      label: "Note for the new agent",
      placeholder: "e.g. Prefers WhatsApp, site visit pending",
      confirmLabel: "Reassign",
      multiline: true,
      validate: (v) => (!v ? "Please write a note." : v.length > 2000 ? "Notes are limited to 2,000 characters." : null)
    });
    if (!note) return;
    setReassigning(true);
    try {
      await reassignLead(current ?? lead, target, note);
      toast(`Lead reassigned to ${target}.`, "success");
      onReassigned?.(lead.id);
      onClose();
    } catch (err) {
      if (isLeadChangedError(err)) await showLatest(lead.id);
      toast(err instanceof Error ? err.message : "Could not reassign this lead. Please try again.", "error");
    } finally {
      setReassigning(false);
    }
  };

  // Same endpoint and NO_PROPERTY-sentinel convention as the Leads table's
  // own inline Property dropdown (LeadDashboard.tsx's handlePropertyChange)
  // — this just gives the drawer the same control, editable from both
  // places now, not just the table.
  const NO_PROPERTY = "Not set";
  const handlePropertyChange = async (name: string) => {
    if (savingProperty || name === (shownProperty || NO_PROPERTY)) return;
    const propertyId = name === NO_PROPERTY ? null : propertyOptions.find(p => p.name === name)?.id ?? null;
    // What this person saw. The two property ids come in the same row, so a
    // missing Data Calling id means "none" only when the main one came too.
    const now = current ?? lead;
    const seenPropertyId = isDataCallingLead
      ? now.dataCallingPropertyId ?? (now.propertyId === undefined ? undefined : null)
      : now.propertyId;
    setSavingProperty(true);
    try {
      const updated = mapApiLeadToFrontendLead(await apiSetLeadProperty(lead.id, propertyId, isDataCallingLead ? "DATA_CALLING" : "MAIN", seenPropertyId));
      if (shownLeadId.current === lead.id) setLatest(updated);
      onPropertySaved?.(lead.id, updated);
      toast(propertyId ? `Property set to ${name}.` : "Property removed.", "success");
    } catch (err) {
      if (isLeadChangedError(err)) await showLatest(lead.id);
      toast(err instanceof Error ? err.message : "Could not change the property. Please try again.", "error");
    } finally {
      setSavingProperty(false);
    }
  };

  // "21 Jun 2026, 08:21 pm" — real timestamp formatting for the activity
  // timeline, replacing the previous raw ISO string.
  const formatLogTimestamp = (iso: string): string => {
    const d = new Date(iso);
    if (isNaN(d.getTime())) return iso;
    return d.toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: true });
  };

  // Most recent log entry's timestamp — falls back to when the lead was
  // captured if it has no activity yet.
  const lastActivityTime = (l: Lead): string => {
    const sorted = [...(l.logs || [])].sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
    if (sorted.length > 0) return formatLogTimestamp(sorted[0].timestamp);
    return l.createdAtStr ? formatLogTimestamp(l.createdAtStr) : "—";
  };

  const copyToClipboard = (field: string, value: string) => {
    navigator.clipboard.writeText(value).then(() => {
      setCopiedField(field);
      setTimeout(() => setCopiedField(null), 1500);
    });
  };

  // Assigned To = who first had the lead; Reassigned To = who has it now
  // (only once it has moved). Admins/managers change it from that dropdown.
  const canReassign = canReassignThisLead(lead, currentUser, users) && reassignTargets.length > 0;
  const owner = current ?? lead;
  const reassignedToLabel = owner.previousAgent ? (owner.assignedAgent || "Unassigned") : "—";
  const nextCall = nextCallFor(lead);
  // Schedule Call ▾ — book the next call for a lead in one of these statuses.
  const canScheduleCall = CALL_SCHEDULE_STATUSES.includes(localStatus) && canChangeLeadStatus(lead, currentUser, users);

  // Assigned/Property/Reassigned/Captured grid, plus ad-footprint fields
  // (Campaign/Meta Page/Lead Form ID) only when the lead actually carries
  // them — no empty rows for manually-entered or non-Meta leads.
  const nextCallText: React.ReactNode = nextCall ? (
    <span
      className={nextCall.overdue ? "text-red-600" : nextCall.due ? "text-amber-600" : undefined}
      title={nextCall.overdue ? "This follow-up's time has passed and it isn't completed" : nextCall.due ? "This call is due now — it becomes overdue if not done within 10 minutes" : undefined}
    >
      {nextCall.overdue && <span className="text-[12.5px] font-bold uppercase tracking-wide mr-1">Overdue</span>}
      {nextCall.due && <span className="text-[12.5px] font-bold uppercase tracking-wide mr-1">Due now</span>}
      {formatFollowupDate(nextCall.at)}, {formatFollowupTime(nextCall.at)}
    </span>
  ) : "—";
  const metaFields: { label: string; labelExtra?: React.ReactNode; value: React.ReactNode; wrap?: boolean }[] = [
    {
      label: "Assigned To",
      value: (
        <span className="flex items-center gap-1">
          {/* eslint-disable-next-line @next/next/no-img-element */}<img src="/icons/agent-avatar.png" alt="" className="h-4 w-3.5 object-contain shrink-0" /> {owner.previousAgent || owner.assignedAgent || "Unassigned"}
        </span>
      )
    },
    {
      label: "Property",
      labelExtra: (
        <span
          className={`shrink-0 border rounded-lg px-1.5 py-0.5 text-[12.5px] font-semibold ${shownProperty ? "bg-emerald-50 text-emerald-700 border-emerald-200" : "bg-slate-50 text-slate-500 border-slate-200"}`}
          title={shownProperty ? "This lead has a property linked" : "No property linked yet"}
        >
          {shownProperty ? "Assigned" : "Unassigned"}
        </span>
      ),
      value: canEditProperty ? (
        <SearchableSelect
          variant="inline"
          value={shownProperty || NO_PROPERTY}
          onChange={handlePropertyChange}
          options={[NO_PROPERTY, ...propertyOptions.map(p => p.name)]}
          placeholder={savingProperty ? "Saving..." : undefined}
          searchPlaceholder="Search property..."
          panelWidth={220}
          disabled={savingProperty}
          className="max-w-full text-[12.5px] text-black"
        />
      ) : (
        <span title={shownProperty || undefined}>{shownProperty || "Not set"}</span>
      )
    },
    {
      label: "Reassigned To",
      value: canReassign ? (
        <SearchableSelect
          variant="inline"
          value=""
          onChange={handleReassign}
          options={reassignTargets.map(u => u.name)}
          placeholder={reassigning ? "Saving..." : reassignedToLabel === "—" ? "Select" : reassignedToLabel}
          searchPlaceholder="Search team members..."
          panelWidth={220}
          disabled={reassigning}
          className="max-w-full text-[12.5px] text-black"
        />
      ) : (
        <span className="flex items-center gap-1">
          {reassignedToLabel !== "—" && <>{/* eslint-disable-next-line @next/next/no-img-element */}<img src="/icons/agent-avatar.png" alt="" className="h-4 w-3.5 object-contain shrink-0" /></>} {reassignedToLabel}
        </span>
      )
    },
    { label: "Captured at", value: lead.createdAtStr ? formatLogTimestamp(lead.createdAtStr) : "—" },
    // Same date as the Leads table's Next Call Date column (lib/followups.ts).
    {
      label: "Next Call Date",
      // Shown in full — the date and time must never be cut off.
      wrap: true,
      value: nextCallText
    },
    // Schedule Call ▾ — books the next call; Next Call Date then shows that time.
    ...(canScheduleCall ? [{
      label: "Schedule Call",
      value: (
        <NextCallDropdown
          label="Select"
          leadId={lead.id}
          siteVisit={localStatus === "Site Visit Scheduled"}
          saving={scheduler.submitting}
          error={scheduler.error}
          onSave={(at) => scheduler.scheduleCall(lead, localStatus, at)}
        />
      )
    }] : [])
  ];
  // Ad-source attribution (ad-platform/marketing concern) — Admin-only, and
  // only the fields the lead actually carries. Shown under "Campaign ▾".
  const adFields: { label: string; value: string }[] = activeRole === "ADMIN" || (viewOnly && currentUser?.canViewCampaigns)
    ? [
        ...(lead.metaPageName ? [{ label: "Meta Page", value: lead.metaPageName }] : []),
        ...(lead.metaFormId ? [{ label: "Lead Form ID", value: lead.metaFormId }] : []),
        ...(lead.campaign ? [{ label: "Campaign", value: lead.campaign }] : [])
      ]
    : [];

  // Rendered via a portal straight into <body> — the caller (the Leads page)
  // wraps its whole page in a div with the `animate-fade-in` utility, whose
  // keyframes end on `transform: translateY(0)` with `animation-fill-mode:
  // both`. That lingering non-"none" transform makes the page wrapper the
  // containing block for any `position: fixed` descendant, so this drawer's
  // "fixed to the viewport" positioning was actually scoped to that page
  // div's box instead of the real screen. A portal escapes that ancestor.
  return (
    <>
      {createPortal(
    <div className="fixed inset-0 z-50" data-lead-drawer>
      {/* Backdrop */}
      <div className="fixed inset-0 bg-black/20 transition-opacity" onClick={onClose} />

      {/* Drawer Panel — opens below the top bar, like the Settings drawer (Figma, 2×). */}
      <div className="fixed top-14 md:top-16 bottom-1 right-0 w-full max-w-[400px] bg-white rounded-l-[13px] border border-r-0 border-slate-700 shadow-2xl z-[60] flex flex-col animate-slide-in">
        <div className="flex items-center justify-end px-6 py-4 border-b border-slate-200 shrink-0">
          <button onClick={onClose} className="text-slate-500 hover:text-slate-800" aria-label="Close">
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Header — name, phone row (WhatsApp, call, number, copy), email row */}
        <div className="px-6 pt-6 pb-3 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <h3 className="text-[22px] font-bold text-black truncate">{lead.name}</h3>
            <MissedCountBadge count={lead.missedTaskCount} />
          </div>
          {/* Phone/email text is masked for Manager/sales agent — Admin
              always sees the real value. Calling still dials the real number
              (masking is display-only), and the copy buttons are Admin-only
              since copying would leak the real value despite the masked text. */}
          {/* Phone view: bigger icons with a finger-sized tap area; desktop keeps the design sizes. */}
          <div className="mt-2 flex items-center gap-3 md:gap-2">
            <button type="button" onClick={handleWhatsApp} className="flex items-center justify-center h-10 w-10 -m-1.5 md:h-auto md:w-auto md:m-0 shrink-0 hover:opacity-80" title="WhatsApp message" aria-label="WhatsApp message">
              <WhatsAppIcon className="h-6 w-6 md:h-4 md:w-4" />
            </button>
            <button
              type="button"
              onClick={() => callAllowed && handleCall()}
              disabled={!callAllowed}
              aria-label="Call"
              title={callAllowed ? "Call" : "Calling is only available on the mobile app for your role"}
              className="flex items-center justify-center h-10 w-10 -m-1.5 md:h-auto md:w-auto md:m-0 shrink-0 text-black hover:text-[#0B0447] disabled:opacity-40"
            >
              <Phone className="h-5 w-5 md:h-3.5 md:w-3.5" fill="currentColor" strokeWidth={0} />
            </button>
            <span className="text-[13px] text-black tabular-nums">{activeRole === "ADMIN" ? lead.phone : maskPhone(lead.phone)}</span>
            {asAdmin && (
              <button onClick={() => copyToClipboard("phone", lead.phone)} className="flex items-center justify-center h-10 w-10 -m-1.5 md:h-auto md:w-auto md:m-0 shrink-0 text-slate-400 hover:text-slate-700" title="Copy phone" aria-label="Copy phone">
                {copiedField === "phone" ? <Check className="h-5 w-5 md:h-3 md:w-3 text-emerald-600" /> : <Copy className="h-5 w-5 md:h-3 md:w-3" />}
              </button>
            )}
            {adFields.length > 0 && (
              <div ref={campaignRef} className="relative ml-auto">
                <button
                  type="button"
                  onClick={() => setCampaignOpen(o => !o)}
                  aria-expanded={campaignOpen}
                  title={lead.campaign || undefined}
                  className="flex items-center gap-1 text-[14px] text-black hover:text-[#0B0447]"
                >
                  Campaign
                  <ChevronDown className={`h-3.5 w-3.5 transition-transform ${campaignOpen ? "rotate-180" : ""}`} />
                </button>
                {campaignOpen && (
                  <div className="absolute right-0 top-full mt-2 z-30 w-64 bg-white border border-slate-200 rounded-xl shadow-lg px-3 py-2.5 space-y-2">
                    {adFields.map(f => (
                      <div key={f.label}>
                        <span className="text-slate-500 font-bold text-[14px] block">{f.label} :</span>
                        <span className="text-xs text-slate-800 font-medium [overflow-wrap:anywhere]">{f.value}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
          <div className="mt-1.5 flex items-center gap-3 md:gap-2">
            <Mail className={`h-5 w-5 md:h-3.5 md:w-3.5 shrink-0 ${lead.email ? "text-black" : "text-slate-300"}`} fill={lead.email ? "currentColor" : "none"} stroke={lead.email ? "white" : "currentColor"} />
            {lead.email ? (
              <>
                <a href={`mailto:${lead.email}`} className="text-[13px] text-black underline underline-offset-2 hover:text-[#0B0447] [overflow-wrap:anywhere]">
                  {activeRole === "ADMIN" ? lead.email : maskEmail(lead.email)}
                </a>
                {asAdmin && (
                  <button onClick={() => copyToClipboard("email", lead.email)} className="flex items-center justify-center h-10 w-10 -m-1.5 md:h-auto md:w-auto md:m-0 shrink-0 text-slate-400 hover:text-slate-700" title="Copy email" aria-label="Copy email">
                    {copiedField === "email" ? <Check className="h-5 w-5 md:h-3 md:w-3 text-emerald-600" /> : <Copy className="h-5 w-5 md:h-3 md:w-3" />}
                  </button>
                )}
              </>
            ) : (
              <span className="text-[14px] text-slate-400">No email</span>
            )}
          </div>
        </div>

        {/* Body — scrolls as one; Activity History takes the rest of the height. */}
        <div className="flex-1 min-h-0 overflow-y-auto flex flex-col">
        {/* Current Status (+ Notes ▾) */}
        <div className="mx-3 px-3 pt-4 pb-3 border-b border-slate-200 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="text-[14px] font-bold text-black">Current Status :</span>
              {callSubStatusOf(lead) && (
                <span
                  className={`text-[12.5px] font-extrabold px-2 py-0.5 rounded-lg border ${
                    callSubStatusOf(lead) === "Qualified"
                      ? "text-emerald-700 bg-emerald-50 border-emerald-200"
                      : "text-red-600 bg-red-50 border-red-200"
                  }`}
                  title="Sub-status, set from Data Calling when the call is Connected"
                >
                  {callSubStatusOf(lead)}
                </span>
              )}
              {canChangeLeadStatus(lead, currentUser, users) ? (
                <SearchableSelect
                  variant="inline"
                  value={localStatus}
                  onChange={(v) => handleSelectStatus(v as LeadStatus)}
                  options={statusOptionsList}
                  searchPlaceholder="Search status..."
                  panelWidth={224}
                  className={`border rounded-full px-3 py-0.5 text-[12.5px] font-semibold transition-colors focus:outline-none ${statusBadgeClasses(localStatus)}`}
                />
              ) : (
                <span className={`border rounded-full px-3 py-0.5 text-[12.5px] font-semibold ${statusBadgeClasses(localStatus)}`} title={STATUS_LOCKED_HINT}>
                  {localStatus}
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={() => setNotesOpen(o => !o)}
              aria-expanded={notesOpen}
              className="flex items-center gap-1 text-[12.5px] text-black hover:text-[#0B0447]"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/icons/notes-add.png" alt="" className="h-4 w-4" />
              Notes
              <ChevronDown className={`h-3.5 w-3.5 transition-transform ${notesOpen ? "rotate-180" : ""}`} />
            </button>
          </div>
          <div className="flex items-center justify-between text-[13px] text-black">
            <span>Last Updated : <span className="text-slate-500">{lastActivityTime(lead)}</span></span>
            {/* Ad-source attribution — Admin, Marketing and HR. */}
            {asAdmin && (
              <span className="flex items-center gap-1.5">Source : <PlatformLabel text={lead.source || lead.campaign || "Direct / Manual Entry"} iconOnly /></span>
            )}
          </div>

          {/* Notes — the lead's current note (people only, not system events) */}
          {notesOpen && (
            <div className="pt-1 space-y-2">
              {canChangeLeadStatus(lead, currentUser, users) ? (
                <>
                  <textarea
                    aria-label="Lead note"
                    value={noteDraft}
                    onChange={(e) => setNoteDraft(e.target.value)}
                    rows={3}
                    maxLength={2000}
                    placeholder="Write a note about this lead — e.g. Wants a 3BHK under 1.5 Cr, call after 6 pm"
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-800 resize-y focus:outline-none focus:border-brand-500"
                  />
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[12.5px] text-slate-400">
                      {lead.notesUpdatedBy && savedNote === (lead.notes ?? "") ? `Last edited by ${lead.notesUpdatedBy}` : ""}
                    </span>
                    <button
                      type="button"
                      onClick={handleSaveNote}
                      disabled={!noteDraft.trim() || noteDraft.trim() === savedNote || savingNote}
                      className="ui-btn ui-btn-primary shrink-0 disabled:opacity-40"
                    >
                      {savingNote ? "Saving..." : savedNote ? "Update note" : "Save note"}
                    </button>
                  </div>
                </>
              ) : (
                <p className="text-xs text-slate-700 whitespace-pre-line [overflow-wrap:anywhere]">{savedNote || "No note yet."}</p>
              )}
            </div>
          )}
        </div>

        {/* Assigned To / Property / Reassigned To / Captured at (+ ad
            footprint for Admin — see metaFields above) */}
        <div className="px-6 pt-5 pb-4 grid grid-cols-2 gap-x-6 gap-y-5 text-[12.5px]">
          {metaFields.map(f => (
            <div key={f.label} className="min-w-0">
              <span className="text-black font-bold text-[14px] flex items-center gap-1.5 mb-1.5">{f.label} :{f.labelExtra}</span>
              <span className={`text-black block ${f.wrap ? "" : "truncate"}`}>{f.value}</span>
            </div>
          ))}
        </div>

        {/* Where a lead that came from Data Calling started — kept once it
            moves to the Leads page (Connected + Qualified, or revived by a
            fresh enquiry). Its calls and notes from then are in the
            Activity History below. */}
        {lead.subSource && (
          <div className="px-6 py-4 text-[12.5px]">
            <span className="text-black font-bold text-[14px] block mb-3">Data Calling History :</span>
            <div className="grid grid-cols-2 gap-x-4 gap-y-4">
              {[
                { label: "Batch", value: lead.subSource },
                { label: "Uploaded by", value: lead.uploadedByName || "—" },
                { label: "Uploaded on", value: lead.createdAtStr ? formatLogTimestamp(lead.createdAtStr) : "—" },
                {
                  label: "Call Result",
                  value: lead.callStatus ? `${lead.callStatus}${lead.callSubStatus ? ` · ${lead.callSubStatus}` : ""}${ncLabel(lead) ? ` · ${ncLabel(lead)}` : ""}` : "Not called"
                },
                { label: "Data Calling Property", value: lead.dataCallingProperty || "—" },
                ...(lead.revivedAt ? [{ label: "Revived on", value: formatLogTimestamp(lead.revivedAt) }] : [])
              ].map(f => (
                <div key={f.label} className="min-w-0">
                  <span className="text-black font-bold text-[14px] block mb-1.5">{f.label} :</span>
                  <span className="text-black block truncate" title={f.value}>{f.value}</span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Activity History — a real vertical timeline (connecting line +
            node per entry, newest first) in a large bordered card that fills
            the rest of the drawer. Transition labels (e.g. "Call Back →
            Follow Up") are parsed from the lead's real log messages via
            deriveActivityTimeline — never invented. */}
        <div className="px-6 pt-3 pb-5 flex-1 min-h-[28rem] flex flex-col">
          <span className="text-[14px] font-bold text-black block mb-4 shrink-0">Activity History :</span>
          <div className="bg-[#F7F8FE] border border-slate-700 rounded-[13px] shadow-[0_2px_2px_rgba(0,0,0,0.25)] flex-1 min-h-0 overflow-y-auto px-4 py-5">
            {history === null ? null : history.length === 0 ? (
              <p className="text-[13px] text-slate-400 italic">No activity recorded yet.</p>
            ) : (
              <div className="relative pl-6">
                <div className="absolute left-[6px] top-2 bottom-0 w-px bg-black" />
                {deriveActivityTimeline(history).map((entry, idx) => (
                  <div key={idx} className="relative pb-4 last:pb-0">
                    <span className="absolute -left-6 top-1 h-3.5 w-3.5 rounded-full bg-[#C9CDF6] border border-[#4B5578] z-10" />
                    <div className="inline-block bg-[#0B2A55] text-white text-[12.5px] px-4 py-1 rounded-[3px] mb-1.5">
                      {formatLogTimestamp(entry.log.timestamp)}
                    </div>
                    <div className="bg-[#EFFAFD] border border-slate-500 rounded-[3px] px-3 pt-3 pb-1.5">
                      <p className="text-[13px] text-black leading-snug [overflow-wrap:anywhere]">{entry.log.message}</p>
                      {entry.toLabel || entry.fromLabel ? (
                        <div className="flex items-center justify-between gap-2 mt-3 pt-1.5 border-t border-slate-200 text-[12.5px]">
                          <span className="text-black flex items-center gap-1">
                            {entry.fromLabel && entry.toLabel && entry.fromLabel !== entry.toLabel ? (
                              <>{entry.fromLabel} <ArrowRight className="h-2.5 w-2.5 shrink-0" /> {entry.toLabel}</>
                            ) : (
                              entry.toLabel || entry.fromLabel
                            )}
                          </span>
                          <span className="text-slate-500 shrink-0">{entry.log.user}</span>
                        </div>
                      ) : (
                        <p className="text-[12.5px] text-slate-500 mt-3 pt-1.5 border-t border-slate-200 text-right">{entry.log.user}</p>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
        </div>
      </div>
    </div>,
    document.body
      )}
      {scheduler.pendingSchedule && (
        <LeadScheduleModal
          pending={scheduler.pendingSchedule}
          submitting={scheduler.submitting}
          error={scheduler.error}
          onCancel={scheduler.cancelSchedule}
          onConfirm={scheduler.confirmSchedule}
        />
      )}
    </>
  );
}
