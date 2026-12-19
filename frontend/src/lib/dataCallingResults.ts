import type { Lead } from "@/context/AppContext";
import { isQualifiedCall } from "./callSubStatus";

/**
 * Data Calling "Not Qualified": a lead that has been called but isn't
 * Connected + Qualified — Connected-Unqualified, Connected with no sub-status
 * yet, Call Back, RNR, Not Reachable. Leads nobody has called yet
 * aren't counted. Same rule as the server (qualifiedLeads.ts CALL_NOT_QUALIFIED_SQL).
 */
export const isCallNotQualified = (l: Pick<Lead, "callStatus" | "callSubStatus">): boolean => !!l.callStatus && !isQualifiedCall(l);

/**
 * When a Data Calling lead's result (Connected / Qualified / Unqualified /
 * RNR) counts: the moment its call status was last set (migration 059), or
 * its upload time for a lead from before that was recorded. Same rule as the
 * Reports Team report (teamReport.routes.ts CALL_RESULT_AT_SQL), so an
 * agent's calls on 19 Nov to leads uploaded on 13 Nov count on 19 Nov.
 */
export const callResultAt = (l: Pick<Lead, "callStatusAt" | "createdAtStr">): string | undefined => l.callStatusAt || l.createdAtStr;

// Data Calling Analytics' Performance rows are counted on the server
// (Taskezy-Server modules/reports/dataCallingAnalytics.ts).
