// Data Calling "Upload Leads" — phone version of the website's
// components/crm/UploadLeadsModal.tsx ("Upload Bulk Leads"):
//   - Admins and Managers only (website canUploadLeads)
//   - Select Agent(s) (required; EACH gets every row as their own copy —
//     migration 074; someone who already has a lead isn't given it again),
//     Sub-source (required; free text with recent ones to pick), Property
//     (optional Data Calling property tag)
//   - an Excel file following the template (Name, Mobile Number)
//   - precheck: if rows match previously-deleted leads, ask once whether to
//     restore their history; then the queued import, and its result
//   - agent list: Admin — every active sales user; Manager — themselves and
//     their direct reports (website uploadAssignableUsers)
import React, { useEffect, useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import * as SecureStore from "expo-secure-store";
import { Check, Plus } from "lucide-react-native";
import { apiListAllProperties, ApiPropertyRow } from "../api";
import { apiBulkImportLeads, apiPrecheckBulkImportLeads, BulkImportLeadsResult, BulkImportPrecheckResult } from "../apiBulk";
import { parseLeadsFile, pickExcelFile, PickedFile, ParsedRow, shareTemplate } from "../bulkExcel";
import { isLeadAssignableUser } from "../dataCalling";
import { fullName, useDirectory } from "../directory";
import { isAdmin, isAdminOrManager, SessionUser } from "../helpers";
import { SearchMultiSelect, SearchSelect } from "./SearchSelect";
import { ArchiveRestoreView, FileBox, FooterButtons, ResultView, TemplateLink, UploadShell, uploadStyles, uploadSummary } from "./BulkUploadParts";
import { colors } from "../theme";

// Same storage key (plus the user id, so each person on this phone keeps
// their own recent list) and starting list as the website.
const LEGACY_SOURCE_HISTORY_KEY = "taskezy_data_calling_source_history";
const sourceHistoryKey = (userId: string) => `${LEGACY_SOURCE_HISTORY_KEY}_${userId.replace(/[^A-Za-z0-9._-]/g, "_")}`;
const DEFAULT_SOURCE_HISTORY = ["Kashmiri Data", "Amazon Data", "Real2gro Data", "Top prior Data"];

/** Website canUploadLeads: admins and sales managers, never agents. */
export const canUploadLeads = (user: SessionUser) => isAdminOrManager(user);

/** The "+ Upload" button for the Data Calling header; owns its sheet. */
export function UploadLeadsButton({ user, onUploaded }: { user: SessionUser; onUploaded: (summary: string) => void }) {
  const [open, setOpen] = useState(false);
  if (!canUploadLeads(user)) return null;
  return (
    <>
      <Pressable onPress={() => setOpen(true)} style={styles.uploadBtn} accessibilityLabel="Upload Leads">
        <Plus size={15} color={colors.white} strokeWidth={2.4} />
        <Text style={styles.uploadText}>Upload</Text>
      </Pressable>
      <BulkUploadSheet open={open} user={user} onClose={() => setOpen(false)} onUploaded={onUploaded} />
    </>
  );
}

export default function BulkUploadSheet({ open, user, onClose, onUploaded }: {
  open: boolean;
  user: SessionUser;
  onClose: () => void;
  /** After a finished import — the one-line summary for the page, and reload. */
  onUploaded: (summary: string) => void;
}) {
  const { users } = useDirectory();
  const [dcProperties, setDcProperties] = useState<ApiPropertyRow[]>([]);
  const [propertyId, setPropertyId] = useState("");
  const [agentIds, setAgentIds] = useState<string[]>([]);
  const [subSource, setSubSource] = useState("");
  const [file, setFile] = useState<PickedFile | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [result, setResult] = useState<BulkImportLeadsResult | null>(null);
  const [archiveCheck, setArchiveCheck] = useState<BulkImportPrecheckResult | null>(null);
  const [parsedLeads, setParsedLeads] = useState<ParsedRow[] | null>(null);

  // Reset on close, like the website.
  useEffect(() => {
    if (open) {
      apiListAllProperties("DATA_CALLING").then(setDcProperties).catch(() => setDcProperties([]));
      return;
    }
    setPropertyId(""); setAgentIds([]); setSubSource(""); setFile(null); setSubmitting(false);
    setErrorMsg(null); setResult(null); setArchiveCheck(null); setParsedLeads(null);
  }, [open]);

  const agentOptions = useMemo(() => {
    const sales = users.filter(isLeadAssignableUser);
    const pool = isAdmin(user) ? sales : sales.filter(u => u.id === user.id || u.manager_id === user.id);
    return pool.map(u => ({ value: u.id, label: fullName(u) }));
  }, [users, user]);

  const pick = async () => {
    try {
      const f = await pickExcelFile();
      if (f) { setFile(f); setErrorMsg(null); }
    } catch {
      setErrorMsg("Could not read that file — make sure it's a valid .xlsx spreadsheet.");
    }
  };

  const submit = async (leads: ParsedRow[], restoreArchivedMatches: boolean) => {
    const r = await apiBulkImportLeads({
      subSource: subSource.trim(),
      assignmentMode: "AGENT",
      agentIds,
      dataCallingPropertyId: propertyId || undefined,
      leads: leads.map(l => ({ name: l.name, phone: l.phone })),
      restoreArchivedMatches
    });
    setResult(r);
    onUploaded(uploadSummary(r));
  };

  const handleUpload = async () => {
    setErrorMsg(null);
    if (!file) { setErrorMsg("Please upload a lead spreadsheet file first."); return; }
    if (!subSource.trim()) {
      setErrorMsg("Please enter a sub-source for this batch — every Data Calling lead needs one.");
      return;
    }
    if (agentIds.length === 0) { setErrorMsg("Please select at least one agent to assign these leads to."); return; }

    setSubmitting(true);
    try {
      const leads = await parseLeadsFile(file, false);
      if (leads.length === 0) {
        setErrorMsg("No rows found in that file. Make sure it follows the downloaded template (Name, Mobile Number).");
        return;
      }
      const precheck = await apiPrecheckBulkImportLeads(leads.map(l => ({ name: l.name, phone: l.phone })));
      if (precheck.archivedMatchCount > 0) {
        setParsedLeads(leads);
        setArchiveCheck(precheck);
        return;
      }
      await submit(leads, false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not read that file — make sure it's a valid .xlsx spreadsheet.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleArchiveChoice = async (restore: boolean) => {
    if (!parsedLeads) return;
    setSubmitting(true);
    setErrorMsg(null);
    try {
      await submit(parsedLeads, restore);
      setArchiveCheck(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not complete the import — please try again.");
    } finally {
      setSubmitting(false);
    }
  };

  const footer = archiveCheck && !result ? undefined : (
    <FooterButtons
      cancelLabel={result ? "Close" : "Cancel"}
      onCancel={onClose}
      primaryLabel={result ? undefined : submitting ? "Checking file…" : "Upload"}
      onPrimary={handleUpload}
      busy={submitting}
    />
  );

  return (
    <UploadShell
      open={open}
      title="Upload Bulk Leads"
      subtitle="Upload multiple leads using an Excel file upload template."
      onClose={onClose}
      footer={footer}
      busy={submitting}
    >
      {result ? (
        <ResultView result={result} />
      ) : archiveCheck ? (
        <ArchiveRestoreView
          precheck={archiveCheck}
          onRestore={() => handleArchiveChoice(true)}
          onSkip={() => handleArchiveChoice(false)}
          onBack={() => { setArchiveCheck(null); setErrorMsg(null); }}
          submitting={submitting}
          error={errorMsg}
        />
      ) : (
        <>
          <SearchMultiSelect
            label="Select Agent(s)"
            variant="field"
            placeholder="Select agent(s)"
            options={agentOptions}
            selected={agentIds}
            onChange={setAgentIds}
          />
          {agentIds.length > 1 && <Text style={styles.hint}>Each selected salesperson gets every lead in the file.</Text>}
          <SubSourceField userId={user.id} value={subSource} onChange={setSubSource} />
          <SearchSelect
            label="Property (optional)"
            variant="field"
            placeholder="Select property"
            options={dcProperties.map(p => ({ value: p.id, label: p.name }))}
            value={propertyId}
            onChange={setPropertyId}
            clearable
          />
          <FileBox file={file} onPick={pick} />
          {!!errorMsg && <Text style={uploadStyles.error}>{errorMsg}</Text>}
          <TemplateLink onPress={() => { shareTemplate(false).catch(() => setErrorMsg("Could not generate the template file — please try again.")); }} />
        </>
      )}
    </UploadShell>
  );
}

/**
 * Website SourceSearchSelect: a text box that also lists recent sub-sources;
 * a new one typed in shows "+Add" and is remembered on this phone.
 */
function SubSourceField({ userId, value, onChange }: { userId: string; value: string; onChange: (v: string) => void }) {
  const [history, setHistory] = useState<string[]>(DEFAULT_SOURCE_HISTORY);
  const [focused, setFocused] = useState(false);

  const storeKey = sourceHistoryKey(userId);
  useEffect(() => {
    // The old shared list can't say whose it was — drop it.
    SecureStore.deleteItemAsync(LEGACY_SOURCE_HISTORY_KEY).catch(() => {});
    SecureStore.getItemAsync(storeKey)
      .then(stored => { if (stored) setHistory(JSON.parse(stored)); })
      .catch(() => { /* fall back to the starting list */ });
  }, [storeKey]);

  const persist = (next: string[]) => {
    setHistory(next);
    SecureStore.setItemAsync(storeKey, JSON.stringify(next)).catch(() => { /* still works for this session */ });
  };

  const trimmed = value.trim();
  const exists = trimmed.length > 0 && history.some(h => h.toLowerCase() === trimmed.toLowerCase());
  const commit = (v: string) => { onChange(v); setFocused(false); };
  const addNew = () => {
    if (!trimmed) return;
    if (!exists) persist([trimmed, ...history]);
    commit(trimmed);
  };

  return (
    <View style={uploadStyles.field}>
      <Text style={uploadStyles.label}>Sub-source</Text>
      <TextInput
        value={value}
        onChangeText={onChange}
        onFocus={() => setFocused(true)}
        maxLength={200}
        placeholder="e.g. Kashmiri Data"
        placeholderTextColor={colors.textFaint}
        style={styles.input}
      />
      {focused && (
        <View style={styles.suggest}>
          {!!trimmed && !exists && (
            <Pressable onPress={addNew} style={[styles.suggestRow, styles.addRow]}>
              <Text style={styles.addText}>+Add “{trimmed}”</Text>
            </Pressable>
          )}
          {history.length === 0 ? (
            <Text style={styles.none}>No prior sub-sources yet</Text>
          ) : history.map(h => (
            <Pressable key={h} onPress={() => commit(h)} style={styles.suggestRow}>
              <Text style={[styles.suggestText, value === h && styles.suggestOn]} numberOfLines={1}>{h}</Text>
              {value === h && <Check size={14} color={colors.navy} />}
            </Pressable>
          ))}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  uploadBtn: { height: 44, paddingHorizontal: 14, borderRadius: 11, backgroundColor: colors.primary, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6 },
  uploadText: { color: colors.white, fontSize: 13.5, fontWeight: "600" },
  input: { height: 46, borderWidth: 1, borderColor: colors.border, borderRadius: 11, paddingHorizontal: 12, fontSize: 14, color: colors.text, backgroundColor: colors.white },
  suggest: { borderWidth: 1, borderColor: colors.border, borderRadius: 11, paddingVertical: 4, backgroundColor: colors.white },
  suggestRow: { minHeight: 42, paddingHorizontal: 12, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  addRow: { borderBottomWidth: 1, borderBottomColor: "#F1F5F9" },
  addText: { fontSize: 13.5, fontWeight: "700", color: colors.navy },
  suggestText: { flex: 1, fontSize: 13.5, color: colors.textMid },
  suggestOn: { color: colors.navy, fontWeight: "700" },
  none: { padding: 12, fontSize: 13, fontStyle: "italic", color: colors.textFaint },
  hint: { marginTop: -6, fontSize: 12, color: colors.textSoft }
});
