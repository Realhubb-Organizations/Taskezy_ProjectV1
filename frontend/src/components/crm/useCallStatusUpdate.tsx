"use client";

import React, { useState } from "react";
import { createPortal } from "react-dom";
import { useApp, Lead } from "@/context/AppContext";
import { useDialog } from "@/components/ui/DialogProvider";
import { DatePicker, todayIso } from "@/components/ui/DateRangePicker";
import { findOpenFollowup, formatFollowupWhen, findAgentScheduleConflict, agentConflictMessage, isTooCloseToExistingSchedule } from "@/lib/duplicateFollowupCheck";
import { CALL_STATUS_OPTIONS, CallSubStatus, anySubStatusOf, subStatusOptionsFor } from "@/lib/callSubStatus";
import OutsideHoursNote from "@/components/crm/OutsideHoursNote";
import { apiGetLead, isLeadChangedError } from "@/lib/apiClient";

// Data Calling's own, independent Call Status (migrations 030, 068) —
// completely separate from the main 14-value Lead Status: Connected / Call
// Back / RNR / Not Reachable. Connected and Not Reachable need a sub-status;
// booking the next call is optional for every result. Connected + Qualified
// promotes the lead out of Data Calling entirely (see updateCallStatus's
// source flip) — the rest of its journey happens in the main CRM pipeline.
export const ROW_CALL_STATUS_OPTIONS: NonNullable<Lead["callStatus"]>[] = [...CALL_STATUS_OPTIONS];

type CallStatusValue = NonNullable<Lead["callStatus"]>;

/** What the popup needs about the lead — a Data Calling page row or a Dashboard task. */
export type CallStatusLead = Pick<Lead, "id" | "name" | "callStatus" | "callSubStatus"> & { phone?: string; assignedAgent?: string };

/**
 * The Data Calling "Update Call Status" popup, shared by the Data Calling
 * page and the Dashboard's Data Calling tasks. Render `callStatusModal`
 * once; call `openCallStatusChange` from a row's call-status dropdown.
 * `onSaved` runs once the call result is saved (the page reloads its rows).
 */
export function useCallStatusUpdate({ onSaved }: { onSaved?: () => void } = {}) {
  const { users, updateCallStatus, addFollowupCall } = useApp();
  const { toast, confirm } = useDialog();

  // Every Call Status change opens this popup instead of committing straight
  // from the row: a note is always required, a sub-status is required for
  // Connected and Not Reachable, and the next call can be booked for any
  // result (optional; not for Connected + Unqualified, which leaves the
  // follow-up workflow) via addFollowupCall. Picking a sub-status from the
  // table opens it too, with its call status preselected.
  // `seen`: the call result shown when the popup opened, sent as "what you saw".
  type SeenResult = { callStatus: string | null; callSubStatus: string | null };
  const [callUpdate, setCallUpdate] = useState<{ leadId: string; leadName: string; phone?: string; assignedAgent?: string; callStatus: CallStatusValue; subStatus: CallSubStatus | null; seen: SeenResult } | null>(null);
  const [callUpdateNote, setCallUpdateNote] = useState("");
  const [rnrDate, setRnrDate] = useState("");
  const [rnrTime, setRnrTime] = useState("10:00");
  const [pendingActionError, setPendingActionError] = useState<string | null>(null);
  const [callUpdateSaving, setCallUpdateSaving] = useState(false);

  const openCallStatusChange = (lead: CallStatusLead, callStatus: CallStatusValue, subStatus?: CallSubStatus) => {
    setPendingActionError(null);
    setCallUpdateNote("");
    setRnrDate("");
    setRnrTime("10:00");
    setCallUpdate({
      leadId: lead.id,
      leadName: lead.name,
      phone: lead.phone,
      assignedAgent: lead.assignedAgent,
      callStatus,
      subStatus: subStatus ?? (lead.callStatus === callStatus ? anySubStatusOf(lead) : null),
      seen: { callStatus: lead.callStatus ?? null, callSubStatus: lead.callSubStatus ?? null }
    });
  };

  const confirmCallUpdate = async () => {
    if (!callUpdate || callUpdateSaving) return;
    const note = callUpdateNote.trim();
    if (!note) return setPendingActionError("Please write a note.");
    if (subStatusOptionsFor(callUpdate.callStatus).length > 0 && !callUpdate.subStatus) {
      return setPendingActionError(`Please pick a sub-status for ${callUpdate.callStatus}.`);
    }
    // The next call is optional for every result — booked only when a date
    // is picked. Not for Connected + Unqualified, which is out of the
    // follow-up workflow (never a task, tasks.routes.ts).
    const needsNextCall = !(callUpdate.callStatus === "Connected" && callUpdate.subStatus === "Unqualified") && !!rnrDate;
    let scheduledAtIso: string | null = null;
    if (needsNextCall) {
      const parsed = new Date(`${rnrDate}T${rnrTime}`);
      if (isNaN(parsed.getTime())) return setPendingActionError("That date/time isn't valid. Please pick it again.");
      if (parsed.getTime() < Date.now()) return setPendingActionError("The next calling time must be in the future.");
      scheduledAtIso = parsed.toISOString();
    }
    const lead = callUpdate;
    setCallUpdateSaving(true);
    setPendingActionError(null);
    try {
      // An agent can't be on two calls at once — block the whole save
      // (call status included) if the picked next-call time is within 5
      // minutes of another lead's already-scheduled follow-up for this
      // same agent.
      if (scheduledAtIso) {
        const ownerId = users.find(u => u.name === lead?.assignedAgent)?.id;
        if (ownerId) {
          const conflict = await findAgentScheduleConflict(ownerId, scheduledAtIso, callUpdate.leadId);
          if (conflict) {
            setPendingActionError(agentConflictMessage(conflict));
            return;
          }
        }
      }
      await updateCallStatus(
        callUpdate.leadId,
        callUpdate.callStatus,
        subStatusOptionsFor(callUpdate.callStatus).length > 0 ? callUpdate.subStatus : null,
        note,
        callUpdate.seen
      );
      onSaved?.();
      if (needsNextCall) {
        // Same duplicate-schedule guard as CallFeedbackGate/the status
        // scheduler popup — don't silently stack a second reminder on top
        // of one that's already open, today or any future date. "Keep
        // Existing" skips creating a new follow-up; the call status/note
        // above are already saved either way.
        const existing = await findOpenFollowup(callUpdate.leadId);
        const scheduleAgain = existing
          ? await confirm({
              title: "Already scheduled",
              message: `${callUpdate.leadName} already has a follow-up scheduled ${formatFollowupWhen(existing.scheduled_at)}. Schedule again, or keep the existing one?`,
              confirmLabel: "Schedule Again",
              cancelLabel: "Keep Existing"
            })
          : true;
        if (existing && scheduleAgain && isTooCloseToExistingSchedule(scheduledAtIso!, existing.scheduled_at)) {
          return setPendingActionError("Pick a time at least 1 minute apart from the existing schedule.");
        }
        if (scheduleAgain) {
          addFollowupCall({
            scheduledAt: scheduledAtIso!,
            leadId: callUpdate.leadId,
            leadName: callUpdate.leadName,
            phone: lead?.phone,
            callType: "CALLBACK",
            assignedToName: lead?.assignedAgent || ""
          });
        }
      }
      toast(`${callUpdate.leadName}: call status saved.`, "success");
      setCallUpdate(null);
    } catch (err) {
      if (isLeadChangedError(err)) {
        // Someone else saved a result meanwhile: the popup stays open with the
        // message; Save again goes over the latest result. The table reloads.
        const row = await apiGetLead(callUpdate.leadId).catch(() => null);
        if (row) {
          const leadId = callUpdate.leadId;
          setCallUpdate(prev => (prev?.leadId === leadId ? { ...prev, seen: { callStatus: row.call_status ?? null, callSubStatus: row.call_sub_status ?? null } } : prev));
          onSaved?.();
        }
      }
      setPendingActionError(err instanceof Error ? err.message : "Could not save. Please try again.");
    } finally {
      setCallUpdateSaving(false);
    }
  };


  const callStatusModal = callUpdate && createPortal(
    <>
      <div className="fixed inset-0 bg-slate-900/40 z-[80]" onClick={() => !callUpdateSaving && setCallUpdate(null)} />
      <div className="fixed inset-0 z-[90] flex items-center justify-center p-4 pointer-events-none">
        <div className="w-full max-w-sm bg-white rounded-2xl shadow-2xl border border-slate-200 p-6 pointer-events-auto">
          <h3 className="ui-title">Update Call Status</h3>
          <p className="ui-desc mt-1">
            {callUpdate.leadName} · <span className="font-semibold text-slate-700">{callUpdate.callStatus}</span>
          </p>

          <div className="mt-4 space-y-3">
            {/* Sub-status: required for Connected and Not Reachable. */}
            {subStatusOptionsFor(callUpdate.callStatus).length > 0 && (
              <div className="space-y-1">
                <label className="block text-[11px] font-bold text-slate-700">
                  Sub-status <span className="text-red-600">*</span>
                </label>
                <div className="grid grid-cols-2 gap-2">
                  {subStatusOptionsFor(callUpdate.callStatus).map(o => (
                    <SubStatusChip
                      key={o}
                      option={o}
                      selected={callUpdate.subStatus === o}
                      onPick={() => { setCallUpdate(u => (u ? { ...u, subStatus: o } : u)); setPendingActionError(null); }}
                    />
                  ))}
                </div>
              </div>
            )}

            {!(callUpdate.callStatus === "Connected" && callUpdate.subStatus === "Unqualified") && (
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="block text-[11px] font-bold text-slate-700">Next Call Date (optional)</label>
                  <DatePicker
                    value={rnrDate}
                    minDate={todayIso()}
                    onChange={(v) => { setRnrDate(v); setPendingActionError(null); }}
                    className="w-full flex items-center justify-between gap-2 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-semibold text-slate-700 focus:outline-none focus:bg-white focus:border-[#0B1E6E]"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-[11px] font-bold text-slate-700">Time</label>
                  <input
                    type="time"
                    value={rnrTime}
                    onChange={(e) => setRnrTime(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-semibold text-slate-700 focus:outline-none focus:bg-white focus:border-[#0B1E6E]"
                  />
                  <OutsideHoursNote time={rnrTime} />
                </div>
              </div>
            )}

            <div className="space-y-1">
              <label className="block text-[11px] font-bold text-slate-700">Notes</label>
              <textarea
                value={callUpdateNote}
                onChange={(e) => { setCallUpdateNote(e.target.value); setPendingActionError(null); }}
                rows={3}
                maxLength={2000}
                placeholder="What happened on the call?"
                className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-semibold text-slate-700 focus:outline-none focus:bg-white focus:border-[#0B1E6E] font-normal resize-none"
              />
            </div>

            {pendingActionError && <p className="text-[11px] text-red-600 font-semibold">{pendingActionError}</p>}
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={callUpdateSaving}
                onClick={() => setCallUpdate(null)}
                className="ui-btn ui-btn-secondary disabled:opacity-60"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={callUpdateSaving}
                onClick={confirmCallUpdate}
                className="ui-btn ui-btn-primary disabled:opacity-60"
              >
                {callUpdateSaving ? "Saving..." : "Save"}
              </button>
            </div>
          </div>
        </div>
      </div>
    </>,
    document.body
  );

  return { openCallStatusChange, callStatusModal };
}

/** One sub-status choice: green Qualified, red Unqualified, navy for the Not Reachable reasons. */
export function SubStatusChip({ option, selected, onPick }: { option: CallSubStatus; selected: boolean; onPick: () => void }) {
  const on =
    option === "Qualified" ? "bg-emerald-50 border-emerald-300 text-emerald-700"
      : option === "Unqualified" ? "bg-red-50 border-red-300 text-red-600"
        : "bg-[#0B0447] border-[#0B0447] text-white";
  return (
    <button
      type="button"
      onClick={onPick}
      aria-pressed={selected}
      className={`px-3 py-2 rounded-xl border text-xs font-semibold transition-colors ${selected ? on : "bg-slate-50 border-slate-200 text-slate-600 hover:bg-white"}`}
    >
      {option}
    </button>
  );
}
