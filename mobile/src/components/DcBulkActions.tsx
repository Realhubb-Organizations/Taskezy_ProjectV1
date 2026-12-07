// Data Calling bulk actions — the website's admin toolbar on
// data-calling/page.tsx, for a phone list:
//   - Admin only (select mode, Assign, Reshuffle, Set Property, Delete, Delete All)
//   - Assign shows once the ticked leads include an unassigned one and acts
//     on those; Reshuffle shows once they include an assigned one and acts
//     on those. Any sales member can be picked; several = split evenly.
//     Assign needs a note; an admin's Reshuffle doesn't.
//   - Set Property: a Data Calling property (or none) on every ticked lead;
//     who has the lead stays the same.
//   - Delete: one lead → the single delete; more → the queued bulk delete.
//     A lead that's also in Leads is only removed from Data Calling.
//   - Delete All: only offered once every lead on screen is ticked; deletes
//     every lead the list currently shows.
import React, { useMemo, useState } from "react";
import { Text } from "react-native";
import { apiListAllProperties, ApiPropertyRow, ApiUserDirectoryEntry } from "../api";
import { apiBulkDeleteLeads, apiBulkReassignLeads, apiBulkSetLeadProperty, apiDeleteLead, splitEvenly } from "../apiBulk";
import { DcLead, isLeadAssignableUser } from "../dataCalling";
import { fullName } from "../directory";
import { isAdmin, SessionUser } from "../helpers";
import { BulkAction, BulkActionBar, SelectableRow, SelectButton, useSelection } from "./BulkActionBar";
import { BulkSheet, DeleteLeadsSheet, ErrorBox, NoteField, SheetButtons, sheetStyles } from "./BulkSheets";
import { SearchMultiSelect, SearchSelect } from "./SearchSelect";

const PROPERTY_NOT_SET = "Not set";
const plural = (n: number) => (n === 1 ? "" : "s");

/** Website isUnassignedLead. */
const isUnassignedLead = (l: DcLead) => l.isUnassignedInSystem || !l.assignedAgent || l.assignedAgent === "Not Assigned";

export function useDcBulk({ user, users, shown, pageLeads, onDone }: {
  user: SessionUser;
  users: ApiUserDirectoryEntry[];
  /** Every lead the list currently shows (after search / filters) — Delete All's target. */
  shown: DcLead[];
  /** The leads on the current page, if the list is paged — "Select all" ticks these. Defaults to `shown`. */
  pageLeads?: DcLead[];
  /** After an action: the website's toast text; the screen shows it and reloads. */
  onDone: (message: string) => void;
}) {
  const canSelect = isAdmin(user);
  const sel = useSelection<DcLead>();
  const page = pageLeads ?? shown;
  const picked = Array.from(sel.selected.values());
  const unassigned = picked.filter(isUnassignedLead);
  const assigned = picked.filter(l => !isUnassignedLead(l));
  const allOnPage = page.length > 0 && page.every(l => sel.has(l.id));

  // ---- Assign / Reshuffle ----
  const [flow, setFlow] = useState<"assign" | "reshuffle" | null>(null);
  const [assigneeIds, setAssigneeIds] = useState<string[]>([]);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const adminReshuffle = flow === "reshuffle"; // only admins get here
  const targets = flow === "reshuffle" ? assigned : unassigned;
  const assigneeOptions = useMemo(() => users.filter(isLeadAssignableUser).map(u => ({ value: u.id, label: fullName(u) })), [users]);
  const canConfirmAssign = assigneeIds.length > 0 && (adminReshuffle || note.trim().length > 0);

  const openFlow = (mode: "assign" | "reshuffle") => { setAssigneeIds([]); setNote(""); setError(""); setFlow(mode); };
  const closeFlow = () => { if (!busy) setFlow(null); };

  const confirmAssign = async () => {
    if (!canConfirmAssign || !flow || busy) return;
    const agentIds = assigneeIds;
    const agentName = agentIds.length === 1 ? assigneeOptions.find(o => o.value === agentIds[0])?.label || "" : `${agentIds.length} members`;
    const sendNote = adminReshuffle ? undefined : note.trim();
    const ids = targets.map(l => l.id);
    const mode = flow;
    setBusy(true);
    setError("");
    try {
      const shares = splitEvenly(ids, agentIds.length);
      const result = { moved: 0, skipped: 0, failed: [] as { reason: string }[] };
      for (let i = 0; i < agentIds.length; i++) {
        if (shares[i].length === 0) continue;
        const r = await apiBulkReassignLeads(shares[i], agentIds[i], sendNote);
        result.moved += r.moved;
        result.skipped += r.skipped;
        result.failed.push(...r.failed);
      }
      sel.remove(ids);
      setFlow(null);
      onDone(
        `${mode === "reshuffle" ? "Reshuffled" : "Assigned"} ${result.moved} lead${plural(result.moved)} to ${agentName}` +
        (result.skipped > 0 ? ` (${result.skipped} already with ${agentIds.length === 1 ? agentName : "the same member"}, skipped)` : "") +
        (result.failed.length > 0 ? ` — ${result.failed.length} could not be moved.` : "")
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not complete this action. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  // ---- Set Property ----
  const [propOpen, setPropOpen] = useState(false);
  const [propId, setPropId] = useState("");
  const [dcProperties, setDcProperties] = useState<ApiPropertyRow[] | null>(null);
  const openSetProperty = () => {
    setPropId(""); setError(""); setPropOpen(true);
    if (!dcProperties) apiListAllProperties("DATA_CALLING").then(setDcProperties).catch(() => setDcProperties([]));
  };
  const confirmSetProperty = async () => {
    if (busy || !propId) return;
    const ids = picked.map(l => l.id);
    const propertyId = propId === PROPERTY_NOT_SET ? null : propId;
    setBusy(true);
    setError("");
    try {
      const r = await apiBulkSetLeadProperty(ids, propertyId, undefined, "DATA_CALLING");
      if (r.failed.length > 0) {
        setError(`${r.updated > 0 ? `Property set on ${r.updated} lead${plural(r.updated)}, but ` : ""}${r.failed.length} could not be changed: ${r.failed[0].reason}`);
        return;
      }
      sel.remove(ids);
      setPropOpen(false);
      const name = (dcProperties ?? []).find(p => p.id === propertyId)?.name;
      onDone((name ? `Property set to ${name} on ` : "Property removed from ") + `${r.updated} lead${plural(r.updated)}` + (r.skipped > 0 ? ` (${r.skipped} already had it)` : "") + ".");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not set the property. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  // ---- Delete / Delete All ----
  const [deleteIds, setDeleteIds] = useState<{ ids: string[]; isAll?: boolean } | null>(null);
  const confirmDelete = async () => {
    if (!deleteIds || busy) return;
    const ids = deleteIds.ids;
    setBusy(true);
    setError("");
    try {
      let msg: string;
      if (ids.length === 1) {
        const res = await apiDeleteLead(ids[0], { fromDataCalling: true });
        msg = res.removedFromDataCalling ? "Removed from Data Calling. It's still in Leads." : "Deleted lead.";
      } else {
        const res = await apiBulkDeleteLeads(ids, { fromDataCalling: true });
        const kept = res.removedFromDataCalling ?? [];
        const parts = [`Deleted ${res.deleted} lead${plural(res.deleted)}.`];
        if (kept.length > 0) parts.push(`${kept.length} removed from Data Calling only (still in Leads).`);
        if (res.blocked.length > 0) parts.push(`${res.blocked.length} skipped because they have invoices.`);
        msg = parts.join(" ");
      }
      sel.remove(ids);
      setDeleteIds(null);
      onDone(msg);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete the lead(s). Please try again.");
    } finally {
      setBusy(false);
    }
  };

  const actions: BulkAction[] = [
    ...(unassigned.length > 0 ? [{ key: "assign", label: "Assign", onPress: () => openFlow("assign") }] : []),
    ...(assigned.length > 0 ? [{ key: "reshuffle", label: "Reshuffle", onPress: () => openFlow("reshuffle") }] : []),
    { key: "property", label: "Set Property", onPress: openSetProperty },
    { key: "delete", label: `Delete (${sel.count})`, danger: true, onPress: () => { setError(""); setDeleteIds({ ids: picked.map(l => l.id) }); } },
    ...(allOnPage && shown.length > 0
      ? [{ key: "all", label: `Delete All (${shown.length})`, danger: true, onPress: () => { setError(""); setDeleteIds({ ids: shown.map(l => l.id), isAll: true }); } }]
      : [])
  ];

  const selectButton = canSelect ? <SelectButton selecting={sel.selecting} onStart={() => sel.start()} onExit={sel.exit} /> : null;

  const wrap = (lead: DcLead, card: React.ReactElement) =>
    canSelect ? <SelectableRow selecting={sel.selecting} selected={sel.has(lead.id)} onToggle={() => sel.toggle(lead.id, lead)}>{card}</SelectableRow> : card;

  const onLongPress = (lead: DcLead) => (canSelect ? () => sel.start(lead.id, lead) : undefined);

  const ui = (
    <>
      {canSelect && sel.selecting && (
        <BulkActionBar
          count={sel.count}
          allOn={allOnPage}
          onSelectAll={() => sel.setMany(page.map(l => ({ id: l.id, item: l })), !allOnPage)}
          onExit={sel.exit}
          actions={sel.count > 0 ? actions : []}
        />
      )}

      <BulkSheet
        open={!!flow}
        title={flow === "reshuffle" ? "Reshuffle Leads" : "Assign Leads"}
        intro={flow === "reshuffle" ? `Reshuffling ${targets.length} assigned lead${targets.length > 1 ? "s" : ""}.` : `Assigning ${targets.length} unassigned lead${targets.length > 1 ? "s" : ""}.`}
        onClose={closeFlow}
      >
        <SearchMultiSelect
          label={flow === "reshuffle" ? "Select Reshuffle Assignee" : "Select Assignee"}
          variant="field"
          placeholder="Select Member"
          options={assigneeOptions}
          selected={assigneeIds}
          onChange={setAssigneeIds}
        />
        {assigneeIds.length > 1 && <Text style={sheetStyles.small}>Leads will be split evenly between the {assigneeIds.length} selected members.</Text>}
        {!adminReshuffle && (
          <NoteField
            value={note}
            onChange={setNote}
            placeholder="Anything the agent should know? e.g. Call in the evening"
            hint="Required. Saved as the lead's note and in its activity history."
          />
        )}
        <ErrorBox text={error} />
        <SheetButtons
          confirm={busy ? "Working…" : flow === "reshuffle" ? "Reshuffle" : "Assign"}
          onCancel={closeFlow}
          onConfirm={confirmAssign}
          ready={canConfirmAssign}
          busy={busy}
        />
      </BulkSheet>

      <BulkSheet
        open={propOpen}
        title="Set Property"
        intro={`Setting the Data Calling property on ${sel.count} lead${plural(sel.count)}. Who the leads are assigned to stays the same.`}
        onClose={() => { if (!busy) setPropOpen(false); }}
      >
        <SearchSelect
          label="Data Calling Property"
          variant="field"
          placeholder="Select property"
          options={[...(dcProperties ?? []).map(p => ({ value: p.id, label: p.name })), { value: PROPERTY_NOT_SET, label: "No property (remove)" }]}
          value={propId}
          onChange={setPropId}
          clearable={false}
        />
        <ErrorBox text={error} />
        <SheetButtons
          confirm={busy ? "Working…" : "Set Property"}
          onCancel={() => setPropOpen(false)}
          onConfirm={confirmSetProperty}
          ready={!!propId}
          busy={busy}
        />
      </BulkSheet>

      <DeleteLeadsSheet
        open={!!deleteIds}
        count={deleteIds?.ids.length ?? 0}
        isAll={deleteIds?.isAll}
        dataCalling
        busy={busy}
        error={error}
        onCancel={() => { if (!busy) { setDeleteIds(null); setError(""); } }}
        onConfirm={confirmDelete}
      />
    </>
  );

  // For a table row (WebTable selection): tick state, tick/untick, the page's tick-all.
  const isSelected = (lead: DcLead) => sel.has(lead.id);
  const toggle = (lead: DcLead) => sel.toggle(lead.id, lead);
  const toggleAllOnPage = () => sel.setMany(page.map(l => ({ id: l.id, item: l })), !allOnPage);

  return { canSelect, selecting: sel.selecting, selectButton, wrap, onLongPress, ui, isSelected, toggle, allOnPage, toggleAllOnPage };
}
