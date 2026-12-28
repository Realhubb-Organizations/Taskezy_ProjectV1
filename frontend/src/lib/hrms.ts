import { apiGetHrmsPass } from "@/lib/apiClient";

// HRMS is Dastak, a separate app at its own address (hrms.taskezy.in), shown
// inside Taskezy's own page at /hrms so people find it next to everything else
// (Dastak ADR 0046). Who sees the link is the server's answer on sign-in
// (can_open_hrms, from its own HRMS_EMAILS), so no list of emails is built
// into the website where anyone could read it. With NEXT_PUBLIC_HRMS_URL empty
// nobody sees it. Dastak checks its own accounts too, so this only decides who
// sees the link, not who can get in.
const HRMS_URL = (process.env.NEXT_PUBLIC_HRMS_URL ?? "").trim().replace(/\/+$/, "");

/** HRMS's address for this person, or null when the server says they may not open it. */
export function hrmsUrlFor(user?: { canOpenHrms?: boolean } | null): string | null {
  return HRMS_URL && user?.canOpenHrms ? HRMS_URL : null;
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
export function hrmsSignOutUrl(user?: { canOpenHrms?: boolean } | null): string | null {
  const url = hrmsUrlFor(user);
  return url ? `${url}/#taskezy-signout` : null;
}
