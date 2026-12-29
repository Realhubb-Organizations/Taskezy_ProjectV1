// HR sees every lead, with full phone numbers and emails, but changes none.
// Same rule as the website's lib/viewOnlyAccess.ts; the server enforces it
// (config/viewOnlyAccess.ts), here it only decides what each screen shows.
// Marketing is view-only on the website too, but its pages aren't in the app yet.
type AccessUser = { role: string; department?: string | null };

/** An ordinary AGENT account whose department is HR. An Admin keeps full access whatever their department. */
export const isHr = (u: AccessUser) => u.role === "AGENT" && u.department === "HR";

/** Reads what an Admin reads. For showing things only: buttons that change something keep using isAdmin. */
export const seesAllLeads = (u: AccessUser) => u.role === "ADMIN" || isHr(u);

/** The CRM pages HR may open (website HR_PAGES). */
export const HR_PAGES = ["Dashboard", "Properties", "Leads", "Data Calling", "Reports"] as const;
