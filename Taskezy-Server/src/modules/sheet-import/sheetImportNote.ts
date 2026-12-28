import type { SheetLeadRow } from "./sheet-import.lead-ingest";

/**
 * The Activity History note for a lead imported from the Google Ads sheet, or
 * null when it needs none. Only genuine prior sales activity (Status/Remarks,
 * from before this lead was in Taskezy) is worth an agent reading; the sheet's
 * ad-attribution fields are purely technical and stay out of it.
 *
 * A lead with no linked property always gets the note: it is the only place
 * the sheet tab's name is stored, and the "Google sheet not linked" alert, the
 * waiting-leads reminder and the property page's "Leads waiting" list all find
 * the lead by it (see unlinkedSourceAlert.ts, waitingLeadsReminder.ts,
 * leads.repository.ts findLeadsWaitingForProperty).
 */
export function sheetImportNote(row: Pick<SheetLeadRow, "sourceSheet" | "status" | "remarks">, hasProperty: boolean): string | null {
  const history = [
    row.status ? `Prior status: ${row.status}` : null,
    row.remarks ? `Remarks: ${row.remarks}` : null
  ].filter((v): v is string => Boolean(v));

  if (history.length === 0 && (hasProperty || !row.sourceSheet)) return null;
  return [`Imported from Google Ads lead-form sheet (${row.sourceSheet || "unknown project"}).`, history.join(" · ")]
    .filter(Boolean)
    .join(" ");
}
