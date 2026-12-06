// Add User / Edit User — same fields, checks and saves as the website's
// Settings › Manage Users pop-ups. Admin only.
import React, { useMemo, useState } from "react";
import { Alert, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import * as Clipboard from "expo-clipboard";
import * as Crypto from "expo-crypto";
import { Check, Copy, Eye, EyeOff } from "lucide-react-native";
import { apiCreateUser, apiEditUser, apiResetUserPassword, ApiFullUser } from "../api";
import { apiDeactivateUser } from "../apiUsersAdmin";
import { fullName, useDirectory } from "../directory";
import { normalizeIndianMobile, validateEmail, validatePersonName } from "../validation";
import SelectField from "../components/SelectField";
import { SearchSelect } from "../components/SearchSelect";
import { colors } from "../theme";
import KeyboardPage from "../components/KeyboardPage";

const DEPARTMENTS = [
  { value: "SALES", label: "SALES" }, { value: "TECH", label: "IT / TECH" },
  { value: "MARKETING", label: "MARKETING" }, { value: "FINANCE", label: "FINANCE" }
];
const LICENSES = [
  { value: "AGENT", label: "AGENT (Sales/IT/Mktg)" }, { value: "FINANCE", label: "FINANCE OPS" }, { value: "ADMIN", label: "GLOBAL ADMIN" }
];
const ROLE_TYPES = [{ value: "MEMBER", label: "Member" }, { value: "MANAGER", label: "Manager" }];

// Website generateTempPassword: 12 characters from a safe set, secure random.
export function generateTempPassword(): string {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789!@#$%";
  const bytes = Crypto.getRandomValues(new Uint32Array(12));
  return Array.from(bytes, b => chars[b % chars.length]).join("");
}

function validatePhone(raw: string): string | null {
  const v = raw.trim();
  if (!v) return null;
  if (/[a-z]/i.test(v)) return "Phone number can only contain digits.";
  return normalizeIndianMobile(v) ? null : "Enter a valid 10-digit mobile number starting with 6, 7, 8 or 9.";
}
function validatePassword(raw: string, label: string): string | null {
  if (!raw) return `${label} is required.`;
  if (raw.length < 8) return `${label} must be at least 8 characters.`;
  if (raw.length > 128) return `${label} must be at most 128 characters.`;
  return null;
}

export default function UserFormScreen({ editing, onDone }: { editing: ApiFullUser | null; onDone: (message: string) => void }) {
  const { users } = useDirectory();
  const [firstName, setFirstName] = useState(editing?.first_name ?? "");
  const [lastName, setLastName] = useState(editing?.last_name ?? "");
  const [email, setEmail] = useState(editing?.email ?? "");
  const [phone, setPhone] = useState("");
  const [department, setDepartment] = useState("SALES");
  // Website: a new user starts as "Sales Associate"; editing shows what's saved (blank if none).
  const [designation, setDesignation] = useState(editing ? editing.designation ?? "" : "Sales Associate");
  const [roleType, setRoleType] = useState(editing?.role_type === "MANAGER" ? "MANAGER" : "MEMBER");
  const [license, setLicense] = useState("AGENT");
  const [managerId, setManagerId] = useState(editing?.manager_id ?? "");
  const [status, setStatus] = useState<"ACTIVE" | "INACTIVE">(editing?.status === "INACTIVE" ? "INACTIVE" : "ACTIVE");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [resetLoading, setResetLoading] = useState(false);
  const [resetResult, setResetResult] = useState<{ password: string } | { error: string } | null>(null);
  const [copied, setCopied] = useState(false);

  // Typing in a field clears its message (and any server message), like the website.
  const clearError = (k: string) => setErrors(prev => (prev[k] || prev._form ? { ...prev, [k]: "", _form: "" } : prev));

  // Website: Reports To lists active Managers only (not the user being edited).
  const managerOptions = useMemo(
    () => users.filter(u => u.role_type === "MANAGER" && u.status !== "INACTIVE" && u.id !== editing?.id).map(u => ({ value: u.id, label: fullName(u) })),
    [users, editing?.id]
  );

  const wasInactive = editing?.status === "INACTIVE";
  const editFirst = editing ? (fullName(editing).split(" ")[0] || "") : "";

  const save = async () => {
    if (saving) return;
    const e: Record<string, string> = {};
    const fn = validatePersonName(firstName, { label: "First name" }); if (fn) e.firstName = fn;
    const ln = validatePersonName(lastName, { label: "Last name", required: false, min: 1 }); if (ln) e.lastName = ln;
    const em = validateEmail(email, { required: true }); if (em) e.email = em;
    if (!editing) {
      const ph = validatePhone(phone); if (ph) e.phone = ph;
      const pw = validatePassword(password, "Initial password"); if (pw) e.password = pw;
    } else if (password) {
      const pw = validatePassword(password, "New password"); if (pw) e.password = pw;
    }
    if (designation.trim().length > 200) e.designation = "Designation must be at most 200 characters.";
    setErrors(e);
    if (Object.keys(e).length) return;

    setSaving(true);
    try {
      if (editing) {
        const currentStatus = wasInactive ? "INACTIVE" : "ACTIVE";
        const saveFields = async (st: "ACTIVE" | "INACTIVE") => {
          await apiEditUser(editing.id, {
            firstName: firstName.trim(),
            lastName: lastName.trim(),
            email: email.trim() || undefined,
            designation: designation.trim(),
            roleType: roleType as "MANAGER" | "MEMBER",
            status: st,
            managerId: managerId || null
          });
          if (password) await apiResetUserPassword(editing.id, password);
        };
        if (status === "INACTIVE" && currentStatus !== "INACTIVE") {
          // Website useMakeUserInactive: ask first; the other edits are saved
          // only after Yes, then the user is made inactive.
          const name = `${firstName.trim()} ${lastName.trim()}`.trim();
          const ok = await new Promise<boolean>(resolve => Alert.alert(
            `Make ${name} inactive?`,
            `${name} won't be able to log in. This can't be undone: an inactive user can never be made active again. Their leads, calls and history stay as they are.`,
            [{ text: "Cancel", style: "cancel", onPress: () => resolve(false) }, { text: "Make Inactive", style: "destructive", onPress: () => resolve(true) }],
            { cancelable: true, onDismiss: () => resolve(false) }
          ));
          if (!ok) { setStatus(currentStatus); return; }
          await saveFields(currentStatus);
          await apiDeactivateUser(editing.id);
          onDone(`${name} is now inactive.`);
          return;
        }
        await saveFields(status);
        onDone(`Successfully updated ${firstName.trim()} ${lastName.trim()}${password ? " and set a new password" : ""}.`);
      } else {
        await apiCreateUser({
          firstName: firstName.trim(),
          lastName: lastName.trim() || undefined,
          email: email.trim(),
          phoneNumber: phone.trim() ? normalizeIndianMobile(phone) ?? undefined : undefined,
          designation: designation.trim(),
          role: license as "ADMIN" | "FINANCE" | "AGENT",
          roleType: roleType as "MANAGER" | "MEMBER",
          employmentType: "FULL_TIME",
          department: department as "SALES" | "TECH" | "MARKETING" | "FINANCE",
          managerId: managerId || undefined,
          password
        });
        onDone(`Successfully created account for ${firstName.trim()} ${lastName.trim()}.`);
      }
    } catch (err) {
      setErrors({ _form: err instanceof Error ? err.message : editing ? "Could not save the changes. Please try again." : "Could not create the account. Please try again." });
    } finally {
      setSaving(false);
    }
  };

  const forceReset = async () => {
    if (!editing || resetLoading) return;
    setResetLoading(true);
    setResetResult(null);
    const generated = generateTempPassword();
    try {
      await apiResetUserPassword(editing.id, generated);
      setResetResult({ password: generated });
    } catch (err) {
      setResetResult({ error: err instanceof Error ? err.message : "Could not reset the password. Please try again." });
    } finally {
      setResetLoading(false);
    }
  };

  const emailField = (
    <View style={styles.field}>
      <Field label={editing ? "Email (login)" : "Email"} required value={email} onChange={v => { setEmail(v); clearError("email"); }} error={errors.email} keyboard="email-address" placeholder="name@realhubb.in" maxLength={254} />
      {!!editing && <Text style={styles.hint}>Changing this changes what {editFirst} signs in with.</Text>}
    </View>
  );

  return (
    <KeyboardPage style={styles.flex}>
      <ScrollView style={styles.flex} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        {!!editing && <Text style={styles.sub}>Updating details for <Text style={styles.subStrong}>{editing.email}</Text>.</Text>}

        {!!editing && emailField}
        <Field label="First Name" required value={firstName} onChange={v => { setFirstName(v); clearError("firstName"); }} error={errors.firstName} placeholder={editing ? undefined : "Pradeep"} maxLength={100} />
        <Field label="Last Name" value={lastName} onChange={v => { setLastName(v); clearError("lastName"); }} error={errors.lastName} placeholder={editing ? undefined : "Kumar"} maxLength={100} />
        {!editing && emailField}
        {!editing && <Field label="Phone Number" value={phone} onChange={v => { setPhone(v); clearError("phone"); }} error={errors.phone} keyboard="phone-pad" placeholder="9980189914" maxLength={15} />}
        {!editing && <SelectField label="Department" placeholder="Select department" value={department} onChange={setDepartment} options={DEPARTMENTS} />}
        <Field label="Designation" value={designation} onChange={v => { setDesignation(v); clearError("designation"); }} error={errors.designation} placeholder={editing ? undefined : "e.g. Sales Associate"} maxLength={200} />
        <SelectField label="Role Type" placeholder="Select role type" value={roleType} onChange={setRoleType} options={ROLE_TYPES} />
        {!editing && <SelectField label="SaaS License Type" placeholder="Select license" value={license} onChange={setLicense} options={LICENSES} />}
        {!!editing && (
          wasInactive
            ? (
              <View style={styles.field}>
                <Text style={styles.label}>Status</Text>
                <Text style={styles.note}>INACTIVE · can&apos;t be made active again</Text>
              </View>
            )
            : <SelectField label="Status" placeholder="Status" value={status} onChange={v => setStatus(v as "ACTIVE" | "INACTIVE")} options={[{ value: "ACTIVE", label: "ACTIVE" }, { value: "INACTIVE", label: "INACTIVE" }]} />
        )}
        <SearchSelect label="Reports To" variant="field" options={managerOptions} value={managerId} onChange={setManagerId} placeholder="No manager / top-level" />

        <View style={styles.field}>
          <Text style={styles.label}>{editing ? "New Password" : "Initial Password"}{!editing && <Text style={styles.star}> *</Text>}</Text>
          <View>
            <TextInput
              value={password}
              onChangeText={v => { setPassword(v); clearError("password"); }}
              placeholder={editing ? "Leave blank to keep the current password" : "At least 8 characters"}
              placeholderTextColor={colors.textFaint}
              secureTextEntry={!showPassword}
              autoCapitalize="none"
              maxLength={128}
              style={[styles.input, styles.inputPw, !!errors.password && styles.inputError]}
            />
            <Pressable onPress={() => setShowPassword(s => !s)} style={styles.eye} hitSlop={8} accessibilityLabel={showPassword ? "Hide password" : "Show password"}>
              {showPassword ? <EyeOff size={18} color={colors.textSoft} /> : <Eye size={18} color={colors.textSoft} />}
            </Pressable>
          </View>
          {!!errors.password && <Text style={styles.error}>{errors.password}</Text>}
        </View>

        {!!editing && (
          <View style={styles.resetBox}>
            <Pressable onPress={forceReset} disabled={resetLoading} style={[styles.secondary, resetLoading && styles.disabled]}>
              <Text style={styles.secondaryText}>{resetLoading ? "Generating..." : "Force Reset Password"}</Text>
            </Pressable>
            <Text style={styles.hint}>Generates a one-time temporary password and requires {editFirst} to set their own on next login.</Text>
            {!!resetResult && "password" in resetResult && (
              <View style={styles.tempBox}>
                <Text style={styles.tempLabel}>Share this with {editFirst} securely — it won&apos;t be shown again.</Text>
                <View style={styles.tempRow}>
                  <Text style={styles.tempValue} selectable>{resetResult.password}</Text>
                  <Pressable
                    onPress={async () => { await Clipboard.setStringAsync(resetResult.password); setCopied(true); setTimeout(() => setCopied(false), 1500); }}
                    style={styles.copyBtn}
                    accessibilityLabel="Copy"
                  >
                    {copied ? <Check size={16} color={colors.white} /> : <Copy size={16} color={colors.white} />}
                  </Pressable>
                </View>
              </View>
            )}
            {!!resetResult && "error" in resetResult && <Text style={styles.resetError}>{resetResult.error}</Text>}
          </View>
        )}

        {!!errors._form && <Text style={styles.formError}>{errors._form}</Text>}
        <Pressable onPress={save} disabled={saving} style={[styles.primary, saving && styles.disabled]}>
          <Text style={styles.primaryText}>{saving ? "Saving..." : editing ? "Save Changes" : "Create User"}</Text>
        </Pressable>
      </ScrollView>
    </KeyboardPage>
  );
}

function Field({ label, required, value, onChange, error, keyboard, placeholder, maxLength }: { label: string; required?: boolean; value: string; onChange: (v: string) => void; error?: string; keyboard?: "email-address" | "phone-pad"; placeholder?: string; maxLength?: number }) {
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}{required && <Text style={styles.star}> *</Text>}</Text>
      <TextInput value={value} onChangeText={onChange} keyboardType={keyboard} autoCapitalize={keyboard === "email-address" ? "none" : "words"} placeholder={placeholder} placeholderTextColor={colors.textFaint} maxLength={maxLength} style={[styles.input, !!error && styles.inputError]} />
      {!!error && <Text style={styles.error}>{error}</Text>}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.page },
  content: { padding: 16, gap: 14, paddingBottom: 40 },
  sub: { fontSize: 13, color: colors.textSoft },
  subStrong: { fontWeight: "700", color: colors.textMid },
  hint: { fontSize: 11.5, color: colors.textFaint },
  field: { gap: 6 },
  label: { fontSize: 12.5, fontWeight: "600", color: colors.textMid },
  star: { color: "#EF4444" },
  input: { height: 46, borderWidth: 1, borderColor: colors.border, borderRadius: 11, paddingHorizontal: 12, fontSize: 14, color: colors.text, backgroundColor: colors.white },
  inputPw: { paddingRight: 44 },
  inputError: { borderColor: "#FCA5A5" },
  eye: { position: "absolute", right: 12, top: 0, bottom: 0, justifyContent: "center" },
  error: { fontSize: 12, color: colors.error },
  note: { fontSize: 13, color: colors.textSoft, backgroundColor: "#F1F5F9", borderRadius: 10, padding: 10 },
  resetBox: { gap: 10 },
  secondary: { height: 46, borderRadius: 11, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.white, alignItems: "center", justifyContent: "center" },
  secondaryText: { fontSize: 14, fontWeight: "600", color: colors.text },
  tempBox: { backgroundColor: "#ECFDF5", borderWidth: 1, borderColor: "#A7F3D0", borderRadius: 10, padding: 10, gap: 8 },
  tempLabel: { fontSize: 12, fontWeight: "700", color: "#065F46" },
  tempRow: { flexDirection: "row", gap: 6 },
  tempValue: { flex: 1, backgroundColor: colors.white, borderWidth: 1, borderColor: "#6EE7B7", borderRadius: 6, paddingHorizontal: 10, paddingVertical: 8, fontSize: 14, fontFamily: "monospace", color: "#064E3B" },
  copyBtn: { width: 40, borderRadius: 6, backgroundColor: "#059669", alignItems: "center", justifyContent: "center" },
  resetError: { fontSize: 12.5, fontWeight: "600", color: colors.error },
  formError: { fontSize: 13, color: colors.error, backgroundColor: "#FEF2F2", borderRadius: 10, padding: 10 },
  primary: { height: 50, borderRadius: 12, backgroundColor: colors.primary, alignItems: "center", justifyContent: "center", marginTop: 4 },
  primaryText: { color: colors.white, fontSize: 15, fontWeight: "600" },
  disabled: { opacity: 0.6 }
});
