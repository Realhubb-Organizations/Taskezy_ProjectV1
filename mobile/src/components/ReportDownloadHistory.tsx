// Reports → Download History (Admin only — website components/reports/ReportDownloadHistory.tsx):
// who downloaded which report, when, how many rows and with which filters,
// from the record each Reports download saves first (download.ts
// downloadReportCsv, on the web and in the app alike).
// A "Download History" button that opens a full-screen list with the
// website's filters: Person, Report and a date range (All Dates by default).
import React, { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, FlatList, Modal, Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { History, X } from "lucide-react-native";
import { apiListReportExportNames, apiListReportExports, ReportExportRow } from "../apiReportsAdmin";
import type { ReportExportFilters } from "../download";
import { fullName, useDirectory } from "../directory";
import MultiSelect from "./MultiSelect";
import RangePicker, { YmdRange } from "./RangePicker";
import Pager, { DEFAULT_PAGE_SIZE } from "./Pager";
import { colors } from "../theme";

const filterLines = (filters: ReportExportFilters) =>
  Object.entries(filters ?? {})
    .filter(([, v]) => v !== null && v !== "" && !(Array.isArray(v) && v.length === 0))
    .map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(", ") : String(v)}`);

const dateTimeParts = (iso: string | undefined): { date: string; time?: string } => {
  if (!iso) return { date: "—" };
  const d = new Date(iso);
  if (isNaN(d.getTime())) return { date: iso };
  return {
    date: d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }),
    time: d.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })
  };
};

const isLeadAssignable = (u: { role: string; status?: string; department: string | null }) => {
  if (u.status === "INACTIVE") return false;
  if (u.role === "AGENT") return !u.department || u.department === "SALES";
  return u.role === "ADMIN" && u.department === "SALES";
};

function Row({ r }: { r: ReportExportRow }) {
  const when = dateTimeParts(r.created_at);
  const lines = filterLines(r.filters);
  return (
    <View style={styles.row}>
      <View style={styles.rowTop}>
        <View style={styles.flex}>
          <Text style={styles.by}>{r.user_name}</Text>
          {!!r.role && <Text style={styles.role}>{r.role}</Text>}
        </View>
        <View style={styles.when}>
          <Text style={styles.whenText}>{when.date}</Text>
          {!!when.time && <Text style={styles.whenTime}>{when.time}</Text>}
        </View>
      </View>
      <Text style={styles.report}>{r.report}</Text>
      <Text style={styles.meta}>Rows: {r.row_count ?? "—"}</Text>
      {lines.length > 0 && (
        <View style={styles.filters}>
          {lines.map(l => <Text key={l} style={styles.filterLine}>{l}</Text>)}
        </View>
      )}
    </View>
  );
}

export default function ReportDownloadHistory() {
  const insets = useSafeAreaInsets();
  const { users } = useDirectory();
  const [open, setOpen] = useState(false);

  // ---- Filters ----
  const people = useMemo(
    () => users.filter(u => u.role === "ADMIN" || isLeadAssignable(u)).map(u => ({ id: u.id, name: fullName(u) })).sort((a, b) => a.name.localeCompare(b.name)),
    [users]
  );
  const [personFilter, setPersonFilter] = useState<string[]>([]); // user ids
  const [reportFilter, setReportFilter] = useState<string[]>([]);
  const [range, setRange] = useState<YmdRange | null>(null);
  const [reportNames, setReportNames] = useState<string[]>([]);

  // ---- Rows ----
  const [rows, setRows] = useState<ReportExportRow[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);
  const [loading, setLoading] = useState(false);
  const userIds = personFilter;
  const key = JSON.stringify({ userIds, reportFilter, range });
  useEffect(() => { setPage(1); }, [key]);
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    apiListReportExports(page, pageSize, {
      userId: userIds.length > 0 ? userIds : undefined,
      report: reportFilter.length > 0 ? reportFilter : undefined,
      dateFrom: range?.start,
      dateTo: range?.end
    })
      .then(r => { if (!cancelled) { setRows(r.rows); setTotal(r.totalCount); } })
      .catch(() => { /* keep the last page on a transient failure */ })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
    // key covers the filters
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, key, page, pageSize]);
  useEffect(() => {
    if (!open) return;
    apiListReportExportNames().then(setReportNames).catch(() => { /* filter just stays empty */ });
  }, [open]);

  return (
    <>
      <Pressable onPress={() => setOpen(true)} style={({ pressed }) => [styles.btn, pressed && styles.pressed]} hitSlop={4}>
        <History size={15} color={colors.navy} />
        <Text style={styles.btnText}>Download History</Text>
      </Pressable>

      <Modal visible={open} animationType="slide" onRequestClose={() => setOpen(false)} statusBarTranslucent navigationBarTranslucent>
        <View style={[styles.screen, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
          <View style={styles.head}>
            <Text style={styles.title}>Download History</Text>
            <Pressable onPress={() => setOpen(false)} hitSlop={10} accessibilityLabel="Close"><X size={20} color={colors.textSoft} /></Pressable>
          </View>
          <View style={styles.filterBar}>
            <MultiSelect label="Person" options={people.map(p => ({ value: p.id, label: p.name }))} selected={personFilter} onChange={setPersonFilter} />
            <MultiSelect label="Report" options={reportNames} selected={reportFilter} onChange={setReportFilter} />
            <RangePicker value={range} onChange={setRange} emptyLabel="All Dates" />
          </View>
          <FlatList
            style={styles.flex}
            contentContainerStyle={styles.list}
            data={rows}
            keyExtractor={r => r.id}
            renderItem={({ item }) => <Row r={item} />}
            ListEmptyComponent={loading ? <ActivityIndicator style={styles.loader} color={colors.primary} /> : <Text style={styles.empty}>No report downloads yet.</Text>}
            ListFooterComponent={<Pager page={page} pageSize={pageSize} total={total} onPage={setPage} onPageSize={setPageSize} />}
          />
        </View>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  btn: { flexDirection: "row", alignItems: "center", alignSelf: "flex-start", gap: 6, height: 36, paddingHorizontal: 12, borderRadius: 10, borderWidth: 1, borderColor: "#CBD5E1", backgroundColor: colors.white },
  pressed: { backgroundColor: colors.tint },
  btnText: { fontSize: 12.5, fontWeight: "600", color: colors.textMid },
  screen: { flex: 1, backgroundColor: colors.page },
  head: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 16, paddingVertical: 14, backgroundColor: colors.white, borderBottomWidth: 1, borderBottomColor: colors.border },
  title: { fontSize: 16, fontWeight: "700", color: colors.text },
  filterBar: { flexDirection: "row", flexWrap: "wrap", gap: 8, paddingHorizontal: 16, paddingVertical: 12, backgroundColor: colors.white, borderBottomWidth: 1, borderBottomColor: colors.border },
  list: { padding: 16, gap: 10 },
  loader: { paddingVertical: 24 },
  empty: { textAlign: "center", color: colors.textFaint, fontStyle: "italic", paddingVertical: 32, fontSize: 13 },
  row: { backgroundColor: colors.white, borderRadius: 14, borderWidth: 1, borderColor: "#EDEFF3", padding: 12, gap: 6 },
  rowTop: { flexDirection: "row", alignItems: "flex-start", gap: 10 },
  by: { fontSize: 14, fontWeight: "700", color: colors.text },
  role: { fontSize: 11, color: colors.textFaint },
  when: { alignItems: "flex-end" },
  whenText: { fontSize: 12, color: colors.textSoft },
  whenTime: { fontSize: 11, color: colors.textFaint },
  report: { fontSize: 13, color: colors.textMid },
  meta: { fontSize: 12, color: colors.textSoft },
  filters: { gap: 2 },
  filterLine: { fontSize: 11.5, color: colors.textSoft }
});
