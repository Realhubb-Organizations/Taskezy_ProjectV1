// Phone version of the website's Leads page (components/crm/LeadDashboard.tsx).
// Same server calls and filters: the 9 tiles and the list both follow the
// date range, search and filters; the server already limits Managers to
// their team and agents to their own leads.
// The list is the website's phone table: Lead Name (stays in view) and, by
// default, Status, Action and Notes; Settings turns the other columns on.
// Filters sit where the website has them — Lead Name 🔍 search, the Status /
// Assigned To / Property column headings, Date sort, and the Admin's
// Campaigns dropdown at the top.
import LoadError from "../components/LoadError";
import React, { useEffect, useMemo, useState } from "react";
import { FlatList, Image, Pressable, RefreshControl, StyleSheet, Text, View } from "react-native";
import { ChevronDown, ClipboardList, Trash2, X } from "lucide-react-native";
import { apiGetDistinctCampaigns, apiGetLeadStats, apiListLeadsPage, apiSearchLeadsByPhones, ApiLeadRow, LeadListFilters, LeadSummaryStats } from "../api";
import { CustomRange, dateRangeLabel, DateRangeKey, canViewCampaigns, displayEmail, displayPhone, isAdmin, isAdminOrManager, serverDateBounds, seesTeam, SessionUser } from "../helpers";
import { seesAllLeads } from "../viewOnlyAccess";
import { fullName, refreshDirectory, useDirectory } from "../directory";
import { canChangeLeadStatus, LeadStatus, STATUS_OPTIONS, STATUS_TO_CODE, statusOf } from "../leadStatus";
import { changeLeadStatus } from "../leadStatusChange";
import { nextCallFor } from "../dataCalling";
import TilesCard, { Tile } from "../components/TilesCard";
import DateRangeBar from "../components/DateRangeBar";
import { SearchMultiSelect } from "../components/SearchSelect";
import PlatformLabel, { platformFromText } from "../components/PlatformLabel";
import { useLeadsBulk } from "../components/LeadsBulkActions";
import Pager from "../components/Pager";
import { useServerPages } from "../components/useServerPages";
import PhoneSearchSheet, { SUPER_ADMIN_EMAIL } from "../components/PhoneSearchSheet";
import WebTable, {
  CellText, ColumnSettingsSheet, DateTimeCell, HeaderSearch, NextCallCell, NoteCell, SettingsButton, SortHeader, StatusPill, WebColumn
} from "../components/WebTable";
import RowActionsMenu from "../components/RowActionsMenu";
import DownloadButton from "../components/DownloadButton";
import LeadExportDialog from "../components/LeadExportDialog";
import { UnassignedButton } from "../components/BulkActionBar";
import { CallGlyph } from "../components/DcLeadCard";
import { useCallFeedback } from "../components/CallFeedbackSheet";
import LeadNoteSheet from "../components/LeadNoteSheet";
import { PropertySheet } from "../components/LeadActionSheets";
import { StatusSheet } from "./LeadDetailScreen";
import { colors, statColor } from "../theme";

const WHATSAPP = require("../../assets/icons/whatsapp.png");
const NOT_SET = "__not_set__";
// Website "Unassigned" pick under Assigned To (Admin only) — sent as the
// UNASSIGNED status code, the same way LeadDashboard's buildAdminServerFilters does.
const UNASSIGNED = "__unassigned__";
// Source column filter (website SOURCE_PLATFORM_OPTIONS → server sourceBucket).
const SOURCE_OPTIONS = [{ value: "META", label: "Meta" }, { value: "GOOGLE", label: "Google" }, { value: "DATA", label: "Data" }];

// Tile → status code, same as the website's per-tile filters.
const TILE_STATUS: Record<string, string | null> = {
  "Total Leads": null, "New Leads": "NEW_LEAD", "RNR": "RNR", "Call Backs": "CALL_BACK", "Follow Ups": "FOLLOWUP",
  "Site Visit Scheduled": "SITE_VISIT_SCHEDULED", "Site Visit Done": "SITE_VISIT_DONE", "Low Budget": "LOW_BUDGET", "Other Requirement": "OTHER_REQUIREMENT"
};

// The website's togglable Leads columns (ADMIN_COLUMNS), in its order, with
// phone widths (website phone colgroup: Status 118, Action 56, Notes 80 —
// so the default table fits the screen; more columns scroll sideways).
// Phones start with Status, Action and Notes only.
type ColKey =
  | "email" | "assignedTo" | "date" | "property" | "reassignedTo" | "source"
  | "status" | "nextCallDate" | "actions" | "adSetName" | "campaign" | "notes" | "propertyMatch";
const COLUMNS: { key: ColKey; label: string; width: number }[] = [
  { key: "email", label: "Email", width: 180 },
  { key: "assignedTo", label: "Assigned To", width: 140 },
  { key: "date", label: "Date", width: 120 },
  { key: "property", label: "Property", width: 130 },
  { key: "reassignedTo", label: "Reassign From", width: 150 },
  { key: "source", label: "Source", width: 120 },
  { key: "status", label: "Status", width: 118 },
  { key: "nextCallDate", label: "Next Call Date", width: 130 },
  { key: "actions", label: "Actions", width: 70 },
  { key: "adSetName", label: "Ad Set Name", width: 120 },
  { key: "campaign", label: "Campaign", width: 160 },
  { key: "notes", label: "Notes", width: 80 },
  { key: "propertyMatch", label: "Property Match", width: 120 }
];
// Default ON (user's choice): Status, Property, Actions.
const DEFAULT_ON: ColKey[] = ["status", "property", "actions"];
const PHONE_DEFAULT_COLUMNS = Object.fromEntries(COLUMNS.map(c => [c.key, DEFAULT_ON.includes(c.key)])) as Record<ColKey, boolean>;
const NAME_WIDTH = 100; // takes the spare room when the columns don't fill the card

export default function LeadsScreen({
  user,
  onOpenLead,
  onOpenAnalytics,
  onAddLead,
  onOpenLeads,
  refreshKey
}: {
  user: SessionUser;
  onOpenLead: (id: string) => void;
  onOpenAnalytics: () => void;
  onAddLead: () => void;
  /** Admin tile tap: the leads behind that tile (website LeadDrillDownPanel) — opens LeadListScreen. */
  onOpenLeads?: (title: string, filters: LeadListFilters, rangeLabel: string) => void;
  refreshKey: number; // bumps after a lead changes elsewhere
}) {
  const { users, properties, ready: directoryReady } = useDirectory();
  // Admin / Manager select mode + bulk actions (Assign, Reshuffle, Delete, Change Property).
  const bulk = useLeadsBulk({ user, users, properties });
  const admin = isAdmin(user);
  // What to show: HR sees the Admin page, without the buttons that change something.
  const seesAll = seesAllLeads(user);
  const teamView = seesTeam(user);
  const isManager = user.roleType === "Manager" && !admin;
  // Campaigns dropdown + Campaign column: only with campaign access (website canSeeCampaigns).
  const canSeeCampaigns = canViewCampaigns(user);
  const superAdmin = user.email === SUPER_ADMIN_EMAIL;

  const [range, setRange] = useState<DateRangeKey>("all");
  const [customRange, setCustomRange] = useState<CustomRange | null>(null);
  const [searchText, setSearchText] = useState("");
  const [search, setSearch] = useState("");
  const [statuses, setStatuses] = useState<string[]>([]);
  const [agents, setAgents] = useState<string[]>([]);
  const [props, setProps] = useState<string[]>([]);
  const [campaigns, setCampaigns] = useState<string[]>([]);
  // Source column filter (website adminSourcePlatformFilter): Meta / Google / Data.
  const [sources, setSources] = useState<("META" | "GOOGLE" | "DATA")[]>([]);
  // Non-admin tile quick filter (website adminMetric): its status is added to the picked ones.
  const [tileStatus, setTileStatus] = useState<string | null>(null);
  const [sortDir, setSortDir] = useState<"asc" | "desc" | undefined>(undefined);
  const [campaignOptions, setCampaignOptions] = useState<string[]>([]);
  // Bumped after a status / note / property change from a row.
  const [rowVersion, setRowVersion] = useState(0);

  // Same 350 ms pause as the website before searching.
  useEffect(() => {
    const t = setTimeout(() => setSearch(searchText.trim()), 350);
    return () => clearTimeout(t);
  }, [searchText]);

  const filters = useMemo<LeadListFilters>(() => {
    const statusCodes = [...new Set([...(tileStatus ? [tileStatus] : []), ...statuses, ...(agents.includes(UNASSIGNED) ? ["UNASSIGNED"] : [])])];
    const agentIds = agents.filter(a => a !== UNASSIGNED);
    return {
      ...serverDateBounds(range, customRange),
      status: statusCodes.length ? statusCodes : undefined,
      assignedAgentId: agentIds.length ? agentIds : undefined,
      propertyId: props.filter(p => p !== NOT_SET).length ? props.filter(p => p !== NOT_SET) : undefined,
      noProperty: props.includes(NOT_SET) || undefined,
      campaign: campaigns.length ? campaigns : undefined,
      sourceBucket: sources.length ? sources : undefined,
      search: search || undefined,
      sortDir,
      // Data Calling leads stay on the Data Calling page until qualified (website).
      excludeBulkUpload: true
    };
  }, [range, customRange, tileStatus, statuses, agents, props, campaigns, sources, search, sortDir]);

  // ---- tiles ----
  const [stats, setStats] = useState<LeadSummaryStats | null>(null);
  const [statsLoading, setStatsLoading] = useState(true);
  useEffect(() => {
    let cancelled = false;
    setStatsLoading(true);
    apiGetLeadStats({ ...filters, sortDir: undefined })
      .then(r => { if (!cancelled) setStats(r); })
      .catch(() => {})
      .finally(() => { if (!cancelled) setStatsLoading(false); });
    return () => { cancelled = true; };
  }, [filters, refreshKey, bulk.version, rowVersion]);

  // ---- list ----
  // One page at a time with the website's TablePagination; the app starts at 5 rows (user's choice), Rows per page picks more.
  // Super Admin's phone-number search is a real filter on this same list,
  // exclusive with the other filters while on (website adminPhoneFilter).
  const [phoneSearchOpen, setPhoneSearchOpen] = useState(false);
  // Managers' Download (website LeadDashboard): reason popup → CSV → share sheet.
  const [exportOpen, setExportOpen] = useState(false);
  const [phoneFilter, setPhoneFilter] = useState<string[] | null>(null);
  const [phoneNotFound, setPhoneNotFound] = useState<string[]>([]);
  const [showNotFound, setShowNotFound] = useState(false);
  const fetchPage = (p: number, size: number) => phoneFilter
    ? apiSearchLeadsByPhones(phoneFilter, p, size).then(r => { setPhoneNotFound(r.notFound); return { rows: r.matched, totalCount: r.totalCount }; })
    : apiListLeadsPage(p, size, filters);
  const list = useServerPages<ApiLeadRow>(fetchPage, { filters, phoneFilter }, [refreshKey, bulk.version, rowVersion], undefined, "Could not load leads.");
  const leadTotal = list.totalCount;
  const clearPhoneFilter = () => { setPhoneFilter(null); setPhoneNotFound([]); setShowNotFound(false); };
  const { rows, loading, refreshing, error } = list;

  useEffect(() => {
    if (!canSeeCampaigns) return;
    apiGetDistinctCampaigns().then(setCampaignOptions).catch(() => {});
  }, [canSeeCampaigns]);

  // ---- row actions: Call / WhatsApp (+ after-call form), status, note, property ----
  const [message, setMessage] = useState("");
  useEffect(() => {
    if (!message) return;
    const t = setTimeout(() => setMessage(""), 4000);
    return () => clearTimeout(t);
  }, [message]);
  const changed = (msg: string) => { setMessage(msg); setRowVersion(v => v + 1); };
  const calls = useCallFeedback(user, { onMessage: setMessage, onDone: () => setRowVersion(v => v + 1) });
  const [statusLead, setStatusLead] = useState<ApiLeadRow | null>(null);
  // Kept as its own object so the note sheet isn't reset while it's open.
  const [noteLead, setNoteLead] = useState<{ id: string; name: string; notes?: string } | null>(null);
  const [propertyLead, setPropertyLead] = useState<ApiLeadRow | null>(null);
  const saveStatus = async (next: LeadStatus, seen: ApiLeadRow) => {
    if (!statusLead) return;
    await changeLeadStatus(seen, next);
    changed(`Status updated to: ${next}`);
  };
  // Property cell: the Super Admin and any manager (website canAssignProperty).
  const canAssignProperty = superAdmin || isManager;

  // ---- columns (website Filter panel → Settings) ----
  const canSeeSource = teamView;
  const [visible, setVisible] = useState<Record<ColKey, boolean>>(PHONE_DEFAULT_COLUMNS);
  const [settingsOpen, setSettingsOpen] = useState(false);
  // Ad Set Name: Admin and HR. Campaign: campaign access only. Source: Admin, Manager and HR.
  const allowed = (k: ColKey) => (seesAll || k !== "adSetName") && (canSeeCampaigns || k !== "campaign") && (k !== "source" || canSeeSource);
  const pickable = COLUMNS.filter(c => allowed(c.key));
  const allOn = COLUMNS.every(c => visible[c.key]);
  const toggleAll = () => setVisible(Object.fromEntries(COLUMNS.map(c => [c.key, !allOn])) as Record<ColKey, boolean>);

  const s = stats;
  const totalTile: Tile = { label: "Total Leads", value: s?.totalLeads ?? 0, color: statColor.black };
  const tiles: Tile[] = [
    { label: "New Leads", value: s?.newLeads ?? 0, color: statColor.blue },
    { label: "RNR", value: s?.rnr ?? 0, color: statColor.red },
    { label: "Call Backs", value: s?.callBacks ?? 0, color: statColor.orange },
    { label: "Follow Ups", value: s?.followUps ?? 0, color: statColor.blue },
    { label: "Site Visit Scheduled", value: s?.siteVisitScheduled ?? 0, color: statColor.red },
    { label: "Site Visit Done", value: s?.siteVisitDone ?? 0, color: statColor.green },
    { label: "Low Budget", value: s?.lowBudget ?? 0, color: "#B45309" },
    { label: "Other Requirement", value: s?.otherRequirement ?? 0, color: "#334155" }
  ];

  // Website tile tap. Admin and HR: the tile's leads open in their own list (the
  // website's drill-down panel) and the page's filters stay as they are.
  // Others: the tile's status is added to the picked statuses (tap again or
  // Total to drop it).
  const openTile = (label: string) => {
    const code = TILE_STATUS[label];
    if (seesAll && onOpenLeads) {
      const base: LeadListFilters = { ...filters, sortDir: undefined };
      // The page's own Status filter leaves this status out — the tile reads 0, so the list is empty too.
      const drill = !code ? base
        : base.status && !base.status.includes(code) ? { ...base, status: ["__NONE__"] }
        : { ...base, status: [code] };
      onOpenLeads(label, drill, dateRangeLabel(range, customRange));
      return;
    }
    setTileStatus(prev => (code && prev !== code ? code : null));
  };

  // Assigned To options: Admin and HR — the sales team; Manager — themselves and their reports.
  const agentOptions = useMemo(() => {
    const sales = users.filter(u => u.department === "SALES" && u.status !== "INACTIVE");
    const pool = seesAll ? sales : sales.filter(u => u.id === user.id || u.manager_id === user.id);
    const people = pool.map(u => ({ value: u.id, label: fullName(u) })).sort((a, b) => a.label.localeCompare(b.label));
    // Unassigned leads are outside a manager's scope, so only Admin and HR get that option.
    return seesAll ? [{ value: UNASSIGNED, label: "Unassigned" }, ...people] : people;
  }, [users, seesAll, user.id]);
  // "Unassigned" can't be combined with agents (an unassigned lead has no
  // agent), so the latest pick wins — same as the website.
  const onAgentsChange = (next: string[]) => {
    const pickedUnassigned = next.includes(UNASSIGNED) && !agents.includes(UNASSIGNED);
    setAgents(pickedUnassigned ? [UNASSIGNED] : next.filter(n => n !== UNASSIGNED || next.length === 1));
  };
  const statusOptions = STATUS_OPTIONS.map(st => ({ value: STATUS_TO_CODE[st], label: st }));
  const propertyOptions = [{ value: NOT_SET, label: "Not set" }, ...properties.map(p => ({ value: p.id, label: p.name }))];

  // Filters stay on when their column is hidden — these chips show and clear them.
  const applied: { key: string; label: string; clear: () => void }[] = [];
  if (tileStatus) applied.push({ key: "t", label: `Showing: ${Object.keys(TILE_STATUS).find(k => TILE_STATUS[k] === tileStatus)}`, clear: () => setTileStatus(null) });
  if (statuses.length) applied.push({ key: "s", label: `Status: ${statuses.length === 1 ? STATUS_OPTIONS.find(st => STATUS_TO_CODE[st] === statuses[0]) : statuses.length + " selected"}`, clear: () => setStatuses([]) });
  if (agents.length) applied.push({ key: "a", label: `Assigned To: ${agents.length === 1 ? agentOptions.find(o => o.value === agents[0])?.label ?? "1" : agents.length + " selected"}`, clear: () => setAgents([]) });
  if (props.length) applied.push({ key: "p", label: `Property: ${props.length} selected`, clear: () => setProps([]) });
  if (sources.length) applied.push({ key: "src", label: `Source: ${sources.map(b => SOURCE_OPTIONS.find(o => o.value === b)?.label).join(", ")}`, clear: () => setSources([]) });
  if (sortDir) applied.push({ key: "d", label: sortDir === "desc" ? "Newest first" : "Oldest first", clear: () => setSortDir(undefined) });

  // ---------- table ----------
  const header = (key: ColKey): React.ReactNode => {
    switch (key) {
      case "status":
        return <SearchMultiSelect variant="header" label="Status" options={statusOptions} selected={statuses} onChange={setStatuses} />;
      case "assignedTo":
        return teamView
          ? <SearchMultiSelect variant="header" label="Assigned To" options={agentOptions} selected={agents} onChange={onAgentsChange} />
          : "Assigned To";
      case "property":
        return <SearchMultiSelect variant="header" label="Property" options={propertyOptions} selected={props} onChange={setProps} />;
      case "date":
        return <SortHeader dir={sortDir} onChange={setSortDir} />;
      case "source":
        return <SearchMultiSelect variant="header" label="Source" options={SOURCE_OPTIONS} selected={sources} onChange={v => setSources(v as ("META" | "GOOGLE" | "DATA")[])} logos />;
      case "actions":
        return "Action"; // the website's phone heading
      default:
        return COLUMNS.find(c => c.key === key)!.label;
    }
  };

  const cell = (key: ColKey, l: ApiLeadRow): React.ReactNode => {
    switch (key) {
      case "email": return <CellText>{l.email ? displayEmail(l.email, user) : "—"}</CellText>;
      case "assignedTo": return <CellText>{l.assigned_agent_name || "Unassigned"}</CellText>;
      case "date": return <DateTimeCell iso={l.created_at} />;
      case "property": {
        const name = l.property_name || "Not set";
        return (
          <View style={styles.propCell}>
            {canAssignProperty ? (
              <Pressable onPress={() => setPropertyLead(l)} hitSlop={4} style={styles.inlinePick}>
                <Text style={styles.inlinePickText} numberOfLines={2}>{name}</Text>
                <ChevronDown size={12} color={colors.textSoft} />
              </Pressable>
            ) : <CellText>{name}</CellText>}
            <View style={[styles.tag, l.property_name ? styles.tagOn : null]}>
              <Text style={[styles.tagText, l.property_name ? styles.tagOnText : null]}>{l.property_name ? "Assigned" : "Unassigned"}</Text>
            </View>
          </View>
        );
      }
      case "reassignedTo":
        return l.previous_agent_name ? (
          <View>
            <CellText>{l.assigned_agent_name || "Unassigned"}</CellText>
            <Text style={styles.from} numberOfLines={1}>from {l.previous_agent_name}</Text>
          </View>
        ) : <CellText faint>—</CellText>;
      // Website Source column: <PlatformLabel text={l.source || "—"} iconOnly /> — just the logo.
      case "source": return platformFromText(l.source) ? <PlatformLabel text={l.source || ""} iconOnly size={16} /> : <CellText>{l.source || "—"}</CellText>;
      case "status": {
        const editable = canChangeLeadStatus(l, user, users);
        return <StatusPill text={statusOf(l.status_code)} editable={editable} onPress={() => setStatusLead(l)} />;
      }
      case "nextCallDate": return <NextCallCell next={nextCallFor(l.task_due_at ?? undefined)} />;
      case "actions":
        return (
          <RowActionsMenu
            label="Lead actions"
            actions={[
              { label: "WhatsApp", icon: <Image source={WHATSAPP} style={styles.menuIcon} resizeMode="contain" />, onPress: () => calls.startWhatsApp(l) },
              { label: "Call", icon: <CallGlyph size={15} color="#475569" />, onPress: () => calls.startCall(l) },
              ...(admin ? [{ label: "Delete", icon: <Trash2 size={16} color={colors.error} />, danger: true, onPress: () => bulk.deleteOne(l) }] : [])
            ]}
          />
        );
      case "adSetName": return <CellText faint>—</CellText>;
      case "campaign": return <CellText>{l.campaign || "—"}</CellText>;
      case "notes": {
        const editable = canChangeLeadStatus(l, user, users);
        return <NoteCell note={l.notes} editable={editable} onPress={() => setNoteLead({ id: l.id, name: l.name, notes: l.notes ?? undefined })} />;
      }
      case "propertyMatch": return <CellText faint>—</CellText>;
    }
  };

  const columns: WebColumn<ApiLeadRow>[] = [
    {
      key: "name",
      width: NAME_WIDTH,
      header: (
        <HeaderSearch
          label="Lead Name"
          value={searchText}
          onChange={setSearchText}
          placeholder="Search name or phone..."
          extra={superAdmin ? (
            <Pressable onPress={() => setPhoneSearchOpen(true)} hitSlop={8} accessibilityLabel="Search multiple phone numbers at once">
              <ClipboardList size={14} color={colors.textFaint} />
            </Pressable>
          ) : undefined}
        />
      ),
      render: l => (
        <View>
          {/* The name opens the lead — never the dialer. */}
          <Pressable onPress={() => (bulk.selecting ? bulk.toggle(l) : onOpenLead(l.id))} hitSlop={4}>
            <Text style={styles.name} numberOfLines={2}>{l.name}</Text>
          </Pressable>
          <Text style={styles.phone} numberOfLines={1}>{displayPhone(l.phone, user)}</Text>
          {/* MissedCountBadge: Admins, Managers and HR */}
          {teamView && !!l.missed_task_count && <Text style={styles.missed}>Missed ×{l.missed_task_count}</Text>}
        </View>
      )
    },
    ...COLUMNS.filter(c => visible[c.key] && allowed(c.key)).map(c => ({
      key: c.key,
      width: c.width,
      header: header(c.key),
      render: (l: ApiLeadRow) => cell(c.key, l)
    }))
  ];

  const top = (
    <View style={styles.header}>
      {teamView && (
        <View style={styles.topRow}>
          <View style={styles.segment}>
            <View style={[styles.segBtn, styles.segOn]}><Text style={[styles.segText, styles.segTextOn]}>Leads</Text></View>
            <Pressable onPress={onOpenAnalytics} style={styles.segBtn}><Text style={styles.segText}>Leads Analytics</Text></Pressable>
          </View>
          {isAdminOrManager(user) && <Pressable onPress={onAddLead} style={styles.addBtn}><Text style={styles.addText}>+ Add Lead</Text></Pressable>}
        </View>
      )}
      {/* Website: the Campaigns quick filter next to Upload Leads — campaign access only. */}
      {canSeeCampaigns && (
        <View style={styles.rightRow}>
          <SearchMultiSelect variant="toolbar" label="Campaigns" placeholder="Campaigns" options={campaignOptions} selected={campaigns} onChange={setCampaigns} logos />
        </View>
      )}

      {!!message && <Text style={styles.message}>{message}</Text>}

      <TilesCard
        total={totalTile}
        tiles={tiles}
        loading={statsLoading && !refreshing}
        range={range}
        customRange={customRange}
        onPresetChange={v => { setRange(v); setCustomRange(null); }}
        onCustomApply={r => { setCustomRange(r); setRange("custom"); }}
        onOpenTile={openTile}
        onOpenAnalytics={teamView ? onOpenAnalytics : undefined}
      />

      {superAdmin && phoneFilter && (
        <View style={styles.phoneBanner}>
          <Text style={styles.phoneBannerText}>
            Phone number search: {list.totalCount} matched{phoneNotFound.length > 0 ? `, ${phoneNotFound.length} not found` : ""}
          </Text>
          <View style={styles.phoneBannerActions}>
            {phoneNotFound.length > 0 && (
              <Pressable onPress={() => setShowNotFound(v => !v)} hitSlop={6}>
                <Text style={styles.phoneBannerLink}>{showNotFound ? "Hide not found" : "View not found"}</Text>
              </Pressable>
            )}
            <Pressable onPress={clearPhoneFilter} hitSlop={6} style={styles.phoneClear}>
              <X size={13} color={colors.navy} />
              <Text style={styles.phoneBannerLink}>Clear</Text>
            </Pressable>
          </View>
        </View>
      )}
      {superAdmin && phoneFilter && showNotFound && phoneNotFound.length > 0 && (
        <Text style={styles.notFound} selectable>{phoneNotFound.join(", ")}</Text>
      )}

      {/* Website toolbar: date range + Settings (columns), right-aligned. */}
      <View style={styles.toolbar}>
        {bulk.selectButton}
        {/* Admin and HR quick filter — same as picking "Unassigned" under Assigned To. */}
        {seesAll && <UnassignedButton on={agents.includes(UNASSIGNED)} onPress={() => setAgents(a => (a.includes(UNASSIGNED) ? [] : [UNASSIGNED]))} />}
        {isManager && !phoneFilter && (
          <DownloadButton onDownload={async () => setExportOpen(true)} disabled={leadTotal === 0} />
        )}
        <DateRangeBar
          variant="button"
          range={range}
          customRange={customRange}
          onPresetChange={v => { setRange(v); setCustomRange(null); }}
          onCustomApply={r => { setCustomRange(r); setRange("custom"); }}
        />
        <SettingsButton onPress={() => setSettingsOpen(true)} />
      </View>

      {applied.length > 0 && (
        <View style={styles.appliedChips}>
          {applied.map(a => (
            <Pressable key={a.key} onPress={a.clear} style={styles.appliedChip}>
              <Text style={styles.appliedText} numberOfLines={1}>{a.label}</Text>
              <X size={12} color={colors.navy} />
            </Pressable>
          ))}
        </View>
      )}
    </View>
  );

  const table = (
    <WebTable
      columns={columns}
      rows={rows}
      rowKey={l => l.id}
      stickyFirst
      columnLines
      loading={loading && !refreshing && rows.length === 0 && !error}
      onRowPress={l => onOpenLead(l.id)}
      onRowLongPress={bulk.canSelect ? l => bulk.onLongPress(l)?.() : undefined}
      selection={bulk.canSelect ? {
        active: bulk.selecting,
        isSelected: bulk.isSelected,
        onToggle: bulk.toggle,
        allSelected: bulk.allOn(rows),
        onToggleAll: () => bulk.toggleAll(rows)
      } : undefined}
      empty={error ? <LoadError message={error} onRetry={list.reload} /> : <Text style={styles.empty}>No leads match the current filters.</Text>}
      footer={<Pager {...list.pagerProps} layout="table" rowLabel="Lead" countSuffix={dateRangeLabel(range, customRange)} />}
    />
  );

  return (
    <>
      <FlatList
        ref={list.listRef}
        style={styles.list}
        contentContainerStyle={styles.content}
        data={[] as ApiLeadRow[]}
        renderItem={() => null}
        ListHeaderComponent={<><View onLayout={list.onHeaderLayout}>{top}</View>{table}</>}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { refreshDirectory(); list.refresh(); }} />}
        keyboardShouldPersistTaps="handled"
      />
      {bulk.ui(rows)}
      {superAdmin && (
        <PhoneSearchSheet
          open={phoneSearchOpen}
          onClose={() => setPhoneSearchOpen(false)}
          onSearch={tokens => { setShowNotFound(false); setPhoneFilter(tokens); setPhoneSearchOpen(false); }}
        />
      )}
      {isManager && (
        <LeadExportDialog open={exportOpen} count={leadTotal} filters={filters} onClose={() => setExportOpen(false)} />
      )}
      <ColumnSettingsSheet
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        columns={pickable}
        visible={visible}
        onToggle={k => setVisible(v => ({ ...v, [k]: !v[k as ColKey] }))}
        onToggleAll={toggleAll}
      />
      {statusLead && <StatusSheet open lead={statusLead} isAdmin={admin} onClose={() => setStatusLead(null)} onSave={saveStatus} />}
      <LeadNoteSheet lead={noteLead} onClose={() => setNoteLead(null)} onSaved={changed} />
      {propertyLead && (
        <PropertySheet
          open
          lead={propertyLead}
          isDataCalling={false}
          current={propertyLead.property_name}
          options={directoryReady ? properties.map(p => ({ id: p.id, name: p.name })) : null}
          onClose={() => setPropertyLead(null)}
          onSaved={changed}
        />
      )}
    </>
  );
}

const styles = StyleSheet.create({
  list: { flex: 1, backgroundColor: colors.page },
  content: { padding: 16, paddingBottom: 32 },
  header: { gap: 14, marginBottom: 12 },
  topRow: { flexDirection: "row", alignItems: "center", gap: 10 },
  rightRow: { flexDirection: "row", justifyContent: "flex-end" },
  segment: { flex: 1, flexDirection: "row", backgroundColor: "#F1F3F6", borderRadius: 11, padding: 3 },
  segBtn: { flex: 1, height: 38, borderRadius: 9, alignItems: "center", justifyContent: "center" },
  segOn: { backgroundColor: colors.white, elevation: 1 },
  segText: { fontSize: 13, fontWeight: "600", color: colors.textSoft },
  segTextOn: { color: colors.navy, fontWeight: "700" },
  addBtn: { height: 44, paddingHorizontal: 14, borderRadius: 11, backgroundColor: colors.primary, alignItems: "center", justifyContent: "center" },
  addText: { color: colors.white, fontSize: 13.5, fontWeight: "600" },
  message: { fontSize: 13, fontWeight: "600", color: colors.navy, backgroundColor: colors.tint, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 9 },
  toolbar: { flexDirection: "row", alignItems: "center", justifyContent: "flex-end", gap: 10, flexWrap: "wrap" },
  phoneBanner: { backgroundColor: colors.activeCard, borderWidth: 1, borderColor: "#DBEAFE", borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, gap: 6 },
  phoneBannerText: { fontSize: 12.5, fontWeight: "700", color: "#1E3A8A" },
  phoneBannerActions: { flexDirection: "row", alignItems: "center", gap: 16, justifyContent: "flex-end" },
  phoneBannerLink: { fontSize: 12.5, fontWeight: "700", color: colors.navy },
  phoneClear: { flexDirection: "row", alignItems: "center", gap: 3 },
  notFound: { backgroundColor: colors.amberBg, borderWidth: 1, borderColor: colors.amberBorder, borderRadius: 12, padding: 10, fontSize: 11.5, color: colors.amberText, fontFamily: "monospace" },
  appliedChips: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  appliedChip: { height: 30, paddingHorizontal: 10, borderRadius: 15, backgroundColor: colors.tint, flexDirection: "row", alignItems: "center", gap: 6, maxWidth: 220 },
  appliedText: { fontSize: 12.5, fontWeight: "600", color: colors.navy, flexShrink: 1 },
  // Lead Name cell — website phone: bold name (2 lines), phone in grey monospace.
  name: { fontSize: 13.5, fontWeight: "700", color: colors.text, lineHeight: 18 },
  phone: { fontSize: 12, color: colors.textSoft, fontFamily: "monospace", marginTop: 2 },
  missed: { fontSize: 10.5, fontWeight: "600", color: "#DC2626", marginTop: 2 },
  propCell: { gap: 5, alignItems: "flex-start" },
  inlinePick: { flexDirection: "row", alignItems: "center", gap: 3 },
  inlinePickText: { fontSize: 13.5, color: "#334155", flexShrink: 1 },
  tag: { borderWidth: 1, borderColor: colors.border, backgroundColor: "#F8FAFC", borderRadius: 8, paddingHorizontal: 6, paddingVertical: 1 },
  tagOn: { borderColor: "#A7F3D0", backgroundColor: "#ECFDF5" },
  tagText: { fontSize: 10.5, fontWeight: "600", color: colors.textSoft },
  tagOnText: { color: "#047857" },
  from: { fontSize: 11.5, color: colors.textFaint, marginTop: 1 },
  menuIcon: { width: 16, height: 16 },
  empty: { textAlign: "center", color: colors.textFaint, fontStyle: "italic", fontSize: 13 }
});
