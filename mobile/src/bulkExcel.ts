// Excel helpers for the bulk upload screens — the phone version of the
// website's exceljs code in UploadLeadsModal.tsx (Data Calling) and
// AddLeadModal.tsx (Leads, Bulk Upload). Same template columns and file
// name, same header matching: the column order follows the template by
// default, but a header that contains "name" / "mobile" or "phone" / "email"
// (any case) is used instead, so a re-ordered sheet still reads correctly.
// Rows with neither a name nor a phone are dropped; nothing else is checked
// here — the server checks every row and reports skipped rows back.
import * as XLSX from "xlsx";
import * as DocumentPicker from "expo-document-picker";
import * as Sharing from "expo-sharing";
import { File } from "expo-file-system";
import { exportFile } from "./exportFiles";

export interface PickedFile { name: string; uri: string }

/** Website file input accept=".xlsx,.xls". */
const EXCEL_TYPES = [
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.ms-excel",
  // Some Android apps (WhatsApp, Drive downloads) label .xlsx files this way;
  // anything that isn't a spreadsheet fails to read and shows the website's error.
  "application/octet-stream"
];

export async function pickExcelFile(): Promise<PickedFile | null> {
  const res = await DocumentPicker.getDocumentAsync({ type: EXCEL_TYPES, copyToCacheDirectory: true, multiple: false });
  if (res.canceled || !res.assets?.[0]) return null;
  return { name: res.assets[0].name, uri: res.assets[0].uri };
}

export interface ParsedRow { name: string; phone: string; email: string }

const cellText = (v: unknown): string => (v === null || v === undefined ? "" : String(v)).trim();

/** Reads the first sheet. `withEmail` = the Leads template (Name, Phone, Email). */
export async function parseLeadsFile(file: PickedFile, withEmail: boolean): Promise<ParsedRow[]> {
  const bytes = await new File(file.uri).bytes();
  const wb = XLSX.read(bytes, { type: "array" });
  const sheet = wb.SheetNames[0] ? wb.Sheets[wb.SheetNames[0]] : undefined;
  if (!sheet) return [];
  const grid = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, raw: true, defval: "", blankrows: false });
  if (grid.length === 0) return [];

  let nameCol = 0;
  let phoneCol = 1;
  let emailCol = 2;
  (grid[0] ?? []).forEach((cell, i) => {
    const header = cellText(cell).toLowerCase();
    if (!header) return;
    if (header.includes("name")) nameCol = i;
    if (header.includes("mobile") || header.includes("phone")) phoneCol = i;
    if (withEmail && header.includes("email")) emailCol = i;
  });

  const rows: ParsedRow[] = [];
  grid.slice(1).forEach(r => {
    const name = cellText(r[nameCol]);
    const phone = cellText(r[phoneCol]);
    const email = withEmail ? cellText(r[emailCol]) : "";
    if (name || phone) rows.push({ name, phone, email });
  });
  return rows;
}

/**
 * The website's "Download Template": Data Calling — Name, Mobile Number;
 * Leads — Name, Phone, Email; one sample row. Saved to the phone's cache and
 * handed to the share sheet (save to Files / Drive / WhatsApp).
 */
export async function shareTemplate(withEmail: boolean): Promise<void> {
  const header = withEmail ? ["Name", "Phone", "Email"] : ["Name", "Mobile Number"];
  const sample = withEmail ? ["Ravi Kumar", "9876543210", "ravi@example.com"] : ["Ravi Kumar", "9876543210"];
  const sheet = XLSX.utils.aoa_to_sheet([header, sample]);
  sheet["!cols"] = withEmail ? [{ wch: 28 }, { wch: 20 }, { wch: 28 }] : [{ wch: 28 }, { wch: 20 }];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, sheet, "Leads");
  const out = XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer;

  const file = exportFile("taskezy_bulk_leads_template.xlsx");
  if (file.exists) file.delete();
  file.create();
  await file.write(new Uint8Array(out));
  if (!(await Sharing.isAvailableAsync())) throw new Error("Sharing is not available on this phone.");
  await Sharing.shareAsync(file.uri, {
    mimeType: EXCEL_TYPES[0],
    dialogTitle: "taskezy_bulk_leads_template.xlsx",
    UTI: "org.openxmlformats.spreadsheetml.sheet"
  });
}
