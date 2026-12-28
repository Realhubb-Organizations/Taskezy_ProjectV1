// HRMS is Dastak (hrms.taskezy.in). The one-time pass goes after the #, which
// the browser never sends to a server, so it can't end up in a log.
export const HRMS_URL = "https://hrms.taskezy.in";

/** Dastak's address, signed in with `pass` when there is one. */
export function hrmsAddress(pass: string | null): string {
  return pass ? `${HRMS_URL}/#taskezy-pass=${encodeURIComponent(pass)}` : `${HRMS_URL}/`;
}
