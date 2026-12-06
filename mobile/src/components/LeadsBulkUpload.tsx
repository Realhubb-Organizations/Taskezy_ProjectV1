// The Leads page's "Bulk Upload" (Upload New Lead → Bulk Upload) — phone
// version of the bulk tab in the website's components/crm/AddLeadModal.tsx:
//   - shown to Admins, and to anyone with the "bulk upload CRM leads" access
//     switch on (website canUseBulkTab)
//   - Lead Source and Property for the whole batch (both required)
//   - Assignment Router Logic: "Select Project (Round-Robin)" (the property's
//     team shares the rows) or one individual agent
//   - an Excel file following the template (Name, Phone, Email)
//   - same precheck question, queued import and result as Data Calling, but
//     the real source keeps these leads in Leads, not Data Calling
import React, { useEffect, useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import type { ApiUserDirectoryEntry } from "../api";
import { apiBulkImportLeads, apiPrecheckBulkImportLeads, BulkImportLeadsResult, BulkImportPrecheckResult } from "../apiBulk";
import { parseLeadsFile, pickExcelFile, PickedFile, ParsedRow, shareTemplate } from "../bulkExcel";
import { isLeadAssignableUser } from "../dataCalling";
import { fullName, useDirectory } from "../directory";
import { isAdmin, SessionUser } from "../helpers";
import { SearchSelect } from "./SearchSelect";
import { ArchiveRestoreView, FileBox, ResultView, TemplateLink, uploadStyles } from "./BulkUploadParts";
import { colors } from "../theme";
import { useBackHandler } from "../backStack";

const SOURCES = ["Meta Ads", "Google Ads", "Referral Code", "Offline Event", "Direct Walkin"];

/** Website canUseBulkTab: Admin, or the user's "bulk upload CRM leads" access switch. */
export function canUseLeadsBulkUpload(user: SessionUser, users: ApiUserDirectoryEntry[]): boolean {
  if (isAdmin(user)) return true;
  const me = users.find(u => u.id === user.id) as (ApiUserDirectoryEntry & { can_bulk_upload_crm_leads?: boolean }) | undefined;
  return !!me?.can_bulk_upload_crm_leads;
}

/** Single Entry / Bulk Upload switch at the top of Upload New Lead. */
export function EntryTabs({ value, onChange }: { value: "manual" | "bulk"; onChange: (v: "manual" | "bulk") => void }) {
  return (
    <View style={styles.segment}>
      {([["manual", "Single Entry"], ["bulk", "Bulk Upload"]] as const).map(([v, label]) => (
        <Pressable key={v} onPress={() => onChange(v)} style={[styles.segBtn, value === v && styles.segOn]}>
          <Text style={[styles.segText, value === v && styles.segTextOn]}>{label}</Text>
        </Pressable>
      ))}
    </View>
  );
}

export default function LeadsBulkUpload({ user, onClose, onImported }: {
  user: SessionUser;
  onClose: () => void;
  /** At least one lead was created — refresh the Leads list. */
  onImported?: () => void;
}) {
  const { users, properties } = useDirectory();
  const agentOptions = useMemo(() => {
    const sales = users.filter(isLeadAssignableUser);
    const pool = isAdmin(user) ? sales : sales.filter(u => u.id === user.id || u.manager_id === user.id);
    return pool.map(u => ({ value: u.id, label: fullName(u) }));
  }, [users, user]);

  const [mode, setMode] = useState<"project" | "agent">("project");
  const [propertyId, setPropertyId] = useState("");
  const [agentId, setAgentId] = useState("");
  const [source, setSource] = useState("Meta Ads");
  const [file, setFile] = useState<PickedFile | null>(null);
  const [submitting, setSubmitting] = useState(false);
  // Android back does nothing while the upload runs (it would close the page mid-upload).
  useBackHandler(submitting, () => {});
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [result, setResult] = useState<BulkImportLeadsResult | null>(null);
  const [archiveCheck, setArchiveCheck] = useState<BulkImportPrecheckResult | null>(null);
  const [parsedLeads, setParsedLeads] = useState<ParsedRow[] | null>(null);

  // Website starts on the first property / first agent.
  useEffect(() => { if (!propertyId && properties[0]) setPropertyId(properties[0].id); }, [properties, propertyId]);

  const pick = async () => {
    try {
      const f = await pickExcelFile();
      if (f) { setFile(f); setErrorMsg(null); }
    } catch {
      setErrorMsg("Could not read that file — make sure it's a valid .xlsx/.xls spreadsheet.");
    }
  };

  const submit = async (leads: ParsedRow[], restoreArchivedMatches: boolean) => {
    const r = await apiBulkImportLeads({
      source: source.trim(),
      assignmentMode: mode === "project" ? "PROPERTY" : "AGENT",
      propertyId,
      agentIds: mode === "agent" ? [agentId] : undefined,
      leads,
      restoreArchivedMatches
    });
    setResult(r);
    if (r.created > 0) onImported?.();
  };

  const handleUpload = async () => {
    setErrorMsg(null);
    if (!file) { setErrorMsg("Please upload a lead spreadsheet file first."); return; }
    if (!source.trim()) { setErrorMsg("Please select a lead source for this batch."); return; }
    if (!propertyId) { setErrorMsg("Please select a property for this batch."); return; }
    if (mode === "agent" && !agentId) { setErrorMsg("Please select an agent to assign these leads to."); return; }

    setSubmitting(true);
    try {
      const leads = await parseLeadsFile(file, true);
      if (leads.length === 0) {
        setErrorMsg("No rows found in that file. Make sure it follows the downloaded template (Name, Phone, Email).");
        return;
      }
      const precheck = await apiPrecheckBulkImportLeads(leads);
      if (precheck.archivedMatchCount > 0) {
        setParsedLeads(leads);
        setArchiveCheck(precheck);
        return;
      }
      await submit(leads, false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not read that file — make sure it's a valid .xlsx/.xls spreadsheet.");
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

  if (result) {
    return (
      <View style={styles.wrap}>
        <ResultView result={result} />
        <Pressable onPress={onClose} style={styles.secondary}><Text style={styles.secondaryText}>Close</Text></Pressable>
      </View>
    );
  }
  if (archiveCheck) {
    return (
      <ArchiveRestoreView
        precheck={archiveCheck}
        onRestore={() => handleArchiveChoice(true)}
        onSkip={() => handleArchiveChoice(false)}
        onBack={() => { setArchiveCheck(null); setErrorMsg(null); }}
        submitting={submitting}
        error={errorMsg}
      />
    );
  }

  return (
    <View style={styles.wrap}>
      <SearchSelect label="Lead Source" variant="field" placeholder="Select source" options={SOURCES} value={source} onChange={setSource} clearable={false} logos />
      <SearchSelect
        label="Property"
        variant="field"
        placeholder="Select property"
        options={properties.map(p => ({ value: p.id, label: p.name }))}
        value={propertyId}
        onChange={setPropertyId}
        clearable={false}
      />

      <View style={styles.router}>
        <Text style={uploadStyles.label}>Assignment Router Logic</Text>
        <Pressable onPress={() => setMode("project")} style={[styles.choice, mode === "project" && styles.choiceOn]}>
          <Text style={[styles.choiceText, mode === "project" && styles.choiceTextOn]}>Select Project (Round-Robin)</Text>
        </Pressable>
        {/* Picking an agent switches to agent mode; clearing goes back to Round-Robin. */}
        <SearchSelect
          label="Select Individual Agent"
          variant="field"
          placeholder="Select Individual Agent"
          options={agentOptions}
          value={mode === "agent" ? agentId : ""}
          onChange={id => { if (id) { setMode("agent"); setAgentId(id); } else setMode("project"); }}
          clearable
        />
      </View>

      <FileBox file={file} onPick={pick} />
      {!!errorMsg && <Text style={uploadStyles.error}>{errorMsg}</Text>}
      <TemplateLink onPress={() => { shareTemplate(true).catch(() => setErrorMsg("Could not generate the template file — please try again.")); }} />

      <View style={styles.row2}>
        <Pressable onPress={onClose} disabled={submitting} style={[styles.secondary, submitting && styles.disabled]}><Text style={styles.secondaryText}>Cancel</Text></Pressable>
        <Pressable onPress={handleUpload} disabled={submitting} style={[styles.primary, submitting && styles.disabled]}>
          <Text style={styles.primaryText}>{submitting ? "Uploading…" : "Upload"}</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 14 },
  segment: { flexDirection: "row", backgroundColor: "#F1F3F6", borderRadius: 11, padding: 3 },
  segBtn: { flex: 1, height: 38, borderRadius: 9, alignItems: "center", justifyContent: "center" },
  segOn: { backgroundColor: colors.white, elevation: 1 },
  segText: { fontSize: 13, fontWeight: "600", color: colors.textSoft },
  segTextOn: { color: colors.navy, fontWeight: "700" },
  router: { gap: 10, padding: 12, borderRadius: 12, backgroundColor: colors.tint },
  choice: { height: 44, borderRadius: 11, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.white, alignItems: "center", justifyContent: "center" },
  choiceOn: { backgroundColor: colors.primary, borderColor: colors.primary },
  choiceText: { fontSize: 13.5, fontWeight: "600", color: colors.textMid },
  choiceTextOn: { color: colors.white },
  row2: { flexDirection: "row", gap: 10 },
  secondary: { flex: 1, height: 48, borderRadius: 12, borderWidth: 1, borderColor: colors.border, alignItems: "center", justifyContent: "center", backgroundColor: colors.white },
  secondaryText: { fontSize: 14.5, fontWeight: "600", color: colors.text },
  primary: { flex: 1, height: 48, borderRadius: 12, backgroundColor: colors.primary, alignItems: "center", justifyContent: "center" },
  primaryText: { fontSize: 14.5, fontWeight: "600", color: colors.white },
  disabled: { opacity: 0.6 }
});
