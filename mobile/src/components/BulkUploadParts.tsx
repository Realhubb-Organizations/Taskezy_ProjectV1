// Pieces shared by the two bulk Excel uploads (Data Calling "Upload Bulk
// Leads" and the Leads page's "Bulk Upload"): the file box, the template
// link, the "previously-deleted leads" question (website
// ArchiveRestoreConfirm.tsx) and the result summary — same wording as the
// website.
import React from "react";
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AlertTriangle, CheckCircle2, Download, UploadCloud, X } from "lucide-react-native";
import type { BulkImportLeadsResult, BulkImportPrecheckResult } from "../apiBulk";
import type { PickedFile } from "../bulkExcel";
import { colors } from "../theme";
import { useKeyboardHeight } from "../useKeyboardHeight";

/** Bottom sheet with a scrolling body and a fixed footer. While `busy` (an
 *  upload is running) back, the backdrop and × do nothing. */
export function UploadShell({ open, title, subtitle, onClose, children, footer, busy }: {
  open: boolean; title: string; subtitle?: string; onClose: () => void; children: React.ReactNode; footer?: React.ReactNode; busy?: boolean;
}) {
  const insets = useSafeAreaInsets();
  // The Modal doesn't resize for the keyboard (sub-source box): lift the sheet above it.
  const kb = useKeyboardHeight(open);
  const close = () => { if (!busy) onClose(); };
  return (
    <Modal visible={open} transparent animationType="fade" onRequestClose={close} statusBarTranslucent navigationBarTranslucent>
      <Pressable style={[styles.backdrop, { paddingTop: insets.top + 24, paddingBottom: kb }]} onPress={close}>
        <Pressable style={[styles.sheet, { paddingBottom: (kb ? 0 : insets.bottom) + 12 }]} onPress={() => {}}>
          <View style={styles.handle} />
          <View style={styles.top}>
            <Text style={styles.title}>{title}</Text>
            <Pressable onPress={close} disabled={busy} hitSlop={10} accessibilityLabel="Close"><X size={20} color={colors.textSoft} /></Pressable>
          </View>
          {!!subtitle && <Text style={styles.sub}>{subtitle}</Text>}
          <ScrollView style={styles.scroll} contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
            {children}
          </ScrollView>
          {footer}
        </Pressable>
      </Pressable>
    </Modal>
  );
}

export function FileBox({ file, onPick }: { file: PickedFile | null; onPick: () => void }) {
  return (
    <Pressable onPress={onPick} style={[styles.drop, file && styles.dropOn]} accessibilityLabel={file ? "Replace file" : "Upload a file"}>
      <UploadCloud size={26} color={file ? "#059669" : colors.navy} />
      {file ? (
        <>
          <Text style={styles.fileName} numberOfLines={2}>{file.name}</Text>
          <Text style={styles.dropHint}>Tap to replace file</Text>
        </>
      ) : (
        <>
          <Text style={styles.dropTitle}>Upload a file</Text>
          <Text style={styles.dropHint}>Tap to choose an Excel sheet (.xlsx/.xls)</Text>
        </>
      )}
    </Pressable>
  );
}

export function TemplateLink({ onPress }: { onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={styles.template} hitSlop={8}>
      <Download size={14} color={colors.navy} />
      <Text style={styles.templateText}>Download Template</Text>
    </Pressable>
  );
}

export function FooterButtons({ cancelLabel, onCancel, primaryLabel, onPrimary, busy }: {
  cancelLabel: string; onCancel: () => void; primaryLabel?: string; onPrimary?: () => void; busy?: boolean;
}) {
  return (
    <View style={styles.footer}>
      <Pressable onPress={onCancel} disabled={busy} style={[styles.secondary, busy && styles.disabled]}><Text style={styles.secondaryText}>{cancelLabel}</Text></Pressable>
      {!!primaryLabel && (
        <Pressable onPress={onPrimary} disabled={busy} style={[styles.primary, busy && styles.disabled]}>
          <Text style={styles.primaryText}>{primaryLabel}</Text>
        </Pressable>
      )}
    </View>
  );
}

/** Website ArchiveRestoreConfirm: one batch-level choice, never per row. */
export function ArchiveRestoreView({ precheck, onRestore, onSkip, onBack, submitting, error }: {
  precheck: BulkImportPrecheckResult; onRestore: () => void; onSkip: () => void; onBack: () => void; submitting: boolean; error?: string | null;
}) {
  const extra = precheck.archivedMatchCount - precheck.archivedMatchesPreview.length;
  const n = precheck.archivedMatchCount;
  return (
    <View style={styles.gap12}>
      <View style={styles.headRow}>
        <AlertTriangle size={28} color="#F59E0B" />
        <View style={styles.flex}>
          <Text style={styles.headTitle}>{n} row{n === 1 ? "" : "s"} match previously-deleted leads</Text>
          <Text style={styles.headSub}>Restore their old notes and call history onto the new leads, or skip restoring and import them fresh like any other row?</Text>
        </View>
      </View>
      <View style={styles.amberBox}>
        {precheck.archivedMatchesPreview.map((m, i) => (
          <Text key={i} style={styles.amberRow}>
            <Text style={styles.bold}>{m.name || "(no name)"}</Text> · {m.phone} — deleted {new Date(m.deletedAt).toLocaleDateString("en-IN")} by {m.deletedByName}
          </Text>
        ))}
        {extra > 0 && <Text style={[styles.amberRow, styles.bold]}>+{extra} more</Text>}
      </View>
      {!!error && <Text style={styles.error}>{error}</Text>}
      <Pressable onPress={onRestore} disabled={submitting} style={[styles.primary, styles.full, submitting && styles.disabled]}>
        <Text style={styles.primaryText}>{submitting ? "Importing…" : "Restore their history"}</Text>
      </Pressable>
      <Pressable onPress={onSkip} disabled={submitting} style={[styles.secondary, styles.full, submitting && styles.disabled]}>
        <Text style={styles.secondaryText}>Skip — import as new leads</Text>
      </Pressable>
      <Pressable onPress={onBack} disabled={submitting} style={[styles.secondary, styles.full, submitting && styles.disabled]}>
        <Text style={styles.secondaryText}>Back</Text>
      </Pressable>
    </View>
  );
}

/** The website's result screen: imported / duplicates / restored / skipped rows with reasons. */
export function ResultView({ result }: { result: BulkImportLeadsResult }) {
  const { created, duplicates, restored, skipped } = result;
  return (
    <View style={styles.gap12}>
      <View style={styles.headRow}>
        <CheckCircle2 size={30} color="#10B981" />
        <View style={styles.flex}>
          <Text style={styles.headTitle}>{created} lead{created === 1 ? "" : "s"} imported</Text>
          <Text style={styles.headSub}>
            {duplicates > 0 ? `${duplicates} duplicate phone number${duplicates === 1 ? "" : "s"} skipped. ` : ""}
            {restored > 0 ? `${restored} restored from previously-deleted leads. ` : ""}
            {skipped.length > 0 ? `${skipped.length} row${skipped.length === 1 ? "" : "s"} skipped — see below.` : ""}
            {duplicates === 0 && restored === 0 && skipped.length === 0 ? "Every row imported cleanly." : ""}
          </Text>
        </View>
      </View>
      {skipped.length > 0 && (
        <View style={styles.amberBox}>
          {skipped.map((s, i) => (
            <View key={i} style={styles.skipRow}>
              <AlertTriangle size={13} color={colors.amberText} style={styles.skipIcon} />
              <Text style={styles.amberRowFlex}><Text style={styles.bold}>Row {s.row}:</Text> {s.reason}</Text>
            </View>
          ))}
        </View>
      )}
    </View>
  );
}

/** The one-line summary the website shows on the page after a Data Calling upload. */
export function uploadSummary(result: BulkImportLeadsResult): string {
  return `${result.created} lead${result.created === 1 ? "" : "s"} imported` +
    (result.duplicates > 0 ? `, ${result.duplicates} duplicate${result.duplicates === 1 ? "" : "s"} skipped` : "") +
    (result.restored > 0 ? `, ${result.restored} restored from previously-deleted leads` : "") +
    (result.skipped.length > 0 ? `, ${result.skipped.length} row${result.skipped.length === 1 ? "" : "s"} skipped` : "") +
    ".";
}

export const uploadStyles = StyleSheet.create({
  label: { fontSize: 12.5, fontWeight: "600", color: colors.textMid },
  optional: { fontWeight: "400", color: colors.textFaint },
  field: { gap: 6 },
  error: { fontSize: 12.5, fontWeight: "600", color: colors.error }
});

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: "rgba(15,23,42,0.45)", justifyContent: "flex-end" },
  sheet: { backgroundColor: colors.white, borderTopLeftRadius: 22, borderTopRightRadius: 22, paddingTop: 10, maxHeight: "92%" },
  handle: { alignSelf: "center", width: 40, height: 4, borderRadius: 2, backgroundColor: colors.border, marginBottom: 10 },
  top: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 20 },
  title: { fontSize: 18, fontWeight: "700", color: colors.text, flexShrink: 1 },
  sub: { fontSize: 13, color: colors.textSoft, paddingHorizontal: 20, marginTop: 4 },
  scroll: { flexGrow: 0, flexShrink: 1 },
  body: { paddingHorizontal: 20, paddingTop: 14, paddingBottom: 8, gap: 14 },
  drop: { borderWidth: 1.5, borderStyle: "dashed", borderColor: colors.tintBorder, backgroundColor: colors.tint, borderRadius: 14, paddingVertical: 24, paddingHorizontal: 16, alignItems: "center", gap: 4 },
  dropOn: { borderColor: "#34D399", backgroundColor: "#ECFDF5" },
  dropTitle: { fontSize: 13.5, fontWeight: "700", color: colors.navy, marginTop: 4 },
  dropHint: { fontSize: 11.5, color: colors.textFaint, textAlign: "center" },
  fileName: { fontSize: 13, fontWeight: "700", color: colors.text, marginTop: 4, textAlign: "center" },
  template: { alignSelf: "center", flexDirection: "row", alignItems: "center", gap: 6, paddingVertical: 4 },
  templateText: { fontSize: 12.5, fontWeight: "700", color: colors.navy },
  footer: { flexDirection: "row", gap: 10, paddingHorizontal: 20, paddingTop: 12, borderTopWidth: 1, borderTopColor: "#F1F5F9" },
  secondary: { flex: 1, height: 48, borderRadius: 12, borderWidth: 1, borderColor: colors.border, alignItems: "center", justifyContent: "center", backgroundColor: colors.white },
  secondaryText: { fontSize: 14.5, fontWeight: "600", color: colors.text },
  primary: { flex: 1, height: 48, borderRadius: 12, backgroundColor: colors.primary, alignItems: "center", justifyContent: "center" },
  primaryText: { fontSize: 14.5, fontWeight: "600", color: colors.white },
  full: { flex: 0, alignSelf: "stretch" },
  disabled: { opacity: 0.6 },
  gap12: { gap: 12 },
  headRow: { flexDirection: "row", alignItems: "center", gap: 12 },
  flex: { flex: 1 },
  headTitle: { fontSize: 14.5, fontWeight: "700", color: colors.text },
  headSub: { fontSize: 12.5, color: colors.textSoft, marginTop: 2 },
  amberBox: { borderWidth: 1, borderColor: colors.amberBorder, backgroundColor: colors.amberBg, borderRadius: 12, paddingVertical: 4 },
  amberRow: { fontSize: 12, color: colors.amberText, paddingHorizontal: 12, paddingVertical: 6 },
  amberRowFlex: { flex: 1, fontSize: 12, color: colors.amberText },
  skipRow: { flexDirection: "row", gap: 8, paddingHorizontal: 12, paddingVertical: 6 },
  skipIcon: { marginTop: 2 },
  bold: { fontWeight: "700" },
  error: { fontSize: 12.5, fontWeight: "600", color: colors.error }
});
