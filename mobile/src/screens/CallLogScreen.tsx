// Phone version of the website's Call Log page (crm/call-log/page.tsx).
// Same data and rules:
//   - GET /call-log, newest first (the app starts at 5 rows a page by the
//     user's choice; Rows per page picks more); Date sorts like the website's
//     DateSortButton (none → newest → oldest → none).
//   - Date Range (empty = All Dates) and, for Admin / Manager, the Agent
//     filter (Admin: every salesperson; Manager: themselves + their team).
//     The server narrows everything to the caller's own scope either way.
//   - Agent name shows for Admin / Manager only.
//   - Phone: Admin and Managers see the number; agents see it masked.
//   - MISSED / REJECTED / BLOCKED get the warning colour; a missed/rejected
//     call with no talk time shows "—".
// Tapping a call with a lead opens that lead.
import React, { useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { ArrowUp, ArrowUpDown, TriangleAlert } from "lucide-react-native";
import { apiListCallLogPage, ApiCallLogRow } from "../apiCallLog";
import { syncDeviceCallLog } from "../callLogSync";
import { displayPhone, isAdmin, SessionUser } from "../helpers";
import { fullName, useDirectory } from "../directory";
import RangePicker, { YmdRange } from "../components/RangePicker";
import MultiSelect from "../components/MultiSelect";
import Pager, { DEFAULT_PAGE_SIZE } from "../components/Pager";
import WebIcon from "../components/WebIcon";
import { colors } from "../theme";

type SortDir = "asc" | "desc";

const isWarnType = (t: string) => t === "MISSED" || t === "REJECTED" || t === "BLOCKED";

function formatDuration(seconds: number, callType: string): string {
  if (seconds === 0 && (callType === "MISSED" || callType === "REJECTED")) return "—";
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}m ${s}s`;
}

// Website components/ui/DateTimeLines.tsx dateTimeParts.
function dateTimeParts(iso: string): { date: string; time?: string } {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return { date: iso };
  return {
    date: d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }),
    time: d.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })
  };
}

// Website lib/leadAssignment.ts isLeadAssignableUser.
const isLeadAssignable = (u: { role: string; status?: string; department: string | null }) => {
  if (u.status === "INACTIVE") return false;
  if (u.role === "AGENT") return !u.department || u.department === "SALES";
  return u.role === "ADMIN" && u.department === "SALES";
};

export default function CallLogScreen({ user, onOpenLead, refreshKey = 0 }: {
  user: SessionUser;
  onOpenLead: (id: string) => void;
  /** Bumped on live server changes / coming back to the app: reload quietly, same page and filters. */
  refreshKey?: number;
}) {
  const admin = isAdmin(user);
  const manager = user.roleType === "Manager";
  const showAgent = admin || manager;
  const { users } = useDirectory();

  const [rows, setRows] = useState<ApiCallLogRow[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);
  const [sortDir, setSortDir] = useState<SortDir | undefined>(undefined);
  const [dateRange, setDateRange] = useState<YmdRange | null>(null);
  const [agentIds, setAgentIds] = useState<string[]>([]); // user ids, so same-name people stay apart
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [nonce, setNonce] = useState(0);

  const agentPool = useMemo(() => {
    const pool = admin ? users.filter(isLeadAssignable) : users.filter(u => u.id === user.id || u.manager_id === user.id);
    return pool.map(u => ({ id: u.id, name: fullName(u) })).sort((a, b) => a.name.localeCompare(b.name));
  }, [users, admin, user.id]);
  const agentKey = agentIds.join(",");

  // Like the website: sync this phone's call log once, before the very first
  // fetch, so fresh calls show straight away. Later fetches skip the sync.
  const didSyncRef = useRef(false);

  const lastLive = useRef(refreshKey);
  useEffect(() => {
    let active = true;
    const quiet = lastLive.current !== refreshKey;
    lastLive.current = refreshKey;
    if (!quiet) { setLoading(true); setLoadError(false); }
    let sync: Promise<void> = Promise.resolve();
    if (!didSyncRef.current) {
      didSyncRef.current = true;
      sync = syncDeviceCallLog(user.id);
    }
    sync
      .then(() => apiListCallLogPage(page, pageSize, {
        dateFrom: dateRange?.start,
        dateTo: dateRange?.end,
        sortDir,
        userId: agentIds.length > 0 ? agentIds : undefined
      }))
      .then(res => { if (active) { setRows(res.rows); setTotalCount(res.totalCount); setLoadError(false); } })
      // A quiet reload that fails keeps what's on screen.
      .catch(() => { if (active && !quiet) { setRows([]); setTotalCount(0); setLoadError(true); } })
      .finally(() => { if (active) { setLoading(false); setRefreshing(false); } });
    return () => { active = false; };
    // agentKey stands for agentIds
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, pageSize, dateRange, sortDir, agentKey, nonce, refreshKey]);

  const nextSort = sortDir === undefined ? "desc" : sortDir === "desc" ? "asc" : undefined;
  const scrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const goPage = (p: number) => { scrollRef.current?.scrollTo({ y: 0, animated: false }); setPage(p); };

  return (
    <ScrollView
      ref={scrollRef}
      style={styles.page}
      contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); setNonce(n => n + 1); }} />}
    >
      <View style={styles.filters}>
        <RangePicker value={dateRange} onChange={v => { setDateRange(v); setPage(1); }} />
        {showAgent && <MultiSelect label="Agent" options={agentPool.map(a => ({ value: a.id, label: a.name }))} selected={agentIds} onChange={ids => { setAgentIds(ids); setPage(1); }} />}
        <Pressable onPress={() => { setSortDir(nextSort); setPage(1); }} style={styles.sortBtn} hitSlop={4}>
          <Text style={styles.sortText}>Date</Text>
          {sortDir === undefined
            ? <ArrowUpDown size={13} color={colors.textFaint} />
            : <ArrowUp size={13} color={colors.textMid} style={sortDir === "desc" ? styles.flip : undefined} />}
        </Pressable>
      </View>

      <View style={styles.card}>
        {loadError ? (
          <View style={styles.errorBox}>
            <TriangleAlert size={20} color="#F59E0B" />
            <Text style={styles.errorText}>{"Couldn't load the call log."}</Text>
            <Pressable onPress={() => setNonce(n => n + 1)} style={styles.retry}><Text style={styles.retryText}>Retry</Text></Pressable>
          </View>
        ) : loading && rows.length === 0 ? (
          <ActivityIndicator style={styles.loader} color={colors.primary} />
        ) : rows.length === 0 ? (
          <Text style={styles.empty}>No call log entries found.</Text>
        ) : (
          rows.map((row, i) => {
            const { date, time } = dateTimeParts(row.callDate);
            // Admin and managers see the number; agents never do. An already-hidden number shows as is.
            const showReal = admin || manager || row.phoneNumber.includes("•");
            const warn = isWarnType(row.callType);
            const leadId = row.leadId;
            return (
              <Pressable
                key={row.id}
                disabled={!leadId}
                onPress={() => leadId && onOpenLead(leadId)}
                style={({ pressed }) => [styles.row, i < rows.length - 1 && styles.rowLine, pressed && !!leadId && styles.pressed]}
              >
                <View style={styles.when}>
                  <Text style={styles.date}>{date}</Text>
                  {!!time && <Text style={styles.time}>{time}</Text>}
                </View>
                <View style={styles.body}>
                  <View style={styles.topLine}>
                    <Text style={[styles.lead, !row.leadName && styles.noLead]} numberOfLines={1}>{row.leadName || "—"}</Text>
                    <View style={[styles.badge, warn ? styles.badgeWarn : styles.badgeNormal]}>
                      <Text style={[styles.badgeText, { color: warn ? "#BE123C" : "#475569" }]}>{row.callType}</Text>
                    </View>
                  </View>
                  <Text style={styles.meta}>
                    {showReal ? row.phoneNumber : displayPhone(row.phoneNumber, user)} · {formatDuration(row.durationSeconds, row.callType)}
                  </Text>
                  {showAgent && (
                    <View style={styles.agentLine}>
                      <WebIcon name="agent" size={13} />
                      <Text style={styles.agent} numberOfLines={1}>{row.userName}</Text>
                    </View>
                  )}
                </View>
              </Pressable>
            );
          })
        )}
      </View>

      {!loadError && <Pager page={page} pageSize={pageSize} total={totalCount} onPage={goPage} onPageSize={setPageSize} rowLabel="Call" />}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.page },
  content: { padding: 16, gap: 12, paddingBottom: 32 },
  filters: { flexDirection: "row", flexWrap: "wrap", gap: 8, alignItems: "center" },
  sortBtn: { flexDirection: "row", alignItems: "center", gap: 4, height: 34, paddingHorizontal: 10, borderRadius: 8, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.white },
  sortText: { fontSize: 12, fontWeight: "600", color: colors.text },
  flip: { transform: [{ rotate: "180deg" }] },
  card: { backgroundColor: colors.white, borderRadius: 16, borderWidth: 1, borderColor: "#EDEFF3", paddingHorizontal: 14, paddingVertical: 2 },
  row: { flexDirection: "row", gap: 12, paddingVertical: 12 },
  rowLine: { borderBottomWidth: 1, borderBottomColor: "#F1F5F9" },
  pressed: { backgroundColor: "#F8FAFC" },
  when: { width: 78 },
  date: { fontSize: 12.5, fontWeight: "700", color: colors.text },
  time: { fontSize: 11.5, color: colors.textSoft, marginTop: 2 },
  body: { flex: 1, minWidth: 0 },
  topLine: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  lead: { flex: 1, fontSize: 14, fontWeight: "600", color: colors.text },
  noLead: { color: colors.textFaint, fontWeight: "400" },
  badge: { height: 22, paddingHorizontal: 8, borderRadius: 7, borderWidth: 1, justifyContent: "center" },
  badgeNormal: { backgroundColor: "#F8FAFC", borderColor: colors.border },
  badgeWarn: { backgroundColor: "#FFF1F2", borderColor: "#FECDD3" },
  badgeText: { fontSize: 10.5, fontWeight: "700" },
  meta: { fontSize: 12.5, color: "#475569", marginTop: 3 },
  agentLine: { flexDirection: "row", alignItems: "center", gap: 6, marginTop: 4 },
  agent: { flex: 1, fontSize: 12, color: colors.textSoft },
  loader: { paddingVertical: 28 },
  empty: { textAlign: "center", color: colors.textFaint, fontStyle: "italic", paddingVertical: 28, fontSize: 13 },
  errorBox: { alignItems: "center", gap: 10, paddingVertical: 24 },
  errorText: { fontSize: 13, fontWeight: "600", color: colors.textMid },
  retry: { height: 40, paddingHorizontal: 18, borderRadius: 10, backgroundColor: colors.primary, justifyContent: "center" },
  retryText: { color: colors.white, fontSize: 13.5, fontWeight: "600" }
});
