// Sales PNL → Add Booking / Edit Booking Details as a full page (website
// components/finance/BookingModals.tsx: AddBookingModal and BookingModal).
import React, { useEffect, useMemo, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { Check, Plus, Trash2 } from "lucide-react-native";
import {
  apiStBookedLeads, apiStCreateBooking, apiStSaveBrokerage, apiStUpdateBooking,
  StBookedLead, StBookingDetail, StBrokerageType
} from "../apiSalesTracker";
import { inr, inrShort, num, parseNum, pctText, round, typeLabel, useLookups } from "../salesTracker";
import SelectField from "../components/SelectField";
import KeyboardPage from "../components/KeyboardPage";
import { AddableSelect, BrokerageStatusBadge, Buttons, Calc, DateField, Field, FormError, Input, Toggle } from "../components/SalesTrackerParts";
import { colors } from "../theme";

const todayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const propertyTypeOptions = (types: string[], current: string) =>
  (current && !types.includes(current) ? [current, ...types] : types).map(t => ({ value: t, label: t }));

/** Booked leads, approved ones only (Booking Approval), not-yet-tracked first. */
function useApprovedLeads(keepLead?: { id: string; label: string }) {
  const [leads, setLeads] = useState<StBookedLead[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    apiStBookedLeads()
      .then(l => { if (active) setLeads(l); })
      .catch(err => { console.warn("Could not load booked leads:", err); if (active) setError("Couldn't load the Booked leads. Go back and try again."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);
  const options = useMemo(() => {
    const approved = leads.filter(l => l.approval === "APPROVED");
    const fresh = approved.filter(l => !l.has_booking || l.id === keepLead?.id);
    const tracked = approved.filter(l => l.has_booking && l.id !== keepLead?.id);
    const opts = [
      ...fresh.map(l => ({ value: l.id, label: `${l.name} · ${l.phone}` })),
      ...tracked.map(l => ({ value: l.id, label: `${l.name} · ${l.phone} (already in tracker)` }))
    ];
    if (keepLead && !leads.some(l => l.id === keepLead.id)) opts.unshift({ value: keepLead.id, label: keepLead.label });
    return opts;
  }, [leads, keepLead]);
  return { leads, options, loading, error };
}

function Section({ title, sub, children }: { title: string; sub?: string; children: React.ReactNode }) {
  return (
    <View style={styles.card}>
      <View>
        <Text style={styles.section}>{title}</Text>
        {!!sub && <Text style={styles.sub}>{sub}</Text>}
      </View>
      {children}
    </View>
  );
}

// ---------------------------------------------------------------------------
// Add Booking: booking details + brokerage per type in one go
// ---------------------------------------------------------------------------

type TypeRow = { key: number; type: StBrokerageType | ""; percentage: string };

export function SalesTrackerAddBooking({ onClose, onSaved }: {
  onClose: () => void;
  onSaved: (saved: StBookingDetail) => void;
}) {
  const lookups = useLookups();
  const { leads, options: leadOptions, loading: leadsLoading, error: leadsError } = useApprovedLeads();
  const [bookingDate, setBookingDate] = useState("");
  const [leadId, setLeadId] = useState("");
  const [propertyId, setPropertyId] = useState("");
  const [bhkType, setBhkType] = useState("");
  const [agreementValue, setAgreementValue] = useState("");
  const [unitNumber, setUnitNumber] = useState("");
  const [propertyArea, setPropertyArea] = useState("");
  const [source, setSource] = useState("");
  const [rows, setRows] = useState<TypeRow[]>([{ key: 1, type: "BASIC", percentage: "" }]);
  const [salespersonId, setSalespersonId] = useState("");
  const [sharedWithId, setSharedWithId] = useState("");
  const [cashbackAmount, setCashbackAmount] = useState("");
  const [totalPctInput, setTotalPctInput] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const clearErr = (k: string) => setErrors(e => (e[k] ? { ...e, [k]: "" } : e));
  const [serverError, setServerError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const pickLead = (id: string) => {
    setLeadId(id);
    // The lead's own property, when it has one and none is picked yet.
    const lead = leads.find(l => l.id === id);
    if (lead?.property_id && !propertyId) setPropertyId(lead.property_id);
  };

  const agreement = parseNum(agreementValue);
  const amountOf = (pct: string) => {
    const p = parseNum(pct);
    return p > 0 && agreement > 0 ? round((agreement * p) / 100, 2) : 0;
  };
  const typesPct = round(rows.reduce((sum, r) => sum + (parseNum(r.percentage) || 0), 0), 4);
  const totalPct = parseNum(totalPctInput);
  const totalMismatch = totalPct > 0 && Math.round(typesPct * 10000) !== Math.round(totalPct * 10000);

  const usedTypes = rows.map(r => r.type).filter(Boolean);
  const allTypes = lookups.brokerageTypes.map(o => o.value);
  const typeOptionsFor = (row: TypeRow) => lookups.brokerageTypes.filter(o => o.value === row.type || !usedTypes.includes(o.value));
  const setRow = (key: number, patch: Partial<TypeRow>) => setRows(prev => prev.map(r => (r.key === key ? { ...r, ...patch } : r)));
  const addRow = () => {
    const next = allTypes.find(t => !usedTypes.includes(t)) ?? "";
    setRows(prev => [...prev, { key: Date.now(), type: next, percentage: "" }]);
  };

  const submit = async () => {
    const e: Record<string, string> = {};
    const area = parseNum(propertyArea);
    if (!bookingDate) e.date = "Select the booking date";
    if (!leadId) e.lead = "Select the lead";
    if (!propertyId) e.property = "Select the property";
    if (!bhkType.trim()) e.bhk = "Select the property type";
    if (!(agreement > 0)) e.agreement = "Enter the agreement value";
    if (!unitNumber.trim()) e.unit = "Enter the unit number";
    if (propertyArea.trim() && !(area > 0)) e.area = "Enter the area in sq ft";
    if (!salespersonId) e.salesperson = "Select the salesperson";
    if (sharedWithId && sharedWithId === salespersonId) e.sharedWith = "Pick a different salesperson";
    const cashback = parseNum(cashbackAmount);
    if (cashbackAmount.trim() && !(cashback > 0)) e.cashback = "Enter a valid amount, or leave it empty";
    if (rows.length === 0) e.types = "Add at least one brokerage type";
    if (totalPctInput.trim() !== "" && !(totalPct > 0 && totalPct <= 100)) e.total = "Enter a % between 0 and 100";
    else if (totalMismatch) e.total = `The types below add up to ${typesPct}%, not ${totalPct}%`;
    rows.forEach(r => {
      if (!r.type) e[`t${r.key}`] = "Select the type";
      const p = parseNum(r.percentage);
      if (r.percentage.trim() !== "" && !(p > 0 && p <= 100)) e[`p${r.key}`] = "Enter a % between 0 and 100";
    });
    setErrors(e);
    if (Object.keys(e).length) { setServerError("Fix the highlighted fields."); return; }

    setSaving(true);
    setServerError(null);
    try {
      let saved = await apiStCreateBooking({
        leadId, propertyId, salespersonId, sharedWithId: sharedWithId || null,
        bhkType: bhkType.trim(), unitNumber: unitNumber.trim(),
        agreementValue: agreement,
        brokerageType: rows.map(r => r.type as StBrokerageType),
        cashback: cashback > 0, cashbackAmount: cashback > 0 ? cashback : null,
        bookingDate,
        propertyArea: propertyArea.trim() ? area : null,
        source: source.trim() || null
      });
      // Types given a % get their brokerage now; the rest show red until added.
      const items = rows
        .filter(r => parseNum(r.percentage) > 0)
        .map(r => ({ type: r.type as StBrokerageType, percentage: parseNum(r.percentage), value: amountOf(r.percentage) }));
      if (items.length) saved = await apiStSaveBrokerage(saved.booking_id, items);
      onSaved(saved);
    } catch (err) {
      setServerError(err instanceof Error ? err.message : "Could not save the booking.");
    } finally {
      setSaving(false);
    }
  };

  const phone = leads.find(l => l.id === leadId)?.phone ?? "";

  return (
    <KeyboardPage style={styles.page}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <FormError message={leadsError ?? serverError} />

        <Section title="Booking Details" sub="Only leads approved in Booking Approval are listed.">
          <DateField label="Booking Date" required value={bookingDate} onChange={v => { setBookingDate(v); clearErr("date"); }} max={todayIso()} error={errors.date} />
          <SelectField label="Select Lead" required placeholder={leadsLoading ? "Loading leads…" : "Search and select lead"} options={leadOptions} value={leadId} onChange={pickLead} error={errors.lead} />
          {!!phone && <Field label="Phone Number"><Input value={phone} editable={false} /></Field>}
          <SelectField label="Property" required placeholder="Search and select property" options={lookups.properties} value={propertyId} onChange={v => { setPropertyId(v); clearErr("property"); }} error={errors.property} />
          <AddableSelect label="Property Type" required kind="PROPERTY_TYPE" options={propertyTypeOptions(lookups.propertyTypes, bhkType)} value={bhkType} onChange={v => { setBhkType(v); clearErr("bhk"); }} onAdd={lookups.addOption} placeholder="Select property type" error={errors.bhk} />
          <Field label="Agreement Value (₹)" required error={errors.agreement} hint={agreement > 0 ? inrShort(agreement) : undefined}>
            <Input numeric value={agreementValue} onChange={v => { setAgreementValue(v); clearErr("agreement"); }} placeholder="e.g. 10000000" bad={!!errors.agreement} />
          </Field>
          <View style={styles.pair}>
            <View style={styles.flex}>
              <Field label="Brokerage Percent" error={errors.total}>
                <Input numeric value={totalPctInput} onChange={v => { setTotalPctInput(v); clearErr("total"); }} placeholder="e.g. 3" bad={!!errors.total} />
              </Field>
            </View>
            <View style={styles.flex}>
              <Field label="Brokerage Amount">
                <Calc value={amountOf(totalPctInput) > 0 ? inr(amountOf(totalPctInput)) : ""} placeholder="Calculated" />
              </Field>
            </View>
          </View>
          <View style={styles.pair}>
            <View style={styles.flex}>
              <Field label="Unit Number" required error={errors.unit}>
                <Input value={unitNumber} onChange={v => { setUnitNumber(v); clearErr("unit"); }} placeholder="e.g. T2-402" maxLength={50} bad={!!errors.unit} />
              </Field>
            </View>
            <View style={styles.flex}>
              <Field label="Area (sq ft)" error={errors.area}>
                <Input numeric value={propertyArea} onChange={v => { setPropertyArea(v); clearErr("area"); }} placeholder="e.g. 2190" bad={!!errors.area} />
              </Field>
            </View>
          </View>
          <Field label="Source"><Input value={source} onChange={setSource} placeholder="e.g. Referral" maxLength={100} /></Field>
        </Section>

        <Section title="Brokerage Split" sub="Each type's % of the agreement value. Leave a % empty to add it later.">
          {errors.types && <Text style={styles.err}>{errors.types}</Text>}
          <View style={styles.splitHead}>
            <Text style={[styles.splitHeadText, { flex: 1.3 }]}>Type</Text>
            <Text style={[styles.splitHeadText, { flex: 0.8 }]}>%</Text>
            <Text style={[styles.splitHeadText, { flex: 1.1, textAlign: "right" }]}>Amount</Text>
            <View style={{ width: 30 }} />
          </View>
          {rows.map(r => (
            <View key={r.key} style={styles.splitRow}>
              <View style={{ flex: 1.3 }}>
                <SelectField label="" placeholder="Type" options={typeOptionsFor(r)} value={r.type} onChange={v => setRow(r.key, { type: v })} error={errors[`t${r.key}`]} />
              </View>
              <View style={{ flex: 0.8 }}>
                <Input numeric value={r.percentage} onChange={v => setRow(r.key, { percentage: v })} placeholder="%" bad={!!errors[`p${r.key}`]} />
              </View>
              <Text style={styles.splitAmount} numberOfLines={1}>{amountOf(r.percentage) > 0 ? inr(amountOf(r.percentage)) : "—"}</Text>
              <Pressable
                onPress={() => setRows(prev => prev.filter(x => x.key !== r.key))}
                disabled={rows.length === 1}
                hitSlop={8}
                style={[styles.trash, rows.length === 1 && { opacity: 0.3 }]}
                accessibilityLabel="Remove this type"
              >
                <Trash2 size={16} color={colors.error} />
              </Pressable>
            </View>
          ))}
          {usedTypes.length < allTypes.length && (
            <Pressable onPress={addRow} hitSlop={6} style={styles.addLink}>
              <Plus size={14} color={colors.navy} />
              <Text style={styles.addLinkText}>Add brokerage type</Text>
            </Pressable>
          )}
          <View style={styles.splitTotal}>
            <Text style={styles.splitTotalText}>Total</Text>
            <Text style={[styles.splitTotalText, totalMismatch && { color: colors.error }]}>{pctText(typesPct)}</Text>
          </View>
        </Section>

        <Section title="Team & Cashback">
          <SelectField label="Salesperson" required placeholder="Select salesperson" options={lookups.users} value={salespersonId} onChange={v => { setSalespersonId(v); clearErr("salesperson"); }} error={errors.salesperson} />
          <SelectField label="Shared With (optional)" placeholder="Select salesperson" options={lookups.users.filter(u => u.value !== salespersonId)} value={sharedWithId} onChange={v => { setSharedWithId(v); clearErr("sharedWith"); }} clearable error={errors.sharedWith} />
          <Field label="Cashback Amount (₹, optional)" error={errors.cashback} hint={parseNum(cashbackAmount) > 0 ? inrShort(parseNum(cashbackAmount)) : "Leave empty for no cashback"}>
            <Input numeric value={cashbackAmount} onChange={v => { setCashbackAmount(v); clearErr("cashback"); }} placeholder="e.g. 100000" bad={!!errors.cashback} />
          </Field>
        </Section>

        <Buttons confirm="Save Booking" onCancel={onClose} onConfirm={submit} busy={saving} />
      </ScrollView>
    </KeyboardPage>
  );
}

// ---------------------------------------------------------------------------
// Edit Booking Details (+ the brokerage per type, + cancel the booking)
// ---------------------------------------------------------------------------

type BrokerageInput = { percentage: string; value: string };
const EMPTY_ROW: BrokerageInput = { percentage: "", value: "" };

export function SalesTrackerEditBooking({ booking, onClose, onSaved, onCancelBooking }: {
  booking: StBookingDetail;
  onClose: () => void;
  onSaved: (saved: StBookingDetail) => void;
  onCancelBooking: () => void;
}) {
  const lookups = useLookups();
  const keepLead = useMemo(
    () => (booking.lead_id ? { id: booking.lead_id, label: `${booking.lead_name} · ${booking.lead_phone_number}` } : undefined),
    [booking]
  );
  const { leads, options: leadOptions, loading: leadsLoading, error: leadsError } = useApprovedLeads(keepLead);
  const [leadId, setLeadId] = useState(booking.lead_id ?? "");
  const [propertyId, setPropertyId] = useState(booking.property_id ?? "");
  const [salespersonId, setSalespersonId] = useState(booking.employee_id ?? "");
  const [sharedWithId, setSharedWithId] = useState(booking.shared_with_employee_id ?? "");
  const [bhkType, setBhkType] = useState(booking.bhk_type ?? "");
  const [unitNumber, setUnitNumber] = useState(booking.unit_number ?? "");
  const [propertyArea, setPropertyArea] = useState(booking.property_area ? String(num(booking.property_area)) : "");
  const [source, setSource] = useState(booking.source ?? "");
  const [agreementValue, setAgreementValue] = useState(String(num(booking.agreement_value)));
  const [types, setTypes] = useState<StBrokerageType[]>(booking.brokerage_type ?? []);
  const [cashback, setCashback] = useState<"no" | "yes">(booking.cashback ? "yes" : "no");
  const [cashbackAmount, setCashbackAmount] = useState(booking.cashback_amount ? String(num(booking.cashback_amount)) : "");
  const [bookingDate, setBookingDate] = useState(booking.booking_date ?? "");
  const [brokerage, setBrokerage] = useState<Record<StBrokerageType, BrokerageInput>>(() => {
    const rows: Record<StBrokerageType, BrokerageInput> = {};
    booking.brokerages.forEach(b => { rows[b.type] = { percentage: String(num(b.percentage)), value: String(num(b.value)) }; });
    return rows;
  });
  const [addingType, setAddingType] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const clearErr = (k: string) => setErrors(e => (e[k] ? { ...e, [k]: "" } : e));
  const [serverError, setServerError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const existing = useMemo(() => new Map(booking.brokerages.map(b => [b.type, b])), [booking]);
  const allTypes = useMemo(() => {
    const listed = lookups.brokerageTypes.map(o => o.value);
    return [...listed, ...types.filter(t => !listed.includes(t))];
  }, [lookups.brokerageTypes, types]);
  const rowOf = (t: StBrokerageType) => brokerage[t] ?? EMPTY_ROW;
  const setRow = (t: StBrokerageType, patch: Partial<BrokerageInput>) =>
    setBrokerage(prev => ({ ...prev, [t]: { ...(prev[t] ?? EMPTY_ROW), ...patch } }));
  const toggleType = (t: StBrokerageType) => {
    if (existing.has(t)) return;
    setTypes(prev => (prev.includes(t) ? prev.filter(x => x !== t) : allTypes.filter(x => x === t || prev.includes(x))));
  };

  const phone = leads.find(l => l.id === leadId)?.phone ?? (leadId === booking.lead_id ? booking.lead_phone_number : "");
  const agreement = parseNum(agreementValue);

  const submit = async () => {
    const e: Record<string, string> = {};
    const cashbackNum = parseNum(cashbackAmount);
    const area = parseNum(propertyArea);
    if (!leadId) e.lead = "Select the lead";
    if (!propertyId) e.property = "Select the property";
    if (!salespersonId) e.salesperson = "Select the salesperson";
    if (sharedWithId && sharedWithId === salespersonId) e.sharedWith = "Pick a different salesperson";
    if (!bhkType.trim()) e.bhk = "Enter the property type";
    if (!unitNumber.trim()) e.unit = "Enter the unit number";
    if (propertyArea.trim() && !(area > 0)) e.area = "Enter the area in sq ft";
    if (!(agreement > 0)) e.agreement = "Enter the agreement value";
    if (types.length === 0) e.types = "Select at least one brokerage type";
    if (cashback === "yes" && !(cashbackNum > 0)) e.cashback = "Enter the cashback amount";
    if (!bookingDate) e.date = "Select the booking date";

    // A type left blank is filled later; a half-filled one is an error.
    const items: { type: StBrokerageType; percentage: number; value: number }[] = [];
    for (const t of types) {
      const r = rowOf(t);
      const blank = r.percentage.trim() === "" && r.value.trim() === "";
      if (blank && !existing.has(t)) continue;
      const p = parseNum(r.percentage);
      const v = parseNum(r.value);
      if (!(p > 0 && p <= 100)) e[`${t}-p`] = "Enter a % between 0 and 100";
      if (!(v > 0)) e[`${t}-v`] = "Enter the value";
      items.push({ type: t, percentage: p, value: v });
    }
    setErrors(e);
    if (Object.keys(e).length) { setServerError("Fix the highlighted fields."); return; }

    setSaving(true);
    setServerError(null);
    try {
      let saved = await apiStUpdateBooking(booking.booking_id, {
        leadId, propertyId, salespersonId, sharedWithId: sharedWithId || null,
        bhkType: bhkType.trim(), unitNumber: unitNumber.trim(),
        agreementValue: agreement, brokerageType: types,
        cashback: cashback === "yes", cashbackAmount: cashback === "yes" ? cashbackNum : null,
        bookingDate,
        propertyArea: propertyArea.trim() ? area : null,
        source: source.trim() || null
      });
      if (items.length) saved = await apiStSaveBrokerage(saved.booking_id, items);
      onSaved(saved);
    } catch (err) {
      setServerError(err instanceof Error ? err.message : "Could not save the booking.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <KeyboardPage style={styles.page}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Text style={styles.caption}>{booking.lead_name} · {booking.property_name}</Text>
        <FormError message={leadsError ?? serverError} />

        <Section title="Booking Details">
          <SelectField label="Lead Name" required placeholder={leadsLoading ? "Loading leads…" : "Search and select lead"} options={leadOptions} value={leadId} onChange={v => { setLeadId(v); clearErr("lead"); }} error={errors.lead} />
          <Field label="Phone Number"><Input value={phone} editable={false} placeholder="Filled from the lead" /></Field>
          <SelectField label="Property" required placeholder="Search and select property" options={lookups.properties} value={propertyId} onChange={v => { setPropertyId(v); clearErr("property"); }} error={errors.property} />
          <SelectField label="Salesperson" required placeholder="Select salesperson" options={lookups.users} value={salespersonId} onChange={v => { setSalespersonId(v); clearErr("salesperson"); }} error={errors.salesperson} />
          <SelectField label="Shared With (optional)" placeholder="Select salesperson" options={lookups.users.filter(u => u.value !== salespersonId)} value={sharedWithId} onChange={v => { setSharedWithId(v); clearErr("sharedWith"); }} clearable error={errors.sharedWith} />
          <AddableSelect label="Property Type" required kind="PROPERTY_TYPE" options={propertyTypeOptions(lookups.propertyTypes, bhkType)} value={bhkType} onChange={v => { setBhkType(v); clearErr("bhk"); }} onAdd={lookups.addOption} placeholder="Select property type" error={errors.bhk} />
          <View style={styles.pair}>
            <View style={styles.flex}>
              <Field label="Unit Number" required error={errors.unit}>
                <Input value={unitNumber} onChange={v => { setUnitNumber(v); clearErr("unit"); }} placeholder="e.g. T2-402" maxLength={50} bad={!!errors.unit} />
              </Field>
            </View>
            <View style={styles.flex}>
              <Field label="Area (sq ft)" error={errors.area}>
                <Input numeric value={propertyArea} onChange={v => { setPropertyArea(v); clearErr("area"); }} placeholder="e.g. 2190" bad={!!errors.area} />
              </Field>
            </View>
          </View>
          <Field label="Source"><Input value={source} onChange={setSource} placeholder="e.g. Referral" maxLength={100} /></Field>
          <Field label="Agreement Value (₹)" required error={errors.agreement} hint={agreement > 0 ? inrShort(agreement) : undefined}>
            <Input numeric value={agreementValue} onChange={v => { setAgreementValue(v); clearErr("agreement"); }} placeholder="e.g. 10000000" bad={!!errors.agreement} />
          </Field>
          <DateField label="Booking Date" required value={bookingDate} onChange={v => { setBookingDate(v); clearErr("date"); }} max={todayIso()} error={errors.date} />
        </Section>

        <Section title="Brokerage Type" sub={existing.size > 0 ? "Types that already have brokerage added can't be removed." : "Select one or more."}>
          {errors.types && <Text style={styles.err}>{errors.types}</Text>}
          <View style={styles.chips}>
            {allTypes.map(t => {
              const on = types.includes(t);
              const locked = existing.has(t);
              return (
                <Pressable key={t} onPress={() => toggleType(t)} disabled={locked} style={[styles.chip, on && styles.chipOn, locked && { opacity: 0.8 }]}>
                  {on && <Check size={13} color={colors.white} />}
                  <Text style={[styles.chipText, on && styles.chipTextOn]}>{typeLabel(t)}</Text>
                </Pressable>
              );
            })}
          </View>
          {addingType ? (
            <AddableSelect
              label="New brokerage type"
              kind="BROKERAGE_TYPE"
              options={[]}
              value=""
              onChange={v => { setAddingType(false); setTypes(prev => (prev.includes(v) ? prev : [...prev, v])); }}
              onAdd={lookups.addOption}
              placeholder="Add a brokerage type"
            />
          ) : (
            <Pressable onPress={() => setAddingType(true)} hitSlop={6} style={styles.addLink}>
              <Plus size={14} color={colors.navy} />
              <Text style={styles.addLinkText}>Add new type</Text>
            </Pressable>
          )}
          <Field label="Cashback">
            <Toggle options={[{ value: "no", label: "No" }, { value: "yes", label: "Yes" }]} value={cashback} onChange={setCashback} />
          </Field>
          {cashback === "yes" && (
            <Field label="Cashback Amount (₹)" required error={errors.cashback} hint={parseNum(cashbackAmount) > 0 ? inrShort(parseNum(cashbackAmount)) : undefined}>
              <Input numeric value={cashbackAmount} onChange={v => { setCashbackAmount(v); clearErr("cashback"); }} placeholder="e.g. 100000" bad={!!errors.cashback} />
            </Field>
          )}
        </Section>

        {types.length > 0 && (
          <Section title="Brokerage Details" sub="The % and value for each brokerage type. Leave a type empty to add it later.">
            {types.map(t => {
              const b = existing.get(t);
              const p = parseNum(rowOf(t).percentage);
              return (
                <View key={t} style={[styles.typeBox, !b && styles.typeBoxMissing]}>
                  <View style={styles.typeHead}>
                    <Text style={styles.typeName}>{typeLabel(t)}</Text>
                    {b ? <BrokerageStatusBadge status={b.status} /> : <Text style={styles.notAdded}>Not added yet</Text>}
                  </View>
                  <View style={styles.pair}>
                    <View style={styles.flex}>
                      <Field label="Brokerage %" error={errors[`${t}-p`]} hint={p > 0 && agreement > 0 ? `= ${inr(Math.round(agreement * p) / 100)}` : undefined}>
                        <Input numeric value={rowOf(t).percentage} onChange={v => setRow(t, { percentage: v })} placeholder="e.g. 3" bad={!!errors[`${t}-p`]} />
                      </Field>
                    </View>
                    <View style={styles.flex}>
                      <Field label="Value (₹)" error={errors[`${t}-v`]} hint={parseNum(rowOf(t).value) > 0 ? inrShort(parseNum(rowOf(t).value)) : undefined}>
                        <Input numeric value={rowOf(t).value} onChange={v => setRow(t, { value: v })} placeholder="e.g. 300000" bad={!!errors[`${t}-v`]} />
                      </Field>
                    </View>
                  </View>
                  {b && b.allocated > 0 && (
                    <Text style={styles.sub}>
                      {pctText(b.allocatedPercentage)} ({inr(b.allocated)}) is already split into {b.paymentCount} payment{b.paymentCount === 1 ? "" : "s"}, so the brokerage can&apos;t go below that.
                    </Text>
                  )}
                </View>
              );
            })}
          </Section>
        )}

        <Buttons confirm="Save Changes" onCancel={onClose} onConfirm={submit} busy={saving} />
        <Pressable onPress={onCancelBooking} hitSlop={6} style={styles.cancelLink}>
          <Text style={styles.cancelLinkText}>Cancel this booking</Text>
        </Pressable>
      </ScrollView>
    </KeyboardPage>
  );
}

const styles = StyleSheet.create({
  page: { backgroundColor: colors.page },
  content: { padding: 14, gap: 14, paddingBottom: 40 },
  flex: { flex: 1 },
  caption: { fontSize: 13, fontWeight: "600", color: colors.textSoft, paddingHorizontal: 2 },
  card: { backgroundColor: colors.white, borderRadius: 16, borderWidth: 1, borderColor: "#E9EEF5", padding: 16, gap: 14 },
  section: { fontSize: 15, fontWeight: "700", color: colors.text },
  sub: { fontSize: 11.5, color: colors.textSoft, marginTop: 3, lineHeight: 16 },
  err: { fontSize: 12, color: colors.error },
  pair: { flexDirection: "row", gap: 10 },
  splitHead: { flexDirection: "row", alignItems: "center", gap: 8, paddingBottom: 6, borderBottomWidth: 1, borderBottomColor: colors.border },
  splitHeadText: { fontSize: 11, fontWeight: "700", color: colors.textSoft, textTransform: "uppercase", letterSpacing: 0.4 },
  splitRow: { flexDirection: "row", alignItems: "flex-start", gap: 8 },
  splitAmount: { flex: 1.1, textAlign: "right", fontSize: 13, color: colors.textMid, paddingTop: 14, fontVariant: ["tabular-nums"] },
  trash: { width: 30, height: 46, alignItems: "center", justifyContent: "center" },
  splitTotal: { flexDirection: "row", justifyContent: "space-between", paddingTop: 10, borderTopWidth: 1, borderTopColor: colors.border },
  splitTotalText: { fontSize: 13.5, fontWeight: "700", color: colors.text },
  addLink: { flexDirection: "row", alignItems: "center", gap: 4, alignSelf: "flex-start", paddingVertical: 4 },
  addLinkText: { fontSize: 13, fontWeight: "700", color: colors.navy },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: { flexDirection: "row", alignItems: "center", gap: 5, height: 36, paddingHorizontal: 14, borderRadius: 11, borderWidth: 1, borderColor: "#CBD5E1", backgroundColor: colors.white },
  chipOn: { backgroundColor: colors.navy, borderColor: colors.navy },
  chipText: { fontSize: 13, fontWeight: "600", color: colors.textMid },
  chipTextOn: { color: colors.white },
  typeBox: { borderWidth: 1, borderColor: colors.border, borderRadius: 12, padding: 12, gap: 10 },
  typeBoxMissing: { borderColor: "#FECACA", backgroundColor: "#FEF8F8" },
  typeHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  typeName: { fontSize: 14, fontWeight: "700", color: colors.text },
  notAdded: { fontSize: 11.5, fontWeight: "700", color: colors.error },
  cancelLink: { alignSelf: "center", paddingVertical: 8 },
  cancelLinkText: { fontSize: 13, fontWeight: "600", color: colors.error }
});
