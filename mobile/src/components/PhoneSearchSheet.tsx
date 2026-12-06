// Super Admin only: search many phone numbers at once — the phone version of
// the website's "Search Multiple Phone Numbers" popup in LeadDashboard.tsx.
// Paste a list or pick a .csv / .txt file; the numbers then filter the Leads list.
import React, { useEffect, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import * as DocumentPicker from "expo-document-picker";
import { File } from "expo-file-system";
import { Upload } from "lucide-react-native";
import { Sheet } from "./LeadActionSheets";
import { colors } from "../theme";
import { useScrollToEndOnKeyboard } from "../useKeyboardHeight";

export const SUPER_ADMIN_EMAIL = "tech@realhubb.in";

// Same split as the website: newlines / commas / semicolons / tabs, de-duplicated.
export const parsePhoneTokens = (text: string): string[] =>
  Array.from(new Set(text.split(/[\n\r,;\t]+/).map(s => s.trim()).filter(Boolean)));

const TEXT_TYPES = ["text/csv", "text/comma-separated-values", "text/plain", "application/csv"];

export default function PhoneSearchSheet({ open, onClose, onSearch }: { open: boolean; onClose: () => void; onSearch: (phones: string[]) => void }) {
  const [input, setInput] = useState("");
  const [error, setError] = useState("");

  useEffect(() => { if (open) { setInput(""); setError(""); } }, [open]);

  const pickFile = async () => {
    try {
      const res = await DocumentPicker.getDocumentAsync({ type: TEXT_TYPES, copyToCacheDirectory: true, multiple: false });
      if (res.canceled || !res.assets?.[0]) return;
      const text = await new File(res.assets[0].uri).text();
      setInput(prev => (prev ? `${prev}\n${text}` : text));
    } catch {
      setError("Could not read that file.");
    }
  };

  const count = parsePhoneTokens(input).length;
  const run = () => {
    const tokens = parsePhoneTokens(input);
    if (tokens.length === 0) { setError("Paste or upload at least one phone number."); return; }
    onSearch(tokens);
  };

  // Typing: keep the box's end and Search above the keyboard.
  const scrollRef = useScrollToEndOnKeyboard(open);
  return (
    <Sheet open={open} title="Search Multiple Phone Numbers" subtitle="Paste a list (one per line, or comma-separated) or upload a .csv/.txt file. Up to 2,000 at once." onClose={onClose}>
      <ScrollView ref={scrollRef} style={styles.scroll} contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
        <TextInput
          value={input}
          onChangeText={setInput}
          multiline
          placeholder={"8520837019\n8680013313\n8178060283\n..."}
          placeholderTextColor={colors.textFaint}
          style={styles.input}
          textAlignVertical="top"
          keyboardType="default"
        />
        <View style={styles.row}>
          <Pressable onPress={pickFile} style={styles.upload} hitSlop={6}>
            <Upload size={14} color={colors.navy} />
            <Text style={styles.uploadText}>Upload .csv / .txt</Text>
          </Pressable>
          <Text style={styles.ready}>{count} number{count === 1 ? "" : "s"} ready</Text>
        </View>
        {!!error && <Text style={styles.error}>{error}</Text>}
        <View style={styles.buttons}>
          <Pressable onPress={onClose} style={styles.secondary}><Text style={styles.secondaryText}>Cancel</Text></Pressable>
          <Pressable onPress={run} style={styles.primary}><Text style={styles.primaryText}>Search</Text></Pressable>
        </View>
      </ScrollView>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  scroll: { flexGrow: 0, flexShrink: 1 },
  body: { paddingHorizontal: 20, gap: 12 },
  input: { borderWidth: 1, borderColor: colors.border, borderRadius: 11, backgroundColor: "#F8FAFC", paddingHorizontal: 12, paddingTop: 10, height: 180, fontSize: 14, color: colors.text, fontFamily: "monospace" },
  row: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  upload: { flexDirection: "row", alignItems: "center", gap: 6 },
  uploadText: { fontSize: 13, fontWeight: "700", color: colors.navy },
  ready: { fontSize: 12, color: colors.textFaint },
  error: { fontSize: 13, color: colors.error },
  buttons: { flexDirection: "row", gap: 10 },
  secondary: { flex: 1, height: 48, borderRadius: 12, borderWidth: 1, borderColor: colors.border, alignItems: "center", justifyContent: "center" },
  secondaryText: { fontSize: 14.5, fontWeight: "600", color: colors.text },
  primary: { flex: 1, height: 48, borderRadius: 12, backgroundColor: colors.primary, alignItems: "center", justifyContent: "center" },
  primaryText: { fontSize: 14.5, fontWeight: "600", color: colors.white }
});
