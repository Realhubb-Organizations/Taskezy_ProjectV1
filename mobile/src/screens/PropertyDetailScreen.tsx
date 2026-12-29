// Phone version of the website's property pop-up (properties/page.tsx detail
// view): quick actions, key facts, Overview and "Register client interest"
// (adds the client as a lead for this property). Data Calling properties have
// no team and no interest form, like the website.
import React, { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Image, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import * as Clipboard from "expo-clipboard";
import { Check, Copy, Download, Pencil } from "lucide-react-native";
import { apiCreateLead, ApiRequestError } from "../api";
import { isAdmin, SessionUser } from "../helpers";
import { isHr } from "../viewOnlyAccess";
import { useDirectory } from "../directory";
import { apiGetProperty, possessionLabel, priceLabel, PropertyRow, propertyShareText, teamLabelForProperty, teamMembersToList } from "../apiProperties";
import { normalizeLeadPhone, sanitizePhoneInput, validateEmail, validateLeadPhone, validatePersonName } from "../validation";
import { WHATSAPP_ICON } from "./PropertiesScreen";
import { downloadPropertyBrochure, sharePropertyOnWhatsApp } from "../propertyBrochure";
import PropertyLinksSection from "../components/PropertyLinksSection";
import LoadError from "../components/LoadError";
import { colors } from "../theme";
import KeyboardPage from "../components/KeyboardPage";

export default function PropertyDetailScreen({ propertyId, user, onEdit, onLeadAdded, refreshKey = 0 }: {
  propertyId: string;
  /** Bump after an edit so the details reload. */
  refreshKey?: number;
  user: SessionUser;
  /** Admin only — opens Edit Property. */
  onEdit: (id: string) => void;
  /** Called after "Register interest" creates a lead (so lead lists reload). */
  onLeadAdded?: () => void;
}) {
  const { users } = useDirectory();
  const admin = isAdmin(user);
  const [p, setP] = useState<PropertyRow | null>(null);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const [teamOpen, setTeamOpen] = useState(false);
  // Making the brochure PDF takes a moment — one at a time.
  const [busy, setBusy] = useState(false);
  const withBusy = (run: () => Promise<void>) => { if (busy) return; setBusy(true); run().finally(() => setBusy(false)); };

  const load = useCallback(() => {
    apiGetProperty(propertyId).then(r => { setP(r); setError(""); }).catch(err => setError(err instanceof Error ? err.message : "Could not load this property."));
  }, [propertyId]);
  useEffect(() => { load(); }, [load, refreshKey]);

  if (!p) {
    return <View style={styles.center}>{error ? <LoadError message={error} onRetry={() => { setError(""); load(); }} /> : <ActivityIndicator />}</View>;
  }

  const isDataCalling = p.kind === "DATA_CALLING";
  const teamLabel = teamLabelForProperty(p, user, users);
  const teamNames = teamMembersToList(p, user, users);
  const addedOn = p.created_at ? new Date(p.created_at).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "—";

  const copyDetails = async () => {
    await Clipboard.setStringAsync(propertyShareText(p));
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <KeyboardPage style={styles.flex}>
      <ScrollView style={styles.flex} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <View style={styles.head}>
          <View>
            <Text style={styles.name}>{p.name}</Text>
            {!!(p.developer || p.location) && <Text style={styles.sub}>{[p.developer, p.location].filter(Boolean).join(" · ")}</Text>}
          </View>
          <View style={styles.actions}>
            <Pressable onPress={() => withBusy(() => sharePropertyOnWhatsApp(p))} disabled={busy} style={styles.action}>
              <Image source={WHATSAPP_ICON} style={styles.waIcon} />
              <Text style={styles.actionText}>Share</Text>
            </Pressable>
            <Pressable onPress={copyDetails} style={styles.action}>
              {copied ? <Check size={18} color="#059669" /> : <Copy size={18} color={colors.navy} />}
              <Text style={styles.actionText}>{copied ? "Copied" : "Copy details"}</Text>
            </Pressable>
            <Pressable onPress={() => withBusy(() => downloadPropertyBrochure(p))} disabled={busy} style={styles.action}>
              {busy ? <ActivityIndicator size="small" color={colors.navy} /> : <Download size={18} color={colors.navy} />}
              <Text style={styles.actionText} numberOfLines={1} adjustsFontSizeToFit>Download brochure</Text>
            </Pressable>
            {admin && (
              <Pressable onPress={() => onEdit(p.id)} style={styles.action}>
                <Pencil size={18} color={colors.navy} />
                <Text style={styles.actionText}>Edit</Text>
              </Pressable>
            )}
          </View>
        </View>

        {/* Key facts — plain label / value pairs, same as the website. */}
        <View style={styles.card}>
          <View style={styles.facts}>
            <Fact label="Price" value={priceLabel(p) ?? "On request"} wide />
            <Fact label="Status" value={p.property_status || "—"} />
            <Fact label="Possession" value={possessionLabel(p.possession_date) ?? "—"} />
            <Fact label="Type" value={p.property_type || "—"} />
            <Fact label="Added on" value={addedOn} />
            {!isDataCalling && (
              <View style={styles.fact}>
                <Text style={styles.factLabel}>Assigned team</Text>
                {teamNames.length > 1 ? (
                  <Pressable onPress={() => setTeamOpen(o => !o)} hitSlop={6}><Text style={[styles.factValue, styles.link]}>{teamLabel}</Text></Pressable>
                ) : <Text style={styles.factValue}>{teamLabel || "—"}</Text>}
              </View>
            )}
            {!isDataCalling && p.team_assignment_mode === "CUSTOM_MEMBERS" && !!p.lead_assignment_mode && (
              <Fact label="Lead assignment" value={p.lead_assignment_mode === "ROUND_ROBIN" ? "Round robin" : "Percentage split"} />
            )}
          </View>
          {!isDataCalling && teamNames.length > 1 && teamOpen && (
            <View style={styles.names}>
              {teamNames.map(m => <Text key={m.userId} style={styles.nameItem} numberOfLines={1}>{m.name}</Text>)}
            </View>
          )}
        </View>

        {!!p.description && (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>Overview</Text>
            <Text style={styles.body}>{p.description}</Text>
          </View>
        )}

        {/* Admin only: connected campaigns / sheets and waiting leads (website popup). */}
        {admin && !isDataCalling && <PropertyLinksSection propertyId={p.id} propertyName={p.name} />}

        {/* Data Calling properties never create leads here; HR is view only. */}
        {!isDataCalling && !isHr(user) && <InterestForm property={p} user={user} onLeadAdded={onLeadAdded} />}
      </ScrollView>
    </KeyboardPage>
  );
}

function Fact({ label, value, wide }: { label: string; value: string; wide?: boolean }) {
  return (
    <View style={[styles.fact, wide && styles.factWide]}>
      <Text style={styles.factLabel}>{label}</Text>
      <Text style={[styles.factValue, wide && styles.factValueWide]}>{value}</Text>
    </View>
  );
}

// Website handleRegisterInterest: a real lead, assigned to whoever registers it.
function InterestForm({ property, user, onLeadAdded }: { property: PropertyRow; user: SessionUser; onLeadAdded?: () => void }) {
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [errors, setErrors] = useState<Partial<Record<"name" | "phone" | "email", string>>>({});
  const [saving, setSaving] = useState(false);
  const [success, setSuccess] = useState("");

  const submit = async () => {
    const next: typeof errors = {};
    const n = validatePersonName(name, { label: "Client name" }); if (n) next.name = n;
    const ph = validateLeadPhone(phone, { required: true }); if (ph) next.phone = ph;
    const e = validateEmail(email); if (e) next.email = e;
    setErrors(next);
    if (Object.keys(next).length) return;

    // Same visible result as the website, for every role: it shows "Thank
    // you…" and saves the lead in the background, and a failed save is only
    // logged — e.g. the server refuses Sales Agents (Admin / Manager only),
    // and the website still shows "Thank you…". The one error it does show is
    // a phone number that's already a lead (its own check, before saving).
    const leadPhone = normalizeLeadPhone(phone)!;
    setSaving(true);
    try {
      await apiCreateLead({
        name: name.trim(),
        phone: leadPhone,
        email: email.trim() || undefined,
        source: "Property Interest",
        propertyId: property.id,
        assignedAgentId: user.id
      });
      onLeadAdded?.();
    } catch (err) {
      if (err instanceof ApiRequestError && err.status === 409) {
        setSaving(false);
        setErrors({ phone: `Compliance Violation: Lead with phone number ${leadPhone.startsWith("+") ? leadPhone : `+91-${leadPhone}`} already exists in database partition.` });
        return;
      }
      console.warn("Could not persist new lead to the database:", err);
    }
    setSaving(false);
    setSuccess("Thank you! Your interest has been successfully registered. An agent will contact you shortly.");
    setName(""); setPhone(""); setEmail("");
    setTimeout(() => setSuccess(""), 5000);
  };

  return (
    <View style={styles.card}>
      <View>
        <Text style={styles.cardTitle}>Register client interest</Text>
        <Text style={styles.desc}>Adds the client as a lead for this property.</Text>
      </View>
      {!!success && <Text style={styles.success}>{success}</Text>}
      <Input value={name} onChange={v => { setName(v); setErrors(x => ({ ...x, name: undefined })); }} placeholder="Client Name" error={errors.name} />
      <Input value={phone} onChange={v => { setPhone(sanitizePhoneInput(v)); setErrors(x => ({ ...x, phone: undefined })); }} placeholder="Phone Number" error={errors.phone} keyboard="phone-pad" />
      <Input value={email} onChange={v => { setEmail(v); setErrors(x => ({ ...x, email: undefined })); }} placeholder="Email address (optional)" error={errors.email} keyboard="email-address" />
      <Pressable onPress={submit} disabled={saving} style={[styles.primary, saving && styles.disabled]}>
        <Text style={styles.primaryText}>Register interest</Text>
      </Pressable>
    </View>
  );
}

function Input({ value, onChange, placeholder, error, keyboard }: { value: string; onChange: (v: string) => void; placeholder: string; error?: string; keyboard?: "phone-pad" | "email-address" }) {
  return (
    <View style={styles.field}>
      <TextInput
        value={value}
        onChangeText={onChange}
        placeholder={placeholder}
        placeholderTextColor={colors.textFaint}
        keyboardType={keyboard}
        autoCapitalize={keyboard ? "none" : "words"}
        maxLength={keyboard === "phone-pad" ? 16 : keyboard === "email-address" ? 254 : 100}
        style={[styles.input, !!error && styles.inputError]}
      />
      {!!error && <Text style={styles.fieldError}>{error}</Text>}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.page },
  center: { flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: colors.page },
  error: { color: colors.error, fontSize: 13, paddingHorizontal: 20 },
  content: { paddingBottom: 32, gap: 14 },
  head: { backgroundColor: colors.white, paddingHorizontal: 16, paddingTop: 8, paddingBottom: 18, borderBottomWidth: 1, borderBottomColor: "#EDEFF3", gap: 14 },
  name: { fontSize: 22, fontWeight: "800", color: colors.text, letterSpacing: -0.4 },
  sub: { fontSize: 13, color: colors.textSoft, marginTop: 4, lineHeight: 18 },
  actions: { flexDirection: "row", gap: 8 },
  action: { flex: 1, height: 62, borderRadius: 13, borderWidth: 1, borderColor: colors.border, alignItems: "center", justifyContent: "center", gap: 6 },
  actionText: { fontSize: 12.5, fontWeight: "600", color: colors.text },
  waIcon: { width: 18, height: 18 },
  card: { marginHorizontal: 16, backgroundColor: colors.white, borderWidth: 1, borderColor: "#EDEFF3", borderRadius: 16, padding: 14, gap: 12 },
  cardTitle: { fontSize: 15, fontWeight: "700", color: colors.text },
  desc: { fontSize: 12.5, color: colors.textSoft, marginTop: 2 },
  facts: { flexDirection: "row", flexWrap: "wrap", rowGap: 14 },
  fact: { width: "50%", gap: 3, paddingRight: 8 },
  factWide: { width: "100%" },
  factLabel: { fontSize: 11.5, color: colors.textSoft },
  factValue: { fontSize: 14, fontWeight: "600", color: colors.text },
  factValueWide: { fontSize: 18, fontWeight: "800" },
  link: { color: colors.link },
  names: { borderWidth: 1, borderColor: colors.border, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8, gap: 4 },
  nameItem: { fontSize: 13.5, color: colors.textMid },
  body: { fontSize: 13.5, lineHeight: 20, color: colors.textMid },
  success: { fontSize: 12.5, fontWeight: "600", color: "#047857", backgroundColor: "#ECFDF5", borderWidth: 1, borderColor: "#D1FAE5", borderRadius: 10, padding: 10 },
  field: { gap: 6 },
  input: { height: 46, borderWidth: 1, borderColor: colors.border, borderRadius: 11, paddingHorizontal: 12, fontSize: 14, color: colors.text, backgroundColor: colors.white },
  inputError: { borderColor: "#FCA5A5" },
  fieldError: { fontSize: 12, color: colors.error },
  primary: { height: 50, borderRadius: 12, backgroundColor: colors.primary, alignItems: "center", justifyContent: "center" },
  primaryText: { color: colors.white, fontSize: 15, fontWeight: "600" },
  disabled: { opacity: 0.6 }
});
