// Sales PNL → Booking Approval (website components/finance/BookingApprovalTab.tsx):
// leads the sales team marked Booked, waiting to be Approved (then they can
// be picked in Add Booking) or Rejected.
import React, { useEffect, useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { Check, X } from "lucide-react-native";
import { apiStBookedLeads, apiStDecideBooking, StBookedLead } from "../apiSalesTracker";
import { FilterState, Lookups, dateTimeParts, phoneText } from "../salesTracker";
import WebTable, { WebColumn } from "../components/WebTable";
import Pager, { usePagination } from "../components/Pager";
import { SearchMultiSelect } from "../components/SearchSelect";
import { ConfirmRequest, Empty, HeaderFilters, ListError, SearchBox, stStyles } from "../components/SalesTrackerParts";
import { colors } from "../theme";

type Approval = StBookedLead["approval"];
const APPROVALS: Approval[] = ["PENDING", "APPROVED", "REJECTED"];
const APPROVAL_LABEL: Record<Approval, string> = { PENDING: "Pending", APPROVED: "Approved", REJECTED: "Rejected" };

/** The website's round marks: green ✓ / red ✗ (buttons while Pending). */
function Mark({ approval, onPress, label }: { approval: "APPROVED" | "REJECTED"; onPress?: () => void; label: string }) {
  const Icon = approval === "APPROVED" ? Check : X;
  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      hitSlop={6}
      accessibilityLabel={label}
      style={({ pressed }) => [styles.mark, { backgroundColor: approval === "APPROVED" ? "#22C55E" : "#EF4444" }, onPress && styles.markBtn, pressed && { opacity: 0.7 }]}
    >
      <Icon size={onPress ? 16 : 13} color={colors.white} strokeWidth={3} />
    </Pressable>
  );
}

export default function SalesTrackerApproval({ filters, onFiltersChange, lookups, refreshSignal, onDataChanged, confirm, toast }: {
  filters: FilterState;
  onFiltersChange: (f: FilterState) => void;
  lookups: Lookups;
  refreshSignal: number;
  onDataChanged: () => void;
  confirm: (r: ConfirmRequest) => void;
  toast: (text: string, kind?: "success" | "error") => void;
}) {
  const [leads, setLeads] = useState<StBookedLead[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [retry, setRetry] = useState(0);
  // Column funnels: Property · Booking Request by · Approval Status.
  const [propertyPick, setPropertyPick] = useState<string[]>([]);
  const [agentPick, setAgentPick] = useState<string[]>([]);
  const [approvalPick, setApprovalPick] = useState<string[]>([]);

  useEffect(() => {
    let active = true;
    apiStBookedLeads()
      .then(r => { if (active) { setLeads(r); setLoadError(false); } })
      .catch(err => { console.warn("Could not load booking requests:", err); if (active) setLoadError(true); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [refreshSignal, retry]);

  const propertyOptions = useMemo(() => Array.from(new Set(leads.map(l => l.property_name || "Not set"))).sort(), [leads]);
  const agentOptions = useMemo(() => Array.from(new Set(leads.map(l => l.agent_name || "Unassigned"))).sort(), [leads]);

  const rows = useMemo(() => {
    const q = filters.search.trim().toLowerCase();
    const headerProps = new Set(filters.propertyId);
    return leads
      .filter(l => {
        if (q && ![l.name, l.phone, l.property_name, l.agent_name, l.notes].some(v => v?.toLowerCase().includes(q))) return false;
        if (headerProps.size && !(l.property_id && headerProps.has(l.property_id))) return false;
        const day = dateTimeParts(l.booked_at).date;
        if (filters.dateRange && (day < filters.dateRange.start || day > filters.dateRange.end)) return false;
        if (propertyPick.length && !propertyPick.includes(l.property_name || "Not set")) return false;
        if (agentPick.length && !agentPick.includes(l.agent_name || "Unassigned")) return false;
        if (approvalPick.length && !approvalPick.includes(l.approval)) return false;
        return true;
      })
      .sort((a, b) => b.booked_at.localeCompare(a.booked_at));
  }, [leads, filters.search, filters.propertyId, filters.dateRange, propertyPick, agentPick, approvalPick]);

  const resetKey = JSON.stringify([filters.search, filters.propertyId, filters.dateRange, propertyPick, agentPick, approvalPick]);
  const pg = usePagination(rows, 10, resetKey);

  const decide = (l: StBookedLead, decision: "approve" | "reject") => {
    const approving = decision === "approve";
    confirm({
      title: approving ? "Approve this booking?" : "Reject this booking?",
      message: approving
        ? `${l.name} · ${l.property_name ?? "No property"}. It can then be picked in Bookings → Add Booking.`
        : `${l.name} · ${l.property_name ?? "No property"}. It will show here as Rejected and can't be booked.`,
      confirmLabel: approving ? "Approve" : "Reject",
      danger: !approving,
      onConfirm: async () => {
        try {
          await apiStDecideBooking(l.id, decision);
          toast(approving ? "Booking approved. You can now create it in the Bookings tab." : "Booking request rejected.");
          onDataChanged();
        } catch (err) {
          toast(err instanceof Error ? err.message : "Could not save. Please try again.", "error");
        }
      }
    });
  };

  const columns: WebColumn<StBookedLead>[] = [
    {
      key: "lead", header: "Lead Name", width: 150, render: l => (
        <View>
          <Text style={stStyles.cellStrong} numberOfLines={2}>{l.name}</Text>
          <Text style={stStyles.cellSub}>{phoneText(l.phone)}</Text>
        </View>
      )
    },
    {
      key: "property", width: 150,
      header: <SearchMultiSelect variant="header" label="Property" options={propertyOptions} selected={propertyPick} onChange={setPropertyPick} />,
      render: l => <Text style={[stStyles.cell, !l.property_name && { color: colors.textFaint }]} numberOfLines={2}>{l.property_name || "Not set"}</Text>
    },
    {
      key: "agent", width: 150,
      header: <SearchMultiSelect variant="header" label="Booking Request by" options={agentOptions} selected={agentPick} onChange={setAgentPick} />,
      render: l => <Text style={[stStyles.cell, !l.agent_name && { color: colors.textFaint }]} numberOfLines={2}>{l.agent_name || "Unassigned"}</Text>
    },
    { key: "status", header: "Lead Status", width: 100, render: () => <Text style={stStyles.cell}>Booked</Text> },
    { key: "notes", header: "Notes", width: 180, render: l => <Text style={[stStyles.cell, !l.notes && { color: colors.textFaint }]} numberOfLines={3}>{l.notes || "—"}</Text> },
    {
      key: "approval", width: 150,
      header: (
        <SearchMultiSelect
          variant="header"
          label="Approval Status"
          options={APPROVALS.map(a => ({ value: a, label: APPROVAL_LABEL[a] }))}
          selected={approvalPick}
          onChange={setApprovalPick}
        />
      ),
      render: l => l.approval === "PENDING" ? (
        <View style={styles.marks}>
          <Mark approval="APPROVED" label={`Approve ${l.name}`} onPress={() => decide(l, "approve")} />
          <Mark approval="REJECTED" label={`Reject ${l.name}`} onPress={() => decide(l, "reject")} />
        </View>
      ) : (
        <View>
          <View style={styles.marks}>
            <Mark approval={l.approval} label={APPROVAL_LABEL[l.approval]} />
            <Text style={[styles.decided, { color: l.approval === "APPROVED" ? "#15803D" : "#DC2626" }]}>{APPROVAL_LABEL[l.approval]}</Text>
          </View>
          {!!l.decided_by_name && <Text style={stStyles.cellSub} numberOfLines={1}>by {l.decided_by_name}</Text>}
        </View>
      )
    },
    {
      key: "date", header: "Requested Date", width: 110, render: l => {
        const d = dateTimeParts(l.booked_at);
        return <View><Text style={stStyles.cell}>{d.date}</Text><Text style={stStyles.cellSub}>{d.time}</Text></View>;
      }
    }
  ];

  return (
    <View style={{ gap: 14 }}>
      <HeaderFilters value={filters} onChange={onFiltersChange} lookups={lookups} noMonth />
      <WebTable
        columns={columns}
        rows={pg.pageRows}
        rowKey={l => l.id}
        stickyFirst
        loading={loading}
        toolbar={
          <View style={{ gap: 10 }}>
            <View style={stStyles.tableHead}><Text style={stStyles.tableTitle}>Booking Approval</Text></View>
            <View style={{ flexDirection: "row", paddingHorizontal: 14, paddingBottom: 6 }}>
              <SearchBox value={filters.search} onChange={v => onFiltersChange({ ...filters, search: v })} placeholder="Search" />
            </View>
          </View>
        }
        empty={loadError ? <ListError text="Couldn't load booking requests." onRetry={() => { setLoading(true); setRetry(n => n + 1); }} /> : <Empty text="No booking requests found." />}
        footer={<Pager layout="table" {...pg.pagerProps} pageSizeOptions={[5, 10, 25, 50]} rowLabel="Request" />}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  marks: { flexDirection: "row", alignItems: "center", gap: 10 },
  mark: { width: 22, height: 22, borderRadius: 11, alignItems: "center", justifyContent: "center" },
  markBtn: { width: 30, height: 30, borderRadius: 15 },
  decided: { fontSize: 12.5, fontWeight: "700" }
});
