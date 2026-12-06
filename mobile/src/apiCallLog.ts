// Call Log page (website crm/call-log/page.tsx → apiListCallLogPage).
// Same endpoint and query names: GET /api/v1/call-log.
import { requestEnvelope } from "./api";

export interface ApiCallLogRow {
  id: string;
  userId: string;
  userName: string;
  phoneNumber: string;
  leadId: string | null;
  leadName: string | null;
  callType: string;
  callDate: string;
  durationSeconds: number;
}

export async function apiListCallLogPage(
  page: number,
  pageSize: number,
  filters: { dateFrom?: string; dateTo?: string; sortDir?: "asc" | "desc"; userId?: string[] } = {}
): Promise<{ rows: ApiCallLogRow[]; totalCount: number; totalPages: number }> {
  const parts = [`page=${page}`, `pageSize=${pageSize}`];
  if (filters.dateFrom) parts.push(`dateFrom=${filters.dateFrom}`);
  if (filters.dateTo) parts.push(`dateTo=${filters.dateTo}`);
  if (filters.sortDir) parts.push(`sortDir=${filters.sortDir}`);
  filters.userId?.forEach(id => parts.push(`userId=${encodeURIComponent(id)}`));
  const { data, meta } = await requestEnvelope<ApiCallLogRow[]>(`/api/v1/call-log?${parts.join("&")}`);
  return { rows: data, totalCount: meta?.totalCount ?? data.length, totalPages: meta?.totalPages ?? 1 };
}
