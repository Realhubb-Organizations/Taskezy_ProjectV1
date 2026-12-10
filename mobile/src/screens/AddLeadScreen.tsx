// "Upload New Lead" — Single Entry, same fields, checks and save steps as the
// website's AddLeadModal: Source is saved as the lead's campaign, Status is
// Admin-only, and a typed note is saved right after the lead is created.
// Bulk Upload (Excel) is in components/LeadsBulkUpload.tsx.
import React, { useMemo, useState } from "react";
import { Alert, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { apiCreateLead, apiUpdateLeadNote } from "../api";
import { isAdmin, SessionUser } from "../helpers";
import { fullName, useDirectory } from "../directory";
import { STATUS_OPTIONS, STATUS_TO_CODE } from "../leadStatus";
import { normalizeLeadPhone, sanitizePhoneInput, validateEmail, validateLeadPhone, validatePersonName } from "../validation";
import SelectField from "../components/SelectField";
import LeadsBulkUpload, { canUseLeadsBulkUpload, EntryTabs } from "../components/LeadsBulkUpload";
import { colors } from "../theme";
import KeyboardPage from "../components/KeyboardPage";

const SOURCES = ["Meta Ads", "Google Ads", "Referral Code", "Offline Event", "Direct Walkin"];
const NO_PROPERTY = "__none__";

export default function AddLeadScreen({ user, onDone, onBulkClose }: {
  user: SessionUser;
  onDone: (leadId: string) => void;
  /** Bulk Upload closed (Cancel / Close) — refresh Leads and go back. */
  onBulkClose?: () => void;
}) {
  const { users, properties } = useDirectory();
  const [tab, setTab] = useState<"manual" | "bulk">("manual");
  const canBulk = canUseLeadsBulkUpload(user, users);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [status, setStatus] = useState("");
  const [source, setSource] = useState("Meta Ads");
  const [agentId, setAgentId] = useState("");
  const [propertyId, setPropertyId] = useState(NO_PROPERTY);
  const [note, setNote] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState("");

  // Website uploadAssignableUsers: Admin — the sales team; Manager — themselves and their reports.
  const agentOptions = useMemo(() => {
    const assignable = users.filter(u => u.status !== "INACTIVE" && (u.role === "AGENT" ? (!u.department || u.department === "SALES") : u.role === "ADMIN" && u.department === "SALES"));
    const pool = isAdmin(user) ? assignable : assignable.filter(u => u.id === user.id || u.manager_id === user.id);
    return pool.map(u => ({ value: u.id, label: fullName(u) })).sort((a, b) => a.label.localeCompare(b.label));
  }, [users, user]);

  const submit = async () => {
    const next: Record<string, string> = {};
    const n = validatePersonName(name, { label: "Buyer name" }); if (n) next.name = n;
    const p = validateLeadPhone(phone, { required: true }); if (p) next.phone = p;
    const e = validateEmail(email); if (e) next.email = e;
    if (!agentId) next.agent = "Select who this lead is assigned to.";
    setErrors(next);
    if (Object.keys(next).length) return;

    setSaving(true);
    setFormError("");
    try {
      const created = await apiCreateLead({
        name: name.trim(),
        phone: normalizeLeadPhone(phone)!,
        email: email.trim() || undefined,
        // The chosen Source is the lead's source (it used to be saved as its campaign,
        // leaving source empty: "—" in Reports). Same fix as the website.
        source,
        propertyId: propertyId === NO_PROPERTY ? undefined : propertyId,
        assignedAgentId: agentId,
        statusCode: status && status !== "New Lead" ? STATUS_TO_CODE[status as keyof typeof STATUS_TO_CODE] : undefined
      });
      if (note.trim()) {
        // The lead exists either way — just say the note didn't save (it can be added on the lead).
        await apiUpdateLeadNote(created.id, note.trim()).catch(err => {
          console.warn("Could not save the new lead's note:", err);
          Alert.alert("Note not saved", "The lead was created, but the note wasn't saved. Please add it again on the lead.");
        });
      }
      onDone(created.id);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Could not add this lead.");
    } finally {
      setSaving(false);
    }
  };

  const intro = (
    <>
      <Text style={styles.sub}>Enter a single new lead or upload multiple leads from an Excel file.</Text>
      {canBulk && <EntryTabs value={tab} onChange={setTab} />}
    </>
  );
  if (canBulk && tab === "bulk") {
    return (
      <ScrollView style={styles.flex} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        {intro}
        <LeadsBulkUpload user={user} onClose={() => onBulkClose?.()} />
      </ScrollView>
    );
  }

  return (
    <KeyboardPage style={styles.flex}>
      <ScrollView style={styles.flex} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        {intro}

        <Field label="Lead Full Name" required value={name} onChange={setName} placeholder="e.g. lead name" error={errors.name} />
        <Field label="Phone Number" required value={phone} onChange={v => setPhone(sanitizePhoneInput(v))} placeholder="e.g. phone number" error={errors.phone} keyboard="phone-pad" />
        <Field label="Email" value={email} onChange={setEmail} placeholder="e.g. enter email" error={errors.email} keyboard="email-address" />
        {/* Starting status — Admin only on the website; blank means New Lead. */}
        {isAdmin(user) && (
          <SelectField label="Status" placeholder="Select Status" clearable value={status} onChange={setStatus}
            options={STATUS_OPTIONS.filter(s => s !== "Revived Lead").map(s => ({ value: s, label: s }))} />
        )}
        <SelectField label="Source" placeholder="Select source" value={source} onChange={setSource} options={SOURCES.map(s => ({ value: s, label: s }))} logos />
        <SelectField label="Assigned To" required placeholder="Select Member" value={agentId} onChange={setAgentId} options={agentOptions} error={errors.agent} />
        <SelectField label="Property" placeholder="Unassigned Project" value={propertyId} onChange={setPropertyId}
          options={[{ value: NO_PROPERTY, label: "Unassigned Project" }, ...properties.map(p => ({ value: p.id, label: p.name }))]} />
        <Field label="Notes" value={note} onChange={setNote} placeholder="Add notes" multiline />

        {!!formError && <Text style={styles.formError}>{formError}</Text>}
        <Pressable onPress={submit} disabled={saving} style={[styles.primary, saving && styles.disabled]}>
          <Text style={styles.primaryText}>{saving ? "Uploading..." : "Upload"}</Text>
        </Pressable>
      </ScrollView>
    </KeyboardPage>
  );
}

function Field({ label, required, value, onChange, placeholder, error, keyboard, multiline }: {
  label: string; required?: boolean; value: string; onChange: (v: string) => void; placeholder: string; error?: string;
  keyboard?: "phone-pad" | "email-address"; multiline?: boolean;
}) {
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}{required && <Text style={styles.star}> *</Text>}</Text>
      <TextInput
        value={value}
        onChangeText={onChange}
        placeholder={placeholder}
        placeholderTextColor={colors.textFaint}
        keyboardType={keyboard}
        autoCapitalize={keyboard === "email-address" ? "none" : "sentences"}
        multiline={multiline}
        textAlignVertical={multiline ? "top" : "center"}
        style={[styles.input, multiline && styles.inputTall, !!error && styles.inputError]}
      />
      {!!error && <Text style={styles.error}>{error}</Text>}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.page },
  content: { padding: 16, gap: 14, paddingBottom: 40 },
  sub: { fontSize: 13, color: colors.textSoft },
  field: { gap: 6 },
  label: { fontSize: 12.5, fontWeight: "600", color: colors.textMid },
  star: { color: "#EF4444" },
  input: { height: 46, borderWidth: 1, borderColor: colors.border, borderRadius: 11, paddingHorizontal: 12, fontSize: 14, color: colors.text, backgroundColor: colors.white },
  inputTall: { height: 100, paddingTop: 12 },
  inputError: { borderColor: "#FCA5A5" },
  error: { fontSize: 12, color: colors.error },
  formError: { fontSize: 13, color: colors.error, backgroundColor: "#FEF2F2", borderRadius: 10, padding: 10 },
  primary: { height: 50, borderRadius: 12, backgroundColor: colors.primary, alignItems: "center", justifyContent: "center", marginTop: 4 },
  primaryText: { color: colors.white, fontSize: 15, fontWeight: "600" },
  disabled: { opacity: 0.6 }
});
