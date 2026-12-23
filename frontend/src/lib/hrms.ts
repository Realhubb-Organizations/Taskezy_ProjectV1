import { apiGetHrmsPass } from "@/lib/apiClient";

// HRMS is Dastak, a separate app at its own address (hrms.taskezy.in), shown
// inside Taskezy's own page at /hrms so people find it next to everything else
// (Dastak ADR 0046). Only the accounts in NEXT_PUBLIC_HRMS_EMAILS see the link;
// with either setting empty nobody does, and the sidebar and Home stay exactly
// as before. Dastak checks its own accounts too, so this list only decides who
// sees the link, not who can get in.
const HRMS_URL = (process.env.NEXT_PUBLIC_HRMS_URL ?? "").trim().replace(/\/+$/, "");
const HRMS_EMAILS = (process.env.NEXT_PUBLIC_HRMS_EMAILS ?? "")
  .split(",")
  .map(email => email.trim().toLowerCase())
  .filter(Boolean);

export function hrmsUrlFor(email?: string | null): string | null {
  if (!HRMS_URL || !email) return null;
  return HRMS_EMAILS.includes(email.trim().toLowerCase()) ? HRMS_URL : null;
}

// Taskezy's page that shows HRMS inside its own layout.
export const HRMS_PAGE = "/hrms";

// The address to show inside the /hrms page, already signed in with a
// one-time pass from the server (Taskezy-Server modules/hrms). The pass goes
// after the #, which the browser never sends to a server; "?in=taskezy" tells
// Dastak it sits inside Taskezy. If no pass can be made, HRMS shows its own
// sign-in page instead.
export async function hrmsFrameSrc(url: string): Promise<string> {
  try {
    const { pass } = await apiGetHrmsPass();
    return `${url}/?in=taskezy#taskezy-pass=${encodeURIComponent(pass)}`;
  } catch {
    return `${url}/?in=taskezy`;
  }
}

// Signing out of Taskezy passes through HRMS, which ends its own session in
// this browser and sends the person back to Taskezy's sign-in page.
export function hrmsSignOutUrl(email?: string | null): string | null {
  const url = hrmsUrlFor(email);
  return url ? `${url}/#taskezy-signout` : null;
}
