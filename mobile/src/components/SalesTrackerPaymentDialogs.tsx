// Payment pop-ups for Sales PNL (website PaymentsTab StatusChanger +
// PaymentModals AdvancePaymentModal / EditPaymentModal): pick the next
// status, raise the invoice / mark it paid or GST pending, reject, or fix
// the invoice number and dates later.
import React, { useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { Check, ChevronDown } from "lucide-react-native";
import { apiStAdvancePayment, apiStRejectPayment, apiStUpdatePayment, StPaymentRow, StPaymentStatus } from "../apiSalesTracker";
import { PAYMENT_FLOW, inr, inrShort, nextStatuses, num, parseNum, pctText, typeLabel, dateText } from "../salesTracker";
import { toYMD } from "../helpers";
import { colors } from "../theme";
import CenterDialog from "./CenterDialog";
import { Buttons, DateField, Field, FormError, Input, PaymentStatusBadge, Toggle } from "./SalesTrackerParts";

/** What the payment pop-ups need — a Payments-tab row or a booking's own payment. */
export type PaymentForModal = Pick<
  StPaymentRow,
  "payment_id" | "payment_status" | "brokerage_type" | "brokerage_percentage" | "brokerage_value" |
  "invoice_number" | "invoice_raised_date" | "payment_received_date" | "lead_name" | "property_name"
>;

const today = () => toYMD(new Date());

/** The row's status badge with a ▾ — tap to change the status. */
export function StatusTrigger({ status, onPress }: { status: StPaymentStatus; onPress: () => void }) {
  const final = status === "COMPLETED" || status === "REJECTED";
  return (
    <Pressable onPress={onPress} disabled={final} hitSlop={8} style={styles.trigger} accessibilityLabel="Change status">
      <PaymentStatusBadge status={status} />
      {!final && <ChevronDown size={14} color={colors.text} />}
    </Pressable>
  );
}

/**
 * The status list: the current one ticked, only the next step pickable
 * (Pending → Invoice Raised → (GST Pending) → Completed, or Rejected before
 * Completed); the rest say why they can't be picked.
 */
export function StatusMenu({ payment, onClose, onPick }: { payment: PaymentForModal | null; onClose: () => void; onPick: (target: StPaymentStatus) => void }) {
  const status = payment?.payment_status ?? "PENDING";
  const current = PAYMENT_FLOW.indexOf(status);
  const allowed = nextStatuses(status);
  return (
    <CenterDialog open={!!payment} title="Change Status" onClose={onClose}>
      <ScrollView style={{ flexGrow: 0 }} contentContainerStyle={styles.menu}>
        {[...PAYMENT_FLOW, "REJECTED" as StPaymentStatus].map((s, i) => {
          const isCurrent = s === status;
          const isNext = allowed.includes(s);
          const hint = isCurrent ? "Current status"
            : status === "COMPLETED" || status === "REJECTED" ? "This payment can't change any more"
              : i < current ? "A payment can't go back" : isNext ? "" : "Move one step at a time";
          return (
            <Pressable key={s} disabled={!isNext} onPress={() => onPick(s)} style={({ pressed }) => [styles.menuRow, pressed && styles.pressedBg]}>
              <View style={[styles.box, isCurrent && styles.boxOn, !isNext && !isCurrent && styles.faded]}>
                {isCurrent && <Check size={12} color={colors.white} strokeWidth={3} />}
              </View>
              <View style={[styles.menuBody, !isNext && !isCurrent && styles.faded]}>
                <PaymentStatusBadge status={s} />
                {!!hint && <Text style={styles.menuHint}>{hint}</Text>}
              </View>
            </Pressable>
          );
        })}
      </ScrollView>
    </CenterDialog>
  );
}

const summary = (p: PaymentForModal) => `${p.lead_name} · ${typeLabel(p.brokerage_type)} ${pctText(p.brokerage_percentage)} · ${inr(p.brokerage_value)}`;

/** Move a payment one step forward, or reject it. `target` = what was picked in the status list. */
export function AdvancePaymentDialog({ payment, target: picked, onClose, onSaved }: {
  payment: PaymentForModal | null;
  target?: StPaymentStatus;
  onClose: () => void;
  onSaved: (done: StPaymentStatus) => void;
}) {
  const open = !!payment;
  const status = payment?.payment_status ?? "PENDING";
  const rejecting = picked === "REJECTED";
  const raising = status === "PENDING" && !rejecting;
  const canGoGstPending = status === "INVOICE_RAISED" && !rejecting;
  const [target, setTarget] = useState<"GST_PENDING" | "COMPLETED">(picked === "GST_PENDING" ? "GST_PENDING" : "COMPLETED");
  const [date, setDate] = useState(today());
  const [error, setError] = useState("");
  const [serverError, setServerError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  // Reset each time it opens on a payment (while rendering, not in an effect).
  const [openedFor, setOpenedFor] = useState<string | null>(null);
  const key = payment ? `${payment.payment_id}|${picked ?? ""}` : null;
  if (key !== openedFor) {
    setOpenedFor(key);
    setTarget(picked === "GST_PENDING" ? "GST_PENDING" : "COMPLETED");
    setDate(today());
    setError("");
    setServerError(null);
  }
  const toGstPending = canGoGstPending && target === "GST_PENDING";
  const next: StPaymentStatus = rejecting ? "REJECTED" : raising ? "INVOICE_RAISED" : toGstPending ? "GST_PENDING" : "COMPLETED";

  const submit = async () => {
    if (!payment) return;
    if (!rejecting && !toGstPending && !date) { setError(raising ? "Select the invoice raised date" : "Select the payment received date"); return; }
    setSaving(true);
    setServerError(null);
    try {
      if (rejecting) await apiStRejectPayment(payment.payment_id);
      else await apiStAdvancePayment(payment.payment_id, date || today(), undefined, raising ? undefined : target);
      onSaved(next);
    } catch (err) {
      setServerError(err instanceof Error ? err.message : "Could not update the payment.");
    } finally {
      setSaving(false);
    }
  };

  const title = rejecting ? "Reject Payment" : raising ? "Raise Invoice" : "Update Payment";
  const button = rejecting ? "Reject" : raising ? "Raise Invoice" : toGstPending ? "Mark GST Pending" : "Mark Completed";
  return (
    <CenterDialog open={open} title={title} onClose={saving ? () => {} : onClose}>
      {payment && (
        <ScrollView style={{ flexGrow: 0 }} contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
          <Text style={styles.sub}>{summary(payment)}</Text>
          <FormError message={serverError} />
          {canGoGstPending && (
            <Toggle
              options={[{ value: "COMPLETED", label: "Completed" }, { value: "GST_PENDING", label: "GST Pending" }]}
              value={target}
              onChange={setTarget}
            />
          )}
          <View style={styles.flow}>
            <PaymentStatusBadge status={status} />
            <Text style={styles.arrow}>→</Text>
            <PaymentStatusBadge status={next} />
          </View>
          <Text style={styles.line}>Invoice Number: <Text style={styles.strong}>{payment.invoice_number || "—"}</Text></Text>
          {!rejecting && !toGstPending && (
            <DateField
              label={raising ? "Invoice Raised Date" : "Payment Received Date"}
              value={date}
              onChange={v => { setDate(v); setError(""); }}
              error={error}
              max={today()}
              min={raising ? undefined : payment.invoice_raised_date ?? undefined}
            />
          )}
          <Text style={styles.note}>
            {rejecting
              ? "This can't be undone. The amount can be invoiced again as a new payment, and the booking stays In Progress until that money is received."
              : "A payment can only move forward, so this can't be undone. You can still correct the date later."}
          </Text>
          <Buttons confirm={saving ? "Saving…" : button} onCancel={onClose} onConfirm={submit} busy={saving} danger={rejecting} />
        </ScrollView>
      )}
    </CenterDialog>
  );
}

/** Edit a payment: % / value while Pending; invoice number and dates after that. */
export function EditPaymentDialog({ payment, onClose, onSaved }: { payment: PaymentForModal | null; onClose: () => void; onSaved: () => void }) {
  const pending = payment?.payment_status === "PENDING";
  const completed = payment?.payment_status === "COMPLETED";
  const [percentage, setPercentage] = useState("");
  const [value, setValue] = useState("");
  const [invoiceNumber, setInvoiceNumber] = useState("");
  const [invoiceDate, setInvoiceDate] = useState("");
  const [receivedDate, setReceivedDate] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [openedFor, setOpenedFor] = useState<string | null>(null);
  const key = payment?.payment_id ?? null;
  if (key !== openedFor) {
    setOpenedFor(key);
    setPercentage(payment ? String(num(payment.brokerage_percentage)) : "");
    setValue(payment ? String(num(payment.brokerage_value)) : "");
    setInvoiceNumber(payment?.invoice_number ?? "");
    setInvoiceDate(payment?.invoice_raised_date ?? "");
    setReceivedDate(payment?.payment_received_date ?? "");
    setErrors({});
    setServerError(null);
  }

  const submit = async () => {
    if (!payment) return;
    const e: Record<string, string> = {};
    const p = parseNum(percentage);
    const v = parseNum(value);
    if (!invoiceNumber.trim()) e.number = "Enter the invoice number";
    if (pending) {
      if (!(p > 0)) e.percentage = "Enter the %";
      if (!(v > 0)) e.value = "Enter the value";
    } else {
      if (!invoiceDate) e.invoice = "Select the invoice raised date";
      if (completed && !receivedDate) e.received = "Select the payment received date";
      if (completed && invoiceDate && receivedDate && receivedDate < invoiceDate) e.received = "Can't be before the invoice date";
    }
    setErrors(e);
    if (Object.keys(e).length) return;
    setSaving(true);
    setServerError(null);
    try {
      await apiStUpdatePayment(
        payment.payment_id,
        pending
          ? { percentage: p, value: v, invoiceNumber: invoiceNumber.trim() }
          : { invoiceNumber: invoiceNumber.trim(), invoiceRaisedDate: invoiceDate, ...(completed ? { paymentReceivedDate: receivedDate } : {}) }
      );
      onSaved();
    } catch (err) {
      setServerError(err instanceof Error ? err.message : "Could not save the payment.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <CenterDialog open={!!payment} title="Edit Payment" onClose={saving ? () => {} : onClose}>
      {payment && (
        <ScrollView style={{ flexGrow: 0 }} contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
          <Text style={styles.sub}>{payment.lead_name} · {payment.property_name} · {typeLabel(payment.brokerage_type)}</Text>
          <FormError message={serverError} />
          {!pending && <Text style={styles.note}>{pctText(payment.brokerage_percentage)} · {inr(payment.brokerage_value)} — the amount can&apos;t change once the invoice is raised.</Text>}
          <Field label="Invoice Number" error={errors.number}>
            <Input value={invoiceNumber} onChange={setInvoiceNumber} maxLength={60} bad={!!errors.number} />
          </Field>
          {pending ? (
            <View style={styles.two}>
              <View style={styles.half}>
                <Field label="Brokerage %" error={errors.percentage}><Input value={percentage} onChange={setPercentage} numeric bad={!!errors.percentage} /></Field>
              </View>
              <View style={styles.half}>
                <Field label="Value (₹)" error={errors.value} hint={inrShort(parseNum(value))}><Input value={value} onChange={setValue} numeric bad={!!errors.value} /></Field>
              </View>
            </View>
          ) : (
            <>
              <DateField label="Invoice Raised Date" value={invoiceDate} onChange={setInvoiceDate} error={errors.invoice} max={today()} />
              {completed && <DateField label="Payment Received Date" value={receivedDate} onChange={setReceivedDate} error={errors.received} max={today()} min={invoiceDate || undefined} />}
              <Text style={styles.note}>Raised on {dateText(payment.invoice_raised_date)}{completed ? ` · Received on ${dateText(payment.payment_received_date)}` : ""}</Text>
            </>
          )}
          <Buttons confirm={saving ? "Saving…" : "Save Changes"} onCancel={onClose} onConfirm={submit} busy={saving} />
        </ScrollView>
      )}
    </CenterDialog>
  );
}

const styles = StyleSheet.create({
  trigger: { flexDirection: "row", alignItems: "center", gap: 4, alignSelf: "flex-start" },
  menu: { paddingVertical: 6 },
  menuRow: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 54, paddingHorizontal: 18 },
  menuBody: { flex: 1, gap: 3 },
  menuHint: { fontSize: 11, color: colors.textFaint },
  box: { width: 18, height: 18, borderRadius: 4, borderWidth: 1.5, borderColor: "#94A3B8", alignItems: "center", justifyContent: "center" },
  boxOn: { backgroundColor: colors.navy, borderColor: colors.navy },
  faded: { opacity: 0.45 },
  pressedBg: { backgroundColor: "#F8FAFC" },
  body: { padding: 18, gap: 14 },
  sub: { fontSize: 13, color: colors.textSoft },
  flow: { flexDirection: "row", alignItems: "center", gap: 8 },
  arrow: { fontSize: 13, fontWeight: "700", color: colors.textSoft },
  line: { fontSize: 13, color: colors.textMid },
  strong: { fontWeight: "700", color: colors.text },
  note: { fontSize: 11.5, lineHeight: 16, color: colors.textSoft },
  two: { flexDirection: "row", gap: 10 },
  half: { flex: 1 }
});
