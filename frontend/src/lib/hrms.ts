import { apiGetHrmsPass } from "@/lib/apiClient";
import { hrmsFrameAddress, hrmsTabAddress } from "@/lib/hrmsAddress";

// HRMS is Dastak, a separate app at its own address (hrms.taskezy.in). In a
// browser it opens in its own tab; inside the Taskezy phone app it is shown in
// Taskezy's own page at /hrms (see components/HrmsLink.tsx). Who sees the link is the server's answer on sign-in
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

// The one-time pass from the server (Taskezy-Server modules/hrms), or null
// when none can be made, in which case HRMS shows its own sign-in page.
async function hrmsPass(): Promise<string | null> {
  try {
    return (await apiGetHrmsPass()).pass;
  } catch {
    return null;
  }
}

/** The address to show inside the /hrms page, already signed in. */
export async function hrmsFrameSrc(url: string): Promise<string> {
  return hrmsFrameAddress(url, await hrmsPass());
}

/**
 * Opens HRMS in its own browser tab, signed in (owner, 2026-12-30: no second
 * menu next to Taskezy's). The tab is opened at once, while the click still
 * counts, so pop-up blockers allow it; the signed-in address follows.
 */
export function openHrmsTab(url: string): void {
  const tab = window.open("", "_blank");
  if (!tab) {
    window.open(hrmsTabAddress(url, null), "_blank", "noopener");
    return;
  }
  tab.opener = null;
  void hrmsPass().then(pass => {
    tab.location.href = hrmsTabAddress(url, pass);
  });
}

// Signing out of Taskezy passes through HRMS, which ends its own session in
// this browser and sends the person back to Taskezy's sign-in page.
export function hrmsSignOutUrl(user?: { canOpenHrms?: boolean } | null): string | null {
  const url = hrmsUrlFor(user);
  return url ? `${url}/#taskezy-signout` : null;
}
