// Admin / Manager: one team member's tasks, opened from the team table —
// same filters as the web page /crm/dashboard/tasks (agent, tab, task type,
// date range, Leads / Data Calling). Loads the tasks itself (website reads the
// live list), starts on the dashboard's Date Range, which can be changed or
// cleared here, and the status can be changed from each row.
import React, { useCallback, useEffect, useState } from "react";
import { RefreshControl, ScrollView, StyleSheet, View } from "react-native";
import { apiGetPendingTasks, ApiPendingTaskRow } from "../api";
import { PendingTask, SessionUser, TAB_BUCKETS, TaskBucket } from "../helpers";
import PendingTasksList from "../components/PendingTasksList";
import RangePicker, { YmdRange } from "../components/RangePicker";
import LoadError from "../components/LoadError";
import { AgentTasksParams, SourceTabs } from "./DashboardScreen";
import { colors } from "../theme";

export default function AgentTasksScreen({ params, user, onOpenLead, onLeadsChanged }: {
  params: AgentTasksParams;
  user: SessionUser;
  onOpenLead: (leadId: string) => void;
  /** A lead's status changed here — lets other lists (Leads, Dashboard) reload too. */
  onLeadsChanged?: () => void;
}) {
  const { agent, tab, taskTypes, bounds } = params;
  const [source, setSource] = useState<"leads" | "dataCalling">("leads");
  // Starts on the dashboard's Date Range when it had one (website ?from=&to=).
  const [range, setRange] = useState<YmdRange | null>(() =>
    bounds.dateFrom && bounds.dateTo ? { start: bounds.dateFrom, end: bounds.dateTo } : null
  );

  const [pendingTasks, setPendingTasks] = useState<ApiPendingTaskRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [reloadKey, setReloadKey] = useState(0);
  useEffect(() => {
    let cancelled = false;
    apiGetPendingTasks()
      .then(r => { if (!cancelled) { setPendingTasks(r); setError(""); } })
      .catch(err => { if (!cancelled) setError(err instanceof Error ? err.message : "Could not load the tasks."); })
      .finally(() => { if (!cancelled) { setLoading(false); setRefreshing(false); } });
    return () => { cancelled = true; };
  }, [reloadKey]);
  const reload = useCallback(() => { setLoading(true); setReloadKey(k => k + 1); }, []);

  const taskFilter = useCallback((t: PendingTask) => {
    const assignee = (t.assignedTo || "Unassigned").trim().toLowerCase();
    if (assignee !== agent.trim().toLowerCase()) return false;
    if (!TAB_BUCKETS[tab].includes(t.bucket)) return false;
    if ((t.isDataCalling === true) !== (source === "dataCalling")) return false;
    if (taskTypes.length > 0 && !taskTypes.includes(t.taskType)) return false;
    if (range) {
      if (!t.dueAt) return false;
      const from = new Date(`${range.start}T00:00:00`);
      const to = new Date(`${range.end}T23:59:59.999`);
      if (t.dueAt < from || t.dueAt > to) return false;
    }
    return true;
  }, [agent, tab, taskTypes, range, source]);

  const subtitle = [agent, taskTypes.length > 0 ? taskTypes.join(", ") : null].filter(Boolean).join(" · ");
  const visibleBuckets = (["missed", "pending", "upcoming"] as TaskBucket[]).filter(b => TAB_BUCKETS[tab].includes(b));

  return (
    <ScrollView
      style={styles.page}
      contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); reload(); }} />}
    >
      <View style={styles.toolbar}>
        <RangePicker value={range} onChange={setRange} />
      </View>
      {!!error && <LoadError message={error} onRetry={reload} />}
      <PendingTasksList
        key={source}
        pendingTasks={pendingTasks}
        user={user}
        title={tab === "pending" ? "Pending Task" : "All Task"}
        subtitle={subtitle}
        headerTabs={<SourceTabs value={source} onChange={setSource} />}
        taskFilter={taskFilter}
        visibleBuckets={visibleBuckets}
        isLoading={loading}
        onOpenLead={onOpenLead}
        // Website onStatusChange: change status from the row, then reload the tasks.
        onStatusChanged={() => { reload(); onLeadsChanged?.(); }}
      />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.page },
  content: { padding: 16, paddingBottom: 32, gap: 12 },
  toolbar: { flexDirection: "row", justifyContent: "flex-end" }
});
