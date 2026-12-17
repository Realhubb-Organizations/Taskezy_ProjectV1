"use client";

import React from "react";
import { PlatformLabel } from "@/components/icons/ContactIcons";
import TablePagination, { usePagination } from "@/components/ui/TablePagination";
import { formatCurrency } from "@/lib/reportMetrics";
import type { MarketingProjectStats } from "@/lib/apiClient";

// The campaigns behind an "Active Campaigns" card — Reports → Marketing and
// the Marketing Dashboard.
export default function ActiveCampaignsList({ campaigns, resetKey, onClose }: {
  campaigns: MarketingProjectStats["activeCampaignList"];
  /** Back to page 1 when this changes (the page's filters). */
  resetKey: string;
  onClose: () => void;
}) {
  const { pageRows, paginationProps } = usePagination(campaigns, 10, resetKey);
  return (
    <div className="bg-white rounded-2xl shadow-md border border-slate-100 animate-fade-in overflow-clip">
      <div className="sticky-card-head px-4 py-3 border-b border-slate-100 flex items-center justify-between">
        <h3 className="ui-title">Active Campaigns</h3>
        <button onClick={onClose} className="text-[11px] font-bold text-slate-400 hover:text-slate-700">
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
            {pageRows.length === 0 ? (
              <tr><td colSpan={3} className="px-4 py-8 text-center text-slate-400 italic">No active campaigns for these filters.</td></tr>
            ) : (
              pageRows.map(c => (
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
      <TablePagination {...paginationProps} rowLabel="Campaign" />
    </div>
  );
}
