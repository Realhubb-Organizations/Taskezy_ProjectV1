// HRMS is Dastak (hrms.taskezy.in). The one-time pass goes after the #, which
// the browser never sends to a server, so it can't end up in a log.
// "?in=taskezy" tells Dastak it is shown inside Taskezy, so it hides its own
// "back to Taskezy" link.
export const HRMS_URL = "https://hrms.taskezy.in";

/** Dastak's address inside the app, signed in with `pass` when there is one. */
export function hrmsAddress(pass: string | null): string {
  const page = `${HRMS_URL}/?in=taskezy`;
  return pass ? `${page}#taskezy-pass=${encodeURIComponent(pass)}` : page;
}

/** Whether the HRMS screen shows this address itself; anything else (maps, mail, phone) goes to its own app. */
export function staysInHrms(url: string): boolean {
  return url === HRMS_URL || url.startsWith(`${HRMS_URL}/`) || /^(about|blob|data):/.test(url);
}
