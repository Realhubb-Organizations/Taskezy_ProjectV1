// Leads page bulk actions — the website's toolbar on LeadDashboard.tsx, for a
// phone list:
//   - select mode: Admins and Managers (website canBulkAssign)
//   - Assign (n) — ticked unassigned leads; Reshuffle (n) — ticked assigned
//     leads. Pick Property first (it decides who can take the leads), then
//     one or more members (split evenly), plus a required note. An admin's
//     Reshuffle needs neither property nor note; the Super Admin's picked
//     property is also set on the leads.
//   - Delete (n) — Admins only; leads with invoices are skipped
//   - Change Property (n) — Super Admin, or anyone with the "bulk change
//     property" access switch on; needs a note
// Who can be picked follows the website's eligibleAssignees
// (lib/leadAssignment.ts): property team, the caller's reporting line,
// never the caller, never someone who already has every one of the leads.
import React, { useEffect, useMemo, useState } from "react";
import { Text } from "react-native";
import type { ApiLeadRow, ApiPropertyRow, ApiUserDirectoryEntry } from "../api";
import { apiBulkDeleteLeads, apiBulkReassignLeads, apiBulkSetLeadProperty, apiDeleteLead, splitEvenly } from "../apiBulk";
import { isLeadAssignableUser } from "../dataCalling";
import { fullName } from "../directory";
import { isAdmin, isAdminOrManager, SessionUser } from "../helpers";
import { BulkAction, BulkActionBar, BulkMessage, SelectableRow, SelectButton, useSelection } from "./BulkActionBar";
import { BulkSheet, DeleteLeadsSheet, ErrorBox, NoteField, SheetButtons, sheetStyles } from "./BulkSheets";
import { SearchMultiSelect, SearchSelect } from "./SearchSelect";

const SUPER_ADMIN_EMAIL = "tech@realhubb.in";
const plural = (n: number) => (n === 1 ? "" : "s");

const isUnassignedLead = (l: ApiLeadRow) => l.status_code === "UNASSIGNED" || !l.assigned_agent_name || l.assigned_agent_name === "Not Assigned";

/** Website eligibleAssignees (lib/leadAssignment.ts). */
function eligibleAssignees({ users, properties, selectedPropertyIds, caller, targetLeads, allWhenNoProperty }: {
  users: ApiUserDirectoryEntry[]; properties: ApiPropertyRow[]; selectedPropertyIds: string[]; caller: SessionUser;
  targetLeads: ApiLeadRow[]; allWhenNoProperty: boolean;
}): ApiUserDirectoryEntry[] {
  if (selectedPropertyIds.length === 0 && !allWhenNoProperty) return [];
  const selectedProps = properties.filter(p => selectedPropertyIds.includes(p.id));
  let anyAllMembers = selectedPropertyIds.length === 0;
  const teamIds = new Set<string>();
  selectedProps.forEach(p => {
    if (p.team_assignment_mode === "CUSTOM_MEMBERS" && p.team_members.length > 0) p.team_members.forEach(m => teamIds.add(m.userId));
    else anyAllMembers = true;
  });
  let pool = anyAllMembers ? users.filter(isLeadAssignableUser) : users.filter(u => teamIds.has(u.id));
  if (caller.role !== "ADMIN") {
    // Own direct reports (for these properties), plus every other manager.
    const ownTeam = pool.filter(u => u.manager_id === caller.id);
    const otherManagers = users.filter(u => u.id !== caller.id && u.role_type === "MANAGER" && isLeadAssignableUser(u));
    pool = [...ownTeam, ...otherManagers.filter(m => !ownTeam.some(u => u.id === m.id))];
  }
  const holders = new Set(targetLeads.map(l => l.assigned_agent_name?.trim().toLowerCase()));
  const allHeldBy = (name: string) => holders.size === 1 && holders.has(name.trim().toLowerCase());
  return pool.filter(u => u.id !== caller.id && !allHeldBy(fullName(u)));
}

export function useLeadsBulk({ user, users, properties }: {
  user: SessionUser;
  users: ApiUserDirectoryEntry[];
  properties: ApiPropertyRow[];
}) {
  const canSelect = isAdminOrManager(user);
  const admin = isAdmin(user);
  const me = users.find(u => u.id === user.id) as (ApiUserDirectoryEntry & { can_bulk_change_lead_property?: boolean }) | undefined;
  const canChangeProperty = user.email === SUPER_ADMIN_EMAIL || !!me?.can_bulk_change_lead_property;

  const sel = useSelection<ApiLeadRow>();
  const picked = Array.from(sel.selected.values());
  const unassigned = picked.filter(isUnassignedLead);
  const assigned = picked.filter(l => !isUnassignedLead(l));

  // Bumped after a change — the screen reloads its list and numbers on it.
  const [version, setVersion] = useState(0);
  const changed = () => setVersion(v => v + 1);
  const [message, setMessage] = useState("");
  useEffect(() => {
    if (!message) return;
    const t = setTimeout(() => setMessage(""), 4000);
    return () => clearTimeout(t);
  }, [message]);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  // ---- Assign / Reshuffle ----
  const [flow, setFlow] = useState<"assign" | "reshuffle" | null>(null);
  const [propertyIds, setPropertyIds] = useState<string[]>([]);
  const [assigneeIds, setAssigneeIds] = useState<string[]>([]);
  const [note, setNote] = useState("");
  const targets = flow === "reshuffle" ? assigned : unassigned;
  const adminReshuffle = admin && flow === "reshuffle";
  const reshuffleSetsProperty = adminReshuffle && canChangeProperty;
  const assigneeOptions = useMemo(
    () => (flow ? eligibleAssignees({ users, properties, selectedPropertyIds: propertyIds, caller: user, targetLeads: targets, allWhenNoProperty: adminReshuffle }) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [flow, users, properties, propertyIds, user, sel.selected, adminReshuffle]
  );
  const assigneesValid = assigneeIds.every(id => assigneeOptions.some(u => u.id === id));
  const canConfirmAssign = adminReshuffle
    ? assigneesValid && (assigneeIds.length > 0 || (reshuffleSetsProperty && propertyIds.length > 0))
    : propertyIds.length > 0 && assigneeIds.length > 0 && assigneesValid && note.trim().length > 0;

  const openFlow = (mode: "assign" | "reshuffle") => { setNote(""); setPropertyIds([]); setAssigneeIds([]); setError(""); setFlow(mode); };
  const closeFlow = () => { if (!busy) setFlow(null); };

  const confirmAssign = async () => {
    const assignees = assigneeIds.map(id => users.find(u => u.id === id)).filter((u): u is ApiUserDirectoryEntry => !!u);
    const newPropertyId = reshuffleSetsProperty ? propertyIds[0] : undefined;
    if (!canConfirmAssign || !flow || (assignees.length === 0 && !newPropertyId) || busy) return;
    const mode = flow;
    const ids = targets.map(l => l.id);
    const label = assignees.length === 1 ? fullName(assignees[0]) : `${assignees.length} members`;
    const sendNote = adminReshuffle ? undefined : note.trim();
    setBusy(true);
    setError("");
    try {
      let propertyUpdated = 0;
      if (newPropertyId) {
        const r = await apiBulkSetLeadProperty(ids, newPropertyId);
        propertyUpdated = r.updated;
        if (r.failed.length > 0) {
          if (r.updated > 0) changed();
          setError(`${r.updated > 0 ? `Property set on ${r.updated} lead${plural(r.updated)}, but ` : ""}${r.failed.length} could not be changed: ${r.failed[0].reason}`);
          return;
        }
        if (assignees.length === 0) {
          sel.remove(ids);
          if (r.updated > 0) changed();
          setFlow(null);
          const name = properties.find(p => p.id === newPropertyId)?.name ?? "the property";
          setMessage(`Property set to ${name} on ${r.updated} lead${plural(r.updated)}` + (r.skipped > 0 ? ` (${r.skipped} already on it)` : "") + ".");
          return;
        }
      }
      const shares = splitEvenly(ids, assignees.length);
      const result = { moved: 0, skipped: 0, failed: [] as { reason: string }[] };
      for (let i = 0; i < assignees.length; i++) {
        if (shares[i].length === 0) continue;
        const r = await apiBulkReassignLeads(shares[i], assignees[i].id, sendNote);
        result.moved += r.moved;
        result.skipped += r.skipped;
        result.failed.push(...r.failed);
      }
      sel.remove(ids);
      if (result.moved > 0 || propertyUpdated > 0) changed();
      if (result.failed.length > 0) {
        setError(
          `${result.moved > 0 ? `${result.moved} lead${plural(result.moved)} moved, but ` : ""}` +
          `${result.failed.length} could not be ${mode === "reshuffle" ? "reshuffled" : "assigned"}: ${result.failed[0].reason}`
        );
        return;
      }
      setFlow(null);
      setMessage(
        `${mode === "reshuffle" ? "Reshuffled" : "Assigned"} ${result.moved} lead${plural(result.moved)} to ${label}` +
        (result.skipped > 0 ? ` (${result.skipped} already with ${assignees.length === 1 ? label : "the same member"}, skipped)` : "") + "."
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not complete this action. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  // ---- Change Property ----
  const [propOpen, setPropOpen] = useState(false);
  const [propId, setPropId] = useState("");
  const [propNote, setPropNote] = useState("");
  const openProperty = () => { setPropId(""); setPropNote(""); setError(""); setPropOpen(true); };
  const confirmProperty = async () => {
    if (!propId || !propNote.trim() || busy) return;
    const ids = picked.map(l => l.id);
    setBusy(true);
    setError("");
    try {
      const r = await apiBulkSetLeadProperty(ids, propId, propNote.trim());
      sel.remove(ids);
      if (r.updated > 0) changed();
      if (r.failed.length > 0) {
        setError(`${r.updated > 0 ? `${r.updated} lead${plural(r.updated)} updated, but ` : ""}${r.failed.length} could not be changed: ${r.failed[0].reason}`);
        return;
      }
      setPropOpen(false);
      setMessage(`Property changed for ${r.updated} lead${plural(r.updated)}` + (r.skipped > 0 ? ` (${r.skipped} already on that property, skipped)` : "") + ".");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not complete this action. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  // ---- Delete (Admin) ----
  const [deleteIds, setDeleteIds] = useState<string[] | null>(null);
  const confirmDelete = async () => {
    if (!deleteIds || busy) return;
    const ids = deleteIds;
    setBusy(true);
    setError("");
    try {
      if (ids.length === 1) {
        await apiDeleteLead(ids[0]);
        setMessage("Deleted lead.");
      } else {
        const res = await apiBulkDeleteLeads(ids);
        setMessage(`Deleted ${res.deleted} lead${plural(res.deleted)}.${res.blocked.length > 0 ? ` ${res.blocked.length} skipped because they have invoices.` : ""}`);
      }
      sel.remove(ids);
      setDeleteIds(null);
      changed();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete the lead(s). Please try again.");
    } finally {
      setBusy(false);
    }
  };

  const actions: BulkAction[] = [
    ...(unassigned.length > 0 ? [{ key: "assign", label: `Assign (${unassigned.length})`, onPress: () => openFlow("assign") }] : []),
    ...(assigned.length > 0 ? [{ key: "reshuffle", label: `Reshuffle (${assigned.length})`, onPress: () => openFlow("reshuffle") }] : []),
    ...(admin ? [{ key: "delete", label: `Delete (${sel.count})`, danger: true, onPress: () => { setError(""); setDeleteIds(picked.map(l => l.id)); } }] : []),
    ...(canChangeProperty ? [{ key: "property", label: `Change Property (${sel.count})`, onPress: openProperty }] : [])
  ];

  const selectButton = canSelect ? <SelectButton selecting={sel.selecting} onStart={() => sel.start()} onExit={sel.exit} /> : null;
  const wrap = (row: ApiLeadRow, card: React.ReactElement) =>
    canSelect ? <SelectableRow selecting={sel.selecting} selected={sel.has(row.id)} onToggle={() => sel.toggle(row.id, row)}>{card}</SelectableRow> : card;
  const onLongPress = (row: ApiLeadRow) => (canSelect ? () => sel.start(row.id, row) : undefined);
  const propertyOptions = properties.map(p => ({ value: p.id, label: p.name }));

  /** Render after the list; `pageRows` = the rows on screen ("Select all" ticks these). */
  const ui = (pageRows: ApiLeadRow[]) => {
    const allOnPage = pageRows.length > 0 && pageRows.every(l => sel.has(l.id));
    return (
    <>
      <BulkMessage text={message} />
      {canSelect && sel.selecting && (
        <BulkActionBar
          count={sel.count}
          allOn={allOnPage}
          onSelectAll={() => sel.setMany(pageRows.map(r => ({ id: r.id, item: r })), !allOnPage)}
          onExit={sel.exit}
          actions={sel.count > 0 ? actions : []}
        />
      )}

      <BulkSheet
        open={!!flow}
        title={flow === "reshuffle" ? "Reshuffle Leads" : "Assign Leads"}
        intro={flow === "reshuffle" ? `Reshuffling ${targets.length} assigned lead${plural(targets.length)}.` : `Assigning ${targets.length} unassigned lead${plural(targets.length)}.`}
        onClose={closeFlow}
      >
        {reshuffleSetsProperty ? (
          // One property — it's set on the leads.
          <SearchSelect
            label="Select Property"
            variant="field"
            placeholder="Select property"
            options={propertyOptions}
            value={propertyIds[0] ?? ""}
            onChange={id => { setPropertyIds(id ? [id] : []); setAssigneeIds([]); }}
          />
        ) : (
          <SearchMultiSelect
            label="Select Property"
            variant="field"
            placeholder="Select property"
            options={propertyOptions}
            selected={propertyIds}
            onChange={ids => { setPropertyIds(ids); setAssigneeIds([]); }}
          />
        )}
        <SearchMultiSelect
          label={flow === "reshuffle" ? "Select Reshuffle Assignee" : "Select Assignee"}
          variant="field"
          placeholder="Select Member"
          options={assigneeOptions.map(u => ({ value: u.id, label: fullName(u) }))}
          selected={assigneeIds}
          onChange={setAssigneeIds}
          disabled={propertyIds.length === 0 && !adminReshuffle}
        />
        {assigneeIds.length > 1 && <Text style={sheetStyles.small}>Leads will be split evenly between the {assigneeIds.length} selected members.</Text>}
        {propertyIds.length > 0 && assigneeOptions.length === 0 && (
          <Text style={sheetStyles.italic}>{admin ? "No eligible members for the selected properties." : "None of your direct reports are eligible for the selected properties."}</Text>
        )}
        {!adminReshuffle && (
          <NoteField
            value={note}
            onChange={setNote}
            placeholder={flow === "reshuffle" ? "Why are these leads being reshuffled? e.g. Agent on leave this week" : "Anything the agent should know? e.g. Interested in 2BHK, call after 6 pm"}
            hint="Required. Saved as the lead's note and in its activity history."
          />
        )}
        <ErrorBox text={error} />
        <SheetButtons
          confirm={busy ? "Saving..." : flow === "reshuffle" ? "Reshuffle" : "Assign"}
          onCancel={closeFlow}
          onConfirm={confirmAssign}
          ready={canConfirmAssign}
          busy={busy}
        />
      </BulkSheet>

      <BulkSheet
        open={propOpen}
        title="Change Property"
        intro={`Changing the property for ${sel.count} selected lead${plural(sel.count)}.`}
        onClose={() => { if (!busy) setPropOpen(false); }}
      >
        <SearchSelect label="New Property" variant="field" placeholder="Select property" options={propertyOptions} value={propId} onChange={setPropId} clearable={false} />
        <NoteField value={propNote} onChange={setPropNote} placeholder="Why are these leads moving to this property?" hint="Required. Saved as each lead's note and in its activity history." />
        <ErrorBox text={error} />
        <SheetButtons
          confirm={busy ? "Saving..." : "Change Property"}
          onCancel={() => { if (!busy) setPropOpen(false); }}
          onConfirm={confirmProperty}
          ready={!!propId && !!propNote.trim()}
          busy={busy}
        />
      </BulkSheet>

      <DeleteLeadsSheet
        open={!!deleteIds}
        count={deleteIds?.length ?? 0}
        dataCalling={false}
        busy={busy}
        error={error}
        onCancel={() => { if (!busy) { setDeleteIds(null); setError(""); } }}
        onConfirm={confirmDelete}
      />
    </>
    );
  };

  // For a table row (WebTable selection) and the row's "•••" Delete (Admin).
  const isSelected = (row: ApiLeadRow) => sel.has(row.id);
  const toggle = (row: ApiLeadRow) => sel.toggle(row.id, row);
  const allOn = (pageRows: ApiLeadRow[]) => pageRows.length > 0 && pageRows.every(l => sel.has(l.id));
  const toggleAll = (pageRows: ApiLeadRow[]) => sel.setMany(pageRows.map(r => ({ id: r.id, item: r })), !allOn(pageRows));
  const deleteOne = (row: ApiLeadRow) => { if (admin) { setError(""); setDeleteIds([row.id]); } };

  return { canSelect, selecting: sel.selecting, selectButton, wrap, onLongPress, ui, version, isSelected, toggle, allOn, toggleAll, deleteOne };
}
