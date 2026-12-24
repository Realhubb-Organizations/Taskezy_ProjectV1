// Data Calling bulk actions — the website's admin toolbar on
// data-calling/page.tsx, for a phone list:
//   - Admin only (select mode, Set Property, Delete, Delete All). Assign and
//     Reshuffle were removed from Data Calling on request (website too) —
//     every upload already gives the leads to the picked salespeople.
//   - Set Property: a Data Calling property (or none) on every ticked lead;
//     who has the lead stays the same.
//   - Delete: one lead → the single delete; more → the queued bulk delete.
//     A lead that's also in Leads is only removed from Data Calling.
//   - Delete All: only offered once every lead on screen is ticked; deletes
//     every lead in the list's filters and search (all pages), their ids
//     asked fresh from the server on tap (website openDeleteAll).
import React, { useState } from "react";
import { Alert } from "react-native";
import { apiListAllProperties, ApiPropertyRow, ApiUserDirectoryEntry } from "../api";
import { apiBulkDeleteLeads, apiBulkSetLeadProperty, apiDeleteLead } from "../apiBulk";
import { DcLead } from "../dataCalling";
import { isAdmin, SessionUser } from "../helpers";
import { BulkAction, BulkActionBar, SelectableRow, SelectButton, useSelection } from "./BulkActionBar";
import { BulkSheet, DeleteLeadsSheet, ErrorBox, SheetButtons } from "./BulkSheets";
import { SearchSelect } from "./SearchSelect";

const PROPERTY_NOT_SET = "Not set";
const plural = (n: number) => (n === 1 ? "" : "s");

export function useDcBulk({ user, users, totalCount, fetchAllIds, pageLeads, onDone }: {
  user: SessionUser;
  users: ApiUserDirectoryEntry[];
  /** How many leads the list has in its filters and search (all pages) — Delete All's count. */
  totalCount: number;
  /** Delete All's target: every lead id in the list's filters and search, asked on tap (empty over the server's limit). */
  fetchAllIds: () => Promise<{ ids: string[]; totalCount: number }>;
  /** The leads on the current page — "Select all" ticks these. */
  pageLeads: DcLead[];
  /** After an action: the website's toast text; the screen shows it and reloads. */
  onDone: (message: string) => void;
}) {
  const canSelect = isAdmin(user);
  const sel = useSelection<DcLead>();
  const page = pageLeads;
  const picked = Array.from(sel.selected.values());
  const allOnPage = page.length > 0 && page.every(l => sel.has(l.id));

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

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

  // Delete All: every lead in this filter, asked fresh from the server (the list only holds one page).
  const [allLoading, setAllLoading] = useState(false);
  const openDeleteAll = async () => {
    if (allLoading) return;
    setAllLoading(true);
    try {
      const r = await fetchAllIds();
      if (r.totalCount === 0) { Alert.alert("Delete All", "No leads in this filter."); return; }
      if (r.ids.length < r.totalCount) {
        Alert.alert("Delete All", `${r.totalCount.toLocaleString("en-IN")} leads are more than one Delete All can take. Narrow the filter first.`);
        return;
      }
      setError("");
      setDeleteIds({ ids: r.ids, isAll: true });
    } catch (err) {
      Alert.alert("Delete All", err instanceof Error ? err.message : "Could not load the leads to delete. Please try again.");
    } finally {
      setAllLoading(false);
    }
  };

  const actions: BulkAction[] = [
    { key: "property", label: "Set Property", onPress: openSetProperty },
    { key: "delete", label: `Delete (${sel.count})`, danger: true, onPress: () => { setError(""); setDeleteIds({ ids: picked.map(l => l.id) }); } },
    ...(allOnPage && totalCount > 0
      ? [{ key: "all", label: `Delete All (${totalCount})`, danger: true, onPress: openDeleteAll }]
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
