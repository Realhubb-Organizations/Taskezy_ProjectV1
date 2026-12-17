"use client";

import React, { useEffect, useMemo, useState } from "react";
import { useApp } from "@/context/AppContext";
import { isViewOnly } from "@/lib/viewOnlyAccess";
import { AlertTriangle, FileText, Home, Users } from "lucide-react";
import { SearchableMultiSelect } from "@/components/ui/SearchableDropdown";
import type { MarketingSource } from "@/lib/apiClient";
import { REPORT_SOURCE_OPTIONS, renderReportSourceLabel, reportPropertyOptions, propertyFilterParams } from "./reportFilters";
import ExpandChevron, { CollapsibleCell } from "@/components/ui/ExpandChevron";
import { DateRange } from "./DateRangeFilter";
import { computeROIMultiple, formatCurrency } from "@/lib/reportMetrics";
import { apiGetManagerReportStats, type ManagerReportAgentStats } from "@/lib/apiClient";
import { TableRowsSkeleton, CardListSkeleton } from "@/components/ui/Skeletons";
import TablePagination, { usePagination } from "@/components/ui/TablePagination";
import { useLiveRefresh } from "@/lib/useLiveRefresh";
import ReportNumberLink from "./ReportNumberLink";

const ZERO_AGENT_STATS = { leadsCount: 0, spend: 0, bookingValue: 0, missedCount: 0, missedFollowups: 0 };

export default function ManagerReports({ dateRange }: { dateRange: DateRange }) {
  const { users, properties, currentUser, activeRole, isDataLoading } = useApp();
  const [expanded, setExpanded] = useState<string | null>(null);

  // Source / Property filters — the same ones Team and Marketing Reports have.
  const [sourceFilter, setSourceFilter] = useState<string[]>([]);
  const [propertyFilter, setPropertyFilter] = useState<string[]>([]);
  const propertyOptions = useMemo(() => reportPropertyOptions(properties), [properties]);
  const sourcePropertyFilters = useMemo(() => ({
    ...(sourceFilter.length > 0 ? { sourceBucket: sourceFilter as MarketingSource[] } : {}),
    ...propertyFilterParams(propertyFilter, properties)
  }), [sourceFilter, propertyFilter, properties]);
  const filtersKey = JSON.stringify(sourcePropertyFilters);

  // Per-agent numbers now come from the server (GET /leads/manager-report-stats)
  // instead of scanning the bulk leads/adSpendRecords/followupCalls arrays —
  // the Individual/Team/Combined split and per-member breakdown below still
  // just sum these small per-agent rows client-side, same as before.
  const [agentStats, setAgentStats] = useState<ManagerReportAgentStats[]>([]);
  // Live: refreshes when leads or follow-ups change anywhere.
  const { liveVersion: reportsLive } = useLiveRefresh("leads", "followups");
  useEffect(() => {
    let cancelled = false;
    apiGetManagerReportStats(dateRange.from, dateRange.to, sourcePropertyFilters)
      .then(result => { if (!cancelled) setAgentStats(result); })
      .catch(() => { /* leave the previous numbers showing on a transient failure */ });
    return () => { cancelled = true; };
    // filtersKey stands in for sourcePropertyFilters (same content, stable).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dateRange.from, dateRange.to, reportsLive, filtersKey]);
  const statsByAgentId = useMemo(() => new Map(agentStats.map(s => [s.assignedAgentId, s])), [agentStats]);
  const userIdByName = useMemo(() => new Map(users.map(u => [u.name, u.id])), [users]);
  const statsForName = (name: string): ManagerReportAgentStats | typeof ZERO_AGENT_STATS => {
    const id = userIdByName.get(name);
    return (id && statsByAgentId.get(id)) || ZERO_AGENT_STATS;
  };

  // Real reporting-line grouping via users.managerId (see Settings → Manage
  // Users → "Reports To") — previously this grouped leads against a hardcoded
  // name-string lookup with no connection to the actual roster.
  // Role-scoped: ADMIN, Marketing and HR see every manager's team; a Manager only ever sees
  // their own row (peer managers' team performance isn't their business);
  // a Member sees none of this — this used to show every manager's full
  // team breakdown to any authenticated viewer regardless of role.
  const managers = useMemo(() => {
    const all = users.filter(u => u.role_type === "Manager");
    if (activeRole === "ADMIN" || isViewOnly(currentUser)) return all;
    if (currentUser?.role_type === "Manager") return all.filter(m => m.id === currentUser.id);
    return [];
  }, [users, activeRole, currentUser]);

  const managerRows = useMemo(() => {
    return managers.map(manager => {
      const teamUsers = users.filter(u => u.managerId === manager.id);
      const teamMembers = teamUsers.map(u => u.name);

      // Individual (manager's own leads)
      const individual = statsForName(manager.name);
      const individualROI = computeROIMultiple(individual.bookingValue, individual.spend);

      // Team (sum of every direct report's own row — same "sum small
      // per-agent rows" pattern LeadDashboard.tsx's Analytics tab uses)
      const memberStats = teamMembers.map(member => ({ name: member, ...statsForName(member) }));
      const memberBreakdown = memberStats.map((m, i) => ({
        id: teamUsers[i].id,
        name: m.name,
        leadsCount: m.leadsCount,
        spend: m.spend,
        roi: computeROIMultiple(m.bookingValue, m.spend),
        missedCount: m.missedCount,
        missedFollowupsCount: m.missedFollowups
      }));
      const team = memberStats.reduce((acc, m) => ({
        leadsCount: acc.leadsCount + m.leadsCount,
        spend: acc.spend + m.spend,
        bookingValue: acc.bookingValue + m.bookingValue,
        missedCount: acc.missedCount + m.missedCount
      }), { leadsCount: 0, spend: 0, bookingValue: 0, missedCount: 0 });
      const teamROI = computeROIMultiple(team.bookingValue, team.spend);

      // Combined (individual + team together)
      const totalSpendForManager = individual.spend + team.spend;
      const totalBookingValue = individual.bookingValue + team.bookingValue;
      const combinedROI = computeROIMultiple(totalBookingValue, totalSpendForManager);

      return {
        manager: manager.name,
        managerId: manager.id,
        teamIds: teamUsers.map(u => u.id),
        individualLeadsCount: individual.leadsCount,
        individualSpend: individual.spend,
        individualROI,
        individualMissedCount: individual.missedCount,
        teamLeadsCount: team.leadsCount,
        teamSpend: team.spend,
        teamROI,
        teamMissedCount: team.missedCount,
        totalLeadsCount: individual.leadsCount + team.leadsCount,
        totalSpendForManager,
        combinedROI,
        memberBreakdown
      };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [managers, users, statsByAgentId]);
  // A count → the leads / follow-ups behind it (Reports → detail page), with
  // the same date range and people as the count.
  const leadsLink = (value: number, agentIds: string[], title: string, missedOnly?: boolean, children?: React.ReactNode) => (
    <ReportNumberLink
      tab="manager"
      value={value}
      detail={{ view: "leads", title, filters: { assignedAgentId: agentIds, dateFrom: dateRange.from, dateTo: dateRange.to, missedOnly, excludeBulkUpload: true, ...sourcePropertyFilters } }}
    >
      {children}
    </ReportNumberLink>
  );
  const missedFollowupsLink = (value: number, agentId: string, title: string, children: React.ReactNode) => (
    <ReportNumberLink
      tab="manager"
      value={value}
      detail={{ view: "missed-followups", title, agentIds: [agentId], dateFrom: dateRange.from, dateTo: dateRange.to, ...sourcePropertyFilters }}
    >
      {children}
    </ReportNumberLink>
  );
  const groupIds = (row: (typeof managerRows)[number], group: "Individual" | "Team" | "Combined") =>
    group === "Individual" ? [row.managerId] : group === "Team" ? row.teamIds : [row.managerId, ...row.teamIds];
  const managerPagination = usePagination(managerRows, 10, JSON.stringify(dateRange) + filtersKey);
  const filterIcon = (Icon: typeof Home) => <Icon className="h-4 w-4 text-blue-600 shrink-0" />;

  return (
    <div className="space-y-6 animate-fade-in">
      {/* Filters — Property and Source, same as the other report tabs. */}
      <div className="flex flex-wrap items-center justify-end gap-2">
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
          label="Source"
          icon={filterIcon(FileText)}
          options={REPORT_SOURCE_OPTIONS}
          selected={sourceFilter}
          onChange={setSourceFilter}
          searchPlaceholder="Search sources..."
          renderLabel={renderReportSourceLabel}
          panelWidth={200}
          align="right"
        />
      </div>
      <div className="bg-white border border-slate-100 rounded-xl shadow-sm p-4">
        <p className="text-[11px] text-slate-500 leading-relaxed">
          Missed = a lead assigned to that person with no status update within the 20-minute SLA window. &quot;Individual&quot; reports only the
          leads assigned directly to the manager (their own spend and ROI); &quot;Team&quot; rolls up every direct report under them; &quot;Combined&quot;
          is individual + team together.
        </p>
      </div>

      <div className="bg-white border border-slate-100 rounded-2xl shadow-sm p-6 space-y-4">
        {/* Sticky heading spans the card's padding (-mx/px) so rows don't show beside it. */}
        <h3 className="sticky-card-head ui-section-title flex items-center gap-1.5 -mx-6 px-6 -mt-6 pt-6 pb-2 rounded-t-2xl">
          <Users className="h-4 w-4 text-slate-500" />
          Manager / TL Performance
        </h3>

        <div className="border border-slate-200 rounded-xl overflow-hidden bg-white shadow-sm">
          {/* Phones: one card per manager, Individual/Team/Combined kept as
              three distinct mini-sections (same tint as the table's column
              groups) instead of flattening into one confusing list of numbers. */}
          <ul className="sm:hidden divide-y divide-slate-100">
            {isDataLoading && managerRows.length === 0 ? (
              <CardListSkeleton count={4} />
            ) : managerRows.length === 0 ? (
              <li className="p-6 text-center text-xs text-slate-400 italic font-semibold">Manager-level reports aren&apos;t visible at your access level.</li>
            ) : (
              managerPagination.pageRows.map(row => (
                <li key={row.manager} className="text-xs">
                  <div className="p-4 space-y-3">
                    <div className="flex items-center justify-between gap-3">
                      <p className="font-bold text-slate-800 text-sm truncate min-w-0">{row.manager}</p>
                      <button
                        type="button"
                        onClick={() => setExpanded(expanded === row.manager ? null : row.manager)}
                        aria-expanded={expanded === row.manager}
                        title={expanded === row.manager ? "Hide team" : "View team"}
                        className="group/expand flex items-center gap-2 shrink-0"
                      >
                        {row.memberBreakdown.length > 0 && <span className="glass-chip">+{row.memberBreakdown.length}</span>}
                        <ExpandChevron open={expanded === row.manager} />
                      </button>
                    </div>

                    {([
                      ["Individual", "bg-blue-50/60 border-blue-100", row.individualLeadsCount, row.individualSpend, row.individualROI, row.individualMissedCount],
                      ["Team", "bg-indigo-50/60 border-indigo-100", row.teamLeadsCount, row.teamSpend, row.teamROI, row.teamMissedCount],
                      ["Combined", "bg-emerald-50/60 border-emerald-100", row.totalLeadsCount, row.totalSpendForManager, row.combinedROI, null]
                    ] as const).map(([label, tone, leads, spend, roi, missed]) => (
                      <div key={label} className={`rounded-lg border p-3 ${tone}`}>
                        <p className="text-[10px] font-extrabold uppercase tracking-wider text-slate-500 mb-1.5">{label}</p>
                        <div className="grid grid-cols-2 gap-x-3 gap-y-1.5">
                          <div>
                            <span className="block text-[9px] font-semibold text-slate-400">Leads</span>
                            <span className="font-mono font-bold text-slate-700">{leadsLink(leads, groupIds(row, label), `${row.manager} · ${label} leads`)}</span>
                          </div>
                          <div>
                            <span className="block text-[9px] font-semibold text-slate-400">Spend</span>
                            <span className="font-mono text-slate-700">{formatCurrency(spend)}</span>
                          </div>
                          <div>
                            <span className="block text-[9px] font-semibold text-slate-400">ROI</span>
                            <span className="font-mono font-bold text-emerald-650">{roi.toFixed(1)}x</span>
                          </div>
                          {missed !== null && (
                            <div>
                              <span className="block text-[9px] font-semibold text-slate-400">Missed</span>
                              {missed > 0 ? (
                                leadsLink(missed, groupIds(row, label), `${row.manager} · ${label} missed leads`, true, (
                                  <span className="inline-flex items-center gap-1 text-amber-700 font-bold">
                                    <AlertTriangle className="h-3 w-3" /> {missed}
                                  </span>
                                ))
                              ) : (
                                <span className="text-slate-400">0</span>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>

                  <CollapsibleCell open={expanded === row.manager}>
                    <div className="px-4 pb-4 pt-0 bg-slate-50/60">
                      <p className="text-[9px] uppercase font-extrabold text-slate-400 tracking-wider mb-2">Team breakdown</p>
                      {row.memberBreakdown.length === 0 ? (
                        <p className="text-[11px] text-slate-400 italic">No direct reports mapped to this manager.</p>
                      ) : (
                        <div className="space-y-2">
                          {row.memberBreakdown.map(m => (
                            <div key={m.name} className="bg-white border border-slate-200 rounded-lg p-3 space-y-1.5">
                              <div className="flex items-center justify-between gap-1.5 flex-wrap">
                                <p className="text-xs font-bold text-slate-800">{m.name}</p>
                                <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded ${
                                  m.missedCount > 0 ? "bg-red-50 text-red-700 border border-red-100" : "bg-emerald-50 text-emerald-700 border border-emerald-100"
                                }`}>
                                  {leadsLink(m.missedCount, [m.id], `${m.name} · Missed leads`, true, `${m.missedCount} missed leads`)}
                                </span>
                                <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded ${
                                  m.missedFollowupsCount > 0 ? "bg-amber-50 text-amber-700 border border-amber-100" : "bg-emerald-50 text-emerald-700 border border-emerald-100"
                                }`}>
                                  {missedFollowupsLink(m.missedFollowupsCount, m.id, `${m.name} · Missed follow-ups`, `${m.missedFollowupsCount} missed follow-ups`)}
                                </span>
                              </div>
                              <div className="flex items-center justify-between text-[10px] text-slate-500">
                                <span>{leadsLink(m.leadsCount, [m.id], `${m.name} · Leads`, false, `${m.leadsCount} leads`)} • {formatCurrency(m.spend)} spend</span>
                                <span className="font-bold text-emerald-650">{m.roi.toFixed(1)}x ROI</span>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </CollapsibleCell>
                </li>
              ))
            )}
          </ul>
          <div className="hidden sm:block overflow-x-auto">
          <table className="table-fixed w-full min-w-[1440px] text-[11px] border-collapse">
            <colgroup>
              {/* Wider: the name, its "+N" team pill and the chevron share it. */}
              <col className="w-[220px]" />
              <col />
              <col />
              <col />
              <col />
              <col />
              <col />
              <col />
              <col />
              <col />
              <col />
            </colgroup>
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200">
                <th className="px-4 py-3 text-left text-xs font-bold text-slate-800 whitespace-nowrap" rowSpan={2}>Manager / TL</th>
                <th className="px-4 py-3 border-l border-slate-200 bg-blue-50/40 text-left text-xs font-bold text-slate-800 whitespace-nowrap" colSpan={4}>Individual (Self)</th>
                <th className="px-4 py-3 border-l border-slate-200 bg-indigo-50/40 text-left text-xs font-bold text-slate-800 whitespace-nowrap" colSpan={4}>Team</th>
                <th className="px-4 py-3 border-l border-slate-200 bg-emerald-50/40 text-left text-xs font-bold text-slate-800 whitespace-nowrap" colSpan={2}>Combined</th>
              </tr>
              <tr className="bg-slate-50 border-b border-slate-200">
                <th className="px-4 py-3 border-l border-slate-200 bg-blue-50/40 text-left text-xs font-bold text-slate-800 whitespace-nowrap">Leads</th>
                <th className="px-4 py-3 bg-blue-50/40 text-left text-xs font-bold text-slate-800 whitespace-nowrap">Spend</th>
                <th className="px-4 py-3 bg-blue-50/40 text-left text-xs font-bold text-slate-800 whitespace-nowrap">ROI</th>
                <th className="px-4 py-3 bg-blue-50/40 text-left text-xs font-bold text-slate-800 whitespace-nowrap">Missed</th>
                <th className="px-4 py-3 border-l border-slate-200 bg-indigo-50/40 text-left text-xs font-bold text-slate-800 whitespace-nowrap">Leads</th>
                <th className="px-4 py-3 bg-indigo-50/40 text-left text-xs font-bold text-slate-800 whitespace-nowrap">Spend</th>
                <th className="px-4 py-3 bg-indigo-50/40 text-left text-xs font-bold text-slate-800 whitespace-nowrap">ROI</th>
                <th className="px-4 py-3 bg-indigo-50/40 text-left text-xs font-bold text-slate-800 whitespace-nowrap">Missed</th>
                <th className="px-4 py-3 border-l border-slate-200 bg-emerald-50/40 text-left text-xs font-bold text-slate-800 whitespace-nowrap">Leads</th>
                <th className="px-4 py-3 bg-emerald-50/40 text-left text-xs font-bold text-slate-800 whitespace-nowrap">ROI</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {isDataLoading && managerRows.length === 0 ? (
                <TableRowsSkeleton rows={6} columns={11} />
              ) : managerRows.length === 0 ? (
                <tr>
                  <td colSpan={11} className="p-6 text-center text-slate-400 italic font-semibold">
                    Manager-level reports aren&apos;t visible at your access level.
                  </td>
                </tr>
              ) : managerPagination.pageRows.map(row => (
                <React.Fragment key={row.manager}>
                  <tr className={`transition-colors ${expanded === row.manager ? "bg-slate-50/70" : "hover:bg-slate-50/50"}`}>
                    <td className="px-4 py-3 font-bold text-slate-800">
                      <button
                        type="button"
                        onClick={() => setExpanded(expanded === row.manager ? null : row.manager)}
                        aria-expanded={expanded === row.manager}
                        title={expanded === row.manager ? "Hide team" : "View team"}
                        className="group/expand flex items-center gap-2 w-full min-w-0 text-left hover:text-[#0B1E6E] transition-colors"
                      >
                        <span className="truncate">{row.manager}</span>
                        {row.memberBreakdown.length > 0 && <span className="glass-chip shrink-0">+{row.memberBreakdown.length}</span>}
                        <span className="ml-auto"><ExpandChevron open={expanded === row.manager} /></span>
                      </button>
                    </td>

                    {/* Individual */}
                    <td className="px-4 py-3 font-mono text-slate-600 border-l border-slate-100">{leadsLink(row.individualLeadsCount, groupIds(row, "Individual"), `${row.manager} · Individual leads`)}</td>
                    <td className="px-4 py-3 font-mono text-slate-700">{formatCurrency(row.individualSpend)}</td>
                    <td className="px-4 py-3 font-mono font-bold text-emerald-650">{row.individualROI.toFixed(1)}x</td>
                    <td className="px-4 py-3">
                      {row.individualMissedCount > 0 ? (
                        leadsLink(row.individualMissedCount, groupIds(row, "Individual"), `${row.manager} · Individual missed leads`, true, (
                          <span className="inline-flex items-center gap-1 text-amber-700 font-bold">
                            <AlertTriangle className="h-3 w-3" /> {row.individualMissedCount}
                          </span>
                        ))
                      ) : (
                        <span className="text-slate-400">0</span>
                      )}
                    </td>

                    {/* Team */}
                    <td className="px-4 py-3 font-mono text-slate-600 border-l border-slate-100">{leadsLink(row.teamLeadsCount, groupIds(row, "Team"), `${row.manager} · Team leads`)}</td>
                    <td className="px-4 py-3 font-mono text-slate-700">{formatCurrency(row.teamSpend)}</td>
                    <td className="px-4 py-3 font-mono font-bold text-emerald-650">{row.teamROI.toFixed(1)}x</td>
                    <td className="px-4 py-3">
                      {row.teamMissedCount > 0 ? (
                        leadsLink(row.teamMissedCount, groupIds(row, "Team"), `${row.manager} · Team missed leads`, true, (
                          <span className="inline-flex items-center gap-1 text-red-650 font-bold">
                            <AlertTriangle className="h-3 w-3" /> {row.teamMissedCount}
                          </span>
                        ))
                      ) : (
                        <span className="text-slate-400">0</span>
                      )}
                    </td>

                    {/* Combined */}
                    <td className="px-4 py-3 font-mono font-bold text-slate-800 border-l border-slate-100">{leadsLink(row.totalLeadsCount, groupIds(row, "Combined"), `${row.manager} · Combined leads`)}</td>
                    <td className="px-4 py-3 font-mono font-bold text-emerald-700">{row.combinedROI.toFixed(1)}x</td>
                  </tr>
                  {/* Team breakdown slides open/closed (always rendered so closing animates too). */}
                  <tr className={expanded === row.manager ? "" : "!border-t-0"} aria-hidden={expanded !== row.manager}>
                      <td colSpan={11} className="p-0 bg-slate-50/60">
                        <CollapsibleCell open={expanded === row.manager} className="p-4 space-y-2">
                          <p className="text-[9px] uppercase font-extrabold text-slate-400 tracking-wider">Team breakdown</p>
                          {row.memberBreakdown.length === 0 ? (
                            <p className="text-[11px] text-slate-400 italic">No direct reports mapped to this manager.</p>
                          ) : (
                            <div className="flex flex-col gap-2">
                              {row.memberBreakdown.map(m => (
                                <div key={m.name} className="bg-white border border-slate-200 rounded-lg p-3 space-y-1.5">
                                  <div className="flex items-center justify-between gap-1.5 flex-wrap">
                                    <p className="text-xs font-bold text-slate-800">{m.name}</p>
                                    <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded ${
                                      m.missedCount > 0 ? "bg-red-50 text-red-700 border border-red-100" : "bg-emerald-50 text-emerald-700 border border-emerald-100"
                                    }`}>
                                      {leadsLink(m.missedCount, [m.id], `${m.name} · Missed leads`, true, `${m.missedCount} missed leads`)}
                                    </span>
                                    <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded ${
                                      m.missedFollowupsCount > 0 ? "bg-amber-50 text-amber-700 border border-amber-100" : "bg-emerald-50 text-emerald-700 border border-emerald-100"
                                    }`}>
                                      {missedFollowupsLink(m.missedFollowupsCount, m.id, `${m.name} · Missed follow-ups`, `${m.missedFollowupsCount} missed follow-ups`)}
                                    </span>
                                  </div>
                                  <div className="flex items-center justify-between text-[10px] text-slate-500">
                                    <span>{leadsLink(m.leadsCount, [m.id], `${m.name} · Leads`, false, `${m.leadsCount} leads`)} • {formatCurrency(m.spend)} spend</span>
                                    <span className="font-bold text-emerald-650">{m.roi.toFixed(1)}x ROI</span>
                                  </div>
                                </div>
                              ))}
                            </div>
                          )}
                        </CollapsibleCell>
                      </td>
                    </tr>
                </React.Fragment>
              ))}
            </tbody>
          </table>
          </div>
          <TablePagination {...managerPagination.paginationProps} rowLabel="Manager" />
        </div>
      </div>
    </div>
  );
}
