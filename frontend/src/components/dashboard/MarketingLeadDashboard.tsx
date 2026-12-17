"use client";

import React, { useEffect, useState } from "react";
import { ChevronRight } from "lucide-react";
import {
  apiGetLeadBreakdown,
  apiGetMarketingProjectStats,
  type LeadBreakdownRow,
  type LeadListFilters,
  type MarketingProjectStats
} from "@/lib/apiClient";
import { presetBounds, type DatePreset } from "@/lib/datePresets";
import { useLiveRefresh } from "@/lib/useLiveRefresh";
import DateRangeSelect from "@/components/ui/DateRangeSelect";
import type { DateRangeValue } from "@/components/ui/DateRangePicker";
import { SearchableSelect } from "@/components/ui/SearchableDropdown";
import { LineSkeleton } from "@/components/ui/Skeletons";
import LeadDrillDownPanel from "@/components/crm/LeadDrillDownPanel";
import ActiveCampaignsList from "@/components/reports/ActiveCampaignsList";
import MarketingLeadCharts from "@/components/dashboard/MarketingLeadCharts";

// Marketing's CRM Dashboard: leads that came from Meta Ads and Google Ads
// only, and nothing about salespeople's tasks. Every lead number and both
// charts come from one server count, so they always add up; Active Campaigns
// is the same number as Reports → Marketing.

type AdSource = "META" | "GOOGLE";
const AD_SOURCES: AdSource[] = ["META", "GOOGLE"];
const SOURCE_OPTIONS = [
  { value: "ALL", label: "Meta Ads & Google Ads" },
  { value: "META", label: "Meta Ads" },
  { value: "GOOGLE", label: "Google Ads" }
];

const DATE_RANGE_OPTIONS: { value: DatePreset; label: string }[] = [
  { value: "today", label: "Today" },
  { value: "yesterday", label: "Yesterday" },
  { value: "week", label: "This Week" },
  { value: "month", label: "This Month" },
  { value: "all", label: "All Time" }
];

const ACTIVE_CAMPAIGNS = "Active Campaigns";
// Same names, colors and status codes as these cards on the other pages.
const LEAD_CARDS: { label: string; color: string; status: string }[] = [
  { label: "Follow Ups", color: "text-[#0084FF]", status: "FOLLOWUP" },
  { label: "Call Backs", color: "text-[#FF8C00]", status: "CALL_BACK" },
  { label: "RNR", color: "text-[#FF0000]", status: "RNR" },
  { label: "Low Budget", color: "text-[#B45309]", status: "LOW_BUDGET" },
  { label: "Other Requirement", color: "text-slate-700", status: "OTHER_REQUIREMENT" },
  { label: "Not Interested", color: "text-[#FF0000]", status: "NOT_INTERESTED" }
];

export default function MarketingLeadDashboard() {
  const [dateRange, setDateRange] = useState<DatePreset>("all");
  const [customRange, setCustomRange] = useState<DateRangeValue | null>(null);
  const [source, setSource] = useState("ALL");
  const [selectedCard, setSelectedCard] = useState<string | null>(null);

  const bounds = presetBounds(dateRange, customRange);
  const sourceBucket = AD_SOURCES.filter(s => source === "ALL" || source === s);
  const filters = { ...bounds, sourceBucket, excludeBulkUpload: true };
  const filtersKey = JSON.stringify(filters);

  // null = not loaded yet (or it failed), so a card never shows a false 0.
  const [rows, setRows] = useState<LeadBreakdownRow[] | null>(null);
  const [campaigns, setCampaigns] = useState<MarketingProjectStats["activeCampaignList"] | null>(null);
  const [leadsLoading, setLeadsLoading] = useState(true);
  const [campaignsLoading, setCampaignsLoading] = useState(true);
  const { liveVersion, isBackground } = useLiveRefresh("leads", "adspend");
  useEffect(() => {
    const background = isBackground();
    let cancelled = false;
    if (!background) {
      setLeadsLoading(true);
      setCampaignsLoading(true);
    }
    // A failed background refresh keeps the numbers already on screen.
    apiGetLeadBreakdown(filters)
      .then(result => { if (!cancelled) setRows(result); })
      .catch(() => { if (!cancelled && !background) setRows(null); })
      .finally(() => { if (!cancelled) setLeadsLoading(false); });
    apiGetMarketingProjectStats({ ...bounds, source: sourceBucket })
      .then(result => { if (!cancelled) setCampaigns(result.activeCampaignList); })
      .catch(() => { if (!cancelled && !background) setCampaigns(null); })
      .finally(() => { if (!cancelled) setCampaignsLoading(false); });
    return () => { cancelled = true; };
    // filtersKey covers the date range and source
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filtersKey, liveVersion]);

  const countOf = (status: string) =>
    rows && rows.reduce((sum, r) => (r.status === status ? sum + r.count : sum), 0);
  const cards: { label: string; color: string; value: number | null; loading: boolean }[] = [
    { label: ACTIVE_CAMPAIGNS, color: "text-slate-900", value: campaigns && campaigns.length, loading: campaignsLoading },
    ...LEAD_CARDS.map(c => ({ label: c.label, color: c.color, value: countOf(c.status), loading: leadsLoading }))
  ];

  const selectedLeadCard = LEAD_CARDS.find(c => c.label === selectedCard);
  const drillFilters: LeadListFilters = selectedLeadCard
    ? { ...filters, status: [selectedLeadCard.status] }
    : {};

  return (
    <div className="space-y-4 pb-8 animate-fade-in">
      <div className="rounded-t-2xl">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-1.5 px-4 py-2.5 text-[12.5px] bg-[#ECECEC] rounded-t-2xl">
          <div className="flex items-center gap-1.5 font-bold text-slate-900">
            <span className="font-normal text-slate-900">Date Range</span>
            <DateRangeSelect
              options={DATE_RANGE_OPTIONS}
              value={dateRange}
              customValue="custom"
              customRange={customRange}
              onPresetChange={(v) => { setDateRange(v); setCustomRange(null); }}
              onCustomApply={(r) => { setCustomRange(r); setDateRange("custom"); }}
            />
          </div>
          <div className="flex items-center gap-1.5 font-bold text-slate-900">
            <span className="font-normal text-slate-900">Source</span>
            <SearchableSelect variant="inline" className="[&>svg]:text-slate-900 [&>svg]:stroke-[2.5]" options={SOURCE_OPTIONS} value={source} onChange={setSource} searchPlaceholder="Search source..." />
          </div>
        </div>

        <div className="flex md:grid md:grid-cols-7 gap-[3px] pb-1 overflow-x-auto min-w-full">
          {cards.map(c => {
            const isActive = selectedCard === c.label;
            return (
              <button
                key={c.label}
                onClick={() => setSelectedCard(prev => (prev === c.label ? null : c.label))}
                className={`shadow-[0_2px_2px_rgba(0,0,0,0.25)] px-4 py-3.5 flex flex-col justify-between min-h-[108px] min-w-[110px] md:min-w-0 flex-1 text-left group transition-colors ${
                  isActive ? "bg-blue-50" : "bg-white hover:bg-slate-50"
                }`}
              >
                <span className="text-[12.5px] font-normal text-slate-500">{c.label}</span>
                <span className="flex items-center justify-between mt-1.5">
                  <span className={`text-[20px] leading-7 font-bold ${c.color}`}>{c.loading ? <LineSkeleton width={32} height={18} /> : c.value ?? "—"}</span>
                  <ChevronRight className={`h-3 w-3 text-slate-600 shrink-0 transition-transform ${isActive ? "rotate-90 text-blue-500" : ""}`} />
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {selectedCard === ACTIVE_CAMPAIGNS ? (
        <ActiveCampaignsList campaigns={campaigns ?? []} resetKey={filtersKey} onClose={() => setSelectedCard(null)} />
      ) : (
        <LeadDrillDownPanel title={selectedCard} baseFilters={drillFilters} onClose={() => setSelectedCard(null)} />
      )}

      <MarketingLeadCharts rows={rows ?? []} loading={leadsLoading} failed={rows === null} bounds={bounds} />
    </div>
  );
}
