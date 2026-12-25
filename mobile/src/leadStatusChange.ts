// Saving a lead's new status — the website's updateLeadStatus (AppContext):
// the status itself, plus the calendar entry it adds for Booked and EOI.
// Shared by Lead details and the Dashboard's Pending Tasks rows.
import { Alert } from "react-native";
import { apiCreateCalendarEvent, apiUpdateLeadStatus } from "./api";
import { toYMD } from "./helpers";
import { LeadStatus, STATUS_TO_CODE } from "./leadStatus";

/** Shown when the main save worked but its calendar entry didn't. */
export const CALENDAR_ENTRY_FAILED = "Saved, but the calendar entry couldn't be added.";

/**
 * The status code as people see it, sent as "what you saw": an unassigned
 * lead shows as New Lead everywhere (the server compares it the same way).
 */
export const shownStatusCode = (code: string | null | undefined): string | undefined =>
  code === "UNASSIGNED" ? "NEW_LEAD" : code ?? undefined;

/** `lead` is the lead as shown when the status was picked; its status_code is sent as "what you saw". */
export async function changeLeadStatus(lead: { id: string; name: string; property_name?: string | null; status_code?: string | null }, next: LeadStatus): Promise<void> {
  await apiUpdateLeadStatus(lead.id, STATUS_TO_CODE[next], shownStatusCode(lead.status_code));
  if (next === "Booked" || next === "EOI") {
    apiCreateCalendarEvent({
      system: "CRM",
      eventType: next === "Booked" ? "BOOKING" : "EOI",
      title: next === "Booked" ? `Booking Finalized — ${lead.name}` : `EOI Submitted — ${lead.name}`,
      date: toYMD(new Date()),
      description: next === "Booked" ? `${lead.property_name || "Property"} • Sent for booking approval` : `${lead.property_name || "Property"} • Expression of interest recorded.`,
      leadId: lead.id
    }).catch(err => {
      // The status is saved; the website only logs this — here the user is told.
      console.warn("Could not add the calendar entry:", err);
      Alert.alert("Calendar", CALENDAR_ENTRY_FAILED);
    });
  }
}
