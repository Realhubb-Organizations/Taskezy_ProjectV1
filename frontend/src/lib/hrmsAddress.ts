// Where HRMS (Dastak) opens, signed in with a one-time pass when there is one.
// The pass goes after the #, which the browser never sends to a server, so it
// can't end up in a log.

/** Inside Taskezy's own /hrms page; "?in=taskezy" tells Dastak it sits inside Taskezy. */
export function hrmsFrameAddress(url: string, pass: string | null): string {
  return withPass(`${url}/?in=taskezy`, pass);
}

/** In its own browser tab, where Dastak shows its own way back to Taskezy. */
export function hrmsTabAddress(url: string, pass: string | null): string {
  return withPass(`${url}/`, pass);
}

function withPass(address: string, pass: string | null): string {
  return pass ? `${address}#taskezy-pass=${encodeURIComponent(pass)}` : address;
}
