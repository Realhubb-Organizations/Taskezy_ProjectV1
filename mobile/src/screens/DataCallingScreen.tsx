// Phone version of the website's Data Calling page
// (app/(app)/dashboard/crm/data-calling/page.tsx, "Data Calling" tab, phone layout).
// Same numbers and rules:
//   - the list is every Data Calling lead the server lets this person see
//     (Managers: their team, agents: their own)
//   - 8 numbers under one Date Range; call results count on the day the
//     call status was set, Calls Made from the Call button's records
//   - tapping a number lists the leads behind it
//   - the list follows the Date Range, the toolbar's own date filter
//     ("All Time"), the Lead Name search and the column-heading filters
//   - Admin / Manager see the Analytics tab; phone numbers are masked for
//     everyone but Admin (who also gets a copy icon, like the website)
// The list is the website's phone table: Lead Name, Status, Action, Notes;
// Settings turns the other columns on.
import LoadError from "../components/LoadError";
import React, { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { Alert, FlatList, Image, Pressable, RefreshControl, StyleSheet, Text, View } from "react-native";
import { Building2, ChevronDown, Trash2, UserRoundCog, X } from "lucide-react-native";
import { apiListAllProperties, ApiPropertyRow } from "../api";
import { apiDeleteDataCallingLead, apiGetDataCallingCallDays, apiListDataCallingLeads } from "../apiDataCalling";
import {
  anySubStatusOf, CallDay, calledLeads, canEditCallStatus, canReassignThisLead, countLeadDays, dateInRange, DcLead,
  isCallNotQualified, isLeadAssignableUser, isQualifiedCall, isUnqualifiedCall, toDcLead, callResultAt, ncLabel, nextCallFor, subStatusOptionsFor,
  useDcSharedRange
} from "../dataCalling";
import { useCallFeedback } from "../components/CallFeedbackSheet";
import { CustomRange, dateRangeLabel, DateRangeKey, displayEmail, displayPhone, isAdmin, isAdminOrManager, SessionUser } from "../helpers";
import { fullName, useDirectory } from "../directory";
import TilesCard, { Tile } from "../components/TilesCard";
import DateRangeBar from "../components/DateRangeBar";
import { SearchMultiSelect } from "../components/SearchSelect";
import { CallGlyph } from "../components/DcLeadCard";
import DcLeadList from "../components/DcLeadList";
import Pager, { DEFAULT_PAGE_SIZE, usePagination } from "../components/Pager";
import UpdateCallStatusSheet from "../components/UpdateCallStatusSheet";
import LeadNoteSheet from "../components/LeadNoteSheet";
import { PropertySheet, ReassignSheet } from "../components/LeadActionSheets";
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
const NONE = "—";
const PROPERTY_NOT_SET = "Not set";

// Tile order and colours — the website's 8 Data Calling cards.
const TILE_COLORS: Record<string, string> = {
  "Total Leads Assigned": "#0F172A", "Calls Made": "#0F172A", "Qualified Leads": "#E11D48", "Call Back": "#2563EB",
  "RNR": "#F59E0B", "Not Reachable": "#EA580C", "Unqualified": "#EF4444", "Not Qualified": "#EF4444"
};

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
  const canViewAnalytics = isAdminOrManager(user);
  const isTeamManager = user.roleType === "Manager" && user.role !== "ADMIN";
  const isMember = user.roleType === "Member";

  // ---------- data ----------
  const [leads, setLeads] = useState<DcLead[]>([]);
  const [callDays, setCallDays] = useState<CallDay[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const requestId = useRef(0);

  // force: a save / pull-to-refresh always downloads again; opening the page
  // (or a live update, which already dropped the kept list) may reuse the
  // list another screen just downloaded.
  const load = useCallback(async (force = true) => {
    const id = ++requestId.current;
    setError("");
    try {
      const [rows, days] = await Promise.all([apiListDataCallingLeads({ force }), apiGetDataCallingCallDays().catch(() => null)]);
      if (id !== requestId.current) return;
      setLeads(rows.map(toDcLead));
      if (days) setCallDays(days);
    } catch (err) {
      if (id === requestId.current) setError(err instanceof Error ? err.message : "Could not load leads.");
    } finally {
      if (id === requestId.current) { setLoading(false); setRefreshing(false); }
    }
  }, []);
  useEffect(() => { load(false); }, [load, refreshKey]);

  // Small message line at the top (the website's toasts).
  const [message, setMessage] = useState("");
  useEffect(() => {
    if (!message) return;
    const t = setTimeout(() => setMessage(""), 4000);
    return () => clearTimeout(t);
  }, [message]);
  const savedAndReload = (msg: string) => { setMessage(msg); load(); };
  // Call / WhatsApp + the app-wide after-call form; reload once it's saved.
  const calls = useCallFeedback(user, { onMessage: setMessage, onDone: () => load() });

  // ---------- numbers ----------
  const [range, setRange] = useState<DateRangeKey>("all"); // metric cards open on All Time
  const [customRange, setCustomRange] = useState<CustomRange | null>(null);
  const now = new Date();
  const leadInRange = (l: DcLead) => dateInRange(l.createdAt, range, now, customRange);
  const resultInRange = (l: DcLead) => dateInRange(callResultAt(l), range, now, customRange);

  const leadById = useMemo(() => new Map(leads.map(l => [l.id, l])), [leads]);
  const summaryCalls = useMemo(
    () => callDays.filter(([leadId, , day]) => leadById.has(leadId) && dateInRange(`${day}T12:00:00`, range, new Date(), customRange)),
    [callDays, leadById, range, customRange]
  );

  const categoryLeads = useMemo(() => {
    const all: Record<string, DcLead[]> = {
      "Total Leads Assigned": leads.filter(l => !!l.assignedAgent),
      "Qualified Leads": leads.filter(isQualifiedCall),
      "Call Back": leads.filter(l => l.callStatus === "Call Back"),
      "RNR": leads.filter(l => l.callStatus === "RNR"),
      "Not Reachable": leads.filter(l => l.callStatus === "Not Reachable"),
      "Unqualified": leads.filter(isUnqualifiedCall),
      "Not Qualified": leads.filter(isCallNotQualified)
    };
    const out: Record<string, DcLead[]> = {};
    Object.entries(all).forEach(([key, list]) => { out[key] = list.filter(key === "Total Leads Assigned" ? leadInRange : resultInRange); });
    out["Calls Made"] = calledLeads(summaryCalls, leads);
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [leads, range, customRange, summaryCalls]);

  const tile = (label: string, value: number): Tile => ({ label, value, color: TILE_COLORS[label] });
  const totalTile = tile("Total Leads Assigned", categoryLeads["Total Leads Assigned"].length);
  const tiles: Tile[] = [
    tile("Calls Made", countLeadDays(summaryCalls)),
    ...["Qualified Leads", "Call Back", "RNR", "Not Reachable", "Unqualified", "Not Qualified"].map(k => tile(k, categoryLeads[k].length))
  ];
  const [openCategory, setOpenCategory] = useState<string | null>(null);

  // ---------- filters ----------
  const [searchText, setSearchText] = useState("");
  const [statusFilters, setStatusFilters] = useState<string[]>([]);
  const [subStatusFilters, setSubStatusFilters] = useState<string[]>([]);
  const [assignedFilters, setAssignedFilters] = useState<string[]>([]);
  const [propertyFilters, setPropertyFilters] = useState<string[]>([]);
  const [sourceFilters, setSourceFilters] = useState<string[]>([]);
  const [sortDir, setSortDir] = useState<"asc" | "desc" | undefined>(undefined);
  // Admin toolbar "Unassigned" quick filter: status UNASSIGNED or no agent (same rule as DcBulkActions).
  const [unassignedOnly, setUnassignedOnly] = useState(false);
  const isUnassigned = (l: DcLead) => l.isUnassignedInSystem || !l.assignedAgent || l.assignedAgent === "Not Assigned";
  // The toolbar's own date filter (website appliedCustomRange, "All Time" when empty) — the list only
  // here, and the same date the Analytics tab uses, so switching tabs keeps it.
  const [{ range: listRange, custom: listCustom }, setListShared] = useDcSharedRange();

  const qualificationStatusOf = (l: DcLead) => anySubStatusOf(l) ?? NONE;
  const propertyOf = (l: DcLead) => l.property || PROPERTY_NOT_SET;
  const sourceOf = (l: DcLead) => l.subSource || l.source || "";

  const statusOptions = useMemo(() => Array.from(new Set(leads.map(l => l.callStatus || NONE))).sort(), [leads]);
  const subStatusOptions = useMemo(() => Array.from(new Set(leads.map(qualificationStatusOf))).sort(), [leads]);
  // Managers: only themselves and their direct reports (the team roster).
  const assignedOptions = useMemo(() => {
    if (isTeamManager) {
      const team = users.filter(u => u.manager_id === user.id && u.status !== "INACTIVE").map(fullName);
      return Array.from(new Set([user.name, ...team])).sort();
    }
    return Array.from(new Set(leads.map(l => l.assignedAgent).filter((n): n is string => !!n))).sort();
  }, [leads, isTeamManager, users, user.id, user.name]);
  // A manager can also hand a lead to any other manager.
  const reassignOptions = useMemo(() => {
    if (!isTeamManager) return assignedOptions;
    const others = users.filter(u => u.id !== user.id && u.role_type === "MANAGER" && isLeadAssignableUser(u)).map(fullName);
    return Array.from(new Set([...assignedOptions, ...others])).sort();
  }, [assignedOptions, isTeamManager, users, user.id]);
  const propertyOptions = useMemo(() => {
    const names = Array.from(new Set(leads.map(l => l.property).filter((n): n is string => !!n))).sort();
    return leads.some(l => !l.property) ? [PROPERTY_NOT_SET, ...names] : names;
  }, [leads]);
  const sourceOptions = useMemo(() => Array.from(new Set(leads.map(sourceOf).filter(Boolean))).sort(), [leads]);

  // Typing stays smooth on thousands of leads: the list catches up a moment
  // after the keystroke (same results).
  const deferredSearch = useDeferredValue(searchText);
  const filtered = useMemo(() => {
    const q = deferredSearch.trim().toLowerCase();
    const list = leads.filter(l =>
      (!q || l.name.toLowerCase().includes(q)) &&
      (statusFilters.length === 0 || statusFilters.includes(l.callStatus || NONE)) &&
      (assignedFilters.length === 0 || assignedFilters.includes(l.assignedAgent ?? "")) &&
      (!unassignedOnly || isUnassigned(l)) &&
      (sourceFilters.length === 0 || sourceFilters.includes(sourceOf(l))) &&
      (propertyFilters.length === 0 || propertyFilters.includes(propertyOf(l))) &&
      (subStatusFilters.length === 0 || subStatusFilters.includes(qualificationStatusOf(l))) &&
      (listRange === "all" || dateInRange(l.createdAt, listRange, now, listCustom)) &&
      leadInRange(l)
    );
    if (!sortDir) return list;
    const t = (l: DcLead) => { const v = l.createdAt ? new Date(l.createdAt).getTime() : NaN; return isNaN(v) ? null : v; };
    return [...list].sort((a, b) => {
      const ta = t(a), tb = t(b);
      if (ta === null || tb === null) return ta === tb ? 0 : ta === null ? 1 : -1;
      return sortDir === "asc" ? ta - tb : tb - ta;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [leads, deferredSearch, statusFilters, assignedFilters, unassignedOnly, sourceFilters, propertyFilters, subStatusFilters, range, customRange, listRange, listCustom, sortDir]);

  // Website TablePagination; the app starts at 5 rows (user's choice). Filters/search go back to page 1.
  const pg = usePagination(filtered, DEFAULT_PAGE_SIZE, [searchText, statusFilters, assignedFilters, unassignedOnly, sourceFilters, propertyFilters, subStatusFilters, range, customRange, listRange, listCustom, sortDir]);
  const listRef = useRef<FlatList<DcLead>>(null);
  const headerH = useRef(0);
  const toRows = () => listRef.current?.scrollToOffset({ offset: headerH.current, animated: false });
  // Admin select mode + bulk actions (Assign, Reshuffle, Set Property, Delete, Delete All).
  const bulk = useDcBulk({ user, users, shown: filtered, pageLeads: pg.pageRows, onDone: savedAndReload });

  // Filters stay on when their column is hidden — these chips show and clear them.
  const filterGroups: [string, string[], (v: string[]) => void][] = [
    ["Status", statusFilters, setStatusFilters], ["Sub-status", subStatusFilters, setSubStatusFilters],
    ["Assigned To", assignedFilters, setAssignedFilters], ["Property", propertyFilters, setPropertyFilters],
    ["Data Call Source", sourceFilters, setSourceFilters]
  ];
  const applied = filterGroups.filter(([, v]) => v.length > 0);

  // ---------- columns (website Filter panel → Settings) ----------
  // Columns a role never gets (website hiddenColumnsForRole).
  const hiddenForRole: ColKey[] = admin ? [] : [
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
  const [reassignLead, setReassignLead] = useState<DcLead | null>(null);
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
              setLeads(prev => prev.filter(x => x.id !== l.id));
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
          leads={categoryLeads[openCategory] ?? []}
          user={user}
          loading={loading}
          refreshing={refreshing}
          onRefresh={() => { setRefreshing(true); load(); }}
          onBack={() => setOpenCategory(null)}
          onOpenLead={onOpenLead}
        />
      </>
    );
  }

  // ---------- table ----------
  const actionsCell = (l: DcLead) => {
    const canReassign = canReassignThisLead(l, user, users) && !!l.row;
    return (
      <RowActionsMenu
        label="Lead actions"
        actions={[
          { label: "WhatsApp", icon: <Image source={WHATSAPP} style={styles.menuIcon} resizeMode="contain" />, onPress: () => whatsApp(l) },
          { label: "Call", icon: <CallGlyph size={15} color="#475569" />, onPress: () => call(l) },
          // App extras the old card had: reassign (Admin / Manager) and property (Admin).
          ...(canReassign ? [{ label: "Reassign", icon: <UserRoundCog size={16} color="#475569" />, onPress: () => setReassignLead(l) }] : []),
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
      // Data Call Source can be filtered by admins only.
      case "dataCallSource": return admin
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
            {admin && <CopyIcon value={l.email} label="Copy email" />}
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
        return canReassignThisLead(l, user, users) && !!l.row
          ? <Pressable onPress={() => setReassignLead(l)} hitSlop={4} style={styles.inline}><CellText>{l.assignedAgent || "—"}</CellText><ChevronDown size={12} color={colors.textSoft} /></Pressable>
          : <CellText>{l.assignedAgent || "—"}</CellText>;
      case "date": return <DateTimeCell iso={l.createdAt} />;
      case "notes": return <NoteCell note={l.notes} editable={canEdit} onPress={() => setNoteLead(l)} />;
      case "nextCallDate": return <NextCallCell next={nextCallFor(l.taskDueAt)} />;
      case "property": return <CellText>{l.property || "—"}</CellText>;
      // Managers see only that it's an uploaded-data lead, not the batch name.
      case "dataCallSource": return admin ? <CellText>{l.subSource || l.source || "—"}</CellText> : <PlatformLabel text="Data" iconOnly size={16} />; // website <ExcelIcon />
      case "uploadedBy": return <CellText>{l.uploadedByName || "—"}</CellText>;
      case "usageCount": return <CellText>{l.row?.logs?.length ?? 0}</CellText>;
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
              {/* Copy only (Admin sees the full number) — calling is the Call action. */}
              {admin && <CopyIcon value={l.phone} label="Copy phone number" />}
            </View>
          )}
          {/* MissedCountBadge: Admins and Managers only */}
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
    <View style={styles.header} onLayout={e => { headerH.current = e.nativeEvent.layout.height; }}>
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
        loading={loading && leads.length === 0}
        range={range}
        customRange={customRange}
        onPresetChange={v => { setRange(v); setCustomRange(null); }}
        onCustomApply={r => { setCustomRange(r); setRange("custom"); }}
        onOpenTile={setOpenCategory}
      />

      {/* Website toolbar: the list's own date filter + Settings (columns), right-aligned. */}
      <View style={styles.toolbar}>
        {bulk.selectButton}
        {admin && <UnassignedButton on={unassignedOnly} onPress={() => setUnassignedOnly(v => !v)} />}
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

  const targets = reassignLead
    ? reassignOptions
      .filter(n => n !== reassignLead.assignedAgent)
      .map(n => ({ id: users.find(u => fullName(u) === n)?.id ?? "", name: n }))
      .filter(t => !!t.id)
    : [];

  const table = (
    <WebTable
      columns={columns}
      rows={pg.pageRows}
      rowKey={l => l.id}
      columnLines
      loading={loading && leads.length === 0 && !error}
      onRowPress={l => onOpenLead?.(l.id)}
      onRowLongPress={bulk.canSelect ? l => bulk.onLongPress(l)?.() : undefined}
      selection={bulk.canSelect ? {
        active: bulk.selecting,
        isSelected: bulk.isSelected,
        onToggle: bulk.toggle,
        allSelected: bulk.allOnPage,
        onToggleAll: bulk.toggleAllOnPage
      } : undefined}
      empty={error ? <LoadError message={error} onRetry={load} /> : <Text style={styles.empty}>No leads found matching filter.</Text>}
      footer={
        <Pager
          {...pg.pagerProps}
          onPage={p => { toRows(); pg.setPage(p); }}
          onPageSize={n => { toRows(); pg.setPageSize(n); }}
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
        ref={listRef}
        style={styles.list}
        contentContainerStyle={styles.content}
        data={[] as DcLead[]}
        renderItem={() => null}
        ListHeaderComponent={<>{top}{table}</>}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(); }} />}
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
      {reassignLead?.row && (
        <ReassignSheet open lead={reassignLead.row} targets={targets} onClose={() => setReassignLead(null)} onSaved={savedAndReload} />
      )}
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
