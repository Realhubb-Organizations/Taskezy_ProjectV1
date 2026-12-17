// The API allows a fixed number of calls per user per minute and refuses the
// rest with 429. A download made of many calls waits and continues instead of
// throwing away everything it already has.
//
// No "@/..." imports, so tests/rateLimitWait.test.mjs can load this file directly.

const WAIT_MS = 15_000;
/** 75s in total: longer than the one-minute limit. */
const MAX_WAITS = 5;

export async function waitOutRateLimit<T>(
  request: () => Promise<T>,
  sleep: (ms: number) => Promise<void> = ms => new Promise(resolve => setTimeout(resolve, ms))
): Promise<T> {
  for (let waits = 0; ; waits++) {
    try {
      return await request();
    } catch (err) {
      if ((err as { status?: number } | null)?.status !== 429 || waits >= MAX_WAITS) throw err;
      await sleep(WAIT_MS);
    }
  }
}
