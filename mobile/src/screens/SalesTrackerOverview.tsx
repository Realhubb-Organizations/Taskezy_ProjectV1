// Sales PNL → Overview (website components/finance/OverviewTab.tsx): the six
// totals; tapping one opens its bookings table in place of Recent bookings;
// Overdue payments under it.
import React, { useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { ChevronRight } from "lucide-react-native";
import { apiStListBookings, apiStListOverdue, apiStSummary, StBooking, StOverdueRow, StSummary } from "../apiSalesTracker";
import { FilterState, Lookups, amt, num, pctText, toApiFilters, usePaged } from "../salesTracker";
import KpiStrip, { KpiTile } from "../components/KpiStrip";
import WebTable, { WebColumn } from "../components/WebTable";
import Pager from "../components/Pager";
import { Empty, HeaderFilters, ListError, MonthSelect, StageBadge, stStyles } from "../components/SalesTrackerParts";
import { colors } from "../theme";

const PAGE_SIZES = [5, 10, 25, 50];
const basicPct = (b: StBooking) => {
  const basic = b.brokerages.find(x => x.type === "BASIC");
  return basic ? pctText(basic.percentage) : "—";
};
const outstanding = (b: StBooking) => Math.max(0, num(b.total_brokerage) - num(b.received));

const T = ({ children, strong, color }: { children: React.ReactNode; strong?: boolean; color?: string }) => (
  <Text style={[strong ? stStyles.cellStrong : stStyles.cell, color ? { color } : null]} numberOfLines={2}>{children}</Text>
);
const chevron: WebColumn<{ booking_id: string }> = { key: "go", header: "", width: 36, render: () => <ChevronRight size={15} color={colors.textFaint} /> };

const C: Record<string, WebColumn<StBooking>> = {
  lead: { key: "lead", header: "Lead Name", width: 150, render: b => <T strong>{b.lead_name}</T> },
  phone: { key: "phone", header: "Phone Number", width: 130, render: b => <T>{b.lead_phone_number}</T> },
  property: { key: "property", header: "Property Purchased", width: 160, render: b => <T>{b.property_name}</T> },
  agreement: { key: "agreement", header: "Agreement Value", width: 140, render: b => <T>{amt(b.agreement_value)}</T> },
  bookingDate: { key: "date", header: "Booking Date", width: 120, render: b => <T>{b.booking_date}</T> },
  cashback: { key: "cashback", header: "Cashback", width: 110, render: b => <T>{b.cashback ? amt(b.cashback_amount) : "No"}</T> },
  pct: { key: "pct", header: "Brokerage Percentage", width: 130, render: b => <T>{basicPct(b)}</T> },
  value: { key: "value", header: "Brokerage Value", width: 130, render: b => <T>{amt(b.total_brokerage)}</T> },
  received: { key: "received", header: "Brokerage Received", width: 130, render: b => <T color="#15803D">{amt(b.received)}</T> },
  outstanding: { key: "outstanding", header: "Brokerage Outstanding", width: 140, render: b => <T color="#DC2626">{amt(outstanding(b))}</T> },
  invoiced: { key: "invoiced", header: "Invoice Raised", width: 130, render: b => <T color="#D97706">{amt(b.invoiced)}</T> }
};

type CardKey = keyof StSummary;
const CARDS: { key: CardKey; label: string; color: string; money: boolean; status: string[]; columns: WebColumn<StBooking>[] }[] = [
  { key: "totalBookings", label: "Total Bookings", color: "#0F172A", money: false, status: ["PENDING", "IN_PROGRESS", "CLOSED"], columns: [C.lead, C.phone, C.property, C.agreement, C.bookingDate, C.cashback] },
  { key: "totalBrokerage", label: "Total Brokerage", color: "#3B82F6", money: true, status: ["HAS_BROKERAGE"], columns: [C.lead, C.property, C.agreement, C.pct, C.value, C.bookingDate] },
  { key: "received", label: "Received", color: "#15803D", money: true, status: ["HAS_RECEIVED"], columns: [C.lead, C.property, C.agreement, C.pct, C.value, C.received, C.outstanding, C.bookingDate] },
  { key: "outstanding", label: "Outstanding", color: "#DC2626", money: true, status: ["HAS_OUTSTANDING"], columns: [C.lead, C.property, C.agreement, C.pct, C.value, C.received, C.outstanding, C.bookingDate] },
  { key: "invoiceRaised", label: "Invoice Raised", color: "#F59E0B", money: true, status: ["HAS_INVOICE"], columns: [C.lead, C.property, C.agreement, C.pct, C.value, C.received, C.outstanding, C.invoiced, C.bookingDate] },
  { key: "gstPending", label: "GST Pending", color: "#9333EA", money: true, status: ["HAS_GST_PENDING"], columns: [C.lead, C.property, C.agreement, C.pct, C.value, C.received, C.outstanding, C.invoiced, C.bookingDate] }
];

const RECENT_COLUMNS: WebColumn<StBooking>[] = [
  C.lead,
  { key: "property", header: "Property", width: 150, render: b => <T>{b.property_name}</T> },
  C.agreement,
  { key: "stage", header: "Payment Status", width: 130, render: b => <StageBadge stage={b.stage} /> },
  { key: "brokerage", header: "Brokerage", width: 100, render: b => <T>{basicPct(b)}</T> },
  C.bookingDate
];

const OVERDUE_COLUMNS: WebColumn<StOverdueRow>[] = [
  { key: "lead", header: "Lead Name", width: 150, render: o => <T strong>{o.lead_name}</T> },
  { key: "property", header: "Property", width: 150, render: o => <T>{o.property_name}</T> },
  { key: "agreement", header: "Agreement Value", width: 140, render: o => <T>{amt(o.agreement_value)}</T> },
  { key: "brokerage", header: "Brokerage Value", width: 130, render: o => <T>{amt(o.brokerage_total)}</T> },
  { key: "invoice", header: "Invoice Raised", width: 130, render: o => <T>{amt(o.brokerage_value)}</T> },
  {
    key: "delay", header: "Delayed by", width: 110, render: o => {
      const days = num(o.days_delayed);
      // 1–29 days: amber · 30 days and more: red
      return <T strong color={days >= 30 ? "#DC2626" : "#F59E0B"}>{days === 0 ? "Today" : `${days} Day${days === 1 ? "" : "s"}`}</T>;
    }
  },
  { key: "raised", header: "Invoice raised at", width: 130, render: o => <T>{o.invoice_raised_date}</T> }
];

const money = (n: number) => `₹ ${n.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

export default function SalesTrackerOverview({ filters, onFiltersChange, lookups, refreshSignal, onExplore }: {
  filters: FilterState;
  onFiltersChange: (f: FilterState) => void;
  lookups: Lookups;
  refreshSignal: number;
  onExplore: (bookingId: string) => void;
}) {
  const [summary, setSummary] = useState<StSummary | null>(null);
  const [summaryError, setSummaryError] = useState(false);
  const [selected, setSelected] = useState<CardKey | null>(null);
  const [recentMonth, setRecentMonth] = useState("");
  const [overdueMonth, setOverdueMonth] = useState("");

  const base = toApiFilters(filters);
  const baseKey = JSON.stringify(base);

  useEffect(() => {
    let active = true;
    apiStSummary(base)
      .then(s => { if (active) { setSummary(s); setSummaryError(false); } })
      .catch(err => { console.warn("Could not load the Sales Tracker totals:", err); if (active) setSummaryError(true); });
    return () => { active = false; };
    // baseKey stands for base
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [baseKey, refreshSignal]);

  const card = CARDS.find(c => c.key === selected) ?? null;
  const listFilters = card ? { ...base, status: card.status } : { ...base, month: recentMonth || base.month };
  const list = usePaged<StBooking>((p, s) => apiStListBookings(listFilters, p, s), JSON.stringify(listFilters), refreshSignal);
  const overdue = usePaged<StOverdueRow>((p, s) => apiStListOverdue(base, p, s, overdueMonth || undefined), `${baseKey}|${overdueMonth}`, refreshSignal);

  const tiles: KpiTile[] = CARDS.map(c => ({
    key: c.key,
    label: c.label,
    value: summary ? (c.money ? money(num(summary[c.key])) : num(summary[c.key]).toLocaleString("en-IN")) : summaryError ? "—" : "",
    color: c.color,
    active: selected === c.key,
    onPress: () => setSelected(selected === c.key ? null : c.key)
  }));

  const columns = [...(card ? card.columns : RECENT_COLUMNS), chevron as WebColumn<StBooking>];

  return (
    <View style={{ gap: 14 }}>
      <HeaderFilters value={filters} onChange={onFiltersChange} lookups={lookups} paymentStatus />
      <KpiStrip tiles={tiles} loading={!summary && !summaryError} />

      <WebTable
        columns={columns}
        rows={list.rows}
        rowKey={b => b.booking_id}
        stickyFirst
        loading={list.loading}
        onRowPress={b => onExplore(b.booking_id)}
        toolbar={
          <View style={stStyles.tableHead}>
            <Text style={stStyles.tableTitle}>{card ? card.label : "Recent bookings"}</Text>
            {card
              ? <Pressable onPress={() => setSelected(null)} hitSlop={8}><Text style={stStyles.link}>Back to recent bookings</Text></Pressable>
              : <MonthSelect value={recentMonth} onChange={setRecentMonth} />}
          </View>
        }
        empty={list.error ? <ListError text="Couldn't load this list." onRetry={list.retry} /> : <Empty text="No bookings found." />}
        footer={<Pager layout="table" page={list.page} pageSize={list.size} total={list.total} onPage={list.setPage} onPageSize={list.setSize} pageSizeOptions={PAGE_SIZES} rowLabel="Row" />}
      />

      <WebTable
        columns={[...OVERDUE_COLUMNS, chevron as WebColumn<StOverdueRow>]}
        rows={overdue.rows}
        rowKey={o => o.payment_id}
        stickyFirst
        loading={overdue.loading}
        onRowPress={o => onExplore(o.booking_id)}
        toolbar={
          <View style={stStyles.tableHead}>
            <Text style={stStyles.tableTitle}>Overdue payments</Text>
            <MonthSelect value={overdueMonth} onChange={setOverdueMonth} />
          </View>
        }
        empty={overdue.error ? <ListError text="Couldn't load this list." onRetry={overdue.retry} /> : <Empty text="No invoices waiting for payment." />}
        footer={<Pager layout="table" page={overdue.page} pageSize={overdue.size} total={overdue.total} onPage={overdue.setPage} onPageSize={overdue.setSize} pageSizeOptions={PAGE_SIZES} rowLabel="Row" />}
      />
    </View>
  );
}
