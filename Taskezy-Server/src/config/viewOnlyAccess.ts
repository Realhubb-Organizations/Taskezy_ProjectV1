// Marketing and HR (16 Dec 2026): they see every lead, with full phone
// numbers and emails, but change none, except that Marketing may reassign
// leads (20 Dec 2026). They are ordinary role AGENT accounts
// whose department says so; an Admin keeps full access whatever their
// department. frontend/src/lib/viewOnlyAccess.ts mirrors this for the pages.
export const VIEW_ONLY_DEPARTMENTS = ["MARKETING", "HR"] as const;
export type ViewOnlyDepartment = (typeof VIEW_ONLY_DEPARTMENTS)[number];

export function isViewOnly(user: { role: string; department: string | null }): boolean {
  return user.role === "AGENT" && VIEW_ONLY_DEPARTMENTS.some(d => d === user.department);
}

/** May move any lead to any sales person. Sales managers are separate: only their own team's leads (leads.service.ts). */
export function canReassignAnyLead(user: { role: string; department: string | null }): boolean {
  return user.role === "ADMIN" || (isViewOnly(user) && user.department === "MARKETING");
}
