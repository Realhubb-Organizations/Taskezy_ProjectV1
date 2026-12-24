// The Data Calling page's server filters — a copy of the website's
// frontend/src/lib/dataCallingFilters.ts, so the phone asks for exactly the
// same leads as the website's table and card lists.
import type { LeadListFilters } from "./api";

/** The Data Calling page's 8 cards, in the order they show. */
export const DATA_CALLING_CARDS = [
  "Total Leads Assigned", "Calls Made", "Qualified Leads", "Call Back", "RNR", "Not Reachable", "Unqualified", "Not Qualified"
] as const;
export type DataCallingCard = (typeof DATA_CALLING_CARDS)[number];

/** YYYY-MM-DD bounds; both undefined = All Time (helpers serverDateBounds). */
export interface DateBounds { dateFrom?: string; dateTo?: string }

export interface DataCallingTableState {
  search: string;
  callResults: string[];
  qualifications: string[];
  agents: string[];
  subSources: string[];
  properties: string[];
  /** The Date Range card (leads by upload day). */
  cardRange: DateBounds;
  /** The toolbar calendar, also by upload day. */
  calendar: { start: string; end: string } | null;
}

const later = (a?: string, b?: string) => (a && b ? (a > b ? a : b) : a ?? b);
const earlier = (a?: string, b?: string) => (a && b ? (a < b ? a : b) : a ?? b);

/** The server filters for the Data Calling table: the days in both the Date Range card and the calendar. */
export function dataCallingTableFilters(s: DataCallingTableState): LeadListFilters {
  return {
    dataCallingOnly: true,
    search: s.search.trim() || undefined,
    searchIn: "name",
    dcCallResult: s.callResults,
    dcQualification: s.qualifications,
    agentName: s.agents,
    subSource: s.subSources,
    dcProperty: s.properties,
    dateFrom: later(s.cardRange.dateFrom, s.calendar?.start),
    dateTo: earlier(s.cardRange.dateTo, s.calendar?.end)
  };
}

/** A card's list: the card's own rule, on the card's day (upload day, result day or call day). */
export function dataCallingCardFilters(card: DataCallingCard, range: DateBounds): LeadListFilters {
  const result = { dataCallingOnly: true, resultFrom: range.dateFrom, resultTo: range.dateTo };
  switch (card) {
    case "Total Leads Assigned": return { dataCallingOnly: true, assignedOnly: true, dateFrom: range.dateFrom, dateTo: range.dateTo };
    case "Calls Made": return { dataCallingOnly: true, calledAny: true, calledFrom: range.dateFrom, calledTo: range.dateTo };
    case "Qualified Leads": return { ...result, dcQualification: ["Qualified"] };
    case "Unqualified": return { ...result, dcQualification: ["Unqualified"] };
    case "Call Back": return { ...result, dcCallResult: ["Call Back"] };
    case "RNR": return { ...result, dcCallResult: ["RNR"] };
    case "Not Reachable": return { ...result, dcCallResult: ["Not Reachable"] };
    // Called (any result) but not Connected + Qualified.
    case "Not Qualified": return { ...result, callNotQualified: true, dcCallResult: ["Connected", "Call Back", "RNR", "Not Reachable"] };
    default: {
      const unknown: never = card;
      throw new Error(`Unknown Data Calling card: ${String(unknown)}`);
    }
  }
}
