// Everyone emailed when a Manager exports leads from the Leads page
// (modules/leads/leadExport.ts).
export const LEAD_EXPORT_NOTIFY_EMAILS = [
  "tech@realhubb.in",
  "sanjeev@realhubb.in"
];

/** Most leads one export can hold; past this the Manager narrows the filters. */
export const LEAD_EXPORT_MAX_ROWS = 50_000;
