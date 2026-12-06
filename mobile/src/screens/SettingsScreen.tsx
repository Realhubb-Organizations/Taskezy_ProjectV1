// Phone version of the website's Settings (Admin only). Tabs in the website's
// order: Connected Apps, Leads, Manage Users, Preference, About. (HRMS
// settings stay on the website — the app is CRM only.)
import { SearchSelect } from "../components/SearchSelect";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Alert, FlatList, Linking, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from "react-native";
import { Check, ChevronDown, ChevronRight, Lock, Pencil, Search, Smartphone, X } from "lucide-react-native";
import {
  apiAnnounceToEveryone, apiGetPresence, apiListUsersPage,
  ApiFullUser, ApiPresenceRow, ApiUserDirectoryEntry, UserGroup
} from "../api";
import { initialsFor, SessionUser } from "../helpers";
import { fullName, useDirectory } from "../directory";
import { apiSetUserAccess } from "../apiUsersAdmin";
import StuckCallsSheet from "../components/StuckCallsSheet";
import QuickResetSheet from "../components/QuickResetSheet";
import { AccessControlPanel, DevicesPanel, TeamPanel } from "../components/UserRowPanels";
import Pager, { DEFAULT_PAGE_SIZE, usePagination } from "../components/Pager";
import { apiListAllLeadRows } from "../apiDataCalling";
import { isQualifiedCall, normalizeCallResult } from "../dataCalling";
import { useServerPages } from "../components/useServerPages";
import LoadError from "../components/LoadError";
import ConnectedApps from "../components/ConnectedApps";
import { loadNotificationSoundMuted, setNotificationSoundMuted } from "../notificationSound";
import { colors } from "../theme";

type Tab = "Connected Apps" | "Leads" | "Manage Users" | "Preference" | "About";
const TABS: Tab[] = ["Connected Apps", "Leads", "Manage Users", "Preference", "About"];
const SUPER_ADMIN_EMAIL = "tech@realhubb.in";

const DEPT_COLORS: Record<string, { fg: string; bg: string }> = {
  SALES: { fg: "#1D4ED8", bg: "#DBEAFE" }, TECH: { fg: "#4338CA", bg: "#E0E7FF" }, MARKETING: { fg: "#BE185D", bg: "#FCE7F3" },
  FINANCE: { fg: "#047857", bg: "#D1FAE5" }, ADMIN: { fg: colors.navy, bg: colors.tint }
};

export default function SettingsScreen({ user, refreshKey, onAddUser, onEditUser, onLogout, message }: {
  user: SessionUser;
  refreshKey: number;
  onAddUser: () => void;
  onEditUser: (u: ApiFullUser) => void;
  onLogout: () => void;
  message: string;
}) {
  const [tab, setTab] = useState<Tab>("Connected Apps"); // website opens on Connected Apps
  return (
    <View style={styles.flex}>
      {/* One dropdown for the section instead of a sideways-scrolling row of tabs. */}
      <View style={styles.tabsWrap}>
        <SearchSelect
          label="Section"
          variant="field"
          options={[...TABS]}
          value={tab}
          onChange={v => { if (v) setTab(v as Tab); }}
          clearable={false}
          searchable={false}
        />
      </View>
      {tab === "Manage Users" && <ManageUsers user={user} refreshKey={refreshKey} onAddUser={onAddUser} onEditUser={onEditUser} message={message} />}
      {tab === "Connected Apps" && <ConnectedApps />}
      {tab === "Leads" && <LeadSources />}
      {tab === "Preference" && <Preference />}
      {tab === "About" && <About onLogout={onLogout} />}
    </View>
  );
}

// ---------------- Manage Users ----------------
function ManageUsers({ user, refreshKey, onAddUser, onEditUser, message }: { user: SessionUser; refreshKey: number; onAddUser: () => void; onEditUser: (u: ApiFullUser) => void; message: string }) {
  const isSuperAdmin = user.email === SUPER_ADMIN_EMAIL;
  const [group, setGroup] = useState<UserGroup | null>(null);
  const [status, setStatus] = useState<"ACTIVE" | "INACTIVE">("ACTIVE");
  const [searchText, setSearchText] = useState("");
  const [search, setSearch] = useState("");
  const [counts, setCounts] = useState<{ admin: number; managers: number; agents: number; active: number; inactive: number } | null>(null);
  const [presence, setPresence] = useState<Map<string, ApiPresenceRow["status"]>>(new Map());

  useEffect(() => {
    const t = setTimeout(() => setSearch(searchText.trim()), 350);
    return () => clearTimeout(t);
  }, [searchText]);

  // Group and status counts, like the website's stat cards.
  useEffect(() => {
    const g = group ?? "crm";
    Promise.all([
      apiListUsersPage(1, 1, { group: "admin", status: "ACTIVE" }),
      apiListUsersPage(1, 1, { group: "sales-managers", status: "ACTIVE" }),
      apiListUsersPage(1, 1, { group: "sales-agents", status: "ACTIVE" }),
      apiListUsersPage(1, 1, { group: g, status: "ACTIVE" }),
      apiListUsersPage(1, 1, { group: g, status: "INACTIVE" })
    ]).then(([a, m, ag, act, inact]) => setCounts({ admin: a.totalCount, managers: m.totalCount, agents: ag.totalCount, active: act.totalCount, inactive: inact.totalCount }))
      .catch(() => {});
  }, [group, refreshKey]);

  // Online dots — refreshed every 15 s like the website.
  useEffect(() => {
    const load = () => apiGetPresence().then(r => setPresence(new Map(r.map(p => [p.userId, p.status])))).catch(() => {});
    load();
    const t = setInterval(load, 15_000);
    return () => clearInterval(t);
  }, []);

  const list = useServerPages<ApiFullUser>(
    (p, size) => apiListUsersPage(p, size, { search: search || undefined, group: group ?? "crm", status }).catch(() => { throw new Error("Couldn't load users."); }),
    [search, group, status], refreshKey, DEFAULT_PAGE_SIZE, "Couldn't load users."
  );
  const { rows, loading, error } = list;

  // Website canManageUser: only the Super Admin edits/resets another admin (or yourself).
  const canManage = useCallback((u: { id: string; role: string }) => u.role !== "ADMIN" || isSuperAdmin || u.id === user.id, [isSuperAdmin, user.id]);

  const [stuckOpen, setStuckOpen] = useState(false);
  const [resetOpen, setResetOpen] = useState(false);
  const [openAccessId, setOpenAccessId] = useState<string | null>(null);
  const [openDevicesId, setOpenDevicesId] = useState<string | null>(null);
  const [openTeamId, setOpenTeamId] = useState<string | null>(null);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  // Access flags changed here, laid over the loaded rows (same as the server now holds).
  const [accessPatch, setAccessPatch] = useState<Record<string, { canBulkUploadCrmLeads?: boolean; canBulkChangeLeadProperty?: boolean }>>({});
  useEffect(() => { setOpenTeamId(null); }, [group]);

  const toggleAccess = async (u: ApiFullUser, field: "canBulkUploadCrmLeads" | "canBulkChangeLeadProperty", next: boolean) => {
    setTogglingId(u.id);
    try {
      await apiSetUserAccess(u.id, { [field]: next });
      setAccessPatch(prev => ({ ...prev, [u.id]: { ...prev[u.id], [field]: next } }));
    } catch (err) {
      Alert.alert(err instanceof Error ? err.message : field === "canBulkUploadCrmLeads" ? "Could not update bulk-upload access." : "Could not update bulk property-change access.");
    } finally {
      setTogglingId(null);
    }
  };

  // Managers card: a manager's active sales agents, from the full team list.
  const { users: directory } = useDirectory();
  const teamByManager = useMemo(() => {
    const map = new Map<string, ApiUserDirectoryEntry[]>();
    directory
      .filter(d => d.manager_id && d.department === "SALES" && d.role !== "ADMIN" && d.status !== "INACTIVE")
      .forEach(d => map.set(d.manager_id!, [...(map.get(d.manager_id!) ?? []), d]));
    map.forEach(l => l.sort((a, b) => fullName(a).localeCompare(fullName(b))));
    return map;
  }, [directory]);

  const groupTile = (g: UserGroup, label: string, value: number | undefined, color: string) => {
    const on = group === g;
    return (
      <Pressable key={g} onPress={() => setGroup(on ? null : g)} style={[styles.gTile, on && styles.gTileOn]}>
        <Text style={styles.gLabel}>{label}</Text>
        <Text style={[styles.gValue, { color }]}>{value ?? "—"}</Text>
      </Pressable>
    );
  };

  const header = (
    <View style={styles.header} onLayout={list.onHeaderLayout}>
      <Text style={styles.title}>Corporate User Directory</Text>
      <View style={styles.btnRow}>
        {isSuperAdmin && <Pressable onPress={() => setStuckOpen(true)} style={styles.secBtn}><Text style={styles.secText}>Stuck Calls</Text></Pressable>}
        <Pressable onPress={() => setResetOpen(true)} style={styles.secBtn}><Text style={styles.secText}>Reset Password</Text></Pressable>
        <Pressable onPress={onAddUser} style={styles.addBtn}><Text style={styles.addText}>+ Add User</Text></Pressable>
      </View>
      {!!message && <View style={styles.banner}><Check size={15} color="#047857" /><Text style={styles.bannerText}>{message}</Text></View>}
      <View style={styles.gRow}>
        {groupTile("admin", "Admin", counts?.admin, colors.navy)}
        {groupTile("sales-managers", "Managers", counts?.managers, "#1D4ED8")}
        {groupTile("sales-agents", "Agents", counts?.agents, "#047857")}
      </View>
      <View style={styles.statusRow}>
        {(["ACTIVE", "INACTIVE"] as const).map(s => (
          <Pressable key={s} onPress={() => setStatus(s)} style={[styles.statusBtn, status === s && styles.statusOn]}>
            <Text style={[styles.statusText, status === s && styles.statusTextOn]}>{s === "ACTIVE" ? "Active Users" : "Inactive Users"} ({s === "ACTIVE" ? counts?.active ?? "—" : counts?.inactive ?? "—"})</Text>
          </Pressable>
        ))}
      </View>
      <View style={styles.search}>
        <Search size={17} color={colors.textSoft} />
        <TextInput value={searchText} onChangeText={setSearchText} placeholder="Search by name, email, or phone..." placeholderTextColor={colors.textFaint} style={styles.searchInput} />
        {!!searchText && <Pressable onPress={() => setSearchText("")} hitSlop={8}><X size={16} color={colors.textFaint} /></Pressable>}
      </View>
      {group && <Pressable onPress={() => setGroup(null)}><Text style={styles.link}>Show all users</Text></Pressable>}
    </View>
  );

  return (
    <>
    <FlatList
      ref={list.listRef}
      style={styles.flex}
      contentContainerStyle={styles.content}
      data={rows}
      keyExtractor={u => u.id}
      ListHeaderComponent={header}
      ItemSeparatorComponent={() => <View style={styles.gap} />}
      ListEmptyComponent={loading ? undefined : error ? <LoadError message={error} onRetry={list.reload} /> : <Text style={styles.empty}>{searchText.trim() ? `No users match "${searchText}".` : "No users in this group."}</Text>}
      ListFooterComponent={loading ? <ActivityIndicator style={styles.loader} /> : <View style={styles.pager}><Pager {...list.pagerProps} rowLabel="User" /></View>}
      renderItem={({ item: u }) => {
        const dept = u.role === "ADMIN" ? "ADMIN" : (u.department || "SALES");
        const c = DEPT_COLORS[dept] ?? DEPT_COLORS.SALES;
        const p = presence.get(u.id);
        const name = fullName(u);
        const isManager = u.role_type === "MANAGER";
        const showAccess = isSuperAdmin && isManager;
        const showDevices = user.role === "ADMIN";
        const showTeam = group === "sales-managers";
        const team = showTeam ? teamByManager.get(u.id) ?? [] : [];
        const teamOpen = showTeam && openTeamId === u.id;
        const accessOpen = showAccess && openAccessId === u.id;
        const devicesOpen = showDevices && openDevicesId === u.id;
        const patch = accessPatch[u.id] ?? {};
        return (
          <View style={[styles.userWrap, teamOpen && styles.userWrapOn]}>
            <View style={styles.userCard}>
              <View style={styles.avatar}>
                <Text style={styles.avatarText}>{initialsFor(name)}</Text>
                <View style={[styles.dot, { backgroundColor: p === "active" ? "#22C55E" : p === "idle" ? "#F59E0B" : "#CBD5E1" }]} />
              </View>
              <View style={styles.userBody}>
                <View style={styles.nameRow}>
                  {showTeam ? (
                    <Pressable onPress={() => setOpenTeamId(id => (id === u.id ? null : u.id))} style={styles.teamBtn} accessibilityLabel={teamOpen ? "Hide team" : "Show team"}>
                      <Text style={[styles.userName, teamOpen && styles.userNameOn]} numberOfLines={1}>{name}</Text>
                      <Text style={styles.teamCount}>{team.length} agent{team.length === 1 ? "" : "s"}</Text>
                      <ChevronDown size={14} color={teamOpen ? colors.navy : colors.textFaint} style={teamOpen ? styles.flip : undefined} />
                    </Pressable>
                  ) : (
                    <Text style={styles.userName} numberOfLines={1}>{name}</Text>
                  )}
                  <View style={[styles.dept, { backgroundColor: c.bg }]}><Text style={[styles.deptText, { color: c.fg }]}>{dept}</Text></View>
                </View>
                {!!u.designation && <Text style={styles.meta} numberOfLines={1}>{u.designation}</Text>}
                <Text style={styles.meta} numberOfLines={1}>{u.email}</Text>
                {!!u.phone_number && <Text style={styles.meta}>+91-{u.phone_number}</Text>}
                {!!u.manager_name && <Text style={styles.metaSoft}>Reports to {u.manager_name}</Text>}
              </View>
              <View style={styles.actions}>
                {showAccess && (
                  <Pressable onPress={() => setOpenAccessId(id => (id === u.id ? null : u.id))} hitSlop={6} accessibilityLabel="Access Control" style={[styles.iconBtn, accessOpen && styles.iconBtnOn]}>
                    <Lock size={16} color={accessOpen ? colors.navy : colors.textSoft} />
                  </Pressable>
                )}
                {showDevices && (
                  <Pressable onPress={() => setOpenDevicesId(id => (id === u.id ? null : u.id))} hitSlop={6} accessibilityLabel="Registered devices" style={[styles.iconBtn, devicesOpen && styles.iconBtnOn]}>
                    <Smartphone size={16} color={devicesOpen ? colors.navy : colors.textSoft} />
                  </Pressable>
                )}
                {canManage(u) && (
                  // The list is loaded for one status, so stamp it on the row
                  // (the list doesn't send status) — as the website does.
                  <Pressable onPress={() => onEditUser({ ...u, status })} hitSlop={6} accessibilityLabel={`Edit ${name}`} style={styles.iconBtn}>
                    <Pencil size={16} color={colors.textSoft} />
                  </Pressable>
                )}
              </View>
            </View>
            {accessOpen && (
              <AccessControlPanel
                name={name}
                bulkUpload={patch.canBulkUploadCrmLeads ?? !!u.can_bulk_upload_crm_leads}
                bulkProperty={patch.canBulkChangeLeadProperty ?? !!u.can_bulk_change_lead_property}
                busy={togglingId === u.id}
                onToggle={(field, next) => toggleAccess(u, field, next)}
              />
            )}
            {devicesOpen && <DevicesPanel userId={u.id} name={name} />}
            {teamOpen && <TeamPanel name={name} team={team} />}
          </View>
        );
      }}
    />
    <StuckCallsSheet open={stuckOpen} onClose={() => setStuckOpen(false)} />
    <QuickResetSheet open={resetOpen} onClose={() => setResetOpen(false)} canManage={canManage} />
    </>
  );
}

// ---------------- Leads: where the leads come from ----------------
type SourceRow = { name: string; count: number; percent: number };

function LeadSources() {
  const [rows, setRows] = useState<SourceRow[] | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(() => {
    apiListAllLeadRows()
      .then(all => {
        // Website `leads` (AppContext): not Bulk Upload, and a Data Calling lead
        // only once Connected + Qualified or revived.
        const leads = all.filter(l =>
          l.source !== "Bulk Upload" &&
          (!l.sub_source || !!(l as { revived_at?: string | null }).revived_at || isQualifiedCall(normalizeCallResult(l.call_status, l.call_sub_status)))
        );
        const counts: Record<string, number> = {};
        leads.forEach(l => {
          const key = l.source || l.campaign || "Direct / Manual Entry";
          counts[key] = (counts[key] || 0) + 1;
        });
        const total = leads.length || 1;
        setRows(Object.entries(counts)
          .map(([name, count]) => ({ name, count, percent: (count / total) * 100 }))
          .sort((a, b) => b.count - a.count));
      })
      .then(() => setError(""), err => setError(err instanceof Error ? err.message : "Couldn't load leads."));
  }, []);
  useEffect(() => { load(); }, [load]);
  const pg = usePagination(rows ?? []);
  return (
    <ScrollView style={styles.flex} contentContainerStyle={styles.content}>
      <View style={styles.card}>
        <Text style={styles.cardTitle}>Lead Source Breakdown</Text>
        {error ? (
          <LoadError message={error} onRetry={() => { setError(""); setRows(null); load(); }} />
        ) : rows === null ? (
          <ActivityIndicator style={styles.loader} />
        ) : rows.length === 0 ? (
          <Text style={styles.empty}>No leads ingested yet.</Text>
        ) : (
          <>
            {pg.pageRows.map(row => (
              <View key={row.name} style={styles.sourceRow}>
                <View style={styles.sourceHead}>
                  <Text style={styles.sourceName}>{row.name}</Text>
                  <Text style={styles.sourceCount}>{row.count} ({row.percent.toFixed(1)}%)</Text>
                </View>
                <View style={styles.barTrack}><View style={[styles.barFill, { width: `${row.percent}%` }]} /></View>
              </View>
            ))}
            <Pager {...pg.pagerProps} rowLabel="Source" />
          </>
        )}
        <Text style={styles.sourceNote}>
          This breakdown reflects the ingestion source captured on each lead (ad platform, campaign, or manual entry) so you can see
          where the majority of your pipeline originates from at a glance.
        </Text>
      </View>
    </ScrollView>
  );
}

// ---------------- Preference ----------------
function Preference() {
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [done, setDone] = useState("");
  const send = () => {
    if (!text.trim()) return;
    // Sends straight away, like the website (no confirm step).
    (async () => {
      setSending(true);
      try { await apiAnnounceToEveryone(text.trim()); setText(""); setDone("Announcement sent to everyone."); } catch (err) { setDone(err instanceof Error ? err.message : "Could not send the announcement. Please try again."); }
      finally { setSending(false); }
    })();
  };
  // Notification Sounds — mutes the in-app sound on this phone only (the
  // website keeps it per browser). Android push sounds are separate.
  const [soundOn, setSoundOn] = useState(true);
  useEffect(() => { loadNotificationSoundMuted().then(m => setSoundOn(!m)); }, []);
  const toggleSound = (on: boolean) => { setSoundOn(on); setNotificationSoundMuted(!on); };
  return (
    <ScrollView style={styles.flex} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <View style={styles.card}>
        <Text style={styles.cardTitle}>Notifications</Text>
        <View style={styles.prefRow}>
          <View style={styles.prefText}>
            <Text style={styles.prefTitle}>Notification Sounds</Text>
            <Text style={styles.metaSoft}>Play a sound for new leads and reminders on this phone.</Text>
          </View>
          <Switch
            value={soundOn}
            onValueChange={toggleSound}
            accessibilityLabel="Notification Sounds"
            trackColor={{ false: "#CBD5E1", true: colors.navy }}
            thumbColor={colors.white}
          />
        </View>
        <Text style={styles.prefMore}>More preferences will land here as they&apos;re built.</Text>
      </View>
      <View style={styles.card}>
        <Text style={styles.cardTitle}>Announce to Everyone</Text>
        <Text style={styles.metaSoft}>Sends one message to every Admin, Manager, and Member — it shows up live in their notification bell&apos;s Activity tab.</Text>
        <TextInput value={text} onChangeText={setText} placeholder="Write an announcement for the whole team…" placeholderTextColor={colors.textFaint} multiline maxLength={2000} textAlignVertical="top" style={styles.textarea} />
        {!!done && <Text style={styles.metaSoft}>{done}</Text>}
        <Pressable onPress={send} disabled={sending || !text.trim()} style={[styles.primary, !text.trim() && styles.primaryOff, sending && styles.disabled]}>
          <Text style={[styles.primaryText, !text.trim() && styles.primaryTextOff]}>{sending ? "Sending…" : "Announce"}</Text>
        </Pressable>
      </View>
    </ScrollView>
  );
}

// ---------------- About ----------------
function About({ onLogout }: { onLogout: () => void }) {
  const confirmOut = () => Alert.alert("Sign out?", "Are you sure you want to sign out?", [
    { text: "Cancel", style: "cancel" }, { text: "Sign out", style: "destructive", onPress: onLogout }
  ]);
  return (
    <ScrollView style={styles.flex} contentContainerStyle={styles.content}>
      <View style={styles.card}>
        <Text style={styles.cardTitle}>TASKEZY Enterprise Platform</Text>
        <Text style={styles.meta}>Version 1.0.0 (2026.07)</Text>
        <Text style={styles.metaSoft}>Unified CRM, HRMS, and Finance operating system for real estate brokerage teams. Built for Realhubb Ventures.</Text>
        <Pressable onPress={() => Linking.openURL("https://taskezy.in/privacy-policy")} style={styles.linkRow}><Text style={styles.linkRowText}>Privacy Policy</Text><ChevronRight size={16} color={colors.textFaint} /></Pressable>
        <Pressable onPress={() => Linking.openURL("https://taskezy.in/terms")} style={styles.linkRow}><Text style={styles.linkRowText}>Terms of Service</Text><ChevronRight size={16} color={colors.textFaint} /></Pressable>
      </View>
      <Pressable onPress={confirmOut} style={styles.signOut}><Text style={styles.signOutText}>Sign Out</Text></Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.page },
  content: { padding: 16, paddingBottom: 32, gap: 12 },
  tabsWrap: { flexGrow: 0, paddingHorizontal: 16, paddingVertical: 10, backgroundColor: colors.white, borderBottomWidth: 1, borderBottomColor: "#EDEFF3" },
  tabs: { paddingHorizontal: 16, paddingVertical: 10, gap: 8 },
  tab: { height: 36, paddingHorizontal: 14, borderRadius: 18, borderWidth: 1, borderColor: colors.border, justifyContent: "center" },
  tabOn: { backgroundColor: colors.navy, borderColor: colors.navy },
  tabText: { fontSize: 13, fontWeight: "600", color: colors.textMid },
  tabTextOn: { color: colors.white },
  header: { gap: 12, marginBottom: 12 },
  title: { fontSize: 16, fontWeight: "700", color: colors.text },
  btnRow: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  secBtn: { height: 40, paddingHorizontal: 12, borderRadius: 10, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.white, justifyContent: "center" },
  secText: { color: colors.text, fontSize: 13.5, fontWeight: "600" },
  addBtn: { height: 40, paddingHorizontal: 14, borderRadius: 10, backgroundColor: colors.primary, justifyContent: "center" },
  addText: { color: colors.white, fontSize: 13.5, fontWeight: "600" },
  banner: { flexDirection: "row", alignItems: "center", gap: 8, backgroundColor: "#ECFDF5", borderWidth: 1, borderColor: "#D1FAE5", borderRadius: 12, padding: 10 },
  bannerText: { flex: 1, fontSize: 13, fontWeight: "600", color: "#047857" },
  gRow: { flexDirection: "row", gap: 8 },
  gTile: { flex: 1, backgroundColor: colors.white, borderWidth: 1, borderColor: "#EDEFF3", borderRadius: 14, padding: 12, gap: 6 },
  gTileOn: { borderColor: colors.navy, backgroundColor: colors.tint },
  gLabel: { fontSize: 12, color: colors.textSoft },
  gValue: { fontSize: 21, fontWeight: "700" },
  statusRow: { flexDirection: "row", backgroundColor: "#F1F3F6", borderRadius: 11, padding: 3 },
  statusBtn: { flex: 1, height: 36, borderRadius: 9, alignItems: "center", justifyContent: "center" },
  statusOn: { backgroundColor: colors.white, elevation: 1 },
  statusText: { fontSize: 12.5, fontWeight: "600", color: colors.textSoft },
  statusTextOn: { color: colors.navy, fontWeight: "700" },
  search: { height: 44, borderRadius: 12, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.white, flexDirection: "row", alignItems: "center", paddingHorizontal: 12, gap: 8 },
  searchInput: { flex: 1, fontSize: 14, color: colors.text, paddingVertical: 0 },
  link: { fontSize: 13, fontWeight: "600", color: colors.link },
  gap: { height: 10 },
  empty: { textAlign: "center", color: colors.textFaint, fontStyle: "italic", paddingVertical: 32, fontSize: 13 },
  loader: { paddingVertical: 16 },
  pager: { marginTop: 4 },
  userWrap: { backgroundColor: colors.white, borderWidth: 1, borderColor: "#EDEFF3", borderRadius: 16, overflow: "hidden" },
  userWrapOn: { borderColor: colors.tintBorder },
  userCard: { padding: 14, flexDirection: "row", gap: 12, alignItems: "flex-start" },
  avatar: { width: 40, height: 40, borderRadius: 20, backgroundColor: colors.navy, alignItems: "center", justifyContent: "center" },
  avatarText: { color: colors.white, fontSize: 13, fontWeight: "700" },
  dot: { position: "absolute", right: -1, bottom: -1, width: 12, height: 12, borderRadius: 6, borderWidth: 2, borderColor: colors.white },
  userBody: { flex: 1, minWidth: 0, gap: 2 },
  nameRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  userName: { flexShrink: 1, fontSize: 14.5, fontWeight: "700", color: colors.text },
  dept: { height: 20, paddingHorizontal: 8, borderRadius: 10, justifyContent: "center" },
  deptText: { fontSize: 10.5, fontWeight: "700" },
  meta: { fontSize: 12.5, color: "#475569" },
  metaSoft: { fontSize: 12, color: colors.textSoft },
  actions: { flexDirection: "row", gap: 6 },
  iconBtn: { width: 34, height: 34, borderRadius: 9, borderWidth: 1, borderColor: colors.border, alignItems: "center", justifyContent: "center" },
  iconBtnOn: { borderColor: colors.tintBorder, backgroundColor: colors.tint },
  teamBtn: { flexDirection: "row", alignItems: "center", gap: 6, flexShrink: 1 },
  userNameOn: { color: colors.navy },
  teamCount: { fontSize: 10.5, fontWeight: "700", color: colors.textSoft, backgroundColor: "#F1F5F9", borderRadius: 9, paddingHorizontal: 6, paddingVertical: 1 },
  flip: { transform: [{ rotate: "180deg" }] },
  card: { backgroundColor: colors.white, borderWidth: 1, borderColor: "#EDEFF3", borderRadius: 16, padding: 14, gap: 8 },
  cardTitle: { fontSize: 15, fontWeight: "700", color: colors.text },
  sourceRow: { gap: 6 },
  sourceHead: { flexDirection: "row", justifyContent: "space-between", gap: 8 },
  sourceName: { flexShrink: 1, fontSize: 13, fontWeight: "700", color: colors.textMid },
  sourceCount: { fontSize: 12.5, color: colors.textSoft },
  barTrack: { height: 8, borderRadius: 4, backgroundColor: "#F1F5F9", overflow: "hidden" },
  barFill: { height: 8, borderRadius: 4, backgroundColor: colors.navy },
  sourceNote: { fontSize: 11.5, lineHeight: 17, color: colors.textSoft, borderTopWidth: 1, borderTopColor: "#F1F5F9", paddingTop: 10 },
  prefRow: { flexDirection: "row", alignItems: "center", gap: 12, backgroundColor: "#F8FAFC", borderWidth: 1, borderColor: "#EEF2F6", borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10 },
  prefText: { flex: 1, gap: 2 },
  prefTitle: { fontSize: 13.5, fontWeight: "700", color: colors.textMid },
  prefMore: { fontSize: 12, color: colors.textFaint, fontStyle: "italic" },
  textarea: { minHeight: 110, borderWidth: 1, borderColor: colors.border, borderRadius: 12, padding: 12, fontSize: 14, color: colors.text },
  primary: { height: 48, borderRadius: 12, backgroundColor: colors.primary, alignItems: "center", justifyContent: "center" },
  primaryText: { color: colors.white, fontSize: 15, fontWeight: "600" },
  disabled: { opacity: 0.5 },
  // Nothing typed yet: plain grey, not faded navy.
  primaryOff: { backgroundColor: "#E5E7EB" },
  primaryTextOff: { color: "#9CA3AF" },
  linkRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", minHeight: 46, borderTopWidth: 1, borderTopColor: "#F1F5F9" },
  linkRowText: { fontSize: 14, color: colors.text },
  signOut: { height: 50, borderRadius: 12, backgroundColor: "#DC2626", alignItems: "center", justifyContent: "center" },
  signOutText: { color: colors.white, fontSize: 15, fontWeight: "700" }
});
