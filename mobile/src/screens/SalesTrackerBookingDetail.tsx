// Sales PNL → a booking's own page (website components/finance/BookingDetails.tsx):
// the booking's details, its brokerage per type, and each type's payments
// (tap a brokerage row to show / hide them).
import React, { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { ChevronDown, ChevronRight, Pencil, Plus, UserCircle2 } from "lucide-react-native";
import { apiStCancelBooking, apiStGetBooking, StBookingBrokerage, StBookingDetail, StBrokerageRow, StBrokerageType, StPayment } from "../apiSalesTracker";
import { amt, inr, num, pctText, phoneText, typeLabel } from "../salesTracker";
import WebTable, { WebColumn } from "../components/WebTable";
import { BrokerageStatusBadge, ConfirmDialog, ConfirmRequest, ListError, PaymentStatusBadge, Toast, stStyles, useToast } from "../components/SalesTrackerParts";
import { AdvancePaymentDialog, EditPaymentDialog, PaymentForModal } from "../components/SalesTrackerPaymentDialogs";
import { colors } from "../theme";

/** What Add Payment needs to open pre-set on one brokerage. */
export const brokerageRowFor = (b: StBookingDetail, d: StBookingBrokerage): StBrokerageRow => ({
  brokerage_id: d.brokerageId,
  booking_id: b.booking_id,
  brokerage_type: d.type,
  broker_percentage: String(d.percentage),
  value: String(d.value),
  status: d.status,
  created_date: "",
  updated_at: "",
  lead_name: b.lead_name,
  lead_phone_number: b.lead_phone_number,
  property_name: b.property_name,
  unit_number: b.unit_number,
  salesperson_name: b.salesperson_name,
  agreement_value: b.agreement_value,
  booking_date: b.booking_date,
  allocated: String(d.allocated),
  allocated_percentage: String(d.allocatedPercentage),
  received: String(d.received),
  invoiced: String(d.invoiced),
  payment_count: String(d.paymentCount)
});

function Item({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <View style={styles.item}>
      <Text style={styles.itemLabel}>{label}</Text>
      {typeof value === "string" || typeof value === "number"
        ? <Text style={[styles.itemValue, value === "-" && styles.dash]}>{value}</Text>
        : value}
    </View>
  );
}

export default function SalesTrackerBookingDetail({ bookingId, refreshSignal, onEdit, onAddPayment, onDataChanged }: {
  bookingId: string;
  refreshSignal: number;
  onEdit: (booking: StBookingDetail) => void;
  onAddPayment: (preset: StBrokerageRow) => void;
  onDataChanged: () => void;
}) {
  const [detail, setDetail] = useState<StBookingDetail | null>(null);
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [advancing, setAdvancing] = useState<PaymentForModal | null>(null);
  const [editingPayment, setEditingPayment] = useState<PaymentForModal | null>(null);
  const [confirmReq, setConfirmReq] = useState<ConfirmRequest | null>(null);
  const toast = useToast();

  useEffect(() => {
    let active = true;
    apiStGetBooking(bookingId)
      .then(d => { if (active) { setDetail(d); setError(false); } })
      .catch(err => { console.warn("Could not load booking:", err); if (active) setError(true); })
      .finally(() => { if (active) setRefreshing(false); });
    return () => { active = false; };
  }, [bookingId, refreshSignal, retry]);

  const saved = (message: string) => { toast.show(message); onDataChanged(); };
  const toggle = (id: string) => setCollapsed(prev => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  const cancelBooking = () => {
    if (!detail) return;
    setConfirmReq({
      title: "Cancel this booking?",
      message: "It stays in the tracker marked Cancelled and stops counting in the totals. This can't be undone.",
      confirmLabel: "Cancel Booking",
      cancelLabel: "Keep Booking",
      danger: true,
      onConfirm: async () => {
        try {
          await apiStCancelBooking(detail.booking_id);
          saved("Booking cancelled.");
        } catch (err) {
          toast.show(err instanceof Error ? err.message : "Could not cancel the booking.", "error");
        }
      }
    });
  };

  if (error && !detail) return <View style={styles.page}><ListError text="Couldn't load this booking." onRetry={() => setRetry(n => n + 1)} /></View>;
  if (!detail) return <View style={[styles.page, styles.center]}><ActivityIndicator color={colors.primary} /></View>;

  const forModal = (p: StPayment): PaymentForModal => ({ ...p, lead_name: detail.lead_name, property_name: detail.property_name });
  const openPayment = (p: StPayment) => {
    if (detail.is_cancelled || p.payment_status === "REJECTED") return; // final — nothing to change
    if (p.payment_status === "COMPLETED") setEditingPayment(forModal(p));
    else setAdvancing(forModal(p));
  };
  const brokerageOf = (t: StBrokerageType) => detail.brokerages.find(x => x.type === t);
  const missing = detail.is_cancelled ? [] : detail.brokerage_type.filter(t => !brokerageOf(t));
  const basic = brokerageOf("BASIC");

  const paymentColumns: WebColumn<StPayment>[] = [
    { key: "invoice", header: "Invoice Number", width: 130, render: p => <Text style={stStyles.cellStrong}>{p.invoice_number || "-"}</Text> },
    { key: "type", header: "Brokerage Type", width: 110, render: p => <Text style={stStyles.cell}>{typeLabel(p.brokerage_type)}</Text> },
    { key: "pct", header: "Brokerage Percent", width: 110, render: p => <Text style={stStyles.cell}>{pctText(p.brokerage_percentage)}</Text> },
    { key: "value", header: "Brokerage Value", width: 130, render: p => <Text style={stStyles.cell}>{inr(p.brokerage_value)}</Text> },
    { key: "status", header: "Status", width: 130, render: p => <PaymentStatusBadge status={p.payment_status} /> },
    { key: "go", header: "", width: 32, render: () => <ChevronRight size={15} color={colors.textFaint} /> }
  ];

  const brokerageColumns: WebColumn<StBookingBrokerage>[] = [
    {
      key: "type", header: "Brokerage Type", width: 130, render: b => (
        <View style={styles.typeCell}>
          {collapsed.has(b.brokerageId) ? <ChevronRight size={15} color={colors.textSoft} /> : <ChevronDown size={15} color={colors.textSoft} />}
          <Text style={stStyles.cellStrong}>{typeLabel(b.type)}</Text>
        </View>
      )
    },
    { key: "pct", header: "Brokerage Percent", width: 110, render: b => <Text style={stStyles.cell}>{pctText(b.percentage)}</Text> },
    { key: "value", header: "Brokerage Value", width: 130, render: b => <Text style={stStyles.cell}>{inr(b.value)}</Text> },
    { key: "status", header: "Status", width: 120, render: b => <BrokerageStatusBadge status={b.status} /> },
    { key: "outstanding", header: "Brokerage Outstanding", width: 140, render: b => <Text style={stStyles.cell}>{inr(num(b.value) - num(b.received))}</Text> }
  ];

  return (
    <View style={styles.page}>
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); setRetry(n => n + 1); }} />}
      >
        {/* Lead + actions */}
        <View style={styles.card}>
          <View style={styles.headRow}>
            <UserCircle2 size={26} color={colors.textMid} strokeWidth={1.5} />
            <View style={{ flex: 1 }}>
              <Text style={styles.name} numberOfLines={2}>{detail.lead_name}</Text>
              {detail.is_cancelled && <Text style={styles.cancelled}>Cancelled</Text>}
            </View>
            {!detail.is_cancelled && (
              <Pressable onPress={() => onEdit(detail)} style={({ pressed }) => [styles.editBtn, pressed && { opacity: 0.8 }]}>
                <Pencil size={14} color={colors.white} />
                <Text style={styles.editText}>Edit</Text>
              </Pressable>
            )}
          </View>

          {missing.length > 0 && (
            <View style={styles.warn}>
              <Text style={styles.warnText}>Brokerage not added for {missing.map(typeLabel).join(", ")}. Add it from Edit Booking Details.</Text>
            </View>
          )}

          <View style={styles.grid}>
            <Item label="Phone Number" value={phoneText(detail.lead_phone_number)} />
            <Item label="Email Id" value={detail.lead_email || "-"} />
            <Item label="Property Purchased" value={detail.property_name} />
            <Item label="Agreement Value" value={inr(detail.agreement_value)} />
            <Item label="Cashback" value={detail.cashback ? inr(detail.cashback_amount) : "No"} />
            <Item label="Booking Date" value={detail.booking_date} />
            <Item label="Unit Number" value={detail.unit_number} />
            <Item label="Property Type" value={detail.bhk_type} />
            <Item label="Brokerage %age" value={basic ? pctText(basic.percentage) : "-"} />
            <Item label="Property Area" value={detail.property_area ? `${amt(detail.property_area)} Sqft.` : "-"} />
            <Item label="Salesperson" value={detail.salesperson_name} />
            <Item label="Shared With" value={detail.shared_with_name || "—"} />
            <Item label="Source" value={detail.source || "-"} />
          </View>
        </View>

        {/* Brokerage Details */}
        <View style={styles.card}>
          <Text style={styles.section}>Brokerage Details</Text>
          <View style={styles.grid}>
            {([["BASIC", "Brokerage"], ["AOP", "AOP"], ["NRI", "NRI"]] as const).map(([t, label]) => {
              const b = brokerageOf(t);
              return (
                <React.Fragment key={t}>
                  <Item label={`${label} Percent`} value={b ? pctText(b.percentage) : "-"} />
                  <Item label={`${label} Value`} value={b ? amt(b.value) : "-"} />
                </React.Fragment>
              );
            })}
          </View>
        </View>

        {/* Payments & Invoicing Details */}
        {detail.brokerages.length === 0 ? (
          <View style={styles.card}>
            <Text style={styles.section}>Payments & Invoicing Details</Text>
            <Text style={styles.muted}>Add the brokerage first, then split it into payments here.</Text>
          </View>
        ) : (
          <WebTable
            columns={brokerageColumns}
            rows={detail.brokerages}
            rowKey={b => b.brokerageId}
            stickyFirst
            onRowPress={b => toggle(b.brokerageId)}
            rowBackground={() => "#F8FAFC"}
            toolbar={<View style={stStyles.tableHead}><Text style={stStyles.tableTitle}>Payments & Invoicing Details</Text></View>}
            renderAfterRow={b => {
              if (collapsed.has(b.brokerageId)) return null;
              const payments = detail.payments.filter(p => p.brokerage_id === b.brokerageId);
              const left = num(b.value) - num(b.allocated);
              return (
                <View style={styles.sub}>
                  {payments.length === 0
                    ? <Text style={styles.muted}>No payments yet.</Text>
                    : <WebTable bare columns={paymentColumns} rows={payments} rowKey={p => p.payment_id} onRowPress={openPayment} />}
                  {!detail.is_cancelled && left > 0 && (
                    <Pressable onPress={() => onAddPayment(brokerageRowFor(detail, b))} hitSlop={6} style={styles.addPay}>
                      <Plus size={14} color={colors.navy} />
                      <Text style={styles.addPayText}>Add Payment ({inr(left)} left)</Text>
                    </Pressable>
                  )}
                </View>
              );
            }}
          />
        )}

        {!detail.is_cancelled && (
          <Pressable onPress={cancelBooking} hitSlop={6} style={styles.cancelLink}>
            <Text style={styles.cancelLinkText}>Cancel this booking</Text>
          </Pressable>
        )}
      </ScrollView>

      <AdvancePaymentDialog
        payment={advancing}
        onClose={() => setAdvancing(null)}
        onSaved={() => { const raised = advancing?.payment_status === "PENDING"; setAdvancing(null); saved(raised ? "Invoice raised." : "Payment updated."); }}
      />
      <EditPaymentDialog payment={editingPayment} onClose={() => setEditingPayment(null)} onSaved={() => { setEditingPayment(null); saved("Payment updated."); }} />
      <ConfirmDialog request={confirmReq} onClose={() => setConfirmReq(null)} />
      <Toast toast={toast.toast} onDone={toast.clear} />
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.page },
  center: { alignItems: "center", justifyContent: "center" },
  content: { padding: 14, gap: 14, paddingBottom: 40 },
  card: { backgroundColor: colors.white, borderRadius: 16, borderWidth: 1, borderColor: "#E9EEF5", padding: 16, gap: 16 },
  headRow: { flexDirection: "row", alignItems: "center", gap: 10 },
  name: { fontSize: 17, fontWeight: "700", color: colors.text },
  cancelled: { fontSize: 11.5, fontWeight: "700", color: colors.textSoft, marginTop: 2 },
  editBtn: { flexDirection: "row", alignItems: "center", gap: 6, height: 36, paddingHorizontal: 14, borderRadius: 9, backgroundColor: colors.primary },
  editText: { fontSize: 13, fontWeight: "600", color: colors.white },
  warn: { backgroundColor: "#FEF2F2", borderWidth: 1, borderColor: "#FECACA", borderRadius: 10, padding: 10 },
  warnText: { fontSize: 12, fontWeight: "600", color: "#B91C1C" },
  grid: { flexDirection: "row", flexWrap: "wrap", rowGap: 18 },
  item: { width: "50%", paddingRight: 12, gap: 5 },
  itemLabel: { fontSize: 11.5, fontWeight: "500", color: colors.textSoft },
  itemValue: { fontSize: 13.5, color: colors.text },
  dash: { color: colors.textFaint },
  section: { fontSize: 15, fontWeight: "700", color: colors.text },
  muted: { fontSize: 12.5, color: colors.textFaint, paddingVertical: 6 },
  typeCell: { flexDirection: "row", alignItems: "center", gap: 6 },
  sub: { paddingLeft: 18, paddingRight: 6, paddingTop: 4, paddingBottom: 12, gap: 6, backgroundColor: colors.white },
  addPay: { flexDirection: "row", alignItems: "center", gap: 4, paddingVertical: 8, paddingHorizontal: 4, alignSelf: "flex-start" },
  addPayText: { fontSize: 12.5, fontWeight: "700", color: colors.navy },
  cancelLink: { alignSelf: "center", paddingVertical: 8 },
  cancelLinkText: { fontSize: 13, fontWeight: "600", color: colors.error }
});
