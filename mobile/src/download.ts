// CSV downloads, the phone way: the same file the website saves (same
// columns, quoting and file name — website lib/csv.ts), written to the app's
// cache and handed to the Android share sheet (save to Files / Drive /
// WhatsApp…).
//
// Reports page downloads also leave a record first (POST /api/v1/reports/exports,
// website downloadReportCsv) so Reports → Download History matches the web —
// if the record can't be saved the file isn't made, same as the website.
// The Campaigns page downloads don't record anything (the website's don't either).
import * as Sharing from "expo-sharing";
import { request } from "./api";
import { exportFile } from "./exportFiles";
import type { SessionUser } from "./helpers";
import { isHr } from "./viewOnlyAccess";

export type CsvCell = string | number | null | undefined;

/** Website ReportExportFilters: the filters as people read them (labels, not ids). */
export type ReportExportFilters = Record<string, string | number | boolean | string[] | null>;

/** Same text as the website's CSV (every cell quoted, "" for quotes, \n lines). */
export function csvText(header: string[], rows: CsvCell[][]): string {
  return [header, ...rows]
    .map(row => row.map(cell => `"${String(cell ?? "").replace(/"/g, '""')}"`).join(","))
    .join("\n");
}

/** Writes the file to the cache and opens the share sheet. */
export async function shareTextFile(fileName: string, content: string, mimeType = "text/csv"): Promise<void> {
  const file = exportFile(fileName);
  if (file.exists) file.delete();
  file.create();
  await file.write(content);
  if (!(await Sharing.isAvailableAsync())) throw new Error("Sharing isn't available on this phone.");
  await Sharing.shareAsync(file.uri, { mimeType, dialogTitle: fileName });
}

export function downloadCsv(fileName: string, header: string[], rows: CsvCell[][]): Promise<void> {
  return shareTextFile(fileName, csvText(header, rows));
}

/** POST /api/v1/reports/exports — who downloaded which report (website apiRecordReportExport). */
export function apiRecordReportExport(input: { report: string; fileName?: string; rowCount?: number; filters?: ReportExportFilters }): Promise<{ recorded: boolean }> {
  return request<{ recorded: boolean }>("/api/v1/reports/exports", { method: "POST", body: JSON.stringify(input) });
}

/** Reports page downloads: record first, then the file (website downloadReportCsv). */
export async function downloadReportCsv(report: string, filters: ReportExportFilters, fileName: string, header: string[], rows: CsvCell[][]): Promise<void> {
  await apiRecordReportExport({ report, fileName, rowCount: rows.length, filters });
  await downloadCsv(fileName, header, rows);
}

// ---------- Masking inside exported files (website lib/maskPII.ts) ----------
// The website's maskPhone() masks for everyone except HR and the one exempt account;
// the screens decide when to call it (e.g. only for non-Admins).

const PHONE_UNMASKED_EMAILS = ["santosh@realhubb.in"];

export function maskPhone(phone: string, user: SessionUser): string {
  if (isHr(user)) return phone;
  if (PHONE_UNMASKED_EMAILS.includes(user.email.trim().toLowerCase())) return phone;
  const digits = phone.replace(/\D/g, "");
  const plus = phone.trim().startsWith("+") ? "+" : "";
  if (digits.length <= 4) return "•".repeat(digits.length || 4);
  return `${plus}${digits.slice(0, 2)}${"•".repeat(digits.length - 4)}${digits.slice(-2)}`;
}

export function maskEmail(email: string): string {
  const at = email.indexOf("@");
  if (at <= 0) return "••••";
  const name = email.slice(0, at);
  const visible = name.slice(0, Math.min(2, name.length));
  return `${visible}${"•".repeat(Math.max(name.length - visible.length, 2))}${email.slice(at)}`;
}

/** Website wording for a failed download. */
export const DOWNLOAD_FAILED = "Couldn't start the download. Please try again.";

/** Was the person just closing the share sheet? (Not an error.) */
export const isShareCancel = (err: unknown) => err instanceof Error && /cancel/i.test(err.message);
