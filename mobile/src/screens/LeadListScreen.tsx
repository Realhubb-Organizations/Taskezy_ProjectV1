// Opened by tapping a number box: the real leads behind that count, using the
// same filters as the web drill-down panel (LeadDrillDownPanel.tsx), so the
// list always matches its box. The table itself is LeadDrillTable.
import React from "react";
import { apiGetDistinctCampaigns, apiListLeadsPage, LeadListFilters } from "../api";
import type { SessionUser } from "../helpers";
import LeadDrillTable from "../components/LeadDrillTable";

export default function LeadListScreen({ title, filters, user, rangeLabel, onOpenLead, onClose, onLeadsChanged }: {
  title: string;
  filters: LeadListFilters;
  user: SessionUser;
  rangeLabel: string;
  onOpenLead: (id: string) => void;
  /** Close ✕ — back to the page the box was on. */
  onClose?: () => void;
  /** A lead's status was changed in the table. */
  onLeadsChanged?: () => void;
}) {
  return (
    <LeadDrillTable<LeadListFilters>
      title={title}
      desc={`(${rangeLabel})`}
      filters={filters}
      fetchPage={apiListLeadsPage}
      fetchCampaigns={apiGetDistinctCampaigns}
      user={user}
      onOpenLead={onOpenLead}
      onClose={onClose}
      onLeadsChanged={onLeadsChanged}
    />
  );
}
