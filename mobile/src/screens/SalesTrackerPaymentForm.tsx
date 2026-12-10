// Sales PNL → Create Payment as a full page (website PaymentModals.tsx AddPaymentModal):
// pick lead → booked property → brokerage type, then the invoice number and %;
// amount, tax and total are worked out from the agreement value.
import React, { useEffect, useMemo, useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { apiStCreatePayment, apiStListBrokerages, StBrokerageRow, StTaxType } from "../apiSalesTracker";
import { inr, num, parseNum, pctText, round, typeLabel } from "../salesTracker";
import SelectField from "../components/SelectField";
import KeyboardPage from "../components/KeyboardPage";
import { Buttons, Calc, DateField, Field, FormError, Input } from "../components/SalesTrackerParts";
import { colors } from "../theme";

const TAX_OPTIONS: { value: StTaxType; label: string }[] = [
  { value: "IGST", label: "IGST @ 18%" },
  { value: "CGST_SGST", label: "CGST 9% + SGST 9%" }
];
const todayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const leadKeyOf = (r: StBrokerageRow) => `${r.lead_name}|${r.lead_phone_number}`;

function Line({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <View style={styles.line}>
      <Text style={strong ? styles.lineStrong : styles.lineText}>{label}</Text>
      <Text style={strong ? styles.lineStrong : styles.lineText}>{value}</Text>
    </View>
  );
}

export default function SalesTrackerPaymentForm({ preset, onClose, onSaved }: {
  /** Opened from a booking's brokerage: lead, property and type are pre-picked. */
  preset?: StBrokerageRow;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [open, setOpen] = useState<StBrokerageRow[]>(preset ? [preset] : []);
  const [loading, setLoading] = useState(!preset);
  const [paymentDate, setPaymentDate] = useState("");
  const [leadKey, setLeadKey] = useState(preset ? leadKeyOf(preset) : "");
  const [bookingId, setBookingId] = useState(preset?.booking_id ?? "");
  const [type, setType] = useState<string>(preset?.brokerage_type ?? "");
  const [invoiceNumber, setInvoiceNumber] = useState("");
  const [percentage, setPercentage] = useState("");
  const [tax, setTax] = useState<StTaxType>("IGST");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const clearErr = (k: string) => setErrors(e => (e[k] ? { ...e, [k]: "" } : e));

  useEffect(() => {
    if (preset) return;
    let active = true;
    apiStListBrokerages({}, 1, 1000, true)
      .then(r => { if (active) setOpen(r.rows); })
      .catch(err => { console.warn("Could not load brokerages:", err); if (active) setServerError("Couldn't load bookings. Go back and try again."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [preset]);

  // Leads that still have brokerage left to split.
  const leadOptions = useMemo(() => {
    const m = new Map<string, { value: string; label: string }>();
    open.forEach(r => { const k = leadKeyOf(r); if (!m.has(k)) m.set(k, { value: k, label: `${r.lead_name} · ${r.lead_phone_number}` }); });
    return Array.from(m.values());
  }, [open]);
  // That lead's booked properties (one per booking).
  const propertyOptions = useMemo(() => {
    const m = new Map<string, { value: string; label: string }>();
    open.filter(r => leadKeyOf(r) === leadKey).forEach(r => {
      if (!m.has(r.booking_id)) m.set(r.booking_id, { value: r.booking_id, label: `${r.property_name} · ${r.unit_number}` });
    });
    return Array.from(m.values());
  }, [open, leadKey]);

  const bookingRows = open.filter(r => r.booking_id === bookingId);
  const typeOptions = bookingRows.map(r => ({ value: r.brokerage_type, label: typeLabel(r.brokerage_type) }));
  const selected = bookingRows.find(r => r.brokerage_type === type);
  const agreement = num(selected?.agreement_value ?? bookingRows[0]?.agreement_value);
  const leftPct = selected ? round(num(selected.broker_percentage) - num(selected.allocated_percentage), 4) : 0;
  const leftValue = selected ? round(num(selected.value) - num(selected.allocated), 2) : 0;

  // Brokerage = % × agreement value; tax 18% (IGST, or CGST 9% + SGST 9%).
  const p = parseNum(percentage);
  const amount = p > 0 && agreement > 0 ? round((agreement * p) / 100, 2) : 0;
  const taxAmount = round(amount * 0.18, 2);
  const half = round(amount * 0.09, 2);
  const total = round(amount + taxAmount, 2);

  const pickBooking = (id: string) => {
    setBookingId(id);
    const types = open.filter(r => r.booking_id === id);
    setType(types.length === 1 ? types[0].brokerage_type : "");
  };
  const pickLead = (key: string) => {
    setLeadKey(key);
    const bookings = Array.from(new Set(open.filter(r => leadKeyOf(r) === key).map(r => r.booking_id)));
    if (bookings.length === 1) pickBooking(bookings[0]);
    else { setBookingId(""); setType(""); }
  };

  const submit = async () => {
    const e: Record<string, string> = {};
    if (!paymentDate) e.date = "Select the payment date";
    if (!leadKey) e.lead = "Select the lead";
    if (!bookingId) e.property = "Select the property";
    if (!selected) e.type = "Select the brokerage type";
    if (!invoiceNumber.trim()) e.number = "Enter the invoice number";
    if (!(p > 0)) e.percentage = "Enter the brokerage %";
    else if (selected && p > leftPct) e.percentage = `Only ${leftPct}% is left to split`;
    else if (selected && amount > leftValue) e.percentage = `Only ${inr(leftValue)} is left to split`;
    setErrors(e);
    if (Object.keys(e).length) { setServerError("Fix the highlighted fields."); return; }

    setSaving(true);
    setServerError(null);
    try {
      // The server works the tax out again from the amount and saves it with the payment.
      await apiStCreatePayment({ brokerageId: selected!.brokerage_id, percentage: p, value: amount, invoiceNumber: invoiceNumber.trim(), taxType: tax });
      onSaved();
    } catch (err) {
      setServerError(err instanceof Error ? err.message : "Could not create the payment.");
    } finally {
      setSaving(false);
    }
  };

  const locked = !!preset;
  return (
    <KeyboardPage style={styles.page}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <FormError message={serverError} />

        <View style={styles.card}>
          <Text style={styles.section}>Payment For</Text>
          <DateField label="Payment Date" required value={paymentDate} onChange={setPaymentDate} max={todayIso()} error={errors.date} />
          {locked ? (
            <>
              <Field label="Lead"><Input value={`${preset.lead_name} · ${preset.lead_phone_number}`} editable={false} /></Field>
              <Field label="Property"><Input value={`${preset.property_name} · ${preset.unit_number}`} editable={false} /></Field>
              <Field label="Brokerage Type" hint={`${pctText(leftPct)} · ${inr(leftValue)} left to split`}><Input value={typeLabel(preset.brokerage_type)} editable={false} /></Field>
            </>
          ) : (
            <>
              <SelectField label="Select Lead" required placeholder={loading ? "Loading…" : "Search for leads who have booked"} options={leadOptions} value={leadKey} onChange={pickLead} error={errors.lead} />
              <SelectField label="Select Property" required placeholder={leadKey ? "Search for property booked" : "Select the lead first"} options={propertyOptions} value={bookingId} onChange={pickBooking} error={errors.property} />
              <View>
                <SelectField label="Select Brokerage Type" required placeholder={bookingId ? "Select brokerage type, e.g. Basic" : "Select the property first"} options={typeOptions} value={type} onChange={setType} error={errors.type} />
                {selected && !errors.type && <Text style={styles.hint}>{pctText(leftPct)} · {inr(leftValue)} left to split</Text>}
              </View>
            </>
          )}
        </View>

        <View style={styles.card}>
          <Text style={styles.section}>Invoice</Text>
          <Field label="Invoice Number" required error={errors.number}>
            <Input value={invoiceNumber} onChange={v => { setInvoiceNumber(v); clearErr("number"); }} placeholder="Input invoice number" maxLength={60} bad={!!errors.number} />
          </Field>
          <View style={styles.pair}>
            <View style={styles.flex}>
              <Field label="Brokerage %" required error={errors.percentage}>
                <Input numeric value={percentage} onChange={v => { setPercentage(v); clearErr("percentage"); }} placeholder="e.g. 1.5" bad={!!errors.percentage} />
              </Field>
            </View>
            <View style={styles.flex}>
              <Field label="Brokerage Amount">
                <Calc value={amount ? inr(amount) : ""} placeholder="Calculated" />
              </Field>
            </View>
          </View>
          {agreement > 0 && amount > 0 && <Text style={styles.hint}>{p}% of agreement value {inr(agreement)}</Text>}
          <SelectField label="Add Tax" placeholder="Select tax" options={TAX_OPTIONS} value={tax} onChange={v => setTax(v as StTaxType)} />
        </View>

        {/* Worked-out breakup (website: Total Tax / CGST / SGST / Total boxes) */}
        <View style={styles.breakup}>
          <Text style={[styles.section, { paddingHorizontal: 12, paddingTop: 8, paddingBottom: 10 }]}>Amount Breakup</Text>
          <View style={styles.breakupBody}>
            <Line label="Brokerage Amount" value={inr(amount)} />
            {tax === "CGST_SGST" ? (
              <>
                <Line label="CGST @ 9%" value={inr(amount ? half : 0)} />
                <Line label="SGST @ 9%" value={inr(amount ? half : 0)} />
              </>
            ) : (
              <Line label="IGST @ 18%" value={inr(amount ? taxAmount : 0)} />
            )}
            <Line label="Total Tax Amount" value={inr(amount ? taxAmount : 0)} />
            <View style={styles.rule} />
            <Line label="Total Brokerage Amount" value={inr(amount ? total : 0)} strong />
          </View>
        </View>

        <Buttons confirm={saving ? "Creating…" : "Create"} onCancel={onClose} onConfirm={submit} busy={saving} />
      </ScrollView>
    </KeyboardPage>
  );
}

const styles = StyleSheet.create({
  page: { backgroundColor: colors.page },
  content: { padding: 14, gap: 14, paddingBottom: 40 },
  flex: { flex: 1 },
  pair: { flexDirection: "row", gap: 10 },
  card: { backgroundColor: colors.white, borderRadius: 16, borderWidth: 1, borderColor: "#E9EEF5", padding: 16, gap: 14 },
  section: { fontSize: 15, fontWeight: "700", color: colors.text },
  hint: { fontSize: 11.5, color: colors.textFaint, marginTop: 4 },
  breakup: { backgroundColor: "#F1F5F9", borderRadius: 20, padding: 6 },
  breakupBody: { backgroundColor: colors.white, borderRadius: 15, paddingHorizontal: 16, paddingVertical: 16, gap: 11 },
  line: { flexDirection: "row", justifyContent: "space-between", gap: 10 },
  lineText: { fontSize: 13, color: colors.textMid, fontVariant: ["tabular-nums"] },
  lineStrong: { fontSize: 15, fontWeight: "800", color: colors.text, fontVariant: ["tabular-nums"] },
  rule: { height: 1, backgroundColor: colors.border }
});
