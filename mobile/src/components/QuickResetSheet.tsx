// Settings › Manage Users › Reset Password — the website's Quick Reset pop-up:
// pick a user, generate a one-time temporary password, show it with Copy.
import React, { useEffect, useMemo, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import * as Clipboard from "expo-clipboard";
import { Check, Copy } from "lucide-react-native";
import { apiResetUserPassword } from "../api";
import { fullName, useDirectory } from "../directory";
import { generateTempPassword } from "../screens/UserFormScreen";
import { SearchSelect } from "./SearchSelect";
import { Sheet } from "./LeadActionSheets";
import { colors } from "../theme";

export default function QuickResetSheet({ open, onClose, canManage }: {
  open: boolean;
  onClose: () => void;
  /** Website canManageUser: other admins only for the Super Admin (or yourself). */
  canManage: (u: { id: string; role: string }) => boolean;
}) {
  const { users } = useDirectory();
  const [userId, setUserId] = useState("");
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<{ password: string } | { error: string } | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => { if (open) { setUserId(""); setResult(null); } }, [open]);

  const options = useMemo(
    () => users.filter(canManage).map(u => ({ value: u.id, label: `${fullName(u)} (${u.email})` })),
    [users, canManage]
  );

  const reset = async () => {
    if (!userId || loading) return;
    setLoading(true);
    setResult(null);
    const generated = generateTempPassword();
    try {
      await apiResetUserPassword(userId, generated);
      setResult({ password: generated });
    } catch (err) {
      setResult({ error: err instanceof Error ? err.message : "Could not reset the password. Please try again." });
    } finally {
      setLoading(false);
    }
  };

  return (
    <Sheet open={open} title="Reset Password" onClose={onClose}>
      <ScrollView style={styles.scroll} contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
        <SearchSelect
          label="User"
          variant="field"
          options={options}
          value={userId}
          onChange={v => { setUserId(v); setResult(null); }}
          placeholder="Search for a user..."
        />
        <Pressable onPress={reset} disabled={!userId || loading} style={[styles.primary, (!userId || loading) && styles.disabled]}>
          <Text style={styles.primaryText}>{loading ? "Generating..." : "Force Reset Password"}</Text>
        </Pressable>
        <Text style={styles.hint}>Generates a one-time temporary password and requires the user to set their own on next login.</Text>
        {!!result && "password" in result && (
          <View style={styles.okBox}>
            <Text style={styles.okTitle}>Share this securely — it won&apos;t be shown again.</Text>
            <View style={styles.pwRow}>
              <Text style={styles.pw} selectable>{result.password}</Text>
              <Pressable
                onPress={async () => { await Clipboard.setStringAsync(result.password); setCopied(true); setTimeout(() => setCopied(false), 1500); }}
                style={styles.copy}
                accessibilityLabel="Copy"
              >
                {copied ? <Check size={16} color={colors.white} /> : <Copy size={16} color={colors.white} />}
              </Pressable>
            </View>
          </View>
        )}
        {!!result && "error" in result && <Text style={styles.error}>{result.error}</Text>}
      </ScrollView>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  scroll: { flexGrow: 0, flexShrink: 1 },
  body: { paddingHorizontal: 20, gap: 10 },
  primary: { height: 48, borderRadius: 12, backgroundColor: colors.primary, alignItems: "center", justifyContent: "center" },
  primaryText: { color: colors.white, fontSize: 14.5, fontWeight: "600" },
  disabled: { opacity: 0.6 },
  hint: { fontSize: 11.5, color: colors.textFaint },
  okBox: { backgroundColor: "#ECFDF5", borderWidth: 1, borderColor: "#A7F3D0", borderRadius: 10, padding: 10, gap: 8 },
  okTitle: { fontSize: 12, fontWeight: "700", color: "#065F46" },
  pwRow: { flexDirection: "row", gap: 6 },
  pw: { flex: 1, backgroundColor: colors.white, borderWidth: 1, borderColor: "#6EE7B7", borderRadius: 6, paddingHorizontal: 10, paddingVertical: 8, fontSize: 14, fontFamily: "monospace", color: "#064E3B" },
  copy: { width: 40, borderRadius: 6, backgroundColor: "#059669", alignItems: "center", justifyContent: "center" },
  error: { fontSize: 12.5, fontWeight: "600", color: colors.error }
});
