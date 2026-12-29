// Phone version of frontend/src/app/(app)/crm/dashboard/page.tsx, layout B
// (swipe row). Same data from the same endpoints, same role rules:
//   Sales agent      → their own Pending Tasks (Leads / Data Calling)
//   Admin / Manager  → stuck-call alert + team task counts
// Upload Leads (Admin / Manager) opens the same Upload New Lead screen as Leads.
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { AppState, Image, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { apiGetLeadStats, apiGetPendingTasks, ApiPendingTaskRow, LeadListFilters, LeadSummaryStats } from "../api";
import {
  applyTaskBuckets, CustomRange, dateRangeLabel, DateRangeKey, isAdminOrManager, isSalesMember,
  PendingTask, serverDateBounds, seesTeam, SessionUser, tasksInRange, TeamTaskTab, toYMD
} from "../helpers";
import PendingTasksList from "../components/PendingTasksList";
import TilesCard, { Tile } from "../components/TilesCard";
import StuckCalls from "../components/StuckCalls";
import TeamTasks from "../components/TeamTasks";
import TaskCharts from "../components/TaskCharts";
import LoadError from "../components/LoadError";
import { colors, statColor } from "../theme";

const GREET_ICONS = {
  morning: require("../../assets/greeting/morning.png"),
  afternoon: require("../../assets/greeting/afternoon.png"),
  evening: require("../../assets/greeting/evening.png"),
  night: require("../../assets/greeting/night.png")
};

export interface AgentTasksParams {
  agent: string;
  tab: TeamTaskTab;
  taskTypes: string[];
  /** The dashboard's Date Range — the agent's page starts on it. */
  bounds: { dateFrom?: string; dateTo?: string };
}

type TaskSource = "leads" | "dataCalling";

export default function DashboardScreen({
  user,
  onOpenCategory,
  onOpenAgent,
  onOpenAnalytics,
  onOpenLead,
  onAddLead,
  onLeadsChanged,
  refreshKey: outsideKey = 0
}: {
  user: SessionUser;
  onOpenCategory: (label: string, filters: LeadListFilters, rangeLabel: string) => void;
  onOpenAgent: (params: AgentTasksParams) => void;
  onOpenAnalytics: () => void;
  onOpenLead: (leadId: string) => void;
  onAddLead?: () => void;
  /** A lead changed here — lets other lists (Leads) reload too. */
  onLeadsChanged?: () => void;
  /** Bump after a lead changes elsewhere (e.g. Leads, lead details) — reloads the numbers and tasks. */
  refreshKey?: number;
}) {
  // Opens on All Time, same as the web dashboard.
  const [dateRange, setDateRange] = useState<DateRangeKey>("all");
  const [customRange, setCustomRange] = useState<CustomRange | null>(null);
  const [stats, setStats] = useState<LeadSummaryStats | null>(null);
  const [statsLoading, setStatsLoading] = useState(true);
  const [pendingTasks, setPendingTasks] = useState<ApiPendingTaskRow[]>([]);
  const [tasksLoading, setTasksLoading] = useState(true);
  const [ownKey, setRefreshKey] = useState(0);
  const refreshKey = ownKey + outsideKey;
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [teamTaskTab, setTeamTaskTab] = useState<TeamTaskTab>("all");
  const [taskSource, setTaskSource] = useState<TaskSource>("leads");

  const salesMember = isSalesMember(user);
  // Today's date, re-read on every reload and whenever the app comes back to the
  // front, so "Today" / "This Week" never stay on an earlier day.
  const [today, setToday] = useState(() => toYMD(new Date()));
  const [seenKey, setSeenKey] = useState(refreshKey);
  if (seenKey !== refreshKey) { setSeenKey(refreshKey); setToday(toYMD(new Date())); }
  useEffect(() => {
    const sub = AppState.addEventListener("change", state => {
      if (state === "active") setToday(toYMD(new Date()));
    });
    return () => sub.remove();
  }, []);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const bounds = useMemo(() => serverDateBounds(dateRange, customRange), [dateRange, customRange, today]);
  const rangeLabel = dateRangeLabel(dateRange, customRange);

  useEffect(() => {
    let cancelled = false;
    setStatsLoading(true);
    apiGetLeadStats(bounds)
      .then(r => { if (!cancelled) { setStats(r); setLoadError(""); } })
      .catch(err => { if (!cancelled) setLoadError(err instanceof Error ? err.message : "Could not load the numbers."); })
      .finally(() => { if (!cancelled) { setStatsLoading(false); setRefreshing(false); } });
    return () => { cancelled = true; };
  }, [bounds, refreshKey]);

  useEffect(() => {
    let cancelled = false;
    setTasksLoading(true);
    apiGetPendingTasks()
      .then(r => { if (!cancelled) setPendingTasks(r); })
      .catch(() => { /* keep the previous list on a passing failure */ })
      .finally(() => { if (!cancelled) setTasksLoading(false); });
    return () => { cancelled = true; };
  }, [refreshKey]);

  const onRefresh = useCallback(() => {
    setRefreshing(true);
    setRefreshKey(k => k + 1);
  }, []);

  // Same per-status codes the server groups the counts by, so each list matches its box.
  const categoryFilters: Record<string, LeadListFilters> = {
    "Total Leads": { ...bounds },
    "New Leads": { status: ["NEW_LEAD"], ...bounds },
    "RNR": { status: ["RNR"], ...bounds },
    "Call Backs": { status: ["CALL_BACK"], ...bounds },
    "Follow Ups": { status: ["FOLLOWUP"], ...bounds },
    "Site Visit Scheduled": { status: ["SITE_VISIT_SCHEDULED"], ...bounds },
    "Site Visit Done": { status: ["SITE_VISIT_DONE"], ...bounds }
  };

  const s = stats;
  const totalTile: Tile = { label: "Total Leads", value: s?.totalLeads ?? 0, color: statColor.black };
  const tiles: Tile[] = [
    { label: "New Leads", value: s?.newLeads ?? 0, color: statColor.blue },
    { label: "RNR", value: s?.rnr ?? 0, color: statColor.red },
    { label: "Call Backs", value: s?.callBacks ?? 0, color: statColor.orange },
    { label: "Follow Ups", value: s?.followUps ?? 0, color: statColor.blue },
    { label: "Site Visit Scheduled", value: s?.siteVisitScheduled ?? 0, color: statColor.red },
    { label: "Site Visit Done", value: s?.siteVisitDone ?? 0, color: statColor.green }
  ];

  const rangedTasks = useMemo(() => tasksInRange(pendingTasks, bounds), [pendingTasks, bounds]);
  // A short, friendly line under the greeting.
  const hour = new Date().getHours();
  const greeting = hour >= 5 && hour < 12 ? "Good morning" : hour >= 12 && hour < 17 ? "Good afternoon" : "Good evening";
  // Sun for morning, sun-and-cloud for afternoon, sunset for evening, moon after 9 PM.
  const greetIcon = hour >= 5 && hour < 12 ? GREET_ICONS.morning : hour >= 12 && hour < 17 ? GREET_ICONS.afternoon : hour >= 17 && hour < 21 ? GREET_ICONS.evening : GREET_ICONS.night;
  const missedCount = useMemo(() => applyTaskBuckets(rangedTasks, new Date()).filter(t => t.bucket === "missed").length, [rangedTasks]);
  const subline = !salesMember
    ? "Here’s how your team is doing today."
    : missedCount > 0
      ? `You have ${missedCount} missed task${missedCount === 1 ? "" : "s"} across Leads and Data Calling.`
      : "You’re all caught up.";

  const sourceFilter = useCallback((t: PendingTask) => (t.isDataCalling === true) === (taskSource === "dataCalling"), [taskSource]);

  return (
    <ScrollView
      style={styles.page}
      contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
    >
      {isAdminOrManager(user) && <StuckCalls refreshKey={refreshKey} />}

      {!!loadError && <LoadError message={loadError} onRetry={() => setRefreshKey(k => k + 1)} />}

      <View style={styles.greet}>
        <View style={styles.greetTop}>
          <View style={styles.greetRow}>
            <Text style={styles.greetTitle}>{greeting}</Text>
            <Image source={greetIcon} style={styles.greetIcon} accessibilityIgnoresInvertColors />
          </View>
          {/* Website: Upload Leads — admins and managers only, not agents. */}
          {isAdminOrManager(user) && !!onAddLead && (
            <Pressable onPress={onAddLead} style={({ pressed }) => [styles.uploadBtn, pressed && styles.pressed]}>
              <Text style={styles.uploadText}>+ Upload Leads</Text>
            </Pressable>
          )}
        </View>
        <Text style={styles.greetLine}>{subline}</Text>
      </View>

      <TilesCard
        total={totalTile}
        tiles={tiles}
        loading={statsLoading && !refreshing}
        range={dateRange}
        customRange={customRange}
        onPresetChange={v => { setDateRange(v); setCustomRange(null); }}
        onCustomApply={r => { setCustomRange(r); setDateRange("custom"); }}
        onOpenTile={label => onOpenCategory(label, categoryFilters[label], rangeLabel)}
        // Website: "View Detailed Analytics" is for Admin, Managers and HR.
        onOpenAnalytics={seesTeam(user) ? onOpenAnalytics : undefined}
      />

      {salesMember ? (
        <PendingTasksList
          // Remount per tab so search and filter start fresh, like the web.
          key={taskSource}
          pendingTasks={rangedTasks}
          user={user}
          title={`Pending Tasks (${rangeLabel})`}
          headerTabs={<SourceTabs value={taskSource} onChange={setTaskSource} />}
          taskFilter={sourceFilter}
          isLoading={tasksLoading}
          onOpenLead={onOpenLead}
          // Website onStatusChange: change status from the row, then reload the tasks.
          onStatusChanged={() => { setRefreshKey(k => k + 1); onLeadsChanged?.(); }}
        />
      ) : (
        <>
          <TeamTasks
            pendingTasks={rangedTasks}
            tab={teamTaskTab}
            onTabChange={setTeamTaskTab}
            rangeLabel={rangeLabel}
            isLoading={tasksLoading}
            onOpenAgent={(agent, taskTypes) => onOpenAgent({ agent, tab: teamTaskTab, taskTypes, bounds })}
          />
          {/* Same tasks charted by due date and by type, following the tab above (website: TaskInsightsCharts). */}
          <TaskCharts pendingTasks={rangedTasks} tab={teamTaskTab} />
        </>
      )}
    </ScrollView>
  );
}

export function SourceTabs({ value, onChange }: { value: TaskSource; onChange: (v: TaskSource) => void }) {
  return (
    <View style={styles.tabs}>
      {([["leads", "Leads"], ["dataCalling", "Data Calling"]] as const).map(([v, label]) => (
        <Pressable key={v} onPress={() => onChange(v)} style={[styles.tab, value === v && styles.tabActive]}>
          <Text style={[styles.tabText, value === v && styles.tabTextActive]}>{label}</Text>
        </Pressable>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.page },
  content: { padding: 16, gap: 16, paddingBottom: 32 },
  greetTop: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  uploadBtn: { height: 36, paddingHorizontal: 12, borderRadius: 10, backgroundColor: colors.primary, alignItems: "center", justifyContent: "center" },
  uploadText: { color: colors.white, fontSize: 13, fontWeight: "600" },
  pressed: { opacity: 0.7 },
  greet: { paddingHorizontal: 2, paddingTop: 4 },
  greetRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  greetIcon: { width: 26, height: 26 },
  greetTitle: { fontSize: 21, fontWeight: "700", color: colors.text, letterSpacing: -0.3 },
  greetLine: { fontSize: 13.5, color: colors.textSoft, marginTop: 4 },
  tabs: { flexDirection: "row", backgroundColor: "#F1F3F6", borderRadius: 11, padding: 3, marginTop: 4 },
  tab: { flex: 1, height: 38, borderRadius: 9, alignItems: "center", justifyContent: "center" },
  tabActive: { backgroundColor: colors.white, elevation: 1 },
  tabText: { fontSize: 13.5, fontWeight: "600", color: colors.textSoft },
  tabTextActive: { color: colors.navy, fontWeight: "700" }
});
