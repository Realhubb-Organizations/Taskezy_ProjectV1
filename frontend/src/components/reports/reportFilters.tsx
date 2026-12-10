"use client";

import React from "react";
import { PlatformLabel } from "@/components/icons/ContactIcons";
import type { MarketingSource } from "@/lib/apiClient";
import type { DropdownOption } from "@/components/ui/SearchableDropdown";
import { isLeadAssignableUser } from "@/lib/leadAssignment";

// The Source and Property filter options every report shares (Team,
// Manager and Marketing Reports) — one list, so the reports can't drift
// apart in what they offer or what they call it.

export const REPORT_SOURCE_OPTIONS: { value: MarketingSource; label: string }[] = [
  { value: "GOOGLE", label: "Google Ads" },
  { value: "META", label: "Meta Ads" },
  { value: "DATA", label: "Data Calling" }
];

/** Source option text with its platform icon ("Data Calling" gets the sheet icon). */
export const renderReportSourceLabel = (label: string) => (
  <PlatformLabel text={label} classifyBy={label === "Data Calling" ? "Data" : label} />
);

/** Property option for leads with no property set. */
export const PROPERTY_NOT_SET = "Not set";

/** Property names, A→Z, then "Not set". */
export function reportPropertyOptions(properties: { name: string }[]): string[] {
  return [...properties.map(p => p.name).sort((a, b) => a.localeCompare(b)), PROPERTY_NOT_SET];
}

/** The picked property names → the server's propertyId / noProperty filters. */
export function propertyFilterParams(picked: string[], properties: { id: string; name: string }[]): { propertyId?: string[]; noProperty?: boolean } {
  const ids = properties.filter(p => picked.includes(p.name)).map(p => p.id);
  return {
    ...(ids.length > 0 ? { propertyId: ids } : {}),
    ...(picked.includes(PROPERTY_NOT_SET) ? { noProperty: true } : {})
  };
}

interface TeamUser {
  id: string;
  name: string;
  role: string;
  role_type?: "Manager" | "Member";
  managerId?: string;
  status?: string;
  department?: string;
}

/**
 * The Team filter: every salesperson by name, listed under their team
 * ("Neha's team": Neha, then everyone reporting to her), so a report can be
 * narrowed to a whole team (tick the heading) or to individual people.
 * Values are user ids. Admins see every team plus "No team" (people with no
 * manager); a Manager sees only their own team.
 */
export function reportTeamOptions(users: TeamUser[], viewer: { isAdmin: boolean; userId?: string }): DropdownOption[] {
  const people = users.filter(isLeadAssignableUser);
  const byName = (a: TeamUser, b: TeamUser) => a.name.localeCompare(b.name);
  const allManagers = people.filter(u => u.role_type === "Manager").sort(byName);
  const managers = viewer.isAdmin ? allManagers : allManagers.filter(m => m.id === viewer.userId);
  const options: DropdownOption[] = [];
  for (const m of managers) {
    const group = `${m.name}'s team`;
    options.push({ value: m.id, label: m.name, group });
    people.filter(u => u.managerId === m.id && u.id !== m.id).sort(byName)
      .forEach(u => options.push({ value: u.id, label: u.name, group }));
  }
  if (viewer.isAdmin) {
    const managerIds = new Set(allManagers.map(m => m.id));
    people.filter(u => !managerIds.has(u.id) && (!u.managerId || !managerIds.has(u.managerId))).sort(byName)
      .forEach(u => options.push({ value: u.id, label: u.name, group: "No team" }));
  }
  return options;
}
