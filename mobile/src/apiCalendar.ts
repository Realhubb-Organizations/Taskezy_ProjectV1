// CRM Calendar (website crm/calendar/page.tsx → apiListCalendarEventsPage).
// The month on screen is fetched by date range: GET /api/v1/calendar-events.
import { requestEnvelope } from "./api";

export interface ApiCalendarEventRow {
  id: string;
  system: "CRM" | "HRMS" | "FINANCE" | "ADMIN";
  event_type: string;
  title: string;
  event_date: string;
  event_time: string | null;
  description: string | null;
  lead_id: string | null;
  created_by_id: string | null;
  created_by_name: string | null;
  amount: string | null;
  attendee_names: string[];
}

/** Same shape as the website's mapApiCalendarEventToFrontend (only what the page uses). */
export interface CalendarEvent {
  id: string;
  system: ApiCalendarEventRow["system"];
  type: string;
  title: string;
  date: string; // YYYY-MM-DD
  time?: string;
  description?: string;
  leadId?: string;
  createdBy?: string;
}

export function mapCalendarEvent(row: ApiCalendarEventRow): CalendarEvent {
  return {
    id: row.id,
    system: row.system,
    type: row.event_type,
    title: row.title,
    date: row.event_date.slice(0, 10),
    time: row.event_time ? row.event_time.slice(0, 5) : undefined, // "16:21:00" → "16:21"
    description: row.description || undefined,
    leadId: row.lead_id || undefined,
    createdBy: row.created_by_name || undefined
  };
}

export async function apiListCalendarEventsPage(
  page: number,
  pageSize: number,
  filters: { dateFrom?: string; dateTo?: string } = {}
): Promise<{ rows: ApiCalendarEventRow[]; totalCount: number }> {
  const parts = [`page=${page}`, `pageSize=${pageSize}`];
  if (filters.dateFrom) parts.push(`dateFrom=${filters.dateFrom}`);
  if (filters.dateTo) parts.push(`dateTo=${filters.dateTo}`);
  const { data, meta } = await requestEnvelope<ApiCalendarEventRow[]>(`/api/v1/calendar-events?${parts.join("&")}`);
  return { rows: data, totalCount: meta?.totalCount ?? data.length };
}
