// Shared pieces for Finance → Sales PNL in the app: status badges, the
// header filters, search box, form fields, confirm dialog and a toast —
// the phone versions of the website's components/finance/stShared.tsx.
import React, { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Animated, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { AlertTriangle, CalendarDays, Check, CheckCircle2, Filter, House, Search, X } from "lucide-react-native";
import { StBookingStage, StBrokerageStatus, StPaymentStatus } from "../apiSalesTracker";
import {
  BROKERAGE_STATUS_LABEL, BROKERAGE_TONE, FilterState, MONTH_OPTIONS, Lookups, PAYMENT_FILTER_STATUSES, PAYMENT_STATUS_LABEL,
  PAYMENT_TONE, STAGE_LABEL, STAGE_TONE, TONES, Tone
} from "../salesTracker";
import { colors } from "../theme";
import CenterDialog, { dialogStyles } from "./CenterDialog";
import MultiSelect from "./MultiSelect";
import RangePicker from "./RangePicker";
import { SearchSelect } from "./SearchSelect";
import SelectField from "./SelectField";
import { DatePickerDialog } from "./AppDateTimePickers";

// ---------------------------------------------------------------- badges

export function Badge({ tone, text, check }: { tone: Tone; text: string; check?: boolean }) {
  const t = TONES[tone];
  return (
    <View style={[styles.badge, { backgroundColor: t.bg }]}>
      {check && <Check size={11} color={t.fg} strokeWidth={3} />}
      <Text style={[styles.badgeText, { color: t.fg }]} numberOfLines={1}>{text}</Text>
    </View>
  );
}
export const StageBadge = ({ stage }: { stage: StBookingStage }) => <Badge tone={STAGE_TONE[stage]} text={STAGE_LABEL[stage]} />;
export const BrokerageStatusBadge = ({ status }: { status: StBrokerageStatus }) => <Badge tone={BROKERAGE_TONE[status]} text={BROKERAGE_STATUS_LABEL[status]} />;
export const PaymentStatusBadge = ({ status }: { status: StPaymentStatus }) => (
  <Badge tone={PAYMENT_TONE[status]} text={PAYMENT_STATUS_LABEL[status]} check={status === "COMPLETED"} />
);

// ---------------------------------------------------------------- page bits

const icon = (I: typeof House) => <I size={16} color={colors.link} />;

/** Payment Status (Overview) · Date Range · Property · Month — the website's header buttons. */
export function HeaderFilters({ value, onChange, lookups, noMonth = false, paymentStatus = false }: {
  value: FilterState;
  onChange: (f: FilterState) => void;
  lookups: Lookups;
  noMonth?: boolean;
  paymentStatus?: boolean;
}) {
  const set = (patch: Partial<FilterState>) => onChange({ ...value, ...patch });
  return (
    <View style={styles.filters}>
      {paymentStatus && (
        <MultiSelect
          variant="toolbar-icon"
          icon={icon(Filter)}
          label="Payment Status"
          options={PAYMENT_FILTER_STATUSES.map(s => ({ value: s, label: PAYMENT_STATUS_LABEL[s] }))}
          selected={value.paymentStatus}
          onChange={v => set({ paymentStatus: v })}
        />
      )}
      <RangePicker variant="toolbar" value={value.dateRange} onChange={v => set({ dateRange: v })} emptyLabel="All Time" />
      <MultiSelect variant="toolbar-icon" icon={icon(House)} label="Property" options={lookups.properties} selected={value.propertyId} onChange={v => set({ propertyId: v })} />
      {!noMonth && <MonthSelect value={value.month} onChange={v => set({ month: v })} />}
    </View>
  );
}

export function MonthSelect({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return <SearchSelect variant="toolbar" label="Month" placeholder="Month" options={MONTH_OPTIONS} value={value} onChange={onChange} clearable />;
}

/** Underlined search box (website "Search lead, phone, unit..."). */
export function SearchBox({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  return (
    <View style={styles.search}>
      <Search size={16} color={colors.textFaint} />
      <TextInput
        value={value}
        onChangeText={onChange}
        placeholder={placeholder}
        placeholderTextColor={colors.textFaint}
        style={styles.searchInput}
        autoCorrect={false}
        autoCapitalize="none"
        returnKeyType="search"
      />
      {value !== "" && <Pressable onPress={() => onChange("")} hitSlop={10} accessibilityLabel="Clear search"><X size={15} color={colors.textSoft} /></Pressable>}
    </View>
  );
}

/** Red "Delete (n)" button shown while rows are ticked. */
export function DeleteButton({ count, busy, onPress }: { count: number; busy: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} disabled={busy} style={({ pressed }) => [styles.deleteBtn, (pressed || busy) && styles.pressed]}>
      <Text style={styles.deleteText}>{busy ? "Deleting..." : `Delete (${count})`}</Text>
    </Pressable>
  );
}

/** "Couldn't load …" with Retry, inside a table card. */
export function ListError({ text, onRetry }: { text: string; onRetry: () => void }) {
  return (
    <View style={styles.listError}>
      <AlertTriangle size={20} color="#F59E0B" />
      <Text style={styles.listErrorText}>{text}</Text>
      <Pressable onPress={onRetry} style={styles.retry}><Text style={styles.retryText}>Retry</Text></Pressable>
    </View>
  );
}

export const Empty = ({ text }: { text: string }) => <Text style={styles.empty}>{text}</Text>;

// ---------------------------------------------------------------- confirm + toast

export interface ConfirmRequest {
  title: string;
  message: string;
  confirmLabel: string;
  cancelLabel?: string;
  danger?: boolean;
  onConfirm: () => Promise<void> | void;
}

/** Cancel / Delete pop-up (website useDialog().confirm). */
export function ConfirmDialog({ request, onClose }: { request: ConfirmRequest | null; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const run = async () => {
    if (!request) return;
    setBusy(true);
    try { await request.onConfirm(); } finally { setBusy(false); onClose(); }
  };
  return (
    <CenterDialog
      open={!!request}
      title={request?.title}
      onClose={busy ? () => {} : onClose}
      footer={
        <View style={dialogStyles.footer}>
          <Pressable onPress={onClose} disabled={busy} style={[dialogStyles.btnGhost, busy && dialogStyles.disabled]}>
            <Text style={dialogStyles.btnGhostText}>{request?.cancelLabel ?? "Cancel"}</Text>
          </Pressable>
          <Pressable onPress={run} disabled={busy} style={[dialogStyles.btnPrimary, request?.danger && styles.dangerBtn, busy && dialogStyles.disabled]}>
            {busy ? <ActivityIndicator color={colors.white} /> : <Text style={dialogStyles.btnPrimaryText}>{request?.confirmLabel}</Text>}
          </Pressable>
        </View>
      }
    >
      <Text style={styles.confirmText}>{request?.message}</Text>
    </CenterDialog>
  );
}

export type ToastKind = "success" | "error";
export function useToast() {
  const [toast, setToast] = useState<{ id: number; text: string; kind: ToastKind } | null>(null);
  const show = (text: string, kind: ToastKind = "success") => setToast({ id: Date.now(), text, kind });
  return { toast, show, clear: () => setToast(null) };
}

/** Small banner at the bottom that fades out after a moment. */
export function Toast({ toast, onDone }: { toast: { id: number; text: string; kind: ToastKind } | null; onDone: () => void }) {
  const [opacity] = useState(() => new Animated.Value(0));
  const doneRef = useRef(onDone);
  useEffect(() => { doneRef.current = onDone; }, [onDone]);
  useEffect(() => {
    if (!toast) return;
    opacity.setValue(0);
    const a = Animated.sequence([
      Animated.timing(opacity, { toValue: 1, duration: 180, useNativeDriver: true }),
      Animated.delay(2200),
      Animated.timing(opacity, { toValue: 0, duration: 250, useNativeDriver: true })
    ]);
    a.start(({ finished }) => { if (finished) doneRef.current(); });
    return () => a.stop();
  }, [toast, opacity]);
  if (!toast) return null;
  const ok = toast.kind === "success";
  return (
    <Animated.View pointerEvents="none" style={[styles.toast, ok ? styles.toastOk : styles.toastErr, { opacity }]}>
      {ok ? <CheckCircle2 size={16} color="#15803D" /> : <AlertTriangle size={16} color="#B91C1C" />}
      <Text style={[styles.toastText, { color: ok ? "#14532D" : "#7F1D1D" }]}>{toast.text}</Text>
    </Animated.View>
  );
}

// ---------------------------------------------------------------- form fields

export function Field({ label, required, error, hint, children }: { label: string; required?: boolean; error?: string; hint?: string; children: React.ReactNode }) {
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}{required && <Text style={styles.star}> *</Text>}</Text>
      {children}
      {error ? <Text style={styles.error}>{error}</Text> : hint ? <Text style={styles.hint}>{hint}</Text> : null}
    </View>
  );
}

export function Input({ value, onChange, placeholder, numeric, bad, maxLength, editable = true }: {
  value: string; onChange?: (v: string) => void; placeholder?: string; numeric?: boolean; bad?: boolean; maxLength?: number; editable?: boolean;
}) {
  return (
    <TextInput
      value={value}
      onChangeText={onChange}
      placeholder={placeholder}
      placeholderTextColor={colors.textFaint}
      keyboardType={numeric ? "decimal-pad" : "default"}
      maxLength={maxLength}
      editable={editable}
      style={[styles.input, bad && styles.inputBad, !editable && styles.inputReadOnly]}
    />
  );
}

/** A worked-out amount (read only). */
export function Calc({ value, placeholder = "Example ₹ 1,18,000" }: { value: string; placeholder?: string }) {
  return (
    <View style={[styles.input, styles.inputReadOnly, styles.calc]}>
      <Text style={[styles.calcText, !value && styles.placeholder]}>{value || placeholder}</Text>
    </View>
  );
}

/** A date box that opens the app's calendar. Value "YYYY-MM-DD". */
export function DateField({ label, required, value, onChange, error, min, max, placeholder = "Select date" }: {
  label: string; required?: boolean; value: string; onChange: (v: string) => void; error?: string; min?: string; max?: string; placeholder?: string;
}) {
  const [open, setOpen] = useState(false);
  const toDate = (s?: string) => (s ? new Date(`${s}T00:00:00`) : undefined);
  return (
    <Field label={label} required={required} error={error}>
      <Pressable onPress={() => setOpen(true)} style={[styles.input, styles.dateBox, !!error && styles.inputBad]}>
        <CalendarDays size={16} color={colors.textSoft} />
        <Text style={[styles.calcText, !value && styles.placeholder]}>{value ? new Date(`${value}T00:00:00`).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : placeholder}</Text>
      </Pressable>
      <DatePickerDialog open={open} title={label} value={value} min={toDate(min)} max={toDate(max)} onClose={() => setOpen(false)} onPick={onChange} />
    </Field>
  );
}

/** Two-way switch (Cashback No / Yes, Completed / GST Pending). */
export function Toggle<T extends string>({ options, value, onChange }: { options: { value: T; label: string }[]; value: T; onChange: (v: T) => void }) {
  return (
    <View style={styles.toggle}>
      {options.map(o => {
        const on = o.value === value;
        return (
          <Pressable key={o.value} onPress={() => onChange(o.value)} style={[styles.toggleItem, on && styles.toggleOn]}>
            <Text style={[styles.toggleText, on && styles.toggleTextOn]}>{o.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const ADD_NEW = "__add_new__";

/**
 * A dropdown whose last option is "+ Add new…": picking it swaps in a small
 * text box, and Save stores the new value (Property Type / Brokerage Type)
 * for everyone, then selects it.
 */
export function AddableSelect({ label, required, kind, options, value, onChange, onAdd, placeholder, error }: {
  label: string;
  required?: boolean;
  kind: "PROPERTY_TYPE" | "BROKERAGE_TYPE";
  options: { value: string; label: string }[];
  value: string;
  onChange: (v: string) => void;
  onAdd: Lookups["addOption"];
  placeholder: string;
  error?: string;
}) {
  const [adding, setAdding] = useState(false);
  const [text, setText] = useState("");
  const [saving, setSaving] = useState(false);
  const [addError, setAddError] = useState("");
  const save = async () => {
    const v = text.trim();
    if (!v || saving) return;
    setSaving(true);
    setAddError("");
    try {
      await onAdd(kind, v);
      onChange(v);
      setAdding(false);
      setText("");
    } catch (err) {
      setAddError(err instanceof Error ? err.message : "Couldn't save it. Try again.");
    } finally {
      setSaving(false);
    }
  };
  if (adding) {
    return (
      <Field label={label} required={required} error={addError || error}>
        <View style={styles.addRow}>
          <View style={styles.flex}>
            <Input value={text} onChange={setText} placeholder={kind === "PROPERTY_TYPE" ? "New property type" : "New brokerage type"} maxLength={50} />
          </View>
          <Pressable onPress={save} disabled={!text.trim() || saving} style={[styles.smallPrimary, (!text.trim() || saving) && styles.pressed]}>
            <Text style={styles.smallPrimaryText}>{saving ? "Saving…" : "Save"}</Text>
          </Pressable>
          <Pressable onPress={() => { setAdding(false); setAddError(""); }} style={styles.smallGhost}>
            <Text style={styles.smallGhostText}>Cancel</Text>
          </Pressable>
        </View>
      </Field>
    );
  }
  return (
    <SelectField
      label={label}
      required={required}
      placeholder={placeholder}
      options={[...options, { value: ADD_NEW, label: "+ Add new…" }]}
      value={value}
      onChange={v => (v === ADD_NEW ? setAdding(true) : onChange(v))}
      error={error}
    />
  );
}

export function FormError({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <View style={styles.formError}>
      <AlertTriangle size={14} color="#B91C1C" />
      <Text style={styles.formErrorText}>{message}</Text>
    </View>
  );
}

export function Buttons({ cancel = "Cancel", confirm, onCancel, onConfirm, busy, danger }: {
  cancel?: string; confirm: string; onCancel: () => void; onConfirm: () => void; busy?: boolean; danger?: boolean;
}) {
  return (
    <View style={styles.buttons}>
      <Pressable onPress={onCancel} disabled={busy} style={({ pressed }) => [styles.btnGhost, pressed && styles.pressedBg]}>
        <Text style={styles.btnGhostText}>{cancel}</Text>
      </Pressable>
      <Pressable onPress={onConfirm} disabled={busy} style={({ pressed }) => [styles.btnPrimary, danger && styles.dangerBtn, (pressed || busy) && styles.pressed]}>
        {busy ? <ActivityIndicator color={colors.white} /> : <Text style={styles.btnPrimaryText}>{confirm}</Text>}
      </Pressable>
    </View>
  );
}

export const stStyles = StyleSheet.create({
  // A table card's own title row (Recent bookings, Overdue payments …).
  tableHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10, paddingHorizontal: 14, paddingTop: 14, paddingBottom: 10 },
  tableTitle: { flex: 1, fontSize: 15, fontWeight: "700", color: colors.text },
  link: { fontSize: 12, fontWeight: "700", color: colors.textSoft },
  cellStrong: { fontSize: 13, fontWeight: "600", color: colors.text },
  cell: { fontSize: 13, color: colors.textMid },
  cellSub: { fontSize: 11.5, color: colors.textSoft, marginTop: 2 },
  chevron: { alignSelf: "flex-end" }
});

const styles = StyleSheet.create({
  flex: { flex: 1 },
  badge: { flexDirection: "row", alignItems: "center", gap: 3, alignSelf: "flex-start", borderRadius: 999, paddingHorizontal: 8, paddingVertical: 3 },
  badgeText: { fontSize: 11, fontWeight: "700" },
  filters: { flexDirection: "row", flexWrap: "wrap", gap: 8, justifyContent: "flex-end" },
  search: { flexDirection: "row", alignItems: "center", gap: 8, height: 40, borderBottomWidth: 1, borderBottomColor: "#CBD5E1", flex: 1 },
  searchInput: { flex: 1, fontSize: 13.5, color: colors.text, paddingVertical: 0 },
  deleteBtn: { height: 38, paddingHorizontal: 14, borderRadius: 9, borderWidth: 1, borderColor: "#FECACA", backgroundColor: "#FEF2F2", alignItems: "center", justifyContent: "center" },
  deleteText: { fontSize: 13, fontWeight: "700", color: colors.error },
  pressed: { opacity: 0.6 },
  pressedBg: { backgroundColor: "#F8FAFC" },
  listError: { alignItems: "center", gap: 10, paddingVertical: 28 },
  listErrorText: { fontSize: 12.5, fontWeight: "600", color: colors.textMid },
  retry: { height: 36, paddingHorizontal: 18, borderRadius: 9, backgroundColor: colors.primary, alignItems: "center", justifyContent: "center" },
  retryText: { fontSize: 13, fontWeight: "600", color: colors.white },
  empty: { paddingVertical: 28, textAlign: "center", fontSize: 12.5, fontStyle: "italic", color: colors.textFaint },
  confirmText: { paddingHorizontal: 18, paddingVertical: 14, fontSize: 14, lineHeight: 20, color: colors.textMid },
  dangerBtn: { backgroundColor: colors.error },
  toast: { position: "absolute", left: 16, right: 16, bottom: 24, flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 14, paddingVertical: 12, borderRadius: 12, borderWidth: 1, elevation: 4 },
  toastOk: { backgroundColor: "#F0FDF4", borderColor: "#BBF7D0" },
  toastErr: { backgroundColor: "#FEF2F2", borderColor: "#FECACA" },
  toastText: { flex: 1, fontSize: 13, fontWeight: "600" },
  field: { gap: 6 },
  label: { fontSize: 12.5, fontWeight: "600", color: colors.textMid },
  star: { color: "#EF4444" },
  error: { fontSize: 12, color: colors.error },
  hint: { fontSize: 11.5, color: colors.textFaint },
  input: { height: 46, borderWidth: 1, borderColor: colors.border, borderRadius: 11, paddingHorizontal: 12, fontSize: 14, color: colors.text, backgroundColor: colors.white },
  inputBad: { borderColor: "#FCA5A5" },
  inputReadOnly: { backgroundColor: "#F8FAFC" },
  calc: { justifyContent: "center" },
  calcText: { fontSize: 14, color: colors.text },
  placeholder: { color: colors.textFaint },
  dateBox: { flexDirection: "row", alignItems: "center", gap: 8 },
  toggle: { flexDirection: "row", alignSelf: "flex-start", padding: 3, borderRadius: 10, backgroundColor: "#F1F5F9" },
  toggleItem: { paddingHorizontal: 18, height: 36, borderRadius: 8, alignItems: "center", justifyContent: "center" },
  toggleOn: { backgroundColor: colors.white, elevation: 1 },
  toggleText: { fontSize: 13, fontWeight: "600", color: colors.textSoft },
  toggleTextOn: { color: colors.navy },
  addRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  smallPrimary: { height: 46, paddingHorizontal: 14, borderRadius: 10, backgroundColor: colors.primary, alignItems: "center", justifyContent: "center" },
  smallPrimaryText: { fontSize: 13, fontWeight: "600", color: colors.white },
  smallGhost: { height: 46, paddingHorizontal: 12, borderRadius: 10, borderWidth: 1, borderColor: colors.border, alignItems: "center", justifyContent: "center" },
  smallGhostText: { fontSize: 13, fontWeight: "600", color: colors.textMid },
  formError: { flexDirection: "row", gap: 8, alignItems: "center", backgroundColor: "#FEF2F2", borderWidth: 1, borderColor: "#FEE2E2", borderRadius: 10, padding: 10 },
  formErrorText: { flex: 1, fontSize: 12.5, fontWeight: "600", color: "#B91C1C" },
  buttons: { flexDirection: "row", gap: 10, marginTop: 6 },
  btnGhost: { flex: 1, height: 50, borderRadius: 12, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.white, alignItems: "center", justifyContent: "center" },
  btnGhostText: { fontSize: 15, fontWeight: "600", color: colors.text },
  btnPrimary: { flex: 1, height: 50, borderRadius: 12, backgroundColor: colors.primary, alignItems: "center", justifyContent: "center" },
  btnPrimaryText: { fontSize: 15, fontWeight: "600", color: colors.white }
});
