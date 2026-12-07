// Add Property / Edit Property — same fields, checks and saves as the
// website's AddPropertyModal and the properties page's Edit form. Admin only
// (the server refuses everyone else). Data Calling properties have no team.
import React, { useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { Check, ChevronDown, Search } from "lucide-react-native";
import { fullName, useDirectory } from "../directory";
import { normalizeIndianMobile, sanitizePhoneInput } from "../validation";
import {
  apiCreateProperty, apiDeleteProperty, apiEditProperty, apiGetProperty, apiSetPropertyTeamMembers, joinPropertyTypes,
  parseIndianPrice, priceOf, PROPERTY_STATUSES, PropertyInput, PropertyKind, PropertyRow, propertyTypeOptions,
  salesTeamOf, splitPropertyTypes, validatePrice, validateText, validateUrl
} from "../apiProperties";
import SelectField from "../components/SelectField";
import LoadError from "../components/LoadError";
import { colors } from "../theme";
import KeyboardPage from "../components/KeyboardPage";
import { DatePickerDialog } from "../components/AppDateTimePickers";

type DetailsField = "developer" | "name" | "propertyType" | "price" | "leadRegistrationUrl" | "contactNumber" | "location" | "mapUrl";
type TeamMode = "ALL_MEMBERS" | "CUSTOM_MEMBERS";
type LeadMode = "ROUND_ROBIN" | "PERCENTAGE";

function validatePhone(raw: string, label: string): string | null {
  const value = raw.trim();
  if (!value) return null;
  if (/[a-z]/i.test(value)) return `${label} can only contain digits.`;
  return normalizeIndianMobile(value) ? null : "Enter a valid 10-digit mobile number starting with 6, 7, 8 or 9.";
}

const confirm = (title: string, message: string, ok: string, destructive = false) =>
  new Promise<boolean>(resolve => Alert.alert(title, message, [
    { text: "Cancel", style: "cancel", onPress: () => resolve(false) },
    { text: ok, style: destructive ? "destructive" : "default", onPress: () => resolve(true) }
  ], { cancelable: true, onDismiss: () => resolve(false) }));

export default function PropertyFormScreen({ editingId, kind = "LEADS", onDone, onDeleted }: {
  /** null = Add Property. */
  editingId: string | null;
  /** Add only: which list the new property is made from (it joins both). */
  kind?: PropertyKind;
  /** After save — e.g. "Successfully created property: X". */
  onDone: (message: string) => void;
  /** Edit only — after Delete; the caller should also close the property's details. */
  onDeleted?: (message: string) => void;
}) {
  const { users } = useDirectory();
  const [editing, setEditing] = useState<PropertyRow | null>(null);
  const [loadError, setLoadError] = useState("");
  const [retryKey, setRetryKey] = useState(0);
  // Set once "Add Property" has created it, so a retry after a failed team save doesn't create a second one.
  const createdIdRef = useRef<string | null>(null);

  const [developer, setDeveloper] = useState("");
  const [name, setName] = useState("");
  const [propertyType, setPropertyType] = useState("");
  const [propertyStatus, setPropertyStatus] = useState("");
  const [possessionDate, setPossessionDate] = useState("");
  const [possessionOpen, setPossessionOpen] = useState(false);
  const [price, setPrice] = useState("");
  const [leadRegistrationUrl, setLeadRegistrationUrl] = useState("");
  const [description, setDescription] = useState("");
  const [contactNumber, setContactNumber] = useState("");
  const [location, setLocation] = useState("");
  const [mapUrl, setMapUrl] = useState("");
  const [teamMode, setTeamMode] = useState<TeamMode>("ALL_MEMBERS");
  const [leadMode, setLeadMode] = useState<LeadMode>("ROUND_ROBIN");
  const [memberIds, setMemberIds] = useState<string[]>([]);
  const [percentages, setPercentages] = useState<Record<string, number>>({});
  const [memberSearch, setMemberSearch] = useState("");
  const [errors, setErrors] = useState<Partial<Record<DetailsField, string>>>({});
  const [formError, setFormError] = useState("");
  const [saving, setSaving] = useState(false);

  // Edit: fill the form from the saved property (website openDrawer).
  useEffect(() => {
    if (!editingId) return;
    setLoadError("");
    apiGetProperty(editingId).then(p => {
      setEditing(p);
      setName(p.name);
      setDeveloper(p.developer);
      setLocation(p.location);
      setPrice(priceOf(p) || "");
      setPropertyType(p.property_type || "Apartment");
      setPropertyStatus(p.property_status || "");
      setPossessionDate(p.possession_date || "");
      setLeadRegistrationUrl(p.lead_registration_url || "");
      setContactNumber(p.contact_number || "");
      setMapUrl(p.map_url || "");
      setDescription(p.description || "");
      setTeamMode(p.team_assignment_mode || "ALL_MEMBERS");
      setLeadMode(p.lead_assignment_mode || "ROUND_ROBIN");
      setMemberIds(p.team_members.map(m => m.userId));
      setPercentages(Object.fromEntries(p.team_members.map(m => [m.userId, m.percentage || 0])));
    }).catch(err => setLoadError(err instanceof Error ? err.message : "Could not load this property."));
  }, [editingId, retryKey]);

  const isEdit = !!editingId;
  const isDataCalling = isEdit ? editing?.kind === "DATA_CALLING" : kind === "DATA_CALLING";
  const salesTeam = useMemo(() => salesTeamOf(users), [users]);
  const visibleTeam = salesTeam.filter(m => fullName(m).toLowerCase().includes(memberSearch.trim().toLowerCase()));
  const percentageTotal = memberIds.reduce((sum, id) => sum + (percentages[id] || 0), 0);

  if (isEdit && !editing) {
    return <View style={styles.center}>{loadError ? <LoadError message={loadError} onRetry={() => setRetryKey(k => k + 1)} /> : <ActivityIndicator />}</View>;
  }

  const clearError = (f: DetailsField) => setErrors(prev => (prev[f] ? { ...prev, [f]: undefined } : prev));
  const toggleType = (t: string) => {
    const picked = splitPropertyTypes(propertyType);
    setPropertyType(joinPropertyTypes(picked.includes(t) ? picked.filter(x => x !== t) : [...picked, t]));
    clearError("propertyType");
  };
  const toggleMember = (id: string) => setMemberIds(prev => (prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]));

  const pickPossession = () => setPossessionOpen(true);

  const save = async () => {
    setFormError("");
    const next: Partial<Record<DetailsField, string>> = {};
    const checks: Record<DetailsField, string | null> = {
      developer: validateText(developer, { label: "Builder name" }),
      name: validateText(name, { label: "Property name" }),
      propertyType: propertyType.trim() ? null : "Select at least one property type.",
      price: validatePrice(price, { label: "Quoted price" }),
      leadRegistrationUrl: validateUrl(leadRegistrationUrl, { label: "Lead registration URL" }),
      contactNumber: validatePhone(contactNumber, "Contact number"),
      location: validateText(location, { label: "Location", max: 300 }),
      mapUrl: validateUrl(mapUrl, { label: "Map URL" })
    };
    (Object.keys(checks) as DetailsField[]).forEach(k => { if (checks[k]) next[k] = checks[k]!; });
    setErrors(next);
    if (Object.keys(next).length) { setFormError("Please fix the highlighted fields."); return; }

    if (!isDataCalling && teamMode === "CUSTOM_MEMBERS" && memberIds.length === 0) {
      setFormError("Select at least one team member, or switch to All Members.");
      return;
    }
    if (!isDataCalling && teamMode === "CUSTOM_MEMBERS" && leadMode === "PERCENTAGE" && percentageTotal !== 100) {
      if (!(await confirm("Save anyway?", `Selected member percentages add up to ${percentageTotal}%, not 100%.`, "Save anyway"))) return;
    }
    const members = teamMode === "CUSTOM_MEMBERS"
      ? memberIds.map(id => ({ userId: id, percentage: leadMode === "PERCENTAGE" ? percentages[id] || 0 : undefined }))
      : [];
    const priceValue = price.trim() ? parseIndianPrice(price) ?? undefined : undefined;

    setSaving(true);
    try {
      if (editing) {
        await apiEditProperty(editing.id, {
          name: name.trim(),
          developer: developer.trim(),
          location: location.trim(),
          priceValue,
          propertyType,
          propertyStatus: propertyStatus || undefined,
          possessionDate: possessionDate || undefined,
          // "" (not undefined) so clearing an optional field really clears it.
          leadRegistrationUrl: leadRegistrationUrl.trim(),
          contactNumber: contactNumber.trim() ? normalizeIndianMobile(contactNumber) ?? "" : "",
          mapUrl: mapUrl.trim(),
          description,
          ...(isDataCalling ? {} : {
            teamAssignmentMode: teamMode,
            leadAssignmentMode: teamMode === "CUSTOM_MEMBERS" ? leadMode : undefined
          })
        });
        if (!isDataCalling) await apiSetPropertyTeamMembers(editing.id, members);
        onDone(`Successfully updated property: ${name}`);
      } else {
        const input: PropertyInput = {
          name: name.trim(),
          developer: developer.trim(),
          location: location.trim(),
          priceValue,
          priceType: "ABSOLUTE",
          propertyType,
          propertyStatus: propertyStatus || undefined,
          description: description || undefined,
          possessionDate: possessionDate || undefined,
          contactNumber: contactNumber.trim() ? normalizeIndianMobile(contactNumber) ?? undefined : undefined,
          mapUrl: mapUrl.trim() || undefined,
          leadRegistrationUrl: leadRegistrationUrl.trim() || undefined,
          teamAssignmentMode: teamMode,
          leadAssignmentMode: teamMode === "CUSTOM_MEMBERS" ? leadMode : undefined,
          kind
        };
        // Already created on an earlier try (only the team save failed): don't create it twice.
        const createdId = createdIdRef.current ?? (await apiCreateProperty(input)).id;
        createdIdRef.current = createdId;
        if (teamMode === "CUSTOM_MEMBERS" && members.length > 0) {
          try {
            await apiSetPropertyTeamMembers(createdId, members);
          } catch (err) {
            const why = err instanceof Error ? err.message : "Please try again.";
            setFormError(`The property was created, but its team couldn't be saved (${why}). Tap Save to try the team again.`);
            return;
          }
        }
        onDone(`Successfully created property: ${name}`);
      }
    } catch (err) {
      setFormError(err instanceof Error ? err.message : isEdit ? "Could not save the property. Please try again." : "Could not create the property. Please try again.");
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!editing) return;
    if (!(await confirm("Delete property?", `Are you sure you want to delete "${editing.name}"?`, "Delete", true))) return;
    try {
      await apiDeleteProperty(editing.id);
      (onDeleted ?? onDone)("Property deleted successfully.");
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Could not delete the property.");
    }
  };

  const typeOptions = propertyTypeOptions(propertyType);
  const pickedTypes = splitPropertyTypes(propertyType);

  return (
    <KeyboardPage style={styles.flex}>
      <ScrollView style={styles.flex} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        {!isEdit && <Text style={styles.sub}>Added to both Leads Properties and Data Calling Properties.</Text>}

        <Field label="Builder Name" value={developer} onChange={v => { setDeveloper(v); clearError("developer"); }} placeholder="e.g. developer name" error={errors.developer} max={200} />
        <Field label="Property Name" value={name} onChange={v => { setName(v); clearError("name"); }} placeholder="e.g. property name" error={errors.name} max={200} />

        <View style={styles.field}>
          <Text style={styles.label}>Property Type</Text>
          <View style={styles.chips}>
            {typeOptions.map(t => {
              const on = pickedTypes.includes(t);
              return (
                <Pressable key={t} onPress={() => toggleType(t)} style={[styles.chip, on && styles.chipOn]}>
                  <Text style={[styles.chipText, on && styles.chipTextOn]}>{t}</Text>
                </Pressable>
              );
            })}
          </View>
          {!!errors.propertyType && <Text style={styles.error}>{errors.propertyType}</Text>}
        </View>

        <SelectField label="Property Status" placeholder="Select property status" clearable value={propertyStatus} onChange={setPropertyStatus}
          options={PROPERTY_STATUSES.map(s => ({ value: s, label: s }))} />

        <View style={styles.field}>
          <View style={styles.labelRow}>
            <Text style={styles.label}>Possession Date</Text>
            {!!possessionDate && <Pressable onPress={() => setPossessionDate("")} hitSlop={8}><Text style={styles.clear}>Clear</Text></Pressable>}
          </View>
          <Pressable onPress={pickPossession} style={styles.box}>
            <Text style={[styles.boxText, !possessionDate && styles.placeholder]}>
              {possessionDate ? new Date(`${possessionDate}T00:00:00`).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "Select date"}
            </Text>
            <ChevronDown size={16} color={colors.textSoft} />
          </Pressable>
          <DatePickerDialog open={possessionOpen} title="Possession Date" value={possessionDate} onClose={() => setPossessionOpen(false)} onPick={setPossessionDate} />
        </View>

        <Field label="Quoted Price" value={price} onChange={v => { setPrice(v); clearError("price"); }} placeholder="e.g. 1.91 Cr or 85 Lakh" error={errors.price} max={40} />
        <Field label="Lead Registration URL" value={leadRegistrationUrl} onChange={v => { setLeadRegistrationUrl(v); clearError("leadRegistrationUrl"); }} placeholder="e.g. https://landing-page.com/form" error={errors.leadRegistrationUrl} keyboard="url" max={1000} />
        <Field label="Description" value={description} onChange={setDescription} placeholder="e.g. project description" multiline max={5000} />
        <Field label="Contact Number" value={contactNumber} onChange={v => { setContactNumber(sanitizePhoneInput(v)); clearError("contactNumber"); }} placeholder="e.g. 9845012345" error={errors.contactNumber} keyboard="phone-pad" max={16} />
        <Field label="Location" value={location} onChange={v => { setLocation(v); clearError("location"); }} placeholder="e.g. enter location" error={errors.location} max={300} />
        <Field label="Map URL" value={mapUrl} onChange={v => { setMapUrl(v); clearError("mapUrl"); }} placeholder="e.g. https://maps.google.com/..." error={errors.mapUrl} keyboard="url" max={1000} />

        {/* Data Calling properties have no team — their leads are assigned by hand. */}
        {!isDataCalling && (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>Team Access Settings</Text>
            <Text style={styles.label}>Select Team Members</Text>
            <View style={styles.toggle}>
              <Choice label="All Members" on={teamMode === "ALL_MEMBERS"} onPress={() => setTeamMode("ALL_MEMBERS")} />
              <Choice label="Custom Members" on={teamMode === "CUSTOM_MEMBERS"} onPress={() => setTeamMode("CUSTOM_MEMBERS")} />
            </View>

            {teamMode === "CUSTOM_MEMBERS" && (
              <>
                <Text style={styles.label}>Select Distribution</Text>
                <View style={styles.toggle}>
                  <Choice label="Round Robin" on={leadMode === "ROUND_ROBIN"} onPress={() => setLeadMode("ROUND_ROBIN")} />
                  <Choice label="Percentage Split" on={leadMode === "PERCENTAGE"} onPress={() => setLeadMode("PERCENTAGE")} />
                </View>

                <View style={styles.search}>
                  <Search size={16} color={colors.textSoft} />
                  <TextInput value={memberSearch} onChangeText={setMemberSearch} placeholder="Looking for your team members?" placeholderTextColor={colors.textFaint} style={styles.searchInput} />
                  {leadMode === "PERCENTAGE" && memberIds.length > 0 && (
                    <Text style={[styles.left, { color: percentageTotal === 100 ? "#059669" : percentageTotal > 100 ? colors.error : "#D97706" }]}>
                      {percentageTotal === 100 ? "100% done" : percentageTotal > 100 ? `${percentageTotal - 100}% over` : `${100 - percentageTotal}% left`}
                    </Text>
                  )}
                </View>

                <View style={styles.members}>
                  {visibleTeam.length === 0 ? (
                    <Text style={styles.none}>{salesTeam.length === 0 ? "No sales team members yet." : "No matching team members."}</Text>
                  ) : visibleTeam.map((m, i) => {
                    const on = memberIds.includes(m.id);
                    return (
                      <View key={m.id} style={[styles.member, i < visibleTeam.length - 1 && styles.memberLine]}>
                        <Pressable onPress={() => toggleMember(m.id)} style={styles.memberMain}>
                          <View style={[styles.check, on && styles.checkOn]}>{on && <Check size={12} color={colors.white} strokeWidth={3} />}</View>
                          <View style={styles.flexShrink}>
                            <Text style={styles.memberName} numberOfLines={1}>{fullName(m)}</Text>
                            <Text style={styles.memberRole}>{m.role_type === "MANAGER" ? "Sales Manager / TL" : "Sales Agent"}</Text>
                          </View>
                        </Pressable>
                        {on && leadMode === "PERCENTAGE" && (
                          <View style={styles.pctWrap}>
                            <TextInput
                              value={percentages[m.id] ? String(percentages[m.id]) : ""}
                              onChangeText={v => setPercentages(prev => ({ ...prev, [m.id]: Number(v.replace(/[^\d]/g, "").slice(0, 3)) || 0 }))}
                              keyboardType="number-pad"
                              style={styles.pct}
                            />
                            <Text style={styles.memberName}>%</Text>
                          </View>
                        )}
                      </View>
                    );
                  })}
                </View>
              </>
            )}
          </View>
        )}

        {!!formError && <Text style={styles.formError}>{formError}</Text>}
        <Pressable onPress={save} disabled={saving} style={[styles.primary, saving && styles.disabled]}>
          <Text style={styles.primaryText}>{saving ? (isEdit ? "Saving..." : "Creating...") : isEdit ? "Save Changes" : "Create Property"}</Text>
        </Pressable>
        {isEdit && (
          <Pressable onPress={remove} disabled={saving} style={styles.danger}>
            <Text style={styles.dangerText}>Delete Property</Text>
          </Pressable>
        )}
      </ScrollView>
    </KeyboardPage>
  );
}

function Choice({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={[styles.choice, on && styles.choiceOn]}>
      <View style={[styles.radio, on && styles.radioOn]}>{on && <View style={styles.radioDot} />}</View>
      <Text style={[styles.choiceText, on && styles.choiceTextOn]}>{label}</Text>
    </Pressable>
  );
}

function Field({ label, value, onChange, placeholder, error, keyboard, multiline, max }: {
  label: string; value: string; onChange: (v: string) => void; placeholder: string; error?: string;
  keyboard?: "phone-pad" | "url"; multiline?: boolean; max?: number;
}) {
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        value={value}
        onChangeText={onChange}
        placeholder={placeholder}
        placeholderTextColor={colors.textFaint}
        keyboardType={keyboard}
        autoCapitalize={keyboard ? "none" : "sentences"}
        autoCorrect={!keyboard}
        multiline={multiline}
        maxLength={max}
        textAlignVertical={multiline ? "top" : "center"}
        style={[styles.input, multiline && styles.inputTall, !!error && styles.inputError]}
      />
      {!!error && <Text style={styles.error}>{error}</Text>}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.page },
  flexShrink: { flexShrink: 1 },
  center: { flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: colors.page },
  loadError: { color: colors.error, fontSize: 13, paddingHorizontal: 20 },
  content: { padding: 16, gap: 14, paddingBottom: 40 },
  sub: { fontSize: 13, color: colors.textSoft },
  field: { gap: 6 },
  labelRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  label: { fontSize: 12.5, fontWeight: "600", color: colors.textMid },
  clear: { fontSize: 12.5, fontWeight: "600", color: colors.link },
  input: { height: 46, borderWidth: 1, borderColor: colors.border, borderRadius: 11, paddingHorizontal: 12, fontSize: 14, color: colors.text, backgroundColor: colors.white },
  inputTall: { height: 100, paddingTop: 12 },
  inputError: { borderColor: "#FCA5A5" },
  error: { fontSize: 12, color: colors.error },
  box: { height: 46, borderWidth: 1, borderColor: colors.border, borderRadius: 11, paddingHorizontal: 12, flexDirection: "row", alignItems: "center", justifyContent: "space-between", backgroundColor: colors.white },
  boxText: { fontSize: 14, color: colors.text },
  placeholder: { color: colors.textFaint },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: { height: 36, paddingHorizontal: 14, borderRadius: 18, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.white, justifyContent: "center" },
  chipOn: { borderColor: colors.navy, backgroundColor: colors.tint },
  chipText: { fontSize: 13, color: colors.textMid, fontWeight: "500" },
  chipTextOn: { color: colors.navy, fontWeight: "700" },
  card: { backgroundColor: colors.white, borderWidth: 1, borderColor: "#EDEFF3", borderRadius: 16, padding: 14, gap: 10 },
  cardTitle: { fontSize: 15, fontWeight: "700", color: colors.text },
  toggle: { flexDirection: "row", gap: 8 },
  choice: { flex: 1, height: 44, borderRadius: 11, borderWidth: 1, borderColor: colors.border, flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 12 },
  choiceOn: { borderColor: colors.navy, backgroundColor: colors.tint },
  radio: { width: 16, height: 16, borderRadius: 8, borderWidth: 1.5, borderColor: "#94A3B8", alignItems: "center", justifyContent: "center" },
  radioOn: { borderColor: colors.navy },
  radioDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.navy },
  choiceText: { fontSize: 13, color: colors.textSoft, fontWeight: "500" },
  choiceTextOn: { color: colors.navy, fontWeight: "700" },
  search: { height: 42, borderRadius: 11, borderWidth: 1, borderColor: colors.border, flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 12 },
  searchInput: { flex: 1, fontSize: 14, color: colors.text, paddingVertical: 0 },
  left: { fontSize: 11.5, fontWeight: "600" },
  members: { borderWidth: 1, borderColor: colors.border, borderRadius: 11 },
  none: { fontSize: 12.5, color: colors.textFaint, fontStyle: "italic", padding: 12 },
  member: { flexDirection: "row", alignItems: "center", paddingHorizontal: 10, minHeight: 52, gap: 8 },
  memberLine: { borderBottomWidth: 1, borderBottomColor: "#F1F5F9" },
  memberMain: { flex: 1, flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 8 },
  check: { width: 18, height: 18, borderRadius: 4, borderWidth: 1.5, borderColor: "#CBD5E1", alignItems: "center", justifyContent: "center" },
  checkOn: { backgroundColor: colors.navy, borderColor: colors.navy },
  memberName: { fontSize: 13.5, color: colors.text },
  memberRole: { fontSize: 11.5, color: colors.textSoft, marginTop: 1 },
  pctWrap: { flexDirection: "row", alignItems: "center", gap: 4 },
  pct: { width: 48, height: 36, borderBottomWidth: 1, borderBottomColor: "#CBD5E1", textAlign: "center", fontSize: 13.5, color: colors.text, paddingVertical: 0 },
  formError: { fontSize: 13, color: colors.error, backgroundColor: "#FEF2F2", borderRadius: 10, padding: 10 },
  primary: { height: 50, borderRadius: 12, backgroundColor: colors.primary, alignItems: "center", justifyContent: "center", marginTop: 4 },
  primaryText: { color: colors.white, fontSize: 15, fontWeight: "600" },
  disabled: { opacity: 0.6 },
  danger: { height: 46, borderRadius: 11, borderWidth: 1, borderColor: "#FECACA", backgroundColor: "#FEF2F2", alignItems: "center", justifyContent: "center" },
  dangerText: { fontSize: 14, fontWeight: "600", color: "#B91C1C" }
});
