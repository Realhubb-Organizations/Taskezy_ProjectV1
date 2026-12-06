// Phone version of the website's TeamTasksTable.tsx (Admin / Manager):
// All Task / Pending Task switch, a Settings pop-up to show or hide columns,
// Task Type filter, column headings (Team | All Task | Task Type | Date) with
// date sort, and pages of 10. Tapping a member opens their task list.
import React, { useEffect, useMemo, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { ArrowUpDown, Check, ChevronRight, SlidersHorizontal } from "lucide-react-native";
import type { ApiPendingTaskRow } from "../api";
import { applyTaskBuckets, formatTaskDate, TAB_BUCKETS, TeamTaskTab } from "../helpers";
import MultiSelect from "./MultiSelect";
import Pager, { DEFAULT_PAGE_SIZE } from "./Pager";
import { colors } from "../theme";
import CenterDialog, { DialogOption, dialogStyles } from "./CenterDialog";

interface TeamRow { name: string; count: number; earliest: Date | null }
type ColumnKey = "team" | "count" | "taskType" | "date";
type SortDir = "asc" | "desc" | undefined;

const COLUMN_KEYS: ColumnKey[] = ["team", "count", "taskType", "date"];
const columnLabel = (key: ColumnKey, tab: TeamTaskTab) =>
  ({ team: "Team", count: tab === "all" ? "All Task" : "Pending Task", taskType: "Task Type", date: "Date" })[key];

export default function TeamTasks({
  pendingTasks,
  tab,
  onTabChange,
  rangeLabel,
  isLoading,
  onOpenAgent
}: {
  pendingTasks: ApiPendingTaskRow[];
  tab: TeamTaskTab;
  onTabChange: (t: TeamTaskTab) => void;
  rangeLabel: string;
  isLoading: boolean;
  onOpenAgent: (agent: string, taskTypes: string[]) => void;
}) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(id);
  }, []);
  const [taskTypes, setTaskTypes] = useState<string[]>([]); // empty = all task types
  const [visible, setVisible] = useState<Record<ColumnKey, boolean>>({ team: true, count: true, taskType: true, date: true });
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [dateSort, setDateSort] = useState<SortDir>(undefined);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);

  const tasks = useMemo(() => applyTaskBuckets(pendingTasks, now), [pendingTasks, now]);
  const taskTypeOptions = useMemo(() => Array.from(new Set(tasks.map(t => t.taskType))).sort(), [tasks]);
  const taskTypeLabel = taskTypes.length === 0 ? "All" : taskTypes.join(", ");

  const rows = useMemo<TeamRow[]>(() => {
    const buckets = TAB_BUCKETS[tab];
    const byAgent = new Map<string, TeamRow>();
    const keyOf = (name: string) => name.trim().toLowerCase();
    for (const t of tasks) {
      if (!buckets.includes(t.bucket)) continue;
      if (taskTypes.length > 0 && !taskTypes.includes(t.taskType)) continue;
      const name = t.assignedTo || "Unassigned";
      const row = byAgent.get(keyOf(name)) || { name, count: 0, earliest: null };
      row.count += 1;
      if (t.dueAt && (!row.earliest || t.dueAt < row.earliest)) row.earliest = t.dueAt;
      byAgent.set(keyOf(name), row);
    }
    const byCount = Array.from(byAgent.values()).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
    if (!dateSort) return byCount;
    // Website sortByDate: rows with no date go last (two undated rows keep their order).
    return byCount.slice().sort((a, b) => {
      const ta = a.earliest?.getTime() ?? null, tb = b.earliest?.getTime() ?? null;
      if (ta === null || tb === null) return ta === tb ? 0 : ta === null ? 1 : -1;
      return dateSort === "asc" ? ta - tb : tb - ta;
    });
  }, [tasks, tab, taskTypes, dateSort]);

  // Filters, tab and sort start again from page 1.
  useEffect(() => setPage(1), [tab, taskTypes, dateSort]);
  const totalPages = Math.max(1, Math.ceil(rows.length / pageSize));
  const current = Math.min(page, totalPages);
  const pageRows = rows.slice((current - 1) * pageSize, current * pageSize);
  const shown = COLUMN_KEYS.filter(k => visible[k]);
  // Website DateSortButton: normal order → newest first → oldest first → normal.
  const nextSort = () => setDateSort(d => (d === undefined ? "desc" : d === "desc" ? "asc" : undefined));

  const cellStyle = (k: ColumnKey) => (k === "team" ? styles.colTeam : k === "count" ? styles.colCount : k === "taskType" ? styles.colType : styles.colDate);

  return (
    <View style={styles.card}>
      <View style={styles.topRow}>
        <View style={styles.segment}>
          {(["all", "pending"] as const).map(t => (
            <Pressable key={t} onPress={() => onTabChange(t)} style={[styles.segBtn, tab === t && styles.segBtnOn]}>
              <Text style={[styles.segText, tab === t && styles.segTextOn]}>{t === "all" ? "All Task" : "Pending Task"}</Text>
            </Pressable>
          ))}
        </View>
        <Pressable onPress={() => setSettingsOpen(true)} style={styles.settingsBtn} accessibilityLabel="Settings: choose columns">
          <SlidersHorizontal size={18} color={colors.textMid} />
        </Pressable>
      </View>

      <View style={styles.subRow}>
        <Text style={styles.range}>Team tasks · {rangeLabel}</Text>
        <MultiSelect label="Task Type" options={taskTypeOptions} selected={taskTypes} onChange={setTaskTypes} />
      </View>

      {shown.length === 0 ? (
        <Text style={styles.empty}>All columns are hidden — turn some back on from Settings.</Text>
      ) : (
        <View>
          <View style={[styles.line, styles.head]}>
            {shown.map(k =>
              k === "date" ? (
                <Pressable key={k} onPress={nextSort} style={[cellStyle(k), styles.sortBtn]} hitSlop={6}>
                  <Text style={[styles.headText, dateSort && styles.headTextOn]}>Date</Text>
                  <ArrowUpDown size={11} color={dateSort ? colors.navy : colors.textSoft} />
                </Pressable>
              ) : (
                <Text key={k} style={[cellStyle(k), styles.headText]}>{columnLabel(k, tab)}</Text>
              )
            )}
            <View style={styles.colArrow} />
          </View>
          {isLoading && rows.length === 0 ? (
            <Text style={styles.empty}>Loading…</Text>
          ) : pageRows.length === 0 ? (
            <Text style={styles.empty}>{tab === "all" ? "No open tasks across the team." : "No overdue tasks — the team is all caught up."}</Text>
          ) : (
            pageRows.map((r, i) => (
              <Pressable
                key={r.name}
                onPress={r.count > 0 ? () => onOpenAgent(r.name, taskTypes) : undefined}
                style={({ pressed }) => [styles.line, i < pageRows.length - 1 && styles.rowLine, pressed && styles.pressed]}
              >
                {shown.map(k => {
                  if (k === "team") return <Text key={k} style={[styles.colTeam, styles.name]} numberOfLines={1}>{r.name}</Text>;
                  if (k === "count") return <Text key={k} style={[styles.colCount, styles.count]}>{r.count}</Text>;
                  if (k === "taskType") return <Text key={k} style={[styles.colType, styles.meta]} numberOfLines={1}>{taskTypeLabel}</Text>;
                  return <Text key={k} style={[styles.colDate, styles.meta]}>{r.earliest ? formatTaskDate(r.earliest) : "—"}</Text>;
                })}
                <View style={styles.colArrow}><ChevronRight size={14} color={colors.textFaint} /></View>
              </Pressable>
            ))
          )}
        </View>
      )}

      <Pager page={current} pageSize={pageSize} total={rows.length} onPage={setPage} onPageSize={setPageSize} rowLabel="Member" />

      <ColumnsSheet
        open={settingsOpen}
        tab={tab}
        visible={visible}
        onChange={setVisible}
        onClose={() => setSettingsOpen(false)}
      />
    </View>
  );
}

// Website's Settings drawer for this table: show or hide each column.
function ColumnsSheet({ open, tab, visible, onChange, onClose }: {
  open: boolean;
  tab: TeamTaskTab;
  visible: Record<ColumnKey, boolean>;
  onChange: (v: Record<ColumnKey, boolean>) => void;
  onClose: () => void;
}) {
  const allOn = COLUMN_KEYS.every(k => visible[k]);
  const setAll = (on: boolean) => onChange({ team: on, count: on, taskType: on, date: on });
  return (
    // Centred pop-up so the list and Done stay clear of the phone's nav bar.
    <CenterDialog
      open={open}
      title="Settings"
      onClose={onClose}
      footer={
        <View style={dialogStyles.footer}>
          <Pressable onPress={onClose} style={dialogStyles.btnPrimary}><Text style={dialogStyles.btnPrimaryText}>Done</Text></Pressable>
        </View>
      }
    >
      <ScrollView style={styles.dialogList}>
        <View style={[styles.sheetRow, styles.dialogRow]}>
          <Text style={styles.sheetLabel}>Columns</Text>
          <Pressable onPress={() => setAll(!allOn)} hitSlop={8}><Text style={styles.selectAll}>Select All</Text></Pressable>
        </View>
        {COLUMN_KEYS.map(k => {
          const on = visible[k];
          return (
            <DialogOption
              key={k}
              label={columnLabel(k, tab)}
              selected={on}
              onPress={() => onChange({ ...visible, [k]: !on })}
              right={on ? <Check size={16} color={colors.navy} strokeWidth={2.6} /> : undefined}
            />
          );
        })}
      </ScrollView>
    </CenterDialog>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: colors.white, borderRadius: 16, padding: 16, gap: 12, borderWidth: 1, borderColor: "#EDEFF3" },
  topRow: { flexDirection: "row", alignItems: "center", gap: 10 },
  segment: { flex: 1, flexDirection: "row", backgroundColor: "#F1F3F6", borderRadius: 11, padding: 3 },
  segBtn: { flex: 1, height: 38, borderRadius: 9, alignItems: "center", justifyContent: "center" },
  segBtnOn: { backgroundColor: colors.white, elevation: 1 },
  segText: { fontSize: 13.5, fontWeight: "600", color: colors.textSoft },
  segTextOn: { color: colors.navy, fontWeight: "700" },
  settingsBtn: { width: 44, height: 44, borderRadius: 11, borderWidth: 1, borderColor: colors.border, alignItems: "center", justifyContent: "center" },
  subRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  range: { fontSize: 13, color: colors.textSoft, flexShrink: 1 },
  line: { flexDirection: "row", alignItems: "center", gap: 6, minHeight: 50 },
  head: { minHeight: 32, borderBottomWidth: 1, borderBottomColor: colors.border },
  rowLine: { borderBottomWidth: 1, borderBottomColor: "#F1F5F9" },
  pressed: { backgroundColor: "#F8FAFC" },
  headText: { fontSize: 11.5, fontWeight: "700", color: colors.textSoft },
  headTextOn: { color: colors.navy },
  sortBtn: { flexDirection: "row", alignItems: "center", justifyContent: "flex-end", gap: 3 },
  colTeam: { flex: 1, minWidth: 0 },
  colCount: { width: 58, textAlign: "center" },
  colType: { width: 64, textAlign: "center" },
  colDate: { width: 76, textAlign: "right" }, // fits "2026-12-04" (website date text)
  colArrow: { width: 14, alignItems: "flex-end" },
  name: { fontSize: 14, fontWeight: "600", color: colors.text },
  count: { fontSize: 14, fontWeight: "700", color: colors.navy },
  meta: { fontSize: 12.5, color: "#475569" },
  empty: { textAlign: "center", color: colors.textFaint, fontStyle: "italic", paddingVertical: 20, fontSize: 13 },
  pager: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  pagerText: { fontSize: 12, color: colors.textSoft },
  pagerBtns: { flexDirection: "row", gap: 6 },
  pageBtn: { width: 32, height: 32, borderRadius: 8, borderWidth: 1, borderColor: colors.border, alignItems: "center", justifyContent: "center" },
  sheetRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  sheetLabel: { fontSize: 13, fontWeight: "700", color: colors.textMid },
  selectAll: { fontSize: 13, fontWeight: "600", color: colors.link },
  dialogList: { flexGrow: 0, paddingBottom: 6 },
  dialogRow: { paddingHorizontal: 18, paddingVertical: 12 }
});
