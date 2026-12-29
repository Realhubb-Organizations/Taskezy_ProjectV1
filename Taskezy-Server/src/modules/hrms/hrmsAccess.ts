// Who may open HRMS is Dastak's answer, not a list kept here (Dastak ADR 0052):
// HR adds someone in Dastak's People and they see the HRMS link here. A yes is
// kept 5 minutes and a no 1 minute, so a new person shows up within a minute
// and Dastak is asked only a few times an hour per person.
export const REMEMBER_YES_MS = 5 * 60_000;
export const REMEMBER_NO_MS = 60_000;

/** Dastak's answer for one email; throws when Dastak can't be reached. */
export type AskDastak = (email: string) => Promise<boolean>;

interface Remembered {
  canOpen: boolean;
  until: number;
}

/**
 * Asks Dastak once per email and remembers the answer. If Dastak doesn't
 * answer, the last answer stands; with none yet, the link stays hidden.
 */
export function rememberingHrmsAccess(ask: AskDastak, now: () => number = Date.now) {
  const remembered = new Map<string, Remembered>();
  return async function canOpenHrms(email: string): Promise<boolean> {
    const key = email.trim().toLowerCase();
    const known = remembered.get(key);
    if (known && known.until > now()) return known.canOpen;
    try {
      const canOpen = await ask(key);
      remembered.set(key, { canOpen, until: now() + (canOpen ? REMEMBER_YES_MS : REMEMBER_NO_MS) });
      return canOpen;
    } catch {
      return known?.canOpen ?? false;
    }
  };
}

/** A slow Dastak must not hold up signing in to Taskezy. */
const ASK_TIMEOUT_MS = 3_000;

/** POST /api/v1/taskezy/hrms-access on Dastak, with the key the two servers share. */
export function askDastakAt(apiUrl: string, key: string): AskDastak {
  const address = `${apiUrl.replace(/\/+$/, "")}/api/v1/taskezy/hrms-access`;
  return async email => {
    const response = await fetch(address, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ email }),
      signal: AbortSignal.timeout(ASK_TIMEOUT_MS)
    });
    if (!response.ok) throw new Error(`Dastak answered ${response.status}`);
    const body = (await response.json()) as { data?: { canOpenHrms?: unknown } };
    return body.data?.canOpenHrms === true;
  };
}
