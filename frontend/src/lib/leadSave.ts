// Upload New Lead saves on the server first; these are the messages it shows
// when the server refuses (context/AppContext.tsx's addLead).

export function duplicateLeadMessage(phone: string): string {
  return `Compliance Violation: Lead with phone number ${phone.startsWith("+") ? phone : `+91-${phone}`} already exists in database partition.`;
}

/** 409 is the server's duplicate-phone refusal (leads.service.ts's createLead). */
export function leadSaveError(err: unknown, phone: string): string {
  const status = (err as { status?: unknown } | null)?.status;
  if (status === 409) return duplicateLeadMessage(phone);
  if (typeof status === "number" && err instanceof Error && err.message) return err.message;
  return "Could not save this lead. Please try again.";
}
