// Sales PNL → a payment's own page (website components/finance/PaymentDetails.tsx):
// invoice / lead / property, the Payment Breakup (tax lines) and the status timeline.
import React, { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { FileText, House, Pencil } from "lucide-react-native";
import { apiStGetBooking, StBookingDetail, StPaymentStatus } from "../apiSalesTracker";
import { MONTHS, PAYMENT_STATUS_LABEL, inr, num, phoneText, shortDate, shortDateTime, typeLabel } from "../salesTracker";
import { ListError, Toast, useToast } from "../components/SalesTrackerParts";
import { AdvancePaymentDialog, EditPaymentDialog, PaymentForModal, StatusMenu, StatusTrigger } from "../components/SalesTrackerPaymentDialogs";
import { afterDialogCloses } from "../components/CenterDialog";
import { colors } from "../theme";

const initials = (name: string) => name.trim().split(/\s+/).slice(0, 2).map(w => w[0]?.toUpperCase() ?? "").join("") || "?";

function InfoItem({ icon, title, sub }: { icon: React.ReactNode; title: string; sub: string }) {
  return (
    <View style={styles.info}>
      <View style={styles.infoIcon}>{icon}</View>
      <View style={{ flex: 1 }}>
        <Text style={styles.infoTitle} numberOfLines={1}>{title || "—"}</Text>
        <Text style={styles.infoSub} numberOfLines={1}>{sub}</Text>
      </View>
    </View>
  );
}

function Line({ label, value, strong, color }: { label: string; value: string; strong?: boolean; color?: string }) {
  return (
    <View style={styles.line}>
      <Text style={strong ? styles.lineStrong : styles.lineText}>{label}</Text>
      <Text style={[strong ? styles.lineStrong : styles.lineText, color ? { color } : null]}>{value}</Text>
    </View>
  );
}

type StepTone = "done" | "todo" | "partial" | "rejected";
const DOT: Record<StepTone, string> = { done: colors.navy, todo: "#CBD5E1", partial: "#FBBF24", rejected: "#EF4444" };
function Step({ tone, title, children, last }: { tone: StepTone; title: React.ReactNode; children?: React.ReactNode; last?: boolean }) {
  return (
    <View style={styles.step}>
      <View style={styles.rail}>
        <View style={[styles.dot, { backgroundColor: DOT[tone] }]} />
        {!last && <View style={styles.railLine} />}
      </View>
      <View style={[styles.stepBody, last && { paddingBottom: 0 }]}>
        {typeof title === "string" ? <Text style={[styles.stepTitle, tone === "todo" && { color: colors.textFaint }]}>{title}</Text> : title}
        {children}
      </View>
    </View>
  );
}

export default function SalesTrackerPaymentDetail({ paymentId, bookingId, refreshSignal, onDataChanged }: {
  paymentId: string;
  bookingId: string;
  refreshSignal: number;
  onDataChanged: () => void;
}) {
  const [booking, setBooking] = useState<StBookingDetail | null>(null);
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const [editing, setEditing] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [advancing, setAdvancing] = useState<StPaymentStatus | null>(null);
  const toast = useToast();

  useEffect(() => {
    let active = true;
    apiStGetBooking(bookingId)
      .then(b => { if (active) { setBooking(b); setError(false); } })
      .catch(err => { console.warn("Could not load payment:", err); if (active) setError(true); })
      .finally(() => { if (active) setRefreshing(false); });
    return () => { active = false; };
  }, [bookingId, refreshSignal, retry]);

  if (error && !booking) return <View style={styles.page}><ListError text="Couldn't load this payment." onRetry={() => setRetry(n => n + 1)} /></View>;
  if (!booking) return <View style={[styles.page, styles.center]}><ActivityIndicator color={colors.primary} /></View>;
  const payment = booking.payments.find(p => p.payment_id === paymentId);
  if (!payment) return <View style={[styles.page, styles.center]}><Text style={styles.muted}>This payment no longer exists.</Text></View>;

  const forModal: PaymentForModal = { ...payment, lead_name: booking.lead_name, property_name: booking.property_name };
  const base = num(payment.brokerage_value);
  const taxLines = payment.tax_type === "IGST"
    ? [{ label: "IGST @ 18%", value: num(payment.igst_amount) }]
    : payment.tax_type === "CGST_SGST"
      ? [{ label: "CGST @ 9%", value: num(payment.cgst_amount) }, { label: "SGST @ 9%", value: num(payment.sgst_amount) }]
      : [{ label: "Tax", value: 0 }];
  const total = num(payment.total_amount) || base;
  const status = payment.payment_status;
  const monthIso = payment.invoice_raised_date ?? payment.created_at;
  const month = monthIso ? MONTHS[Number(monthIso.slice(5, 7)) - 1] : "—";
  const invoiceStepDone = status === "INVOICE_RAISED" || status === "GST_PENDING" || status === "COMPLETED" || (status === "REJECTED" && !!payment.invoice_raised_date);
  const saved = (message: string) => { toast.show(message); onDataChanged(); };

  return (
    <View style={styles.page}>
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); setRetry(n => n + 1); }} />}
      >
        <View style={styles.card}>
          <InfoItem icon={<FileText size={20} color={colors.link} />} title={payment.invoice_number} sub="Invoice Number" />
          <InfoItem icon={<Text style={styles.initials}>{initials(booking.lead_name)}</Text>} title={booking.lead_name} sub={phoneText(booking.lead_phone_number)} />
          <InfoItem icon={<House size={20} color={colors.link} />} title={booking.property_name} sub="Property" />
          {status !== "REJECTED" && (
            <Pressable onPress={() => setEditing(true)} style={({ pressed }) => [styles.editBtn, pressed && { opacity: 0.8 }]}>
              <Pencil size={14} color={colors.white} />
              <Text style={styles.editText}>Edit Payment Details</Text>
            </Pressable>
          )}
        </View>

        {/* Payment Breakup */}
        <View style={styles.breakup}>
          <View style={styles.breakupHead}>
            <View style={{ flex: 1 }}>
              <Text style={styles.section}>Payment Breakup</Text>
              <Text style={styles.muted}>{shortDateTime(payment.created_at)}</Text>
            </View>
            <StatusTrigger status={status} onPress={() => setMenuOpen(true)} />
          </View>
          <View style={styles.breakupBody}>
            <Line label={`${typeLabel(payment.brokerage_type)} Brokerage`} value={inr(base)} />
            <Line label="Month" value={month} />
            <View style={styles.rule} />
            <Line label="Billable Amount" value={inr(base)} />
            {taxLines.map(t => <Line key={t.label} label={t.label} value={inr(t.value)} color={status === "GST_PENDING" ? colors.error : undefined} />)}
            <View style={styles.rule} />
            <Line label="Invoice Amount" value={inr(total)} strong color={status === "REJECTED" ? colors.error : undefined} />
          </View>
        </View>

        {/* Payment Status timeline */}
        <View style={styles.card}>
          <Text style={styles.section}>Payment Status</Text>
          <View>
            <Step tone="done" title="Open"><Text style={styles.stepSub}>{shortDate(payment.created_at.slice(0, 10))}</Text></Step>
            <Step tone={invoiceStepDone ? "done" : "todo"} title="Invoice Raised">
              {!!payment.invoice_raised_date && <Text style={styles.stepSub}>{shortDate(payment.invoice_raised_date)}</Text>}
            </Step>
            {status === "REJECTED" ? (
              <Step tone="rejected" title="Rejected" last>
                {!!payment.rejected_at && <Text style={styles.stepSub}>{shortDate(payment.rejected_at.slice(0, 10))}</Text>}
              </Step>
            ) : status === "GST_PENDING" ? (
              <Step tone="partial" last title={
                <View style={styles.partialRow}>
                  <Text style={styles.stepTitle}>Paid</Text>
                  <View style={styles.partialChip}><Text style={styles.partialText}>Partial Paid</Text></View>
                </View>
              }>
                <Text style={styles.stepSub}>Basic amount paid. GST pending.</Text>
              </Step>
            ) : (
              <Step tone={status === "COMPLETED" ? "done" : "todo"} title="Paid" last>
                {!!payment.payment_received_date && <Text style={styles.stepSub}>{shortDate(payment.payment_received_date)}</Text>}
              </Step>
            )}
          </View>
        </View>
      </ScrollView>

      <StatusMenu payment={menuOpen ? forModal : null} onClose={() => setMenuOpen(false)} onPick={t => { setMenuOpen(false); afterDialogCloses(() => setAdvancing(t)); }} />
      <AdvancePaymentDialog
        payment={advancing ? forModal : null}
        target={advancing ?? undefined}
        onClose={() => setAdvancing(null)}
        onSaved={done => { setAdvancing(null); saved(`Payment marked ${PAYMENT_STATUS_LABEL[done]}.`); }}
      />
      <EditPaymentDialog payment={editing ? forModal : null} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); saved("Payment updated."); }} />
      <Toast toast={toast.toast} onDone={toast.clear} />
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.page },
  center: { alignItems: "center", justifyContent: "center" },
  content: { padding: 14, gap: 14, paddingBottom: 40 },
  card: { backgroundColor: colors.white, borderRadius: 16, borderWidth: 1, borderColor: "#E9EEF5", padding: 16, gap: 16 },
  info: { flexDirection: "row", alignItems: "center", gap: 12 },
  infoIcon: { width: 44, height: 44, borderRadius: 14, backgroundColor: "#EEF2FF", alignItems: "center", justifyContent: "center" },
  initials: { fontSize: 15, fontWeight: "800", color: colors.link },
  infoTitle: { fontSize: 14, fontWeight: "700", color: colors.text },
  infoSub: { fontSize: 11.5, color: colors.textFaint, marginTop: 2 },
  editBtn: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, height: 44, borderRadius: 11, backgroundColor: colors.primary },
  editText: { fontSize: 14, fontWeight: "600", color: colors.white },
  breakup: { backgroundColor: "#F1F5F9", borderRadius: 22, padding: 6, paddingBottom: 8 },
  breakupHead: { flexDirection: "row", alignItems: "flex-start", gap: 10, paddingHorizontal: 14, paddingTop: 12, paddingBottom: 14 },
  breakupBody: { backgroundColor: colors.white, borderRadius: 16, paddingHorizontal: 16, paddingVertical: 18, gap: 12 },
  section: { fontSize: 15, fontWeight: "700", color: colors.text },
  muted: { fontSize: 11.5, color: colors.textSoft, marginTop: 2 },
  line: { flexDirection: "row", justifyContent: "space-between", gap: 10 },
  lineText: { fontSize: 13, color: colors.textMid, fontVariant: ["tabular-nums"] },
  lineStrong: { fontSize: 15, fontWeight: "800", color: colors.text, fontVariant: ["tabular-nums"] },
  rule: { height: 1, backgroundColor: colors.border },
  step: { flexDirection: "row", gap: 14 },
  rail: { width: 12, alignItems: "center" },
  dot: { width: 12, height: 12, borderRadius: 6, marginTop: 3 },
  railLine: { flex: 1, width: 1.5, backgroundColor: colors.border, marginTop: 4 },
  stepBody: { flex: 1, paddingBottom: 24, gap: 4 },
  stepTitle: { fontSize: 14, fontWeight: "700", color: colors.text },
  stepSub: { fontSize: 12, color: colors.textSoft },
  partialRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  partialChip: { borderWidth: 1, borderColor: "#86EFAC", backgroundColor: "#F0FDF4", borderRadius: 5, paddingHorizontal: 6, paddingVertical: 2 },
  partialText: { fontSize: 10.5, fontWeight: "700", color: "#15803D" }
});
