// Phone version of the website's Data Calling page
// (app/(app)/dashboard/crm/data-calling/page.tsx, "Data Calling" tab, phone layout).
// Same numbers and rules, asked from the same server endpoints as the website
// (nothing downloads the whole list):
//   - the list is every Data Calling lead the server lets this person see
//     (Managers: their team, agents: their own), a page at a time
//   - 8 numbers under one Date Range (reports/data-calling/summary); call
//     results count on the day the call status was set, Calls Made from the
//     Call button's records
//   - tapping a number lists the leads behind it (lib/dataCallingFilters.ts)
//   - the list follows the Date Range, the toolbar's own date filter
//     ("All Time"), the Lead Name search and the column-heading filters
//   - Admin / Manager see the Analytics tab; phone numbers are masked for
//     everyone but Admin (who also gets a copy icon, like the website)
// The list is the website's phone table: Lead Name, Status, Action, Notes;
// Settings turns the other columns on.
import LoadError from "../components/LoadError";
import React, { useEffect, useMemo, useState } from "react";
import { Alert, FlatList, Image, Pressable, RefreshControl, StyleSheet, Text, View } from "react-native";
import { Building2, ChevronDown, Trash2, X } from "lucide-react-native";
import { apiListAllProperties, apiListLeadsPage, ApiPropertyRow, LeadListFilters } from "../api";
import {
  apiDeleteDataCallingLead, apiGetDataCallingFilterOptions, apiGetDataCallingSummary, apiListLeadIds,
  DataCallingFilterOptions, DataCallingSummary
} from "../apiDataCalling";
import {
  anySubStatusOf, callResultLabel, canEditCallStatus, DcLead, toDcLead, ncLabel, nextCallFor, orderCallResults, subStatusOptionsFor,
  useDcSharedRange
} from "../dataCalling";
import { DATA_CALLING_CARDS, dataCallingCardFilters, dataCallingTableFilters, DataCallingCard } from "../dataCallingFilters";
import { useCallFeedback } from "../components/CallFeedbackSheet";
import { CustomRange, dateRangeLabel, DateRangeKey, displayEmail, displayPhone, isAdmin, serverDateBounds, seesTeam, SessionUser } from "../helpers";
import { seesAllLeads } from "../viewOnlyAccess";
import { fullName, useDirectory } from "../directory";
import TilesCard, { Tile } from "../components/TilesCard";
import DateRangeBar from "../components/DateRangeBar";
import { SearchMultiSelect } from "../components/SearchSelect";
import { CallGlyph } from "../components/DcLeadCard";
import DcLeadList, { DcListPage } from "../components/DcLeadList";
import Pager, { DEFAULT_PAGE_SIZE } from "../components/Pager";
import { useServerPages } from "../components/useServerPages";
import UpdateCallStatusSheet from "../components/UpdateCallStatusSheet";
import LeadNoteSheet from "../components/LeadNoteSheet";
import { PropertySheet } from "../components/LeadActionSheets";
import { useDcBulk } from "../components/DcBulkActions";
import { UnassignedButton } from "../components/BulkActionBar";
import { UploadLeadsButton } from "../components/BulkUploadSheet";
import WebTable, {
  CellText, ColumnSettingsSheet, CopyIcon, DateTimeCell, HeaderSearch, NextCallCell, NoteCell, SettingsButton, SortHeader, StatusPill, WebColumn
} from "../components/WebTable";
import RowActionsMenu from "../components/RowActionsMenu";
import PlatformLabel from "../components/PlatformLabel";
import { colors } from "../theme";

const WHATSAPP = require("../../assets/icons/whatsapp.png");
const PROPERTY_NOT_SET = "Not set";

// Tile order and colours — the website's 8 Data Calling cards.
const TILE_COLORS: Record<string, string> = {
  "Total Leads Assigned": "#0F172A", "Calls Made": "#0F172A", "Qualified Leads": "#E11D48", "Call Back": "#2563EB",
  "RNR": "#F59E0B", "Not Reachable": "#EA580C", "Unqualified": "#EF4444", "Not Qualified": "#EF4444"
};
// Each tile's number in the server's summary (reports/data-calling/summary).
const TILE_VALUES: [DataCallingCard, keyof DataCallingSummary][] = [
  ["Calls Made", "callsMade"], ["Qualified Leads", "qualifiedLeads"], ["Call Back", "callBack"], ["RNR", "rnr"],
  ["Not Reachable", "notReachable"], ["Unqualified", "unqualified"], ["Not Qualified", "notQualified"]
];
const isCard = (label: string): label is DataCallingCard => (DATA_CALLING_CARDS as readonly string[]).includes(label);
// A lead for the card lists (DcLeadList).
const toListRow = (l: DcLead) => ({ id: l.id, name: l.name, phone: l.phone, result: callResultLabel(l), agent: l.assignedAgent });

// The website's togglable Data Calling columns (DATA_CALLING_COLUMNS) in its
// default column order, with phone widths. Lead Name and Status are always
// shown; on phones Action sits right after Status and only Action + Notes
// start on.
type ColKey =
  | "email" | "qualificationStatus" | "assignedTo" | "date" | "notes" | "nextCallDate" | "property" | "dataCallSource"
  | "uploadedBy" | "usageCount" | "qualifiedLeads" | "unqualifiedLeads" | "cpl" | "qualifiedPercent" | "actions";
const COLUMNS: { key: ColKey; label: string; width: number }[] = [
  { key: "email", label: "Email", width: 190 },
  { key: "qualificationStatus", label: "Sub-status", width: 130 },
  { key: "assignedTo", label: "Assigned To", width: 140 },
  { key: "date", label: "Date", width: 120 },
  { key: "notes", label: "Notes", width: 80 },
  { key: "nextCallDate", label: "Next Call Date", width: 130 },
  { key: "property", label: "Property", width: 130 },
  { key: "dataCallSource", label: "Data Call Source", width: 150 },
  { key: "uploadedBy", label: "Uploaded By", width: 130 },
  { key: "usageCount", label: "Usage Count", width: 110 },
  { key: "qualifiedLeads", label: "Qualified Leads", width: 120 },
  { key: "unqualifiedLeads", label: "Unqualified Leads", width: 130 },
  { key: "cpl", label: "CPL", width: 90 },
  { key: "qualifiedPercent", label: "Qualified %age", width: 120 },
  { key: "actions", label: "Actions", width: 70 }
];
// The website's Settings list order (DATA_CALLING_COLUMNS declaration order).
const SETTINGS_ORDER: ColKey[] = [
  "email", "nextCallDate", "property", "date", "qualifiedLeads", "dataCallSource", "unqualifiedLeads",
  "cpl", "assignedTo", "usageCount", "notes", "qualifiedPercent", "actions", "qualificationStatus", "uploadedBy"
];
// Website phone colgroup: Status 118, Action 56, Notes 80; the name takes the rest.
const NAME_WIDTH = 100;
const STATUS_WIDTH = 118;

export default function DataCallingScreen({ user, onOpenLead, onOpenAnalytics, refreshKey = 0 }: {
  user: SessionUser;
  onOpenLead?: (id: string) => void;
  /** Admin / Manager only — switches to the Analytics tab (DataCallingAnalyticsScreen). */
  onOpenAnalytics?: () => void;
  /** Bump after a lead changes elsewhere (e.g. the lead details screen). */
  refreshKey?: number;
}) {
  const { users } = useDirectory();
  const admin = isAdmin(user);
  const seesAll = seesAllLeads(user); // Admin and HR: what to show, never what to change
  const canViewAnalytics = seesTeam(user);
  const isTeamManager = user.roleType === "Manager" && user.role !== "ADMIN";
  const isMember = user.roleType === "Member";

  // ---------- numbers ----------
  const [range, setRange] = useState<DateRangeKey>("all"); // metric cards open on All Time
  const [customRange, setCustomRange] = useState<CustomRange | null>(null);
  // Same days as the website's presetBounds.
  const cardBounds = useMemo(() => serverDateBounds(range, customRange), [range, customRange]);
  const summaryKey = `${cardBounds.dateFrom ?? ""}|${cardBounds.dateTo ?? ""}`;
  // Bump to ask the cards and the filter choices again (a save, pull to refresh).
  const [cardsVersion, setCardsVersion] = useState(0);

  // The cards, counted on the server. Asked again on a live update / save,
  // keeping the last numbers on screen until the new ones arrive (website).
  const [summary, setSummary] = useState<{ key: string; data: DataCallingSummary | null } | null>(null);
  useEffect(() => {
    let cancelled = false;
    apiGetDataCallingSummary(cardBounds)
      .then(data => { if (!cancelled) setSummary({ key: summaryKey, data }); })
      // A failed refresh keeps the numbers already shown for this range.
      .catch(() => { if (!cancelled) setSummary(prev => (prev?.key === summaryKey && prev.data ? prev : { key: summaryKey, data: null })); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- summaryKey covers cardBounds
  }, [summaryKey, refreshKey, cardsVersion]);
  const cardsLoading = summary?.key !== summaryKey;
  const cardValues: Partial<DataCallingSummary> = (!cardsLoading && summary?.data) || {};

  const tile = (label: string, value: number): Tile => ({ label, value, color: TILE_COLORS[label] });
  const totalTile = tile("Total Leads Assigned", cardValues.totalAssigned ?? 0);
  const tiles: Tile[] = TILE_VALUES.map(([label, key]) => tile(label, cardValues[key] ?? 0));
  const [openCategory, setOpenCategory] = useState<DataCallingCard | null>(null);

  // ---------- filters ----------
  const [searchText, setSearchText] = useState("");
  const [search, setSearch] = useState("");
  // Same 350 ms pause as the website before searching.
  useEffect(() => {
    const t = setTimeout(() => setSearch(searchText.trim()), 350);
    return () => clearTimeout(t);
  }, [searchText]);
  const [statusFilters, setStatusFilters] = useState<string[]>([]);
  const [subStatusFilters, setSubStatusFilters] = useState<string[]>([]);
  const [assignedFilters, setAssignedFilters] = useState<string[]>([]);
  const [propertyFilters, setPropertyFilters] = useState<string[]>([]);
  const [sourceFilters, setSourceFilters] = useState<string[]>([]);
  const [sortDir, setSortDir] = useState<"asc" | "desc" | undefined>(undefined);
  // Admin toolbar "Unassigned" quick filter: leads still on the UNASSIGNED status.
  const [unassignedOnly, setUnassignedOnly] = useState(false);
  // The toolbar's own date filter (website appliedCustomRange, "All Time" when empty) — the list only
  // here, and the same date the Analytics tab uses, so switching tabs keeps it.
  const [{ range: listRange, custom: listCustom }, setListShared] = useDcSharedRange();
  // "This Month" runs 1st → today, like the website's calendar quick range (and the Analytics tab).
  const calendar = useMemo(() => {
    const b = serverDateBounds(listRange, listCustom, new Date(), { monthEndsToday: true });
    return b.dateFrom && b.dateTo ? { start: b.dateFrom, end: b.dateTo } : null;
  }, [listRange, listCustom]);

  // The column filters' choices: every value among this person's Data Calling
  // leads (the server's). Beta's own sorting, as before.
  const [options, setOptions] = useState<DataCallingFilterOptions | null>(null);
  useEffect(() => {
    let cancelled = false;
    apiGetDataCallingFilterOptions({ dataCallingOnly: true })
      .then(o => { if (!cancelled) setOptions(o); })
      .catch(() => { /* keep the last choices */ });
    return () => { cancelled = true; };
  }, [refreshKey, cardsVersion]);
  const statusOptions = useMemo(() => [...(options?.callResults ?? [])].sort(), [options]);
  const subStatusOptions = useMemo(() => [...(options?.qualifications ?? [])].sort(), [options]);
  // Managers: only themselves and their direct reports (the team roster).
  const assignedOptions = useMemo(() => {
    if (isTeamManager) {
      const team = users.filter(u => u.manager_id === user.id && u.status !== "INACTIVE").map(fullName);
      return Array.from(new Set([user.name, ...team])).sort();
    }
    return [...(options?.agents ?? [])].sort();
  }, [options, isTeamManager, users, user.id, user.name]);
  const propertyOptions = useMemo(() => {
    const all = options?.properties ?? [];
    const names = all.filter(p => p !== PROPERTY_NOT_SET).sort();
    return all.includes(PROPERTY_NOT_SET) ? [PROPERTY_NOT_SET, ...names] : names;
  }, [options]);
  const sourceOptions = useMemo(() => [...(options?.subSources ?? [])].sort(), [options]);

  // ---------- the list: a page at a time from the server ----------
  // The website's table filters (lib/dataCallingFilters.ts): the days in both the Date Range card and the calendar.
  const tableFilters = useMemo<LeadListFilters>(() => ({
    ...dataCallingTableFilters({
      search, callResults: statusFilters, qualifications: subStatusFilters, agents: assignedFilters,
      subSources: sourceFilters, properties: propertyFilters, cardRange: cardBounds, calendar
    }),
    status: unassignedOnly ? ["UNASSIGNED"] : undefined
  }), [search, statusFilters, subStatusFilters, assignedFilters, sourceFilters, propertyFilters, cardBounds, calendar, unassignedOnly]);
  const listFilters = useMemo(() => ({ ...tableFilters, sortDir }), [tableFilters, sortDir]);
  // Website TablePagination; the app starts at 5 rows (user's choice). Filters/search go back to page 1.
  const list = useServerPages<DcLead>(
    (p, size) => apiListLeadsPage(p, size, listFilters, true).then(r => ({ rows: r.rows.map(toDcLead), totalCount: r.totalCount })),
    listFilters,
    refreshKey,
    DEFAULT_PAGE_SIZE,
    "Could not load leads."
  );
  const rows = list.error ? [] : list.rows;
  // A save / delete: the cards, the filter choices and this page again.
  const reloadAll = () => { setCardsVersion(v => v + 1); list.reload(); };

  // Small message line at the top (the website's toasts).
  const [message, setMessage] = useState("");
  useEffect(() => {
    if (!message) return;
    const t = setTimeout(() => setMessage(""), 4000);
    return () => clearTimeout(t);
  }, [message]);
  const savedAndReload = (msg: string) => { setMessage(msg); reloadAll(); };
  // Call / WhatsApp + the app-wide after-call form; reload once it's saved.
  const calls = useCallFeedback(user, { onMessage: setMessage, onDone: reloadAll });

  // Admin select mode + bulk actions (Set Property, Delete, Delete All).
  // Delete All: every lead in the table's filters and search, ids asked fresh (website openDeleteAll).
  const bulk = useDcBulk({
    user, users, totalCount: list.totalCount, pageLeads: rows, onDone: savedAndReload,
    fetchAllIds: () => apiListLeadIds(tableFilters)
  });

  // ---------- card lists ----------
  const drillBase = useMemo(() => (openCategory ? dataCallingCardFilters(openCategory, cardBounds) : null), [openCategory, cardBounds]);
  const drillKey = JSON.stringify(drillBase);
  // The Call Result filter's choices: the results among the card's leads.
  const [drillResultLabels, setDrillResultLabels] = useState<string[] | null>(null);
  useEffect(() => {
    if (!drillBase) { setDrillResultLabels(null); return; }
    let cancelled = false;
    apiGetDataCallingFilterOptions(drillBase)
      .then(o => { if (!cancelled) setDrillResultLabels(orderCallResults(o.resultLabels)); })
      .catch(() => { /* keep the last choices */ });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- drillKey covers drillBase
  }, [drillKey, refreshKey, cardsVersion]);
  const fetchDrillPage = (p: number, size: number, q: string, results: string[]): Promise<DcListPage> =>
    apiListLeadsPage(p, size, { ...drillBase, searchIn: "nameAgent", search: q || undefined, dcResultLabel: results }, true)
      .then(r => ({ rows: r.rows.map(l => toListRow(toDcLead(l))), totalCount: r.totalCount }));

  // Filters stay on when their column is hidden — these chips show and clear them.
  const filterGroups: [string, string[], (v: string[]) => void][] = [
    ["Status", statusFilters, setStatusFilters], ["Sub-status", subStatusFilters, setSubStatusFilters],
    ["Assigned To", assignedFilters, setAssignedFilters], ["Property", propertyFilters, setPropertyFilters],
    ["Data Call Source", sourceFilters, setSourceFilters]
  ];
  const applied = filterGroups.filter(([, v]) => v.length > 0);

  // ---------- columns (website Filter panel → Settings) ----------
  // Columns a role never gets (website hiddenColumnsForRole).
  const hiddenForRole: ColKey[] = seesAll ? [] : [
    "cpl", "usageCount", "qualifiedLeads", "unqualifiedLeads", "uploadedBy", "qualifiedPercent",
    ...(isMember ? (["dataCallSource"] as ColKey[]) : [])
  ];
  const [visible, setVisible] = useState<Record<ColKey, boolean>>(
    // Default ON (user's choice): Property and Actions.
    () => Object.fromEntries(COLUMNS.map(c => [c.key, c.key === "property" || c.key === "actions"])) as Record<ColKey, boolean>
  );
  const [settingsOpen, setSettingsOpen] = useState(false);
  const pickable = SETTINGS_ORDER.filter(k => !hiddenForRole.includes(k)).map(k => COLUMNS.find(c => c.key === k)!);
  const toggleAll = () => {
    const allOn = pickable.every(c => visible[c.key]);
    setVisible(v => ({ ...v, ...Object.fromEntries(pickable.map(c => [c.key, !allOn])) }));
  };

  // ---------- row actions ----------
  const [statusLead, setStatusLead] = useState<DcLead | null>(null);
  const [noteLead, setNoteLead] = useState<DcLead | null>(null);
  const [propertyLead, setPropertyLead] = useState<DcLead | null>(null);
  // null = not loaded yet (the picker shows a spinner until then).
  const [dcProperties, setDcProperties] = useState<ApiPropertyRow[] | null>(null);
  const [dcPropertiesFailed, setDcPropertiesFailed] = useState(false);
  const loadDcProperties = () => {
    setDcPropertiesFailed(false);
    apiListAllProperties("DATA_CALLING").then(p => setDcProperties([...p].sort((a, b) => a.name.localeCompare(b.name)))).catch(() => setDcPropertiesFailed(true));
  };

  const openProperty = (l: DcLead) => {
    setPropertyLead(l);
    if (!dcProperties) loadDcProperties();
  };

  const leadFor = (l: DcLead) => l.row ?? { id: l.id, name: l.name, phone: l.phone };
  const call = (l: DcLead) => calls.startCall(leadFor(l));
  const whatsApp = (l: DcLead) => calls.startWhatsApp(leadFor(l));

  const confirmDelete = (l: DcLead) => {
    Alert.alert(
      "Delete Lead",
      `Permanently delete "${l.name}"? This cannot be undone.\n\nQualified leads that are already in Leads are only removed from Data Calling — they stay in Leads.`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete",
          style: "destructive",
          onPress: async () => {
            try {
              const res = await apiDeleteDataCallingLead(l.id);
              setMessage(res.removedFromDataCalling ? `Removed from Data Calling: ${l.name}. It's still in Leads.` : `Deleted lead: ${l.name}.`);
              reloadAll();
            } catch (err) {
              Alert.alert("Delete Lead", err instanceof Error ? err.message : "Could not delete the lead(s). Please try again.");
            }
          }
        }
      ]
    );
  };

  // ---------- drill-down ----------
  if (openCategory) {
    return (
      <>
        <DcLeadList
          title={openCategory}
          backLabel="Data Calling"
          fetchPage={fetchDrillPage}
          listKey={drillKey}
          resultOptions={drillResultLabels}
          refreshKey={refreshKey}
          user={user}
          onRefresh={() => setCardsVersion(v => v + 1)}
          onBack={() => setOpenCategory(null)}
          onOpenLead={onOpenLead}
        />
      </>
    );
  }

  // ---------- table ----------
  const actionsCell = (l: DcLead) => {
    return (
      <RowActionsMenu
        label="Lead actions"
        actions={[
          { label: "WhatsApp", icon: <Image source={WHATSAPP} style={styles.menuIcon} resizeMode="contain" />, onPress: () => whatsApp(l) },
          { label: "Call", icon: <CallGlyph size={15} color="#475569" />, onPress: () => call(l) },
          // App extra the old card had: property (Admin). No Reassign: each
          // salesperson works their own copy of a Data Calling lead (074).
          ...(admin && !!l.row ? [{ label: "Change Property", icon: <Building2 size={16} color="#475569" />, onPress: () => openProperty(l) }] : []),
          ...(admin ? [{ label: "Delete", icon: <Trash2 size={16} color={colors.error} />, danger: true, onPress: () => confirmDelete(l) }] : [])
        ]}
      />
    );
  };

  const header = (key: ColKey): React.ReactNode => {
    switch (key) {
      case "qualificationStatus": return <SearchMultiSelect variant="header" label="Sub-status" options={subStatusOptions} selected={subStatusFilters} onChange={setSubStatusFilters} />;
      case "assignedTo": return <SearchMultiSelect variant="header" label="Assigned To" options={assignedOptions} selected={assignedFilters} onChange={setAssignedFilters} />;
      case "property": return <SearchMultiSelect variant="header" label="Property" options={propertyOptions} selected={propertyFilters} onChange={setPropertyFilters} />;
      // Data Call Source can be filtered by Admin and HR only.
      case "dataCallSource": return seesAll
        ? <SearchMultiSelect variant="header" label="Data Call Source" options={sourceOptions} selected={sourceFilters} onChange={setSourceFilters} />
        : "Data Call Source";
      case "date": return <SortHeader dir={sortDir} onChange={setSortDir} />;
      case "actions": return "Action";
      default: return COLUMNS.find(c => c.key === key)!.label;
    }
  };

  const cell = (key: ColKey, l: DcLead): React.ReactNode => {
    const canEdit = canEditCallStatus(l, user, users);
    switch (key) {
      case "email":
        return l.email ? (
          <View style={styles.inline}>
            <CellText>{displayEmail(l.email, user)}</CellText>
            {seesAll && <CopyIcon value={l.email} label="Copy email" />}
          </View>
        ) : <CellText faint>—</CellText>;
      case "qualificationStatus": {
        const sub = anySubStatusOf(l);
        const tone = sub === "Qualified" ? "#059669" : sub === "Unqualified" ? "#EF4444" : undefined;
        const text = <Text style={[styles.cellText, tone ? { color: tone } : null, !sub && styles.faint]} numberOfLines={2}>{sub || (canEdit && subStatusOptionsFor(l.callStatus).length > 0 ? "Select" : "—")}</Text>;
        return subStatusOptionsFor(l.callStatus).length > 0 && canEdit
          ? <Pressable onPress={() => setStatusLead(l)} hitSlop={4} style={styles.inline}>{text}<ChevronDown size={12} color={colors.textSoft} /></Pressable>
          : text;
      }
      case "assignedTo":
        return <CellText>{l.assignedAgent || "—"}</CellText>;
      case "date": return <DateTimeCell iso={l.createdAt} />;
      case "notes": return <NoteCell note={l.notes} editable={canEdit} onPress={() => setNoteLead(l)} />;
      case "nextCallDate": return <NextCallCell next={nextCallFor(l.taskDueAt)} />;
      case "property": return <CellText>{l.property || "—"}</CellText>;
      // Managers see only that it's an uploaded-data lead, not the batch name.
      case "dataCallSource": return seesAll ? <CellText>{l.subSource || l.source || "—"}</CellText> : <PlatformLabel text="Data" iconOnly size={16} />; // website <ExcelIcon />
      case "uploadedBy": return <CellText>{l.uploadedByName || "—"}</CellText>;
      case "usageCount": return <CellText>{l.row?.log_count ?? l.row?.logs?.length ?? 0}</CellText>;
      case "qualifiedLeads": case "unqualifiedLeads": case "cpl": case "qualifiedPercent": return <CellText faint>—</CellText>;
      case "actions": return actionsCell(l);
    }
  };

  const shown = (k: ColKey) => visible[k] && !hiddenForRole.includes(k);
  const columns: WebColumn<DcLead>[] = [
    {
      key: "name",
      width: NAME_WIDTH,
      header: <HeaderSearch label="Lead Name" value={searchText} onChange={setSearchText} placeholder="Filter lead..." />,
      render: l => (
        <View>
          {/* The name opens the lead — never the dialer. */}
          <Pressable onPress={() => onOpenLead?.(l.id)} hitSlop={4}>
            <Text style={styles.name} numberOfLines={2}>{l.name}</Text>
          </Pressable>
          {!!l.phone && (
            <View style={styles.inline}>
              <Text style={styles.phone} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75}>{displayPhone(l.phone, user)}</Text>
              {/* Copy only (Admin and HR see the full number) — calling is the Call action. */}
              {seesAll && <CopyIcon value={l.phone} label="Copy phone number" />}
            </View>
          )}
          {/* MissedCountBadge: Admins, Managers and HR */}
          {canViewAnalytics && !!l.missedTaskCount && <Text style={styles.missed}>Missed ×{l.missedTaskCount}</Text>}
        </View>
      )
    },
    {
      key: "status",
      width: STATUS_WIDTH,
      header: <SearchMultiSelect variant="header" label="Status" options={statusOptions} selected={statusFilters} onChange={setStatusFilters} />,
      render: l => {
        const nc = ncLabel(l);
        const editable = canEditCallStatus(l, user, users);
        return (
          <View style={styles.statusCell}>
            {/* Website phone layout: "Not called" when editable, "Not called yet" when locked. */}
            <StatusPill text={l.callStatus || (editable ? "Not called" : "Not called yet")} editable={editable} onPress={() => setStatusLead(l)} />
            {/* RNR: calls the current agent has made to this lead (NC = Not Connected). */}
            {!!nc && <View style={styles.nc}><Text style={styles.ncText}>{nc}</Text></View>}
          </View>
        );
      }
    },
    // Phones: Action right after Status.
    ...(shown("actions") ? [{ key: "actions", width: 70, header: "Action", render: (l: DcLead) => actionsCell(l) }] : []),
    ...COLUMNS.filter(c => c.key !== "actions" && shown(c.key)).map(c => ({
      key: c.key,
      width: c.width,
      header: header(c.key),
      render: (l: DcLead) => cell(c.key, l)
    }))
  ];

  const top = (
    <View style={styles.header} onLayout={list.onHeaderLayout}>
      {canViewAnalytics && (
        <View style={styles.topRow}>
          <View style={[styles.segment, styles.flex1]}>
            <View style={[styles.segBtn, styles.segOn]}><Text style={[styles.segText, styles.segTextOn]}>Data Calling</Text></View>
            <Pressable onPress={onOpenAnalytics} style={styles.segBtn}><Text style={styles.segText}>Analytics</Text></Pressable>
          </View>
          <UploadLeadsButton user={user} onUploaded={savedAndReload} />
        </View>
      )}

      {!!message && <Text style={styles.message}>{message}</Text>}

      <TilesCard
        total={totalTile}
        tiles={tiles}
        loading={cardsLoading}
        range={range}
        customRange={customRange}
        onPresetChange={v => { setRange(v); setCustomRange(null); }}
        onCustomApply={r => { setCustomRange(r); setRange("custom"); }}
        onOpenTile={label => { if (isCard(label)) setOpenCategory(label); }}
      />

      {/* Website toolbar: the list's own date filter + Settings (columns), right-aligned. */}
      <View style={styles.toolbar}>
        {bulk.selectButton}
        {seesAll && <UnassignedButton on={unassignedOnly} onPress={() => setUnassignedOnly(v => !v)} />}
        <DateRangeBar
          variant="button"
          range={listRange}
          customRange={listCustom}
          onPresetChange={v => setListShared({ range: v, custom: null })}
          onCustomApply={r => setListShared({ range: "custom", custom: r })}
        />
        <SettingsButton onPress={() => setSettingsOpen(true)} />
      </View>

      {(applied.length > 0 || !!sortDir || unassignedOnly) && (
        <View style={styles.appliedChips}>
          {unassignedOnly && (
            <Pressable onPress={() => setUnassignedOnly(false)} style={styles.appliedChip}>
              <Text style={styles.appliedText}>Assigned To: Unassigned</Text>
              <X size={12} color={colors.navy} />
            </Pressable>
          )}
          {applied.map(([label, v, set]) => (
            <Pressable key={label} onPress={() => set([])} style={styles.appliedChip}>
              <Text style={styles.appliedText} numberOfLines={1}>{label}: {v.length === 1 ? v[0] : `${v.length} selected`}</Text>
              <X size={12} color={colors.navy} />
            </Pressable>
          ))}
          {!!sortDir && (
            <Pressable onPress={() => setSortDir(undefined)} style={styles.appliedChip}>
              <Text style={styles.appliedText}>{sortDir === "desc" ? "Newest first" : "Oldest first"}</Text>
              <X size={12} color={colors.navy} />
            </Pressable>
          )}
        </View>
      )}
    </View>
  );

  const table = (
    <WebTable
      columns={columns}
      rows={rows}
      rowKey={l => l.id}
      columnLines
      loading={list.loading && !list.refreshing && rows.length === 0 && !list.error}
      onRowPress={l => onOpenLead?.(l.id)}
      onRowLongPress={bulk.canSelect ? l => bulk.onLongPress(l)?.() : undefined}
      selection={bulk.canSelect ? {
        active: bulk.selecting,
        isSelected: bulk.isSelected,
        onToggle: bulk.toggle,
        allSelected: bulk.allOnPage,
        onToggleAll: bulk.toggleAllOnPage
      } : undefined}
      empty={list.error ? <LoadError message={list.error} onRetry={reloadAll} /> : <Text style={styles.empty}>No leads found matching filter.</Text>}
      footer={
        <Pager
          {...list.pagerProps}
          layout="table"
          rowLabel="Lead"
          countSuffix={dateRangeLabel(range, customRange)}
        />
      }
    />
  );

  return (
    <>
      <FlatList
        ref={list.listRef}
        style={styles.list}
        contentContainerStyle={styles.content}
        data={[] as DcLead[]}
        renderItem={() => null}
        ListHeaderComponent={<>{top}{table}</>}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={list.refreshing} onRefresh={() => { setCardsVersion(v => v + 1); list.refresh(); }} />}
      />
      {bulk.ui}

      <ColumnSettingsSheet
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        columns={pickable}
        visible={visible}
        onToggle={k => setVisible(v => ({ ...v, [k]: !v[k as ColKey] }))}
        onToggleAll={toggleAll}
      />
      <UpdateCallStatusSheet lead={statusLead} users={users} onClose={() => setStatusLead(null)} onSaved={savedAndReload} />
      <LeadNoteSheet lead={noteLead} onClose={() => setNoteLead(null)} onSaved={savedAndReload} />
      {propertyLead?.row && (
        <PropertySheet
          open
          lead={propertyLead.row}
          isDataCalling
          current={propertyLead.property ?? null}
          options={dcProperties?.map(p => ({ id: p.id, name: p.name })) ?? null}
          loadFailed={dcPropertiesFailed}
          onRetry={loadDcProperties}
          onClose={() => setPropertyLead(null)}
          onSaved={savedAndReload}
        />
      )}
    </>
  );
}

const styles = StyleSheet.create({
  list: { flex: 1, backgroundColor: colors.page },
  content: { padding: 16, paddingBottom: 32 },
  header: { gap: 14, marginBottom: 12 },
  segment: { flexDirection: "row", backgroundColor: "#F1F3F6", borderRadius: 11, padding: 3 },
  topRow: { flexDirection: "row", alignItems: "center", gap: 10 },
  flex1: { flex: 1 },
  segBtn: { flex: 1, height: 38, borderRadius: 9, alignItems: "center", justifyContent: "center" },
  segOn: { backgroundColor: colors.white, elevation: 1 },
  segText: { fontSize: 13, fontWeight: "600", color: colors.textSoft },
  segTextOn: { color: colors.navy, fontWeight: "700" },
  message: { fontSize: 13, fontWeight: "600", color: colors.navy, backgroundColor: colors.tint, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 9 },
  toolbar: { flexDirection: "row", alignItems: "center", justifyContent: "flex-end", gap: 10, flexWrap: "wrap" },
  appliedChips: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  appliedChip: { height: 30, paddingHorizontal: 10, borderRadius: 15, backgroundColor: colors.tint, flexDirection: "row", alignItems: "center", gap: 6, maxWidth: 220 },
  appliedText: { fontSize: 12.5, fontWeight: "600", color: colors.navy, flexShrink: 1 },
  // Lead Name cell — website phone: bold name (2 lines), phone in grey monospace.
  name: { fontSize: 13.5, fontWeight: "700", color: colors.text, lineHeight: 18 },
  phone: { fontSize: 12, color: colors.textSoft, fontFamily: "monospace", flexShrink: 1 },
  inline: { flexDirection: "row", alignItems: "center", gap: 5, marginTop: 2 },
  missed: { fontSize: 10.5, fontWeight: "600", color: "#DC2626", marginTop: 2 },
  statusCell: { gap: 5, alignItems: "flex-start" },
  nc: { borderWidth: 1, borderColor: "#FDE68A", backgroundColor: "#FFFBEB", borderRadius: 9, paddingHorizontal: 6 },
  ncText: { fontSize: 10.5, fontWeight: "600", color: "#B45309" },
  cellText: { fontSize: 13.5, color: "#334155", flexShrink: 1 },
  faint: { color: colors.textFaint },
  menuIcon: { width: 16, height: 16 },
  empty: { textAlign: "center", color: colors.textFaint, fontStyle: "italic", fontSize: 13 }
});
