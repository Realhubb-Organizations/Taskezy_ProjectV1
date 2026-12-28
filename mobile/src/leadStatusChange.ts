// Saving a lead's new status — the website's updateLeadStatus (AppContext).
// Shared by Lead details and the Dashboard's Pending Tasks rows.
import { apiUpdateLeadStatus } from "./api";
import { LeadStatus, STATUS_TO_CODE } from "./leadStatus";

/**
 * The status code as people see it, sent as "what you saw": an unassigned
 * lead shows as New Lead everywhere (the server compares it the same way).
 */
export const shownStatusCode = (code: string | null | undefined): string | undefined =>
  code === "UNASSIGNED" ? "NEW_LEAD" : code ?? undefined;

/** `lead` is the lead as shown when the status was picked; its status_code is sent as "what you saw". */
export async function changeLeadStatus(lead: { id: string; status_code?: string | null }, next: LeadStatus): Promise<void> {
  await apiUpdateLeadStatus(lead.id, STATUS_TO_CODE[next], shownStatusCode(lead.status_code));
}
