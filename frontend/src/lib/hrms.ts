import { apiGetHrmsPass } from "@/lib/apiClient";

// HRMS is Dastak, a separate app at its own address (hrms.taskezy.in), opened
// in the same tab. Only the accounts in NEXT_PUBLIC_HRMS_EMAILS see the link;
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

// Opens HRMS in this tab already signed in, with a one-time pass from the
// server (Taskezy-Server modules/hrms). The pass goes after the #, which the
// browser never sends to a server. If no pass can be made, HRMS opens on its
// own sign-in page instead.
export async function openHrms(url: string): Promise<void> {
  try {
    const { pass } = await apiGetHrmsPass();
    window.location.assign(`${url}/#taskezy-pass=${encodeURIComponent(pass)}`);
  } catch {
    window.location.assign(url);
  }
}

// Signing out of Taskezy passes through HRMS, which ends its own session in
// this browser and sends the person back to Taskezy's sign-in page.
export function hrmsSignOutUrl(email?: string | null): string | null {
  const url = hrmsUrlFor(email);
  return url ? `${url}/#taskezy-signout` : null;
}
