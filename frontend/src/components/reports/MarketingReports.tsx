"use client";

import React, { useEffect, useMemo, useState } from "react";
import { ChevronDown, FileText, Home, Users } from "lucide-react";
import ProjectReportTable, { type ProjectReportColumn } from "./ProjectReportTable";
import ReportNumberLink from "./ReportNumberLink";
import { usePinnedFilterRow } from "@/lib/usePinnedFilterRow";
import { REPORT_SOURCE_OPTIONS, renderReportSourceLabel, reportTeamOptions } from "./reportFilters";
import LeadDrillDownPanel from "@/components/crm/LeadDrillDownPanel";
import { useApp } from "@/context/AppContext";
import { DateRange, reportsAllTimeRange } from "./DateRangeFilter";
import DateRangePicker from "@/components/ui/DateRangePicker";
import { SearchableMultiSelect } from "@/components/ui/SearchableDropdown";
import { PlatformLabel } from "@/components/icons/ContactIcons";
import TablePagination, { usePagination } from "@/components/ui/TablePagination";
import { LineSkeleton } from "@/components/ui/Skeletons";
import { formatCurrency } from "@/lib/reportMetrics";
import { useLiveRefresh } from "@/lib/useLiveRefresh";
import {
  apiGetDistinctCampaigns,
  apiGetMarketingProjectStats,
  type LeadListFilters,
  type MarketingProjectRow,
  type MarketingProjectStats,
  type MarketingSiteVisitRow,
  type MarketingSource
} from "@/lib/apiClient";
import { QUALIFIED_STATUS_FILTER, UNQUALIFIED_STATUS_FILTER } from "@/lib/qualifiedLeads";

// Reports → Marketing tab. One set of filters (Campaigns / Date Range /
// Property / Team / Source) drives both the KPI cards and the Project-wise
// Lead Report — all counted from the CRM's own leads, with ad spend for the
// same campaigns/properties/platforms (Taskezy-Server ad-spend.routes.ts
// /marketing-project-stats). Team narrows leads only; ads have no agent.

const NOT_SET = "Not set";
// Google Ads / Meta Ads / Data Calling — shared with every report (reportFilters.tsx).
const SOURCE_OPTIONS = REPORT_SOURCE_OPTIONS;

// The one qualified / unqualified rule (lib/qualifiedLeads.ts) — drill-downs use its markers.
const QUALIFIED_CODES = [QUALIFIED_STATUS_FILTER];

const ZERO_STATS: MarketingProjectStats = {
  kpis: { activeCampaigns: 0, totalLeads: 0, qualified: 0, rnr: 0, followUps: 0, callBacks: 0, siteVisits: 0 },
  activeCampaignList: [],
  byProject: [],
  siteVisitsByProject: []
};

const formatCpl = (spend: number, leads: number) =>
  leads > 0 ? `₹${(spend / leads).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : "—";
const formatPercent = (part: number, whole: number) => (whole > 0 ? `${((part / whole) * 100).toFixed(1)}%` : "—");

// Each count links to the leads behind it (Reports → detail page): `leads`
// opens the project's leads in a status (undefined = all of them), `visits`
// the project's leads with a site visit in the range.
type LeadLink = (row: { propertyId: string | null; propertyName: string | null }, value: number, label: string, status?: string[]) => React.ReactNode;
type VisitLink = (row: MarketingSiteVisitRow, value: number, label: string, match?: "missed" | "upcoming") => React.ReactNode;
const UNQUALIFIED_CODES = [UNQUALIFIED_STATUS_FILTER];

// Project-wise Lead Report — usual columns first; `extra` ones start hidden.
const leadReportColumns = (leads: LeadLink): ProjectReportColumn<MarketingProjectRow>[] => [
  { key: "spend", label: "Amount Spend", render: r => (r.spend > 0 ? formatCurrency(r.spend) : "—") },
  { key: "total", label: "Grand Total", render: r => leads(r, r.totalLeads, "Leads") },
  { key: "cpl", label: "CPL", render: r => (r.spend > 0 ? formatCpl(r.spend, r.totalLeads) : "—") },
  { key: "qualified", label: "Qualified", menuLabel: "Qualified Leads", render: r => leads(r, r.qualified, "Qualified", QUALIFIED_CODES) },
  { key: "followups", label: "Followup", render: r => leads(r, r.followUps, "Followup", ["FOLLOWUP"]) },
  { key: "workable", label: "Workable % (Q/G)", render: r => formatPercent(r.qualified, r.totalLeads) },
  { key: "lowBudget", label: "Low Budget", extra: true, render: r => leads(r, r.lowBudget, "Low Budget", ["LOW_BUDGET"]) },
  { key: "otherReq", label: "Other Req.", extra: true, render: r => leads(r, r.otherRequirement, "Other Requirement", ["OTHER_REQUIREMENT"]) },
  { key: "unqualified", label: "Unqualified", menuLabel: "Unqualified Leads", extra: true, render: r => leads(r, r.unqualified, "Unqualified", UNQUALIFIED_CODES) },
  { key: "rnr", label: "RNR", extra: true, render: r => leads(r, r.rnr, "RNR", ["RNR"]) }
];

// Project-wise Site Visits Report. "Lead …" = leads, "SV …" = site-visit
// appointments (see the server's /marketing-project-stats); an SV count
// opens the leads those visits belong to.
const siteVisitColumns = (leads: LeadLink, visits: VisitLink): ProjectReportColumn<MarketingSiteVisitRow>[] => [
  { key: "total", label: "Total Site Visits", render: r => visits(r, r.totalSiteVisits, "Site Visits") },
  { key: "leadScheduled", label: "Lead SV Scheduled", render: r => visits(r, r.leadsScheduled, "Lead SV Scheduled") },
  { key: "svScheduled", label: "SV Scheduled", render: r => visits(r, r.svScheduled, "SV Scheduled", "upcoming") },
  { key: "completed", label: "SV Completed L", menuLabel: "SV Completed Leads", render: r => leads(r, r.leadsCompleted, "SV Completed", ["SITE_VISIT_DONE"]) },
  { key: "leadMissed", label: "Lead SV Missed", render: r => visits(r, r.leadsMissed, "Lead SV Missed", "missed") },
  { key: "svMissed", label: "SV Missed", render: r => visits(r, r.svMissed, "SV Missed", "missed") },
  { key: "booked", label: "Booked", render: r => leads(r, r.booked, "Booked", ["BOOKED"]) },
  // Qualified → site visit, same formula as Leads Analytics' QL→SV %.
  { key: "q2sv", label: "Q2SV %age", render: r => formatPercent(r.siteVisitLeads, r.qualified) },
  { key: "qualified", label: "Qualified Leads", extra: true, render: r => leads(r, r.qualified, "Qualified", QUALIFIED_CODES) },
  { key: "unqualified", label: "Unqualified Leads", extra: true, render: r => leads(r, r.unqualified, "Unqualified", UNQUALIFIED_CODES) }
];

export default function MarketingReports({ dateRange, onDateRangeChange }: { dateRange: DateRange; onDateRangeChange: (range: DateRange) => void }) {
  const { properties, users, adSpendRecords, currentUser } = useApp();
  // Campaigns filter + Active Campaigns: only with campaign access (Settings > Access Control).
  const canSeeCampaigns = !!currentUser?.canViewCampaigns;
  // The pinned filter row's height, so card headings stick right under it.
  const pinnedFilterRow = usePinnedFilterRow<HTMLDivElement>();

  // ---- Filters ----
  const [campaignFilter, setCampaignFilter] = useState<string[]>([]);
  const [propertyFilter, setPropertyFilter] = useState<string[]>([]);
  const [teamFilter, setTeamFilter] = useState<string[]>([]); // user ids (whole teams or individual members)
  const [sourceFilter, setSourceFilter] = useState<string[]>([]);

  // Campaign names from both sides: what the ad platforms report spend for,
  // and what leads in the CRM are tagged with.
  const [leadCampaigns, setLeadCampaigns] = useState<string[]>([]);
  useEffect(() => {
    if (!canSeeCampaigns) return;
    let cancelled = false;
    apiGetDistinctCampaigns({})
      .then(result => { if (!cancelled) setLeadCampaigns(result); })
      .catch(() => { /* the ad-spend names below still populate the list */ });
    return () => { cancelled = true; };
  }, [canSeeCampaigns]);
  const campaignOptions = useMemo(() => {
    const byKey = new Map<string, string>();
    [...adSpendRecords.map(r => r.accountName), ...leadCampaigns].forEach(name => {
      const trimmed = name?.trim();
      if (trimmed && !byKey.has(trimmed.toLowerCase())) byKey.set(trimmed.toLowerCase(), trimmed);
    });
    return Array.from(byKey.values()).sort((a, b) => a.localeCompare(b));
  }, [adSpendRecords, leadCampaigns]);

  const propertyOptions = useMemo(() => [...properties.map(p => p.name).sort((a, b) => a.localeCompare(b)), NOT_SET], [properties]);

  // Every team member by name, grouped by team (Marketing Reports is Admin-only: all teams).
  const teamOptions = useMemo(() => reportTeamOptions(users, { isAdmin: true }), [users]);
  const teamAgentIds = useMemo(() => (teamFilter.length > 0 ? Array.from(new Set(teamFilter)) : undefined), [teamFilter]);

  // ---- Data ----
  const [stats, setStats] = useState<MarketingProjectStats>(ZERO_STATS);
  const [loading, setLoading] = useState(true);
  // "adspend" so a completed Meta/Google sync (background or manual) shows
  // up here live too, same as the Campaigns page — these numbers read the
  // same ad_spend_records table via apiGetMarketingProjectStats below.
  const { liveVersion, isBackground } = useLiveRefresh("leads", "adspend");
  const filters = {
    dateFrom: dateRange.from,
    dateTo: dateRange.to,
    campaign: campaignFilter.length > 0 ? campaignFilter : undefined,
    propertyId: properties.filter(p => propertyFilter.includes(p.name)).map(p => p.id),
    noProperty: propertyFilter.includes(NOT_SET) || undefined,
    assignedAgentId: teamAgentIds,
    source: sourceFilter.length > 0 ? (sourceFilter as MarketingSource[]) : undefined
  };
  const filtersKey = JSON.stringify(filters);
  useEffect(() => {
    const background = isBackground();
    let cancelled = false;
    if (!background) setLoading(true);
    apiGetMarketingProjectStats(filters)
      .then(result => { if (!cancelled) setStats(result); })
      .catch(() => { /* keep the previous numbers on a transient failure */ })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
    // filtersKey covers every filter value
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filtersKey, liveVersion]);

  // status = the leads behind each card (undefined = every lead); Active
  // Campaigns lists campaigns instead of leads.
  const kpiCards: { label: string; value: number; color: string; status?: string[] }[] = [
    ...(canSeeCampaigns ? [{ label: "Active Campaigns", value: stats.kpis.activeCampaigns, color: "text-slate-900" }] : []),
    { label: "Total Leads", value: stats.kpis.totalLeads, color: "text-green-600" },
    { label: "Qualified Leads", value: stats.kpis.qualified, color: "text-[#FF0000]", status: QUALIFIED_CODES },
    { label: "RNR", value: stats.kpis.rnr, color: "text-[#FF8C00]", status: ["RNR"] },
    { label: "Follow Ups", value: stats.kpis.followUps, color: "text-[#0084FF]", status: ["FOLLOWUP"] },
    { label: "Call Backs", value: stats.kpis.callBacks, color: "text-[#FF8C00]", status: ["CALL_BACK"] },
    { label: "Site Visits", value: stats.kpis.siteVisits, color: "text-[#0084FF]", status: ["SITE_VISIT_SCHEDULED", "SITE_VISIT_DONE"] }
  ];

  // Clicking a card opens its list below the cards — same as the Dashboard.
  const [selectedCard, setSelectedCard] = useState<string | null>(null);
  const selected = kpiCards.find(c => c.label === selectedCard);
  // Same filters as the numbers above, so the list matches the card's count.
  const drillFilters: LeadListFilters = {
    dateFrom: filters.dateFrom,
    dateTo: filters.dateTo,
    campaign: filters.campaign,
    campaignIgnoreCase: true,
    propertyId: filters.propertyId.length > 0 ? filters.propertyId : undefined,
    noProperty: filters.noProperty,
    assignedAgentId: filters.assignedAgentId,
    sourceBucket: filters.source,
    // No source picked = leave out the Data Calling pool (as the numbers do).
    // Same as the counts: Data Calling leads only once Connected + Qualified, whatever source is picked.
    excludeBulkUpload: true,
    status: selected?.status
  };

  // A project row's count → its leads, under the same filters as the count.
  const projectOf = (row: { propertyId: string | null }) =>
    row.propertyId ? { propertyId: [row.propertyId], noProperty: undefined } : { propertyId: undefined, noProperty: true };
  const projectName = (row: { propertyName: string | null }) => row.propertyName ?? NOT_SET;
  const leadLink: LeadLink = (row, value, label, status) => (
    <ReportNumberLink
      tab="marketing"
      value={value}
      detail={{ view: "leads", title: `${projectName(row)} · ${label}`, filters: { ...drillFilters, ...projectOf(row), status } }}
    />
  );
  const visitLink: VisitLink = (row, value, label, match) => (
    <ReportNumberLink
      tab="marketing"
      value={value}
      detail={{
        view: "site-visits",
        title: `${projectName(row)} · ${label}`,
        match,
        filters: { mode: "LEADS", dateFrom: filters.dateFrom, dateTo: filters.dateTo, campaign: filters.campaign, assignedAgentId: filters.assignedAgentId, source: filters.source, ...projectOf(row) }
      }}
    />
  );

  const { pageRows: campaignPageRows, paginationProps: campaignPaginationProps } = usePagination(stats.activeCampaignList, 10, filtersKey);

  // Filter buttons carry a blue icon (per the mockup).
  const filterIcon = (Icon: typeof Home) => <Icon className="h-4 w-4 text-blue-600 shrink-0" />;

  return (
    <div className="bg-white rounded-3xl shadow-sm px-4 sm:px-6 py-5 space-y-5">
      {/* The filter row stays pinned under the tabs (desktop); the number
          cards and tables scroll underneath it. */}
      <div ref={pinnedFilterRow} className="md:sticky md:top-6 lg:top-4 md:z-[25] bg-white -mx-4 px-4 sm:-mx-6 sm:px-6 md:pt-4 md:-mt-4">
      {/* Filters */}
      <div className="flex flex-wrap items-center justify-end gap-2 pb-5 border-b border-slate-200">
        {canSeeCampaigns && (
          <SearchableMultiSelect variant="toolbar"
            label="Campaigns"
            options={campaignOptions}
            selected={campaignFilter}
            onChange={setCampaignFilter}
            searchPlaceholder="Search campaigns..."
            panelWidth={260}
            align="right"
          />
        )}
        <DateRangePicker
          value={{ start: dateRange.from, end: dateRange.to }}
          onChange={(v) => { if (v) onDateRangeChange({ from: v.start, to: v.end }); }}
          clearable={false}
          allTimeRange={reportsAllTimeRange()}
          label="Date Range"
          triggerClassName="!text-[13px] !font-semibold"
        />
        <SearchableMultiSelect variant="toolbar"
          label="Property"
          icon={filterIcon(Home)}
          options={propertyOptions}
          selected={propertyFilter}
          onChange={setPropertyFilter}
          searchPlaceholder="Search properties..."
          panelWidth={240}
          align="right"
        />
        <SearchableMultiSelect variant="toolbar"
          label="Team"
          icon={filterIcon(Users)}
          options={teamOptions}
          selected={teamFilter}
          onChange={setTeamFilter}
          searchPlaceholder="Search people or teams..."
          panelWidth={260}
          align="right"
        />
        <SearchableMultiSelect variant="toolbar"
          label="Source"
          icon={filterIcon(FileText)}
          options={SOURCE_OPTIONS}
          selected={sourceFilter}
          onChange={setSourceFilter}
          searchPlaceholder="Search sources..."
          renderLabel={renderReportSourceLabel}
          panelWidth={200}
          align="right"
        />
      </div>

      </div>

      {/* KPI cards — dark band on top, one bordered row of cards */}
      <div className="rounded-2xl overflow-hidden shadow-sm">
        <div className="h-6 bg-[#0B0E4F]" />
        <div className={`flex md:grid ${canSeeCampaigns ? "md:grid-cols-7" : "md:grid-cols-6"} border-x border-b border-slate-300 rounded-b-2xl bg-white divide-x divide-slate-300 overflow-x-auto`}>
          {kpiCards.map(s => {
            const isActive = selectedCard === s.label;
            return (
              <button
                key={s.label}
                type="button"
                onClick={() => setSelectedCard(prev => (prev === s.label ? null : s.label))}
                className={`p-3 flex items-center justify-between gap-2 min-h-[70px] min-w-[120px] md:min-w-0 text-left transition-colors ${
                  isActive ? "bg-blue-50/70" : "hover:bg-slate-50/50"
                }`}
              >
                <span className="min-w-0">
                  <span className="block text-[11px] font-medium text-slate-500 truncate">{s.label}</span>
                  <span className={`block text-lg font-extrabold mt-1.5 ${s.color}`}>
                    {loading ? <LineSkeleton width={36} height={18} /> : s.value.toLocaleString("en-IN")}
                  </span>
                </span>
                <ChevronDown className={`h-3.5 w-3.5 shrink-0 transition-transform ${isActive ? "rotate-180 text-blue-500" : "text-slate-400"}`} />
              </button>
            );
          })}
        </div>
      </div>

      {/* The selected card's list */}
      {selectedCard === "Active Campaigns" ? (
        <div className="bg-white rounded-2xl shadow-md border border-slate-100 animate-fade-in overflow-clip">
          <div className="sticky-card-head px-4 py-3 border-b border-slate-100 flex items-center justify-between">
            <h3 className="ui-title">Active Campaigns</h3>
            <button onClick={() => setSelectedCard(null)} className="text-[11px] font-bold text-slate-400 hover:text-slate-700">
              Close ✕
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse min-w-[520px]">
              <thead>
                <tr className="border-b border-slate-200 font-bold text-slate-800">
                  <th className="px-4 py-3 whitespace-nowrap">Campaign</th>
                  <th className="px-4 py-3 whitespace-nowrap">Source</th>
                  <th className="px-4 py-3 whitespace-nowrap">Amount Spend</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {campaignPageRows.length === 0 ? (
                  <tr><td colSpan={3} className="px-4 py-8 text-center text-slate-400 italic">No active campaigns for these filters.</td></tr>
                ) : (
                  campaignPageRows.map(c => (
                    <tr key={c.name}>
                      <td className="px-4 py-3 text-slate-800 font-semibold [overflow-wrap:anywhere]">{c.name}</td>
                      <td className="px-4 py-3"><PlatformLabel text={c.platform === "GOOGLE" ? "Google" : "Meta"} /></td>
                      <td className="px-4 py-3 text-slate-700 tabular-nums">{formatCurrency(c.spend)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
          <TablePagination {...campaignPaginationProps} rowLabel="Campaign" />
        </div>
      ) : (
        <LeadDrillDownPanel showCampaign={canSeeCampaigns}
          title={selectedCard}
          baseFilters={selectedCard ? drillFilters : {}}
          onClose={() => setSelectedCard(null)}
        />
      )}

      <ProjectReportTable
        title="Project-wise Lead Report"
        projectLabel="Project"
        columns={leadReportColumns(leadLink)}
        rows={stats.byProject}
        loading={loading}
        resetKey={filtersKey}
        emptyText="No leads or ad spend for these filters."
      />

      <ProjectReportTable
        title="Project-wise Site Visits Report"
        projectLabel="Project Name"
        columns={siteVisitColumns(leadLink, visitLink)}
        rows={stats.siteVisitsByProject}
        loading={loading}
        resetKey={filtersKey}
        emptyText="No site visits for these filters."
        // Manage Columns per the design; the other columns are always shown.
        menu={{ main: ["booked", "q2sv", "svScheduled", "leadMissed"], extra: ["qualified", "unqualified"] }}
      />
    </div>
  );
}
