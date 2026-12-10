// Phone version of the website's "Leads Analytics" tab (Admin / Manager).
// Same numbers and grouping, in the website's tables:
//   Admin   — one row per manager with their team's totals (⊕ opens the
//             Team Member table under it), plus "No manager assigned".
//   Manager — their own team as a flat Team Member table.
// Then the Property Name table and RNR Analysis. Data Calling (bulk) leads
// are left out, like the website. Default range: This Month.
// Toolbar (website renderAnalyticsToolbar): download (off, like the
// website), Settings (columns), date, Member, Property, Campaigns (campaign access only).
import React, { useEffect, useMemo, useState } from "react";
import { Pressable, RefreshControl, StyleSheet, Text, View } from "react-native";
import { CircleMinus, CirclePlus, Download } from "lucide-react-native";
import {
  AgentAnalyticsStats, AnalyticsFilters, apiGetDistinctCampaigns, apiGetLeadAnalyticsPropertyStats, collectPages,
  apiGetLeadAnalyticsStats, apiGetLeadStats, apiGetRnrCallAverages, apiListLeadsPage, LeadListFilters, PropertyAnalyticsStats,
  QUALIFIED_STATUS_FILTER, UNQUALIFIED_STATUS_FILTER
} from "../api";
import { canViewCampaigns, CustomRange, dateRangeLabel, DateRangeKey, isAdmin, serverDateBounds, SessionUser } from "../helpers";
import { fullName, useDirectory } from "../directory";
import DateRangeBar from "../components/DateRangeBar";
import { SearchMultiSelect } from "../components/SearchSelect";
import Pager, { DEFAULT_PAGE_SIZE, usePagination } from "../components/Pager";
import WebTable, { CellText, ColumnSettingsSheet, HeaderSearch, IconToolButton, SettingsButton, WebColumn } from "../components/WebTable";
import { StickyScrollView } from "../components/StickyCards";
import LoadError from "../components/LoadError";
import { colors } from "../theme";

interface Stats { total: number; qualified: number; unqualified: number; siteVisits: number }
interface Person extends Stats { id: string; name: string }
interface Group extends Stats { name: string; people: Person[]; /** Website teamNames: the manager and every report. */ memberNames: string[] }

const ZERO: Stats = { total: 0, qualified: 0, unqualified: 0, siteVisits: 0 };
const pct = (a: number, b: number) => (b > 0 ? `${((a / b) * 100).toFixed(2)}%` : "0.00%");
const sum = (rows: Stats[]): Stats => rows.reduce((acc, r) => ({
  total: acc.total + r.total, qualified: acc.qualified + r.qualified, unqualified: acc.unqualified + r.unqualified, siteVisits: acc.siteVisits + r.siteVisits
}), ZERO);
// RNR averages: whole numbers stay whole, otherwise one decimal (website formatAverage).
const formatAverage = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));
// Website adminFormatDateTime.
const formatDateTime = (iso: string) => new Date(iso).toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

// What each number's drill-down shows (website openAnalyticsDrilldown statusScope).
const QUALIFIED_SCOPE = [QUALIFIED_STATUS_FILTER];
const UNQUALIFIED_SCOPE = [UNQUALIFIED_STATUS_FILTER];
const SITE_VISIT_SCOPE = ["SITE_VISIT_SCHEDULED", "SITE_VISIT_DONE"];
const SCOPE_OF: Partial<Record<ColKey, { scope: string[]; title: string }>> = {
  qualified: { scope: QUALIFIED_SCOPE, title: "Qualified Leads" },
  unqualified: { scope: UNQUALIFIED_SCOPE, title: "Unqualified Leads" },
  siteVisits: { scope: SITE_VISIT_SCOPE, title: "Site Visit Leads" },
  qlPct: { scope: QUALIFIED_SCOPE, title: "Qualified Leads" },
  ql2svPct: { scope: SITE_VISIT_SCOPE, title: "Site Visit Leads" }
};
// No matching member = an id matching nobody, so the list is empty rather than unfiltered (website).
const NIL_UUID = "00000000-0000-0000-0000-000000000000";

/**
 * RNR Analysis "Date": the latest activity among the RNR leads (website
 * rnrMostRecentActivity — newest log, else created). The server has no
 * activity sort, so it reads the RNR leads 500 a page (capped at 10 pages).
 */
async function latestRnrActivity(f: LeadListFilters): Promise<string | null> {
  let best = 0;
  let bestIso: string | null = null;
  // Same pages (and cap) as one-by-one, fetched a few at a time; checked in page order.
  const rows = await collectPages(page => apiListLeadsPage(page, 500, { ...f, status: ["RNR"] }), { maxPages: 10 });
  for (const l of rows) {
    const stamps = l.logs?.length ? l.logs.map(g => g.timestamp) : [l.created_at];
    for (const iso of stamps) {
      const t = new Date(iso).getTime();
      if (!isNaN(t) && t > best) { best = t; bestIso = iso; }
    }
  }
  return bestIso;
}

// The website's ANALYTICS_COLUMNS and their defaults (Team Total off).
type ColKey = "teamTotal" | "total" | "qualified" | "unqualified" | "siteVisits" | "qlPct" | "ql2svPct";
const COLUMNS: { key: ColKey; label: string }[] = [
  { key: "teamTotal", label: "Team Total Leads" },
  { key: "total", label: "Total Leads Assigned" },
  { key: "qualified", label: "Qualified Leads" },
  { key: "unqualified", label: "Unqualified Leads" },
  { key: "siteVisits", label: "Site Visit Leads" },
  { key: "qlPct", label: "QL's %age" },
  { key: "ql2svPct", label: "QL2SV %age" }
];
const DEFAULT_VISIBLE: Record<ColKey, boolean> = { teamTotal: false, total: true, qualified: true, unqualified: true, siteVisits: true, qlPct: true, ql2svPct: true };
const NAME_W = 170;
const NUM_W = 120;

const valueOf = (key: ColKey, s: Stats): string | number => {
  switch (key) {
    case "teamTotal": case "total": return s.total;
    case "qualified": return s.qualified;
    case "unqualified": return s.unqualified;
    case "siteVisits": return s.siteVisits;
    case "qlPct": return pct(s.qualified, s.total);
    case "ql2svPct": return pct(s.siteVisits, s.qualified);
  }
};

export default function LeadsAnalyticsScreen({ user, onOpenLeads, onBackToLeads }: {
  user: SessionUser;
  onOpenLeads: (title: string, filters: LeadListFilters, rangeLabel: string) => void;
  onBackToLeads: () => void;
}) {
  const { users, properties } = useDirectory();
  const admin = isAdmin(user);
  // Campaigns: only Tech Admin, Ajith, Bhawesh, Bhavuk (website canSeeCampaigns).
  const canSeeCampaigns = canViewCampaigns(user);
  const [range, setRange] = useState<DateRangeKey>("month");
  const [customRange, setCustomRange] = useState<CustomRange | null>(null);
  const [members, setMembers] = useState<string[]>([]); // names, like the website
  const [propIds, setPropIds] = useState<string[]>([]);
  const [campaigns, setCampaigns] = useState<string[]>([]);
  const [campaignOptions, setCampaignOptions] = useState<string[]>([]);
  const [agentStats, setAgentStats] = useState<AgentAnalyticsStats[]>([]);
  const [propertyStats, setPropertyStats] = useState<PropertyAnalyticsStats[]>([]);
  const [rnr, setRnr] = useState<{ callsPerLeadPerDay: number | null; callsBeforeDead: number | null } | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [loadError, setLoadError] = useState("");
  const [visible, setVisible] = useState<Record<ColKey, boolean>>(DEFAULT_VISIBLE);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [memberSearch, setMemberSearch] = useState("");
  const [propertySearch, setPropertySearch] = useState("");
  // RNR Analysis: Lead Name 🔍 + its Total Leads / Date (website rnrLeads).
  const [rnrSearchText, setRnrSearchText] = useState("");
  const [rnrSearch, setRnrSearch] = useState("");
  const [rnrTotal, setRnrTotal] = useState<number | null>(null);
  const [rnrDate, setRnrDate] = useState<string | null>(null);
  useEffect(() => {
    const t = setTimeout(() => setRnrSearch(rnrSearchText.trim()), 350);
    return () => clearTimeout(t);
  }, [rnrSearchText]);
  useEffect(() => {
    let cancelled = false;
    // Same leads as the website's RNR count: every RNR lead in scope, Data Calling left out.
    const f: LeadListFilters = { excludeBulkUpload: true, search: rnrSearch || undefined };
    setRnrTotal(null);
    apiGetLeadStats(f).then(s => { if (!cancelled) setRnrTotal(s.rnr); }).catch(() => {});
    latestRnrActivity(f).then(d => { if (!cancelled) setRnrDate(d); }).catch(() => { if (!cancelled) setRnrDate(null); });
    return () => { cancelled = true; };
  }, [rnrSearch, refreshKey]);

  const bounds = useMemo(() => serverDateBounds(range, customRange), [range, customRange]);
  const salesTeam = useMemo(() => users.filter(u => u.department === "SALES" && u.status !== "INACTIVE"), [users]);
  const idByName = useMemo(() => new Map(users.map(u => [fullName(u), u.id])), [users]);
  // Member picker: Admin — every sales person; Manager — themselves and their reports.
  const memberPool = useMemo(() => (admin ? salesTeam : salesTeam.filter(u => u.id === user.id || u.manager_id === user.id)), [admin, salesTeam, user.id]);

  useEffect(() => {
    if (canSeeCampaigns) apiGetDistinctCampaigns().then(setCampaignOptions).catch(() => {});
  }, [canSeeCampaigns]);

  useEffect(() => {
    let cancelled = false;
    const base: AnalyticsFilters = {
      ...bounds,
      propertyId: propIds.length ? propIds : undefined,
      campaign: campaigns.length ? campaigns : undefined,
      excludeBulkUpload: true
    };
    const memberIds = members.map(n => idByName.get(n)).filter((x): x is string => !!x);
    const withMembers = { ...base, assignedAgentId: memberIds.length ? memberIds : undefined };
    setLoadError("");
    Promise.all([apiGetLeadAnalyticsStats(base), apiGetLeadAnalyticsPropertyStats(withMembers), apiGetRnrCallAverages(withMembers)])
      .then(([a, p, r]) => { if (!cancelled) { setAgentStats(a); setPropertyStats(p); setRnr(r); } })
      .catch(err => { if (!cancelled) setLoadError(err instanceof Error ? err.message : "Could not load the analytics."); })
      .finally(() => { if (!cancelled) setRefreshing(false); });
    return () => { cancelled = true; };
  }, [bounds, propIds, campaigns, members, idByName, refreshKey]);

  const statsById = useMemo(() => new Map(agentStats.map(r => [r.assignedAgentId, r])), [agentStats]);
  const statsFor = (id: string, name: string): Stats => {
    if (members.length > 0 && !members.includes(name)) return ZERO;
    const r = statsById.get(id);
    return r ? { total: r.total, qualified: r.qualified, unqualified: r.unqualified, siteVisits: r.siteVisits } : ZERO;
  };

  // ---- Admin grouping (same as the website's adminManagerRows + "No manager assigned") ----
  const groups = useMemo<Group[]>(() => {
    if (!admin) return [];
    const out: Group[] = [];
    const covered = new Set<string>();
    for (const m of salesTeam.filter(u => u.role_type === "MANAGER")) {
      const own = statsFor(m.id, fullName(m));
      const reports = salesTeam.filter(u => u.manager_id === m.id).map(u => ({ id: u.id, name: fullName(u), ...statsFor(u.id, fullName(u)) }));
      const people = [...(own.total > 0 ? [{ id: m.id, name: fullName(m), ...own }] : []), ...reports];
      const team = sum(people);
      if (team.total > 0) {
        out.push({ name: fullName(m), people, memberNames: [fullName(m), ...reports.map(r => r.name)], ...team });
        covered.add(m.id);
        reports.forEach(r => covered.add(r.id));
      }
    }
    const adminIds = new Set(users.filter(u => u.role === "ADMIN").map(u => u.id));
    const noTeam = agentStats
      .filter(r => !covered.has(r.assignedAgentId) && !adminIds.has(r.assignedAgentId))
      .map(r => {
        const u = users.find(x => x.id === r.assignedAgentId);
        return u ? { id: u.id, name: fullName(u), ...statsFor(u.id, fullName(u)) } : null;
      })
      .filter((p): p is Person => !!p && (members.length === 0 || members.includes(p.name)));
    if (noTeam.length) out.push({ name: "No manager assigned", people: noTeam, memberNames: noTeam.map(p => p.name), ...sum(noTeam) });
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [admin, salesTeam, users, agentStats, members]);
  // Member Name 🔍 (website analyticsManagerSearch).
  const shownGroups = useMemo(() => {
    const q = memberSearch.trim().toLowerCase();
    return q ? groups.filter(g => g.name.toLowerCase().includes(q)) : groups;
  }, [groups, memberSearch]);

  // ---- Manager: flat list of themselves (only when holding leads) and their reports ----
  // Website: "No leads in this date range" when the team has none.
  const teamRows = useMemo<Person[]>(() => {
    if (admin) return [];
    const rows = memberPool
      .map(u => ({ id: u.id, name: fullName(u), ...statsFor(u.id, fullName(u)) }))
      .filter(p => p.id !== user.id || p.total > 0);
    return sum(rows).total > 0 ? rows : [];
  },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [admin, memberPool, agentStats, members, user.id]);

  const propertyRows = useMemo(() => {
    const q = propertySearch.trim().toLowerCase();
    return propertyStats
      .map(p => ({ ...p, name: p.propertyId ? properties.find(x => x.id === p.propertyId)?.name ?? "Unknown property" : "Not set" }))
      .filter(p => !q || p.name.toLowerCase().includes(q))
      .sort((a, b) => b.total - a.total);
  }, [propertyStats, properties, propertySearch]);

  // Website TablePagination on each table; the app starts at 5 rows (user's choice).
  const resetKey = [range, customRange, members, propIds, campaigns];
  const groupPg = usePagination(shownGroups, DEFAULT_PAGE_SIZE, [...resetKey, memberSearch]);
  const teamPg = usePagination(teamRows, DEFAULT_PAGE_SIZE, resetKey);
  const propPg = usePagination(propertyRows, DEFAULT_PAGE_SIZE, [...resetKey, propertySearch]);

  const rangeLabel = dateRangeLabel(range, customRange);
  // Website analyticsDrilldownFilters: the clicked number's people (narrowed
  // by the Member filter), its statuses, the toolbar's Property / Campaigns
  // and date, and no Data Calling leads — the same leads the number counts.
  const drill = (names: string[] | null, statusScope: string[] | null, title: string, property?: string | null) => {
    const memberNames = names
      ? (members.length > 0 ? names.filter(n => members.includes(n)) : names)
      : (members.length > 0 ? members : null);
    const memberIds = memberNames ? users.filter(u => memberNames.includes(fullName(u))).map(u => u.id) : undefined;
    const filters: LeadListFilters = {
      assignedAgentId: memberIds ? (memberIds.length > 0 ? memberIds : [NIL_UUID]) : undefined,
      ...(property !== undefined
        ? (property === null ? { noProperty: true } : { propertyId: [property] })
        : { propertyId: propIds.length > 0 ? propIds : undefined }),
      campaign: campaigns.length > 0 ? campaigns : undefined,
      status: statusScope && statusScope.length > 0 ? statusScope : undefined,
      excludeBulkUpload: true,
      ...bounds
    };
    onOpenLeads(title, filters, rangeLabel);
  };
  // Which drill-down a cell opens (website StatCell onClick per column).
  const openCell = (k: ColKey, who: string, names: string[] | null, property?: string | null, teamTitle?: string) => {
    const scoped = SCOPE_OF[k];
    if (scoped) drill(names, scoped.scope, `${who} — ${scoped.title}`, property);
    else drill(names, null, k === "teamTotal" && teamTitle ? teamTitle : `${who} — All Leads`, property);
  };
  const openPerson = (p: Person) => drill([p.name], null, `${p.name} — All Leads`);
  const openTeam = (g: Group) => drill(g.memberNames, null, `${g.name}'s Team — All Leads`);
  const toggleExpand = (name: string) => setExpanded(prev => {
    const next = new Set(prev);
    if (next.has(name)) next.delete(name); else next.add(name);
    return next;
  });

  // ---- columns ----
  const shownKeys = COLUMNS.filter(c => visible[c.key]).map(c => c.key);
  // Every number opens the leads behind it (website StatCell).
  const numCols = <T extends Stats>(keys: ColKey[], open: (k: ColKey, row: T) => void): WebColumn<T>[] =>
    keys.map(k => ({
      key: k,
      width: NUM_W,
      header: COLUMNS.find(c => c.key === k)!.label,
      render: (row: T) => <Link text={String(valueOf(k, row))} onPress={() => open(k, row)} />
    }));
  const personColumns = (label: string, keys: ColKey[]): WebColumn<Person>[] => [
    { key: "name", width: NAME_W, header: label, render: p => <Link text={p.name} onPress={() => openPerson(p)} bold /> },
    ...numCols<Person>(keys, (k, p) => openCell(k, p.name, [p.name]))
  ];
  const memberKeys = shownKeys.filter(k => k !== "teamTotal");

  const groupColumns: WebColumn<Group>[] = [
    {
      key: "name",
      width: NAME_W,
      header: <HeaderSearch label="Member Name" value={memberSearch} onChange={setMemberSearch} placeholder="Search member..." />,
      render: g => (
        <View style={styles.nameRow}>
          <View style={styles.flexShrink}><Link text={g.name} onPress={() => openTeam(g)} bold /></View>
          <Pressable onPress={() => toggleExpand(g.name)} hitSlop={10} accessibilityLabel={expanded.has(g.name) ? "Collapse team" : "Expand team"}>
            {expanded.has(g.name) ? <CircleMinus size={14} color="#64748B" /> : <CirclePlus size={14} color="#64748B" />}
          </Pressable>
        </View>
      )
    },
    ...numCols<Group>(shownKeys, (k, g) => openCell(k, g.name, g.memberNames, undefined, `${g.name}'s Team — All Leads`))
  ];

  const toolbar = (
    <View style={styles.toolbar}>
      {/* CSV export is switched off on the website for now (shown, not clickable). */}
      <IconToolButton icon={<Download size={16} color={colors.navy} />} disabled label="Export as CSV — coming soon" />
      <SettingsButton onPress={() => setSettingsOpen(true)} />
      <DateRangeBar variant="button" range={range} customRange={customRange} onPresetChange={v => { setRange(v); setCustomRange(null); }} onCustomApply={r => { setCustomRange(r); setRange("custom"); }} />
      <SearchMultiSelect variant="toolbar" label="Member" placeholder="Member" options={memberPool.map(fullName).sort()} selected={members} onChange={setMembers} />
      <SearchMultiSelect variant="toolbar" label="Property" placeholder="Property" options={properties.map(p => p.name)}
        selected={propIds.map(id => properties.find(p => p.id === id)?.name ?? "")}
        onChange={names => setPropIds(names.map(n => properties.find(p => p.name === n)?.id).filter((x): x is string => !!x))} />
      {canSeeCampaigns && <SearchMultiSelect variant="toolbar" label="Campaigns" placeholder="Campaigns" options={campaignOptions} selected={campaigns} onChange={setCampaigns} logos />}
    </View>
  );
  const noLeads = <Empty />;

  const propColumns: WebColumn<(typeof propertyRows)[number]>[] = [
    {
      key: "name",
      width: NAME_W,
      header: <HeaderSearch label="Property Name" value={propertySearch} onChange={setPropertySearch} placeholder="Search property..." />,
      render: p => <CellText strong lines={1}>{p.name}</CellText>
    },
    ...numCols<(typeof propertyRows)[number]>(memberKeys, (k, p) => openCell(k, p.name, null, p.propertyId))
  ];

  // RNR Analysis — the website's one-row table, with its Lead Name 🔍.
  type RnrRow = { id: string };
  const rnrToolbar = (
    <View style={styles.rnrHead}>
      <Text style={styles.rnrTitle}>RNR Analysis</Text>
      <HeaderSearch label="Lead Name" value={rnrSearchText} onChange={setRnrSearchText} placeholder="Search lead name..." />
    </View>
  );
  const rnrColumns: WebColumn<RnrRow>[] = [
    { key: "total", width: 110, header: "Total Leads", render: () => <CellText strong>{rnrTotal ?? "—"}</CellText> },
    { key: "perDay", width: 170, header: "Avg Call Back Initiation Per Lead / Day", render: () => <CellText>{rnr?.callsPerLeadPerDay == null ? "—" : formatAverage(rnr.callsPerLeadPerDay)}</CellText> },
    { key: "beforeDead", width: 160, header: "Avg Calling Per Lead before dead", render: () => <CellText>{rnr?.callsBeforeDead == null ? "—" : formatAverage(rnr.callsBeforeDead)}</CellText> },
    { key: "date", width: 150, header: "Date", render: () => (rnrDate ? <CellText>{formatDateTime(rnrDate)}</CellText> : <CellText faint>—</CellText>) },
    { key: "ai", width: 110, header: "AI Notes", render: () => <CellText faint>—</CellText> }
  ];

  return (
    <>
      <StickyScrollView
        style={styles.page}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); setRefreshKey(k => k + 1); }} />}
      >
        <View style={styles.segment}>
          <Pressable onPress={onBackToLeads} style={styles.segBtn}><Text style={styles.segText}>Leads</Text></Pressable>
          <View style={[styles.segBtn, styles.segOn]}><Text style={[styles.segText, styles.segTextOn]}>Leads Analytics</Text></View>
        </View>

        {!!loadError && <LoadError message={loadError} onRetry={() => setRefreshKey(k => k + 1)} />}

        {admin ? (
          <WebTable
            toolbar={toolbar}
            columns={groupColumns}
            rows={groupPg.pageRows}
            rowKey={g => g.name}
            stickyFirst
            rowBackground={g => (expanded.has(g.name) ? "#F5F5F5" : undefined)}
            renderAfterRow={g => (expanded.has(g.name) ? <TeamTable group={g} columns={personColumns("Team Member", memberKeys)} /> : null)}
            empty={noLeads}
            footer={<Pager {...groupPg.pagerProps} layout="table" />}
          />
        ) : (
          <WebTable
            toolbar={toolbar}
            columns={personColumns("Team Member", memberKeys)}
            rows={teamPg.pageRows}
            rowKey={p => p.id}
            stickyFirst
            empty={noLeads}
            footer={<Pager {...teamPg.pagerProps} layout="table" rowLabel="Member" />}
          />
        )}

        <WebTable
          columns={propColumns}
          rows={propPg.pageRows}
          rowKey={p => p.propertyId ?? "none"}
          stickyFirst
          empty={noLeads}
          footer={<Pager {...propPg.pagerProps} layout="table" />}
        />

        <WebTable toolbar={rnrToolbar} columns={rnrColumns} rows={[{ id: "rnr" }]} rowKey={r => r.id} />
        <Text style={styles.foot}>{`${rangeLabel} · Data Calling leads aren't counted here, same as the website.`}</Text>
      </StickyScrollView>

      <ColumnSettingsSheet
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        columns={COLUMNS}
        visible={visible}
        onToggle={k => setVisible(v => ({ ...v, [k]: !v[k as ColKey] }))}
        onToggleAll={() => { const allOn = COLUMNS.every(c => visible[c.key]); setVisible(Object.fromEntries(COLUMNS.map(c => [c.key, !allOn])) as Record<ColKey, boolean>); }}
      />
    </>
  );
}

/** A manager's Team Member rows, opened under their row (website PaginatedSubList: 10 a page, footer only past 10). */
function TeamTable({ group, columns }: { group: Group; columns: WebColumn<Person>[] }) {
  const pg = usePagination(group.people, 10);
  if (group.people.length === 0) return <Text style={styles.noTeam}>No team members reporting to {group.name} yet.</Text>;
  return (
    <View style={styles.team}>
      <WebTable bare columns={columns} rows={pg.pageRows} rowKey={p => p.id} />
      {group.people.length > 10 && <Pager {...pg.pagerProps} layout="table" rowLabel="Member" />}
    </View>
  );
}

function Link({ text, onPress, bold }: { text: string; onPress: () => void; bold?: boolean }) {
  return (
    <Pressable onPress={onPress} hitSlop={6}>
      <Text style={[styles.link, bold && styles.linkBold]} numberOfLines={2}>{text}</Text>
    </Pressable>
  );
}

function Empty() {
  return (
    <View style={styles.emptyBox}>
      <Text style={styles.emptyTitle}>No leads in this date range</Text>
      <Text style={styles.muted}>Try a wider date range or clear the filters above.</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.page },
  content: { padding: 16, gap: 14, paddingBottom: 32 },
  segment: { flexDirection: "row", backgroundColor: "#F1F3F6", borderRadius: 11, padding: 3 },
  segBtn: { flex: 1, height: 38, borderRadius: 9, alignItems: "center", justifyContent: "center" },
  segOn: { backgroundColor: colors.white, elevation: 1 },
  segText: { fontSize: 13, fontWeight: "600", color: colors.textSoft },
  segTextOn: { color: colors.navy, fontWeight: "700" },
  toolbar: { flexDirection: "row", flexWrap: "wrap", justifyContent: "flex-end", alignItems: "center", gap: 10, padding: 14, borderBottomWidth: 1, borderBottomColor: "#F1F5F9" },
  nameRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  flexShrink: { flexShrink: 1 },
  link: { fontSize: 13.5, fontWeight: "600", color: colors.navy },
  linkBold: { fontWeight: "700" },
  team: { paddingVertical: 8 },
  noTeam: { fontSize: 12, color: colors.textFaint, fontStyle: "italic", padding: 14 },
  emptyBox: { alignItems: "center", gap: 4 },
  emptyTitle: { fontSize: 14, fontWeight: "600", color: colors.textMid },
  muted: { fontSize: 12, color: colors.textFaint, textAlign: "center" },
  rnrHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10, paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: "#F1F5F9" },
  rnrTitle: { fontSize: 15, fontWeight: "700", color: colors.text },
  foot: { fontSize: 11.5, color: colors.textFaint, textAlign: "center", marginTop: 2 }
});
