// A Data Calling lead's call result as the website shows it (frontend
// lib/callSubStatus.ts normalizeCallResult / anySubStatusOf, and the Data
// Calling page's callResultLabel). Old values from before migration 068:
// Called = RNR, Wrong Number = Not Reachable · Invalid Number. "—" = none.

const CALL_STATUSES = ["Connected", "Call Back", "RNR", "Not Reachable"];
const NOT_REACHABLE_SUBS = ["Switch Off", "Invalid Number", "Never Responded", "Out of Service"];
const list = (values: string[]) => values.map(v => `'${v}'`).join(", ");

/** Call Status: Connected / Call Back / RNR / Not Reachable, or "—". */
export const DC_CALL_RESULT_SQL = (a: string) => `(CASE
  WHEN ${a}.call_status = 'Called' THEN 'RNR'
  WHEN ${a}.call_status = 'Wrong Number' THEN 'Not Reachable'
  WHEN ${a}.call_status IN (${list(CALL_STATUSES)}) THEN ${a}.call_status
  ELSE '—' END)`;

/** Qualification Status: the sub-status that belongs to the call status, or "—". */
export const DC_SUB_RESULT_SQL = (a: string) => `(CASE
  WHEN ${a}.call_status = 'Wrong Number' THEN 'Invalid Number'
  WHEN ${a}.call_status = 'Connected' AND ${a}.call_sub_status IN ('Qualified', 'Unqualified') THEN ${a}.call_sub_status
  WHEN ${a}.call_status = 'Not Reachable' AND ${a}.call_sub_status IN (${list(NOT_REACHABLE_SUBS)}) THEN ${a}.call_sub_status
  ELSE '—' END)`;

/** Call Result: "Connected · Qualified", "RNR", "—". */
export const DC_RESULT_LABEL_SQL = (a: string) => `(CASE
  WHEN ${DC_SUB_RESULT_SQL(a)} <> '—' THEN ${DC_CALL_RESULT_SQL(a)} || ' · ' || ${DC_SUB_RESULT_SQL(a)}
  ELSE ${DC_CALL_RESULT_SQL(a)} END)`;

/** The lead's Data Calling property name, else its main property's ("" counts as none), else "Not set". */
export const DC_PROPERTY_NAME_SQL = (a: string) => `COALESCE(
  (SELECT NULLIF(pr.name, '') FROM properties pr WHERE pr.id = ${a}.data_calling_property_id),
  (SELECT NULLIF(pr.name, '') FROM properties pr WHERE pr.id = ${a}.property_id),
  'Not set')`;

/** The salesperson's name, as the list shows it (assigned_agent_name). */
export const AGENT_NAME_SQL = (a: string) =>
  `(SELECT ux.first_name || COALESCE(' ' || ux.last_name, '') FROM users ux WHERE ux.id = ${a}.assigned_agent_id)`;

/** `%text%` for ILIKE, with %, _ and \ matched as themselves (the page searched plain text). */
export const ilikeContains = (text: string) => `%${text.replace(/[\\%_]/g, c => `\\${c}`)}%`;
