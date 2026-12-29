// Reports → Manager Reports (Admin only — website components/reports/ManagerReports.tsx).
// One card per Manager / TL: Individual (their own leads), Team (every
// direct report summed) and Combined, each with Leads, Spend, ROI and Missed;
// tap the name to see the team breakdown. Numbers come from
// GET /leads/manager-report-stats for the Report Date Range; every count
// opens the leads / missed follow-ups behind it (onOpenDetail).
import React, { useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import { AlertTriangle, ChevronDown, ChevronUp, FileText, House } from "lucide-react-native";
import { apiGetManagerReportStats, ManagerReportAgentStats, ReportSourcePropertyFilters } from "../apiReportsAdmin";
import type { MarketingSource } from "../apiReports";
import { SessionUser } from "../helpers";
import { seesAllLeads } from "../viewOnlyAccess";
import { fullName, useDirectory } from "../directory";
import type { ReportDetail } from "../reportDetail";
import RangePicker, { YmdRange } from "../components/RangePicker";
import { StickyCard } from "../components/StickyCards";
import MultiSelect from "../components/MultiSelect";
import Pager, { DEFAULT_PAGE_SIZE } from "../components/Pager";
import LoadError from "../components/LoadError";
import { rowStyles } from "../components/ReportRows";
import { colors } from "../theme";

const ZERO = { leadsCount: 0, spend: 0, bookingValue: 0, missedCount: 0, missedFollowups: 0 };
const ROI_GREEN = "#059669";
const AMBER = "#B45309";
const RED = "#DC2626";

const roiOf = (bookingValue: number, spend: number) => (spend === 0 ? 0 : bookingValue / spend);
const formatCurrency = (v: number) => `₹${Math.round(v).toLocaleString("en-IN")}`;

type Group = "Individual" | "Team" | "Combined";

// Source / Property filters — the same ones Team and Marketing Reports have (website, Dec 2026).
const SOURCE_OPTIONS: { value: MarketingSource; label: string }[] = [
  { value: "META", label: "Meta" },
  { value: "GOOGLE", label: "Google" },
  { value: "DATA", label: "Data" }
];
const NOT_SET = "Not set";
const filterIcon = (Icon: typeof House) => <Icon size={16} color={colors.link} />;

// A count that opens its list; zero stays plain.
function Num({ value, onPress, text, style }: { value: number; onPress: () => void; text?: string; style?: object }) {
  return value ? (
    <Pressable onPress={onPress} hitSlop={6}><Text style={[styles.link, style]}>{text ?? value.toLocaleString("en-IN")}</Text></Pressable>
  ) : <Text style={[styles.val, style]}>{text ?? "0"}</Text>;
}

export default function ManagerReportsTab({ user, range, onRangeChange, allTimeRange, refreshKey, liveKey = 0, onOpenDetail }: {
  user: SessionUser;
  range: YmdRange;
  onRangeChange: (r: YmdRange) => void;
  allTimeRange: YmdRange;
  refreshKey: number;
  /** Live server change: reload quietly. */
  liveKey?: number;
  onOpenDetail: (d: ReportDetail) => void;
}) {
  const { users, properties } = useDirectory();
  const [sourceFilter, setSourceFilter] = useState<string[]>([]); // labels
  const [propertyFilter, setPropertyFilter] = useState<string[]>([]); // names, or "Not set"
  const propertyOptions = useMemo(() => [...properties.map(p => p.name).sort((a, b) => a.localeCompare(b)), NOT_SET], [properties]);
  const sourcePropertyFilters = useMemo<ReportSourcePropertyFilters>(() => {
    const sourceBucket = sourceFilter.map(l => SOURCE_OPTIONS.find(o => o.label === l)?.value).filter((x): x is MarketingSource => !!x);
    const propertyId = properties.filter(p => propertyFilter.includes(p.name)).map(p => p.id);
    return {
      ...(sourceBucket.length ? { sourceBucket } : {}),
      ...(propertyId.length ? { propertyId } : {}),
      ...(propertyFilter.includes(NOT_SET) ? { noProperty: true } : {})
    };
  }, [sourceFilter, propertyFilter, properties]);
  const filtersKey = JSON.stringify(sourcePropertyFilters);
  const [stats, setStats] = useState<ManagerReportAgentStats[]>([]);
  const [loading, setLoading] = useState(true);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);
  const [loadError, setLoadError] = useState("");
  const [retryKey, setRetryKey] = useState(0);

  const lastLive = useRef(liveKey);
  useEffect(() => {
    let cancelled = false;
    const quiet = lastLive.current !== liveKey;
    lastLive.current = liveKey;
    if (!quiet) { setLoading(true); setLoadError(""); }
    apiGetManagerReportStats(range.start, range.end, sourcePropertyFilters)
      .then(r => { if (!cancelled) setStats(r); })
      // Keep the previous numbers on a transient failure; say so when there are none.
      .catch(err => { if (!cancelled) setLoadError(err instanceof Error ? err.message : "Could not load the report."); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
    // filtersKey stands in for sourcePropertyFilters (same content, stable).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [range.start, range.end, refreshKey, retryKey, liveKey, filtersKey]);
  useEffect(() => { setPage(1); }, [range.start, range.end, filtersKey]);

  const byId = useMemo(() => new Map(stats.map(s => [s.assignedAgentId, s])), [stats]);
  const statsFor = (id: string) => byId.get(id) ?? ZERO;

  // Admin and HR see every manager; a Manager only their own row (the tab is for Admin and HR anyway).
  const managers = useMemo(() => {
    const all = users.filter(u => u.role_type === "MANAGER");
    if (seesAllLeads(user)) return all;
    if (user.roleType === "Manager") return all.filter(m => m.id === user.id);
    return [];
  }, [users, user]);

  const rows = useMemo(() => managers.map(m => {
    const team = users.filter(u => u.manager_id === m.id);
    const ind = statsFor(m.id);
    const members = team.map(u => ({ id: u.id, name: fullName(u), ...statsFor(u.id) }));
    const t = members.reduce((a, s) => ({
      leadsCount: a.leadsCount + s.leadsCount, spend: a.spend + s.spend, bookingValue: a.bookingValue + s.bookingValue, missedCount: a.missedCount + s.missedCount
    }), { leadsCount: 0, spend: 0, bookingValue: 0, missedCount: 0 });
    return {
      id: m.id,
      name: fullName(m),
      teamIds: team.map(u => u.id),
      groups: [
        { label: "Individual" as Group, leads: ind.leadsCount, spend: ind.spend, roi: roiOf(ind.bookingValue, ind.spend), missed: ind.missedCount as number | null },
        { label: "Team" as Group, leads: t.leadsCount, spend: t.spend, roi: roiOf(t.bookingValue, t.spend), missed: t.missedCount as number | null },
        { label: "Combined" as Group, leads: ind.leadsCount + t.leadsCount, spend: ind.spend + t.spend, roi: roiOf(ind.bookingValue + t.bookingValue, ind.spend + t.spend), missed: null }
      ],
      members: members.map(s => ({ ...s, roi: roiOf(s.bookingValue, s.spend) }))
    };
    // statsFor reads byId
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [managers, users, byId]);

  const idsOf = (r: (typeof rows)[number], g: Group) => (g === "Individual" ? [r.id] : g === "Team" ? r.teamIds : [r.id, ...r.teamIds]);
  const openLeads = (agentIds: string[], title: string, missedOnly?: boolean) =>
    onOpenDetail({ view: "leads", title, filters: { assignedAgentId: agentIds, dateFrom: range.start, dateTo: range.end, missedOnly, excludeBulkUpload: true, ...sourcePropertyFilters } });
  const openMissedFollowups = (agentId: string, title: string) =>
    onOpenDetail({ view: "missed-followups", title, agentIds: [agentId], dateFrom: range.start, dateTo: range.end, ...sourcePropertyFilters });

  const pageRows = rows.slice((page - 1) * pageSize, page * pageSize);

  return (
    <View style={styles.wrap}>
      <View style={styles.rangeRow}>
        <Text style={styles.rangeLabel}>Report Date Range</Text>
        <RangePicker variant="toolbar" value={range} onChange={v => { if (v) onRangeChange(v); }} allTimeRange={allTimeRange} />
        <MultiSelect variant="toolbar-icon" icon={filterIcon(House)} label="Property" options={propertyOptions} selected={propertyFilter} onChange={setPropertyFilter} />
        <MultiSelect variant="toolbar-icon" icon={filterIcon(FileText)} label="Source" options={SOURCE_OPTIONS.map(o => o.label)} selected={sourceFilter} onChange={setSourceFilter} logos />
      </View>

      <View style={styles.note}>
        <Text style={styles.noteText}>
          Missed = a lead assigned to that person with no status update within the 20-minute SLA window. &quot;Individual&quot; reports only the
          leads assigned directly to the manager (their own spend and ROI); &quot;Team&quot; rolls up every direct report under them; &quot;Combined&quot;
          is individual + team together.
        </Text>
      </View>

      <StickyCard style={styles.card} head={<Text style={styles.cardTitle}>Manager / TL Performance</Text>}>
        {loading && stats.length === 0 ? (
          <ActivityIndicator style={styles.loader} color={colors.primary} />
        ) : stats.length === 0 && loadError ? (
          <LoadError message={loadError} onRetry={() => setRetryKey(k => k + 1)} />
        ) : rows.length === 0 ? (
          <Text style={rowStyles.empty}>Manager-level reports aren&apos;t visible at your access level.</Text>
        ) : (
          <View style={styles.list}>
            {pageRows.map(r => {
              const open = expanded === r.id;
              return (
                <View key={r.id} style={styles.mgr}>
                  <Pressable onPress={() => setExpanded(open ? null : r.id)} style={styles.mgrHead} hitSlop={4}>
                    <Text style={styles.mgrName} numberOfLines={1}>{r.name}</Text>
                    <View style={styles.mgrRight}>
                      {r.members.length > 0 && <View style={styles.chip}><Text style={styles.chipText}>+{r.members.length}</Text></View>}
                      {open ? <ChevronUp size={16} color={colors.textSoft} /> : <ChevronDown size={16} color={colors.textSoft} />}
                    </View>
                  </Pressable>

                  {r.groups.map(g => (
                    <View key={g.label} style={styles.group}>
                      <Text style={styles.groupLabel}>{g.label.toUpperCase()}</Text>
                      <View style={styles.grid}>
                        <View style={styles.cell}>
                          <Text style={styles.cellLabel}>Leads</Text>
                          <Num value={g.leads} onPress={() => openLeads(idsOf(r, g.label), `${r.name} · ${g.label} leads`)} />
                        </View>
                        <View style={styles.cell}>
                          <Text style={styles.cellLabel}>Spend</Text>
                          <Text style={styles.val}>{formatCurrency(g.spend)}</Text>
                        </View>
                        <View style={styles.cell}>
                          <Text style={styles.cellLabel}>ROI</Text>
                          <Text style={[styles.val, styles.roi]}>{g.roi.toFixed(1)}x</Text>
                        </View>
                        {g.missed !== null && (
                          <View style={styles.cell}>
                            <Text style={styles.cellLabel}>Missed</Text>
                            {g.missed > 0 ? (
                              <Pressable onPress={() => openLeads(idsOf(r, g.label), `${r.name} · ${g.label} missed leads`, true)} hitSlop={6} style={styles.missedRow}>
                                <AlertTriangle size={12} color={g.label === "Team" ? RED : AMBER} />
                                <Text style={[styles.link, { color: g.label === "Team" ? RED : AMBER }]}>{g.missed}</Text>
                              </Pressable>
                            ) : <Text style={styles.zero}>0</Text>}
                          </View>
                        )}
                      </View>
                    </View>
                  ))}

                  {open && (
                    <View style={styles.team}>
                      <Text style={styles.groupLabel}>TEAM BREAKDOWN</Text>
                      {r.members.length === 0 ? (
                        <Text style={styles.noTeam}>No direct reports mapped to this manager.</Text>
                      ) : r.members.map(m => (
                        <View key={m.id} style={styles.member}>
                          <Text style={styles.memberName}>{m.name}</Text>
                          <View style={styles.tags}>
                            <View style={[styles.tag, m.missedCount > 0 ? styles.tagRed : styles.tagOk]}>
                              <Num value={m.missedCount} text={`${m.missedCount} missed leads`} style={styles.tagText}
                                onPress={() => openLeads([m.id], `${m.name} · Missed leads`, true)} />
                            </View>
                            <View style={[styles.tag, m.missedFollowups > 0 ? styles.tagAmber : styles.tagOk]}>
                              <Num value={m.missedFollowups} text={`${m.missedFollowups} missed follow-ups`} style={styles.tagText}
                                onPress={() => openMissedFollowups(m.id, `${m.name} · Missed follow-ups`)} />
                            </View>
                          </View>
                          <View style={styles.memberFoot}>
                            <View style={styles.memberLeads}>
                              <Num value={m.leadsCount} text={`${m.leadsCount} leads`} style={styles.small} onPress={() => openLeads([m.id], `${m.name} · Leads`)} />
                              <Text style={styles.small}> • {formatCurrency(m.spend)} spend</Text>
                            </View>
                            <Text style={[styles.small, styles.roi]}>{m.roi.toFixed(1)}x ROI</Text>
                          </View>
                        </View>
                      ))}
                    </View>
                  )}
                </View>
              );
            })}
          </View>
        )}
        <Pager page={page} pageSize={pageSize} total={rows.length} onPage={setPage} onPageSize={setPageSize} rowLabel="Manager" />
      </StickyCard>
    </View>
  );
}

const LINE = "#EDEFF3";
const styles = StyleSheet.create({
  wrap: { gap: 12 },
  rangeRow: { flexDirection: "row", alignItems: "center", justifyContent: "flex-end", flexWrap: "wrap", gap: 8 },
  rangeLabel: { fontSize: 12, fontWeight: "600", color: colors.textSoft },
  note: { backgroundColor: colors.white, borderRadius: 12, borderWidth: 1, borderColor: LINE, padding: 12 },
  noteText: { fontSize: 11.5, lineHeight: 17, color: colors.textSoft },
  card: { backgroundColor: colors.white, borderRadius: 16, borderWidth: 1, borderColor: LINE, padding: 14, gap: 12 },
  cardTitle: { fontSize: 15, fontWeight: "700", color: colors.text },
  loader: { paddingVertical: 20 },
  list: { gap: 10 },
  mgr: { borderWidth: 1, borderColor: colors.border, borderRadius: 12, padding: 12, gap: 10 },
  mgrHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 },
  mgrName: { flex: 1, fontSize: 14.5, fontWeight: "700", color: colors.text },
  mgrRight: { flexDirection: "row", alignItems: "center", gap: 8 },
  chip: { paddingHorizontal: 8, height: 22, borderRadius: 11, backgroundColor: colors.tint, borderWidth: 1, borderColor: colors.tintBorder, justifyContent: "center" },
  chipText: { fontSize: 11, fontWeight: "700", color: colors.navy },
  group: { backgroundColor: colors.tint, borderRadius: 10, padding: 10, gap: 6 },
  groupLabel: { fontSize: 10, fontWeight: "800", letterSpacing: 0.6, color: colors.textSoft },
  grid: { flexDirection: "row", flexWrap: "wrap", rowGap: 6 },
  cell: { width: "50%", gap: 1 },
  cellLabel: { fontSize: 10.5, color: colors.textFaint, fontWeight: "600" },
  val: { fontSize: 13, color: colors.textMid },
  zero: { fontSize: 13, color: colors.textFaint },
  roi: { color: ROI_GREEN, fontWeight: "700" },
  link: { fontSize: 13, fontWeight: "700", color: colors.navy, textDecorationLine: "underline" },
  missedRow: { flexDirection: "row", alignItems: "center", gap: 4 },
  team: { gap: 8, paddingTop: 2 },
  noTeam: { fontSize: 12, color: colors.textFaint, fontStyle: "italic" },
  member: { borderWidth: 1, borderColor: colors.border, borderRadius: 10, padding: 10, gap: 6 },
  memberName: { fontSize: 13, fontWeight: "700", color: colors.text },
  tags: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  tag: { paddingHorizontal: 6, paddingVertical: 2, borderRadius: 4, borderWidth: 1 },
  tagRed: { backgroundColor: "#FEF2F2", borderColor: "#FEE2E2" },
  tagAmber: { backgroundColor: "#FFFBEB", borderColor: "#FEF3C7" },
  tagOk: { backgroundColor: "#ECFDF5", borderColor: "#D1FAE5" },
  tagText: { fontSize: 11 },
  memberFoot: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  memberLeads: { flexDirection: "row", alignItems: "center", flexShrink: 1 },
  small: { fontSize: 11.5, color: colors.textSoft }
});
